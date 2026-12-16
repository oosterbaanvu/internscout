import { fields, intakePage, introductionPage, completionPage, confirmationMessage, MAX_CV_BYTES, type FieldValues, type IntroductionOffer } from './intake-pages';
import { APPLICATION_EXPLANATION } from './pricing';
import { EMAILED_CV_PREFIX, hashToken, isSameOrigin, mailConfigured, publicSiteUrl, sendMail, type Env } from './platform';

const MAX_INTAKE_BYTES = MAX_CV_BYTES + 512 * 1024;
const INTRO_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;
const MAIL_RETRY_WINDOW_MS = 22 * 60 * 60 * 1000;
const MAIL_LEASE_MS = 2 * 60 * 1000;
const MAIL_RETRY_DELAY_MS = 10 * 60 * 1000;
const SUBMISSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INTRO_PATH = '/aanmelden/kennismaken/';
const CV_RETRY_MESSAGE = 'Je cv kon nog niet worden verstuurd. Je kunt het met dezelfde gegevens opnieuw proberen.';
const RETRY_MESSAGE = 'Het versturen is tijdelijk niet gelukt. Controleer je verbinding en probeer het opnieuw.';

interface StoredApplication {
  id: string;
  email: string;
  stored_at: string;
  email_sent_at: string | null;
}

class IntakeBodyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function pdfSizeError() {
  return new IntakeBodyError('Kies een cv als pdf van maximaal 5 MB en probeer het opnieuw.', 413);
}

async function readForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get('Content-Type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;') || !request.body) {
    throw new IntakeBodyError('Er is geen geldig formulier ontvangen. Probeer het opnieuw.', 400);
  }
  if (Number(request.headers.get('Content-Length')) > MAX_INTAKE_BYTES) throw pdfSizeError();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_INTAKE_BYTES) {
        await reader.cancel();
        throw pdfSizeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    throw new IntakeBodyError('Het formulier kon niet worden gelezen. Probeer het opnieuw.', 400);
  }
}

function formString(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function validLinkedInUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com'));
  } catch {
    return false;
  }
}

function validPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '').length;
  return /^\+?[\d\s().-]+$/.test(value) && digits >= 8 && digits <= 15;
}

function validateFields(data: FormData): { values: FieldValues; errors: FieldValues } {
  const values: FieldValues = {};
  const errors: FieldValues = {};
  for (const field of fields.flat()) {
    if (field.type === 'file') continue;
    const value = formString(data, field.name);
    // Keep retries of existing applications stable when the newer optional fields are empty.
    if ((field.name === 'questions' || field.name === 'experience') && !value) continue;
    values[field.name] = value.slice(0, (field.maxLength ?? 40) + 1);
    if (!value) {
      if (!field.optional) errors[field.name] = 'Vul dit veld in.';
    } else if (field.maxLength && value.length > field.maxLength) {
      errors[field.name] = `Gebruik maximaal ${field.maxLength} tekens.`;
    } else if (field.options && !field.options.some(([option]) => option === value)) {
      errors[field.name] = 'Kies een optie uit de lijst.';
    } else if (field.type === 'email' && !/^[^@\s,<>;]+@[^@\s,<>;]+\.[^@\s,<>;]+$/.test(value)) {
      errors[field.name] = 'Vul een geldig e-mailadres in.';
    } else if (field.type === 'tel' && !validPhone(value)) {
      errors[field.name] = 'Vul een geldig telefoonnummer in.';
    } else if (field.type === 'url' && !validLinkedInUrl(value)) {
      errors[field.name] = 'Vul een geldige LinkedIn-link in die begint met https://.';
    } else if (field.type === 'number' && (!/^\d{1,3}$/.test(value) || Number(value) > 240)) {
      errors[field.name] = 'Vul een heel aantal minuten tussen 0 en 240 in.';
    }
  }
  return { values, errors };
}

async function readCv(data: FormData, errors: FieldValues): Promise<{ bytes: ArrayBuffer; filename: string } | null> {
  const file = data.get('cv');
  if (!(file instanceof File) || !file.size) {
    errors.cv = 'Voeg je cv als pdf toe.';
    return null;
  }
  if (file.size > MAX_CV_BYTES) {
    errors.cv = 'Je cv mag maximaal 5 MB zijn.';
    return null;
  }
  const bytes = await file.arrayBuffer();
  const decoder = new TextDecoder();
  const header = decoder.decode(bytes.slice(0, 12));
  const trailer = decoder.decode(bytes.slice(-2048));
  if (!/\.pdf$/i.test(file.name) || !/^%PDF-[12]\.\d[\r\n]/.test(header) || !/%%EOF[\s\u0000]*$/.test(trailer)) {
    errors.cv = 'Dit bestand is geen geldige pdf. Controleer je cv en kies het bestand opnieuw.';
    return null;
  }
  const basename = file.name.split(/[\\/]/).pop() || 'cv.pdf';
  const safeStem = basename.slice(0, -4).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 100).trim();
  return { bytes, filename: `${safeStem || 'cv'}.pdf` };
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function json(data: unknown, status: number): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
}

function wantsJson(request: Request): boolean {
  return Boolean(request.headers.get('Accept')?.includes('application/json'));
}

function formError(request: Request, env: Env, status: number, message: string, details: { id?: string; values?: FieldValues; errors?: FieldValues } = {}): Response {
  if (wantsJson(request)) return json({ message, errors: details.errors ?? {} }, status);
  return intakePage(env, { ...details, status, message });
}

function configuredBookingUrl(env: Env): string | null {
  if (!env.INTRO_BOOKING_URL) return null;
  try {
    const url = new URL(env.INTRO_BOOKING_URL);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function introductionPayload(id: string, storedAt: string) {
  return new TextEncoder().encode(`intake-introduction:${id}:${storedAt}`);
}

async function introductionKey(env: Env, usage: 'sign' | 'verify'): Promise<CryptoKey | null> {
  if (!env.LINK_SIGNING_SECRET || env.LINK_SIGNING_SECRET.length < 32) return null;
  const bytes = new TextEncoder().encode(env.LINK_SIGNING_SECRET);
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

async function introductionSignature(env: Env, id: string, storedAt: string): Promise<string | null> {
  const key = await introductionKey(env, 'sign');
  if (!key) return null;
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, introductionPayload(id, storedAt)));
  return Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function introductionOffer(env: Env, application: StoredApplication): Promise<IntroductionOffer | null> {
  if (env.INTRO_ENABLED !== 'true') return null;
  const booking = configuredBookingUrl(env);
  if (booking) return { href: booking, label: 'Liever eerst even kennismaken? Plan een vrijblijvend Teams-gesprek van 15 minuten.' };
  const signature = await introductionSignature(env, application.id, application.stored_at);
  if (!signature) return null;
  return { href: `${INTRO_PATH}${application.id}.${signature}`, label: 'Vraag een kennismaking aan' };
}

async function contactData(env: Env, id: string): Promise<StoredApplication | null> {
  return env.DB.prepare('SELECT id, email, stored_at, email_sent_at FROM applications WHERE id = ? AND stored_at IS NOT NULL').bind(id).first<StoredApplication>();
}

async function sendConfirmation(env: Env, application: StoredApplication): Promise<boolean> {
  if (application.email_sent_at) return true;
  if (!mailConfigured(env)) return false;
  const now = new Date();
  const nowIso = now.toISOString();
  const lease = new Date(now.getTime() + MAIL_LEASE_MS).toISOString();
  const retryLimit = new Date(now.getTime() - MAIL_RETRY_WINDOW_MS).toISOString();
  const lock = await env.DB.prepare(`
    UPDATE applications SET email_lock_until = ?, email_first_attempt_at = COALESCE(email_first_attempt_at, ?)
    WHERE id = ? AND stored_at IS NOT NULL AND email_sent_at IS NULL
      AND (email_lock_until IS NULL OR email_lock_until <= ?)
      AND (email_next_attempt_at IS NULL OR email_next_attempt_at <= ?)
      AND (email_first_attempt_at IS NULL OR email_first_attempt_at >= ?)
  `).bind(lease, nowIso, application.id, nowIso, nowIso, retryLimit).run();
  if (!lock.meta.changes) return Boolean((await contactData(env, application.id))?.email_sent_at);

  const offer = await introductionOffer(env, application);
  const site = publicSiteUrl(env);
  const mailLink = offer && (site || offer.href.startsWith('https:')) ? `${offer.label}\n${new URL(offer.href, site ?? undefined).href}\n\n` : '';
  try {
    await sendMail(env, {
      to: application.email,
      subject: 'InternScout heeft je aanvraag ontvangen',
      text: `Bedankt voor je aanvraag. We hebben je cv en aanmelding ontvangen.\n\n${APPLICATION_EXPLANATION}\n\n${mailLink}InternScout`,
      idempotencyKey: `intake-${application.id}`,
    });
  } catch {
    const nextAttempt = new Date(Date.now() + MAIL_RETRY_DELAY_MS).toISOString();
    await env.DB.prepare('UPDATE applications SET email_lock_until = NULL, email_next_attempt_at = ? WHERE id = ? AND email_lock_until = ?')
      .bind(nextAttempt, application.id, lease).run();
    return false;
  }
  // Preserve the lease if D1 is temporarily unavailable after the provider accepted delivery.
  // A retry within the provider's idempotency window uses the same key.
  await env.DB.prepare('UPDATE applications SET email_sent_at = ?, email_lock_until = NULL, email_next_attempt_at = NULL WHERE id = ? AND email_lock_until = ?')
    .bind(new Date().toISOString(), application.id, lease).run();
  return true;
}

export async function sendPendingIntakeConfirmations(env: Env): Promise<void> {
  if (!mailConfigured(env)) return;
  const now = new Date();
  const nowIso = now.toISOString();
  const retryLimit = new Date(now.getTime() - MAIL_RETRY_WINDOW_MS).toISOString();
  const { results } = await env.DB.prepare(`
    SELECT id, email, stored_at, email_sent_at FROM applications
    WHERE stored_at IS NOT NULL AND email_sent_at IS NULL
      AND (email_next_attempt_at IS NULL OR email_next_attempt_at <= ?)
      AND (email_lock_until IS NULL OR email_lock_until <= ?)
      AND (email_first_attempt_at IS NULL OR email_first_attempt_at >= ?)
    ORDER BY stored_at LIMIT 12
  `).bind(nowIso, nowIso, retryLimit).all<StoredApplication>();
  await Promise.allSettled(results.map(application => sendConfirmation(env, application)));
}

function pdfAttachment(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  const chunkSize = 16 * 1024;
  let binary = '';
  for (let offset = 0; offset < view.length; offset += chunkSize) {
    binary += String.fromCharCode(...view.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function cvMailBody(id: string, values: FieldValues): string {
  const details = fields.flat().flatMap(({ name, label, options }) => {
    const value = values[name];
    if (!value) return [];
    const displayValue = options?.find(([key]) => key === value)?.[1] ?? value;
    return [`${label}\n${displayValue}`];
  });
  return [`Nieuwe aanmelding ${id}. Het cv zit in de bijlage.`, ...details].join('\n\n');
}

async function forwardIntake(env: Env, inbox: string, id: string, values: FieldValues, cv: { bytes: ArrayBuffer; filename: string }): Promise<boolean> {
  try {
    await sendMail(env, {
      to: inbox,
      subject: `Cv bij aanmelding ${id} · InternScout`,
      text: cvMailBody(id, values),
      attachments: [{ filename: cv.filename, content: pdfAttachment(cv.bytes) }],
      idempotencyKey: `cv-${id}`,
    });
    return true;
  } catch {
    return false;
  }
}

async function submitIntake(request: Request, env: Env): Promise<Response> {
  if (!isSameOrigin(request, env)) return formError(request, env, 403, 'Open het formulier op InternScout en probeer het opnieuw.');
  let data: FormData;
  try {
    data = await readForm(request);
  } catch (error) {
    if (error instanceof IntakeBodyError) return formError(request, env, error.status, error.message);
    return formError(request, env, 400, RETRY_MESSAGE);
  }

  const id = formString(data, 'submission_id');
  const { values, errors } = validateFields(data);
  const cv = await readCv(data, errors);
  if (!SUBMISSION_ID_PATTERN.test(id)) return formError(request, env, 422, 'Het formulier is verlopen. Open het opnieuw en controleer je gegevens.', { values, errors });
  if (!cv || Object.keys(errors).length) return formError(request, env, 422, 'Controleer de gemarkeerde velden.', { id, values, errors });

  const inbox = env.CV_INBOX?.trim();
  if (!inbox || !/^[^@\s,<>;]+@[^@\s,<>;]+\.[^@\s,<>;]+$/.test(inbox)) {
    return formError(request, env, 503, 'Aanmelden is tijdelijk niet beschikbaar. Probeer het later opnieuw.', { id, values });
  }
  if (env.INTAKE_EMAIL_ONLY === 'true') {
    if (!await forwardIntake(env, inbox, id, values, cv)) {
      return formError(request, env, 503, CV_RETRY_MESSAGE, { id, values });
    }
    const message = 'Je krijgt een bevestigingsmail. Daarna neemt een van onze medewerkers contact met je op om te bespreken wat je zoekt.';
    if (wantsJson(request)) return json({ confirmationMessage: message, introduction: null }, 200);
    return completionPage(env, message, null);
  }

  try {
    const cvHash = await sha256(cv.bytes);
    const payloadHash = await hashToken(JSON.stringify([values, cvHash, cv.filename]));
    const cvKey = `${EMAILED_CV_PREFIX}${id}`;
    await env.DB.prepare(`
      INSERT INTO applications (id, created_at, payload_sha256, name, email, phone, study_program, institution, education_level, linkedin_url,
        cv_key, cv_filename, cv_sha256, placement_type, subject, start_period, duration, region, transport, max_travel_minutes,
        education_requirements, current_applications, motivation, experience)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).bind(id, new Date().toISOString(), payloadHash, values.name, values.email, values.phone, values.study_program, values.institution,
      values.level || null, values.linkedin_url || null, cvKey, cv.filename, cvHash, values.placement_type, values.subject, values.start_period,
      values.duration, values.region, values.transport, Number(values.max_travel_minutes), values.education_requirements || null,
      values.current_applications || null, values.motivation, values.experience || null).run();

    const existing = await env.DB.prepare('SELECT payload_sha256, stored_at, created_at FROM applications WHERE id = ?').bind(id)
      .first<{ payload_sha256: string; stored_at: string | null; created_at: string }>();
    if (existing?.payload_sha256 !== payloadHash) {
      const message = 'Deze aanvraag is al eerder verstuurd. Je kunt je gewijzigde gegevens als een nieuwe aanvraag versturen.';
      const newId = crypto.randomUUID();
      if (wantsJson(request)) return json({ message, submissionId: newId }, 409);
      return formError(request, env, 409, message, { id: newId, values });
    }
    if (!existing.stored_at) {
      // Only retry within the mail provider's deduplication window.
      if (Date.now() - Date.parse(existing.created_at) > MAIL_RETRY_WINDOW_MS) {
        return formError(request, env, 503, 'We kunnen niet meer controleren of je cv is aangekomen. Neem contact op met InternScout voordat je opnieuw een aanvraag doet.', { id, values });
      }
      if (!await forwardIntake(env, inbox, id, values, cv)) {
        return formError(request, env, 503, CV_RETRY_MESSAGE, { id, values });
      }
      await env.DB.prepare('UPDATE applications SET stored_at = ?, cv_key = ? WHERE id = ? AND stored_at IS NULL')
        .bind(new Date().toISOString(), cvKey, id).run();
    }
    const application = await contactData(env, id);
    if (!application) return formError(request, env, 503, RETRY_MESSAGE, { id, values });
    const offer = await introductionOffer(env, application);
    const mailSent = await sendConfirmation(env, application).catch(() => false);
    if (wantsJson(request)) return json({ confirmationMessage: confirmationMessage(mailSent), introduction: offer }, 200);
    return completionPage(env, confirmationMessage(mailSent), offer);
  } catch {
    return formError(request, env, 503, RETRY_MESSAGE, { id, values });
  }
}

async function handleIntroduction(request: Request, env: Env, path: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  if (request.method === 'POST' && !isSameOrigin(request, env)) return introductionPage(env, { missing: true, status: 403 });
  if (env.INTRO_ENABLED !== 'true') return introductionPage(env, { missing: true });
  const [id, signature, extra] = path.slice(INTRO_PATH.length).split('.');
  if (extra !== undefined || !SUBMISSION_ID_PATTERN.test(id) || !/^[a-f0-9]{64}$/.test(signature ?? '')) return introductionPage(env, { missing: true });

  try {
    const application = await env.DB.prepare('SELECT stored_at, introduction_requested_at FROM applications WHERE id = ? AND stored_at IS NOT NULL').bind(id)
      .first<{ stored_at: string; introduction_requested_at: string | null }>();
    if (!application || Date.now() - Date.parse(application.stored_at) >= INTRO_VALIDITY_MS) return introductionPage(env, { missing: true });
    if (!(await verifySignature(env, signature, id, application.stored_at))) return introductionPage(env, { missing: true });
    if (request.method === 'POST' && !application.introduction_requested_at) {
      await env.DB.prepare('UPDATE applications SET introduction_requested_at = ? WHERE id = ? AND introduction_requested_at IS NULL')
        .bind(new Date().toISOString(), id).run();
      return introductionPage(env, { requested: true });
    }
    return introductionPage(env, { requested: Boolean(application.introduction_requested_at) });
  } catch {
    return introductionPage(env, { status: 503, error: 'De kennismaking kon niet worden aangevraagd. Probeer het later opnieuw.' });
  }
}

async function verifySignature(env: Env, given: string, id: string, storedAt: string): Promise<boolean> {
  const key = await introductionKey(env, 'verify');
  if (!key) return false;
  const signature = new Uint8Array(32);
  for (let index = 0; index < signature.length; index++) signature[index] = Number.parseInt(given.slice(index * 2, index * 2 + 2), 16);
  return crypto.subtle.verify('HMAC', key, signature, introductionPayload(id, storedAt));
}

export async function handleIntake(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path.startsWith(INTRO_PATH)) return handleIntroduction(request, env, path);
  if (request.method === 'GET' || request.method === 'HEAD') return intakePage(env);
  if (request.method === 'POST') return submitIntake(request, env);
  return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
}
