import { createRemoteJWKSet, jwtVerify } from 'jose';
import { getBalance, saveBalance } from './billing';
import { page } from './layout';
import { EMAILED_CV_PREFIX, createToken, hashToken, isSameOrigin, mailConfigured, publicSiteUrl, sendMail } from './platform';
import type { Env } from './platform';
import { adminPage, agreementPage, conversationPage } from './workflow-pages';
import type { AdminApplication, AdminPlace, Detail } from './workflow-pages';

import { COMPANY_PRICE_CENTS, PRICE_TERMS } from './pricing';

const WORK_TERMS = 'Je geeft InternScout toestemming om passende teams te zoeken en namens jou te benaderen, je cv en sollicitatiebrieven op basis van door jou aangeleverde feiten redactioneel aan te passen, de afgesproken gegevens met passende werkgevers te delen, correspondentie te voeren, reacties op te volgen en gesprekken te plannen. Jij bepaalt met welke werkgevers je wilt spreken en welke plek je aanvaardt.';
const DAY = 86_400_000;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

interface Applicant {
  id: string;
  created_at: string;
  name: string;
  email: string;
  phone: string | null;
  study_program: string;
  institution: string;
  education_level: string | null;
  linkedin_url: string | null;
  cv_key: string;
  cv_filename: string;
  placement_type: string;
  subject: string;
  start_period: string;
  duration: string;
  region: string;
  transport: string;
  max_travel_minutes: number;
  education_requirements: string | null;
  current_applications: string | null;
  motivation: string;
  experience: string | null;
  introduction_requested_at: string | null;
}

interface Snapshot {
  profile: Detail[];
  work: string;
  terms: string;
  priceTerms: string;
  withdrawal: string;
  privacy: string;
  provider: Detail[];
  contactEmail: string;
  version: string;
}

interface Agreement {
  id: string;
  application_id: string;
  token_hash: string;
  token_expires_at: string;
  created_at: string;
  start_date: string;
  end_date: string;
  profile: string;
  snapshot: string;
  consented_at: string | null;
  start_during_cooling_off: number;
  change_requested_at: string | null;
  change_note: string | null;
  superseded_at: string | null;
  offer_sent_at: string | null;
  charge_unit: 'opportunity' | 'interview';
  charge_per_company: number;
  offer_failed_at: string | null;
  receipt_sent_at: string | null;
  receipt_failed_at: string | null;
}

type ConversationStatus = 'scheduled' | 'held' | 'rescheduled' | 'cancelled';
interface Interview {
  id: string;
  opportunity_id: string;
  agreement_id: string;
  scheduled_at: string;
  status: ConversationStatus;
  prompted_at: string | null;
  updated_at: string;
  followup_failed_at?: string | null;
  queue_attempted_at?: string | null;
  token_expires_at: string | null;
  token_hash: string | null;
  title: string;
  team: string;
  email: string;
  charge_unit: 'opportunity' | 'interview';
  charge_per_company: number;
  company_price_cents: number;
}

interface MailRow {
  id: string;
  recipient: string | null;
  subject: string;
  body: string | null;
  lease_until: string;
}

class WorkflowError extends Error {}

const mailRetryWindow = 23 * 3_600_000;
const agreementsWithMail = `SELECT agreements.*, offer.sent_at AS offer_sent_at,
  offer.failed_at AS offer_failed_at, receipt.sent_at AS receipt_sent_at, receipt.failed_at AS receipt_failed_at
  FROM agreements LEFT JOIN workflow_mail AS offer ON offer.id = 'offer-' || agreements.id
  LEFT JOIN workflow_mail AS receipt ON receipt.id = 'acceptance-' || agreements.id`;

function privatePage(env: Env, title: string, body: string, status = 200): Response {
  return page({ env, title, body, status, privatePage: true, styles: ['/workflow.css'] });
}

function unavailable(env: Env, kind: 'agreement' | 'conversation'): Response {
  const subject = kind === 'agreement' ? 'Opdrachtbevestiging' : 'Gespreksbevestiging';
  return privatePage(env, subject, `<section class="container content-page page-intro"><h1>Deze link is niet beschikbaar</h1><p>De link is verlopen, vervangen of ongeldig. Neem contact op met InternScout om verder te gaan.</p></section>`, 404);
}

function appFields(app: Applicant): Detail[] {
  return [
    ...(app.phone ? [{ label: 'Telefoonnummer', value: app.phone }] : []),
    ...(app.study_program ? [{ label: 'Opleiding', value: app.study_program }] : []),
    ...(app.institution ? [{ label: 'Onderwijsinstelling', value: app.institution }] : []),
    ...(app.education_level ? [{ label: 'Onderwijsniveau', value: app.education_level }] : []),
    { label: 'Soort plek', value: app.placement_type },
    { label: 'Richting of onderwerp', value: app.subject },
    { label: 'Startperiode', value: app.start_period },
    { label: 'Duur', value: app.duration },
    { label: 'Zoekregio', value: app.region },
    { label: 'Vervoermiddel', value: app.transport },
    { label: 'Maximale enkele reistijd', value: `${app.max_travel_minutes} minuten` },
    { label: 'Opleidingseisen', value: app.education_requirements || 'Niet opgegeven' },
    { label: 'Lopende sollicitaties', value: app.current_applications || 'Niet opgegeven' },
    { label: 'Gewenst werk', value: app.motivation },
    ...(app.experience ? [{ label: 'Ervaring', value: app.experience }] : []),
    ...app.linkedin_url ? [{ label: 'LinkedIn', value: app.linkedin_url }] : [],
  ];
}

function agreementConfiguration(env: Env): Omit<Snapshot, 'profile'> | null {
  const { COMPANY_NAME, COMPANY_ADDRESS, COMPANY_KVK, COMPANY_VAT, CONTACT_EMAIL, PRIVACY_TEXT,
    AGREEMENT_TERMS, AGREEMENT_WITHDRAWAL, AGREEMENT_VERSION } = env;
  if (env.PAID_ENABLED !== 'true' || !publicSiteUrl(env) || !mailConfigured(env) ||
      !COMPANY_NAME?.trim() || !COMPANY_ADDRESS?.trim() || !COMPANY_KVK?.trim() ||
      !CONTACT_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(CONTACT_EMAIL) ||
      !PRIVACY_TEXT?.trim() || !AGREEMENT_TERMS?.trim() || !AGREEMENT_WITHDRAWAL?.trim() || !AGREEMENT_VERSION?.trim()) return null;

  return {
    contactEmail: CONTACT_EMAIL,
    provider: [
      { label: 'Dienstverlener', value: COMPANY_NAME },
      { label: 'Adres', value: COMPANY_ADDRESS },
      { label: 'KvK-nummer', value: COMPANY_KVK },
      ...COMPANY_VAT?.trim() ? [{ label: 'Btw-identificatienummer', value: COMPANY_VAT }] : [],
    ],
    terms: AGREEMENT_TERMS, withdrawal: AGREEMENT_WITHDRAWAL, privacy: PRIVACY_TEXT,
    version: `bedrijven-2 / ${AGREEMENT_VERSION}`, priceTerms: PRICE_TERMS, work: WORK_TERMS,
  };
}

const accessKeys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
async function adminIdentity(request: Request, env: Env): Promise<string | null> {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  const audience = env.ACCESS_AUD?.trim();
  const allow = (env.ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean);
  if (!token || !domain || !/^[a-z0-9][a-z0-9-]*\.cloudflareaccess\.com$/.test(domain) || !audience || allow.length === 0) return null;
  const issuer = `https://${domain}`;
  try {
    let keys = accessKeys.get(issuer);
    if (!keys) {
      keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
      accessKeys.set(issuer, keys);
    }
    const { payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'email'] });
    return typeof payload.email === 'string' && allow.includes(payload.email.toLowerCase()) ? token : null;
  } catch {
    return null;
  }
}

async function formData(request: Request, env: Env, csrf: string): Promise<FormData> {
  const type = request.headers.get('Content-Type') || '';
  if (!isSameOrigin(request, env) || !type.startsWith('application/x-www-form-urlencoded') ||
      Number(request.headers.get('Content-Length') || 0) > 24_000) throw new WorkflowError('Deze verzending is geweigerd. Laad de pagina opnieuw.');
  const raw = await request.text();
  if (raw.length > 24_000) throw new WorkflowError('Deze verzending is te groot.');
  const form = new FormData();
  for (const [name, value] of new URLSearchParams(raw)) form.append(name, value);
  if (form.get('csrf') !== csrf) throw new WorkflowError('Deze verzending is geweigerd. Laad de pagina opnieuw.');
  return form;
}

function field(form: FormData, name: string, maxLength: number, optional = false): string {
  const input = form.get(name);
  const value = typeof input === 'string' ? input.trim() : '';
  if ((!value && !optional) || value.length > maxLength) throw new WorkflowError('Controleer de ingevulde velden en probeer het opnieuw.');
  return value;
}

function mutationId(form: FormData): string {
  const id = field(form, 'mutationId', 36);
  if (!uuidPattern.test(id)) throw new WorkflowError('Laad het formulier opnieuw en probeer het nog eens.');
  return id;
}

function nowIso(): string {
  return new Date().toISOString();
}

function addTime(iso: string, milliseconds: number): string {
  return new Date(Date.parse(iso) + milliseconds).toISOString();
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'Europe/Amsterdam' }).format(new Date(value));
}

const amsterdamTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function interviewDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new WorkflowError('Kies een geldige gespreksdatum en tijd.');
  const utc = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(utc)) throw new WorkflowError('Kies een geldige gespreksdatum en tijd.');
  const candidates = [utc - 3_600_000, utc - 7_200_000].filter(candidate => amsterdamTime.format(candidate).replace(' ', 'T') === value);
  if (candidates.length !== 1) throw new WorkflowError('Kies een eenduidige Nederlandse tijd buiten de omschakeling tussen zomer- en wintertijd.');
  return new Date(candidates[0]).toISOString();
}

function dateField(form: FormData, name: string): string {
  const value = field(form, name, 10);
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new WorkflowError('Kies geldige begin- en einddatums voor de zoekperiode.');
  }
  return value;
}

async function deliverMail(env: Env, id?: string): Promise<void> {
  const now = nowIso();
  const condition = id ? 'AND id = ?' : '';
  const pending = env.DB.prepare(`SELECT id FROM workflow_mail WHERE sent_at IS NULL AND cancelled_at IS NULL
    AND failed_at IS NULL AND next_attempt_at <= ? AND (lease_until IS NULL OR lease_until <= ?) AND created_at >= ? ${condition}
    ORDER BY created_at LIMIT 8`);
  const inputs = [now, now, addTime(now, -mailRetryWindow), ...(id ? [id] : [])];
  const { results } = await pending.bind(...inputs).all<{ id: string }>();
  for (const item of results) {
    const row = await env.DB.prepare(`UPDATE workflow_mail SET lease_until = ? WHERE id = ?
      AND sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until <= ?) AND next_attempt_at <= ?
      RETURNING id, recipient, subject, body, lease_until`)
      .bind(addTime(now, 300_000), item.id, now, now).first<MailRow>();
    if (!row?.recipient || !row.body) continue;
    try {
      await sendMail(env, { to: row.recipient, subject: row.subject, text: row.body, idempotencyKey: row.id });
      await env.DB.prepare('UPDATE workflow_mail SET sent_at = ?, lease_until = NULL, recipient = NULL, body = NULL WHERE id = ? AND lease_until = ?')
        .bind(nowIso(), row.id, row.lease_until).run();
    } catch {
      await env.DB.prepare('UPDATE workflow_mail SET next_attempt_at = ?, lease_until = NULL WHERE id = ? AND lease_until = ?')
        .bind(addTime(now, 600_000), row.id, row.lease_until).run();
    }
  }
}

async function offerAgreement(env: Env, app: Applicant, form: FormData): Promise<string> {
  const config = agreementConfiguration(env);
  const base = publicSiteUrl(env);
  if (!config || !base) throw new WorkflowError('Betaalde zoekopdrachten zijn nog niet geactiveerd of de verplichte instellingen ontbreken.');
  const id = mutationId(form);
  const start = dateField(form, 'startDate');
  const end = dateField(form, 'endDate');
  if (end < start) throw new WorkflowError('De einddatum moet op of na de begindatum vallen.');
  if (end < amsterdamDay.format(new Date())) throw new WorkflowError('Kies een zoekperiode die nog niet is afgelopen.');
  const profile = field(form, 'profile', 6000);
  const education = [app.study_program, app.institution, app.education_level].filter(Boolean).join(" · ");
  const snapshot: Snapshot = {
    ...config,
    profile: [
      { label: 'Student', value: app.name },
      ...(education ? [{ label: 'Opleiding', value: education }] : []),
      { label: 'Persoonlijke zoekcriteria', value: profile },
    ],
  };
  const now = nowIso();
  const token = createToken();
  const hash = await hashToken(token);
  const linkLimit = addTime(now, 14 * DAY);
  const searchEnds = `${end}T23:59`;
  const searchLimit = addTime(interviewDate(searchEnds), 60_000);
  const expires = linkLimit < searchLimit ? linkLimit : searchLimit;
  const url = new URL(`/opdracht/${token}`, base).href;
  const old = 'SELECT id FROM agreements WHERE application_id = ? AND superseded_at IS NULL AND consented_at IS NULL AND id <> ?';
  const createGuard = 'AND NOT EXISTS (SELECT 1 FROM agreements WHERE id = ?)';
  await env.DB.batch([
    env.DB.prepare(`UPDATE workflow_mail SET cancelled_at = ?, recipient = NULL, body = NULL
      WHERE kind = 'offer' AND sent_at IS NULL AND agreement_id IN (${old}) ${createGuard}`).bind(now, app.id, id, id),
    env.DB.prepare(`UPDATE agreements SET superseded_at = ? WHERE id IN (${old}) ${createGuard}`).bind(now, app.id, id, id),
    env.DB.prepare(`INSERT INTO agreements (id, application_id, token_hash, token_expires_at, created_at, start_date, end_date, profile, snapshot, charge_per_company, company_price_cents)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM agreements WHERE application_id = ? AND superseded_at IS NULL)
      ON CONFLICT(id) DO NOTHING`).bind(id, app.id, hash, expires, now, start, end, profile, JSON.stringify(snapshot), COMPANY_PRICE_CENTS, app.id),
    env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, recipient, subject, body, created_at, next_attempt_at)
      SELECT ?, 'offer', ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM agreements WHERE id = ? AND token_hash = ?)
      ON CONFLICT(id) DO NOTHING`).bind(`offer-${id}`, id, app.email, 'Bekijk je persoonlijke zoekopdracht bij InternScout',
      `Beste ${app.name},\n\nJe persoonlijke zoekopdracht staat klaar. Via deze link kun je je zoekprofiel, de volledige afspraken en de prijs bekijken. Je kunt ons ook om een wijziging vragen.\n\n${url}\n\nDe link is geldig tot ${formatDate(expires)}.\n\nInternScout`,
      now, now, id, hash),
  ]);
  if (!await env.DB.prepare('SELECT id FROM agreements WHERE id = ? AND application_id = ?').bind(id, app.id).first()) {
    throw new WorkflowError('Voor deze aanvraag is al een opdracht geaccepteerd.');
  }
  await deliverMail(env, `offer-${id}`);
  const mail = await env.DB.prepare('SELECT sent_at FROM workflow_mail WHERE id = ?').bind(`offer-${id}`).first<{ sent_at: string | null }>();
  return mail?.sent_at ? 'De opdrachtbevestiging is verzonden.' : 'De opdrachtbevestiging staat klaar voor verzending. Bij een mailstoring probeert InternScout het opnieuw.';
}

async function agreementByToken(env: Env, hash: string): Promise<(Agreement & { name: string; email: string }) | null> {
  return env.DB.prepare(`SELECT item.*, applications.name, applications.email FROM (${agreementsWithMail}) AS item
    JOIN applications ON applications.id = item.application_id
    WHERE item.token_hash = ? AND item.superseded_at IS NULL AND item.token_expires_at > ?`)
    .bind(hash, nowIso()).first<Agreement & { name: string; email: string }>();
}

function receipt(snapshot: Snapshot, agreement: Agreement, accepted: string, earlyStart: boolean): string {
  const rows = [...snapshot.profile, ...snapshot.provider].map(({ label, value }) => `${label}: ${value}`).join('\n');
  return `Kopie van je zoekopdracht met InternScout

Akkoord gegeven op ${formatDate(accepted)} om ${new Intl.DateTimeFormat('nl-NL', { timeStyle: 'short', timeZone: 'Europe/Amsterdam' }).format(new Date(accepted))}.
Afsprakenversie: ${snapshot.version}
Zoekperiode: ${formatDate(agreement.start_date)} tot en met ${formatDate(agreement.end_date)}
${rows}
Contact: ${snapshot.contactEmail}

Werkzaamheden
${snapshot.work}

Afspraken
${snapshot.terms}

Prijs
${snapshot.priceTerms}

Bedenktijd en stoppen
${snapshot.withdrawal}
${earlyStart ? 'Je hebt uitdrukkelijk verzocht dat wij tijdens de bedenktijd beginnen.' : 'Je hebt geen verzoek gedaan om tijdens de bedenktijd te beginnen.'}

Privacy
${snapshot.privacy}

InternScout`;
}

async function handleAgreement(request: Request, env: Env, token: string): Promise<Response> {
  const hash = await hashToken(token);
  const csrf = await hashToken(`agreement:${token}`);
  const initialAgreement = await agreementByToken(env, hash);
  if (!initialAgreement) return unavailable(env, 'agreement');
  let agreement = initialAgreement;
  let error: string | undefined;
  let notice: string | undefined;
  if (request.method === 'POST') {
    try {
      const form = await formData(request, env, csrf);
      const intent = form.get('intent');
      const now = nowIso();
      if (intent === 'accept' && agreement.consented_at) {
        notice = 'Je akkoord was al opgeslagen.';
      } else if (intent === 'change' && agreement.change_requested_at) {
        notice = 'Je wijzigingsverzoek was al opgeslagen.';
      } else if (!agreementConfiguration(env) || agreement.consented_at || agreement.change_requested_at) {
        throw new WorkflowError('Voor deze opdracht kun je nu geen actie uitvoeren. Neem contact op met InternScout.');
      } else if (intent === 'change') {
        const note = field(form, 'changeNote', 2000);
        const result = await env.DB.prepare(`UPDATE agreements SET change_requested_at = ?, change_note = ?
          WHERE id = ? AND token_expires_at > ? AND superseded_at IS NULL AND consented_at IS NULL AND change_requested_at IS NULL`)
          .bind(now, note, agreement.id, now).run();
        if (result.meta.changes === 1) notice = 'Je wijzigingsverzoek is opgeslagen. InternScout bekijkt het voordat je verdergaat.';
      } else if (intent === 'accept') {
        const earlyStart = form.has('earlyStart');
        const agreementId = agreement.id;
        const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
        await env.DB.batch([
          env.DB.prepare(`UPDATE agreements SET consented_at = ?, start_during_cooling_off = ? WHERE id = ?
            AND token_expires_at > ? AND superseded_at IS NULL AND consented_at IS NULL AND change_requested_at IS NULL`)
            .bind(now, Number(earlyStart), agreementId, now),
          env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, recipient, subject, body, created_at, next_attempt_at)
            SELECT ?, 'acceptance', ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM agreements WHERE id = ? AND consented_at = ?)
            ON CONFLICT(id) DO NOTHING`)
            .bind(`acceptance-${agreementId}`, agreementId, agreement.email, 'Kopie van je zoekopdracht bij InternScout', receipt(snapshot, agreement, now, earlyStart), now, now, agreementId, now),
        ]);
        await deliverMail(env, `acceptance-${agreementId}`);
      } else {
        throw new WorkflowError('Kies een geldige actie.');
      }
      const updatedAgreement = await agreementByToken(env, hash);
      if (!updatedAgreement) return unavailable(env, 'agreement');
      agreement = updatedAgreement;
      if (intent === 'accept' && agreement.consented_at) {
        const mail = await env.DB.prepare('SELECT sent_at FROM workflow_mail WHERE id = ?')
          .bind(`acceptance-${agreement.id}`).first<{ sent_at: string | null }>();
        notice ||= mail?.sent_at ? 'Je akkoord is opgeslagen. De kopie van je opdracht is per e-mail verstuurd.' : 'Je akkoord is opgeslagen. De kopie van je opdracht staat klaar om per e-mail te versturen.';
      }
      if (!notice && intent === 'accept') throw new WorkflowError('Het akkoord is niet opgeslagen. Bekijk de huidige status.');
      if (!notice && intent === 'change') throw new WorkflowError('Het wijzigingsverzoek is niet opgeslagen. Bekijk de huidige status.');
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
  return privatePage(env, 'Jouw zoekopdracht', agreementPage({
    action: `/opdracht/${token}`, csrf, profile: snapshot.profile,
    searchPeriod: `${formatDate(agreement.start_date)} tot en met ${formatDate(agreement.end_date)}`,
    terms: `${snapshot.work}\n\n${snapshot.terms}`, priceTerms: snapshot.priceTerms,
    provider: snapshot.provider, contactEmail: snapshot.contactEmail, privacy: snapshot.privacy,
    withdrawal: snapshot.withdrawal, termsVersion: snapshot.version,
    acceptedAt: agreement.consented_at || undefined,
    earlyStart: Boolean(agreement.start_during_cooling_off),
    changeRequested: Boolean(agreement.change_requested_at),
    accepting: Boolean(agreementConfiguration(env)), notice, error,
  }), error ? 400 : 200);
}

const interviewSelection = `SELECT interviews.*, opportunities.agreement_id, opportunities.title,
  CASE WHEN opportunities.company IS NOT NULL AND opportunities.company <> opportunities.team
    THEN opportunities.company || ' · ' || opportunities.team ELSE opportunities.team END AS team,
  agreements.charge_unit, agreements.charge_per_company, agreements.company_price_cents,
  applications.email FROM interviews JOIN opportunities ON opportunities.id = interviews.opportunity_id
  JOIN agreements ON agreements.id = opportunities.agreement_id
  JOIN applications ON applications.id = agreements.application_id`;

function isReplyStatus(value: unknown): value is Exclude<ConversationStatus, 'scheduled'> {
  return value === 'held' || value === 'rescheduled' || value === 'cancelled';
}

async function interviewByToken(env: Env, hash: string): Promise<Interview | null> {
  return env.DB.prepare(`${interviewSelection}
    WHERE interviews.token_hash = ? AND interviews.token_expires_at > ? AND agreements.consented_at IS NOT NULL`)
    .bind(hash, nowIso()).first<Interview>();
}

async function handleConversation(request: Request, env: Env, token: string): Promise<Response> {
  const hash = await hashToken(token);
  const csrf = await hashToken(`interview:${token}`);
  const query = new URL(request.url).searchParams.get('status');
  let selected = isReplyStatus(query) ? query : undefined;
  const initialInterview = await interviewByToken(env, hash);
  if (!initialInterview) return unavailable(env, 'conversation');
  let interview = initialInterview;
  let error: string | undefined;
  let notice: string | undefined;
  if (request.method === 'POST') {
    try {
      const form = await formData(request, env, csrf);
      const status = form.get('status');
      if (!isReplyStatus(status)) throw new WorkflowError('Kies wat er met je gesprek is gebeurd.');
      selected = status;
      const now = nowIso();
      const result = await env.DB.prepare(`UPDATE interviews SET status = ?, updated_at = ?
        WHERE id = ? AND token_hash = ? AND token_expires_at > ? AND scheduled_at <= ? AND status = 'scheduled'`)
        .bind(status, now, interview.id, hash, now, now).run();
      const updatedInterview = await interviewByToken(env, hash);
      if (!updatedInterview) return unavailable(env, 'conversation');
      interview = updatedInterview;
      notice = result.meta.changes === 1 ? 'Je bevestiging is opgeslagen.' : 'Deze afspraak is al bijgewerkt.';
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  return privatePage(env, 'Gespreksbevestiging', conversationPage({
    action: `/gesprek/${token}`, csrf, team: interview.team, place: interview.title, date: interview.scheduled_at,
    status: interview.status, chargePerCompany: Boolean(interview.charge_per_company), companyPriceCents: interview.company_price_cents,
    chargePerInterview: interview.charge_unit === 'interview', selected, notice, error,
  }), error ? 400 : 200);
}

interface OpportunityRow {
  company: string | null;
  id: string;
  agreement_id: string;
  team: string;
  title: string;
  source: AdminPlace['source'];
  placed: number;
}

async function currentAgreement(env: Env, appId: string): Promise<Agreement | null> {
  return env.DB.prepare(`${agreementsWithMail}
    WHERE agreements.application_id = ? AND agreements.superseded_at IS NULL`).bind(appId).first<Agreement>();
}

function agreementStatus(agreement: Agreement | undefined, now: string, app: Applicant): AdminApplication['agreement'] {
  if (!agreement) {
    const labels = ['Soort plek', 'Richting of onderwerp', 'Startperiode', 'Duur', 'Zoekregio', 'Vervoermiddel', 'Maximale enkele reistijd', 'Opleidingseisen', 'Lopende sollicitaties', 'Gewenst werk', 'Ervaring'];
    const profile = appFields(app).filter(item => labels.includes(item.label))
      .map(item => item.label + ': ' + item.value).join('\n');
    return { status: 'none', profile };
  }
  const status = agreement.consented_at ? 'accepted'
    : agreement.change_requested_at ? 'change-requested'
    : agreement.token_expires_at <= now ? 'expired'
    : agreement.offer_sent_at ? 'sent' : agreement.offer_failed_at ? 'mail-failed' : 'pending-email';
  return {
    status,
    sentAt: agreement.offer_sent_at || undefined,
    acceptedAt: agreement.consented_at || undefined,
    changeNote: agreement.change_note || undefined,
    startDate: agreement.start_date,
    endDate: agreement.end_date,
    profile: agreement.profile,
    earlyStart: Boolean(agreement.start_during_cooling_off),
    outreachAllowedAt: agreement.consented_at ? startAllowedAt(agreement) : undefined,
    receiptMailStatus: agreement.consented_at ? (agreement.receipt_sent_at ? 'sent' : agreement.receipt_failed_at ? 'failed' : 'pending') : undefined,
  };
}

async function getAdminApplications(env: Env): Promise<AdminApplication[]> {
  const [applications, agreements, opportunities, interviews, balances] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM applications WHERE stored_at IS NOT NULL ORDER BY created_at DESC'),
    env.DB.prepare(`${agreementsWithMail} WHERE agreements.superseded_at IS NULL`),
    env.DB.prepare(`SELECT opportunities.*, (placements.opportunity_id IS NOT NULL) AS placed FROM opportunities
      LEFT JOIN placements ON placements.opportunity_id = opportunities.id ORDER BY opportunities.created_at DESC`),
    env.DB.prepare(`SELECT interviews.id, opportunity_id, scheduled_at, status, workflow_mail.sent_at AS prompted_at,
      workflow_mail.failed_at AS followup_failed_at, interviews.prompted_at AS queue_attempted_at FROM interviews
      LEFT JOIN workflow_mail ON workflow_mail.id = 'followup-' || interviews.id || '-' || SUBSTR(interviews.token_hash, 1, 16)
      ORDER BY scheduled_at DESC`),
    env.DB.prepare('SELECT * FROM agreement_balances'),
  ]);
  const agreementsByApp = new Map((agreements.results as unknown as Agreement[]).map(row => [row.application_id, row]));
  const balancesByAgreement = new Map((balances.results as unknown as NonNullable<Awaited<ReturnType<typeof getBalance>>>[])
    .map(row => [row.agreement_id, row]));
  const conversations = new Map<string, AdminPlace['conversations']>();
  for (const interview of interviews.results as unknown as Interview[]) {
    const details = conversations.get(interview.opportunity_id) || [];
    details.push({ id: interview.id, scheduledAt: interview.scheduled_at, status: interview.status, followupAt: interview.prompted_at || undefined,
      followupStatus: interview.followup_failed_at ? 'failed' : !interview.prompted_at && interview.queue_attempted_at ? 'pending' : undefined,
    });
    conversations.set(interview.opportunity_id, details);
  }
  const places = new Map<string, AdminPlace[]>();
  for (const opportunity of opportunities.results as unknown as OpportunityRow[]) {
    const listings = places.get(opportunity.agreement_id) || [];
    listings.push({ id: opportunity.id, team: opportunity.team, company: opportunity.company ?? undefined, title: opportunity.title, source: opportunity.source,
      placed: Boolean(opportunity.placed), conversations: conversations.get(opportunity.id) || [] });
    places.set(opportunity.agreement_id, listings);
  }
  const now = nowIso();
  return (applications.results as unknown as Applicant[]).map(app => {
    const agreement = agreementsByApp.get(app.id);
    const balance = agreement ? balancesByAgreement.get(agreement.id) : undefined;
    return {
      id: app.id, name: app.name, email: app.email, details: appFields(app),
      cvInMailbox: app.cv_key.startsWith(EMAILED_CV_PREFIX),
      cvUrl: env.CVS && !app.cv_key.startsWith(EMAILED_CV_PREFIX) ? `/beheer/cv/${app.id}` : undefined,
      createdAt: app.created_at, introductionRequestedAt: app.introduction_requested_at || undefined,
      agreement: agreementStatus(agreement, now, app), places: agreement ? places.get(agreement.id) || [] : [],
      dueCents: balance?.due_cents || 0, invoicedCents: balance?.invoiced_cents || 0,
      paidCents: balance?.paid_cents || 0, outstandingCents: balance?.outstanding_cents || 0,
      toInvoiceCents: balance?.to_invoice_cents || 0, creditCents: balance?.credit_cents || 0,
      invoiceCreditCents: balance?.invoice_credit_cents || 0, billingRevision: balance?.revision || 0,
    };
  });
}

const amsterdamDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
});

function startAllowedAt(agreement: Agreement): string {
  const planned = interviewDate(`${agreement.start_date}T00:00`);
  const accepted = agreement.consented_at || planned;
  const coolingOff = agreement.start_during_cooling_off ? accepted : addTime(accepted, 14 * DAY);
  return planned > coolingOff ? planned : coolingOff;
}

async function registerPlace(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const id = mutationId(form);
  const company = field(form, 'company', 160, !agreement.charge_per_company);
  const team = field(form, 'team', 160, Boolean(company)) || company;
  const companyKey = company.normalize('NFKC').toLocaleLowerCase('nl-NL').replace(/\s+/g, ' ').trim();
  const title = field(form, 'title', 200);
  const source = form.get('source');
  if (source !== 'internscout' && source !== 'self' && source !== 'disclosed') throw new WorkflowError('Kies hoe deze plek is gevonden.');
  if (source === 'internscout' && nowIso() < startAllowedAt(agreement)) {
    throw new WorkflowError('Deze zoekopdracht mag nog niet starten. Controleer de afgesproken zoekperiode en de bedenktijd.');
  }
  await env.DB.prepare(`INSERT INTO opportunities (id, agreement_id, team, title, source, created_at, company, company_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, agreement.id, team, title, source, nowIso(),
      company || null, companyKey || null).run();
  return 'De plek is opgeslagen.';
}

async function registerInterview(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const id = mutationId(form);
  const placeId = field(form, 'placeId', 36);
  const scheduledAt = interviewDate(field(form, 'scheduledAt', 16));
  const result = await env.DB.prepare(`INSERT INTO interviews (id, opportunity_id, scheduled_at, updated_at)
    SELECT ?, id, ?, ? FROM opportunities WHERE id = ? AND agreement_id = ?
    ON CONFLICT(id) DO NOTHING`).bind(id, scheduledAt, nowIso(), placeId, agreement.id).run();
  if (result.meta.changes !== 1 && !await env.DB.prepare(`SELECT interviews.id FROM interviews JOIN opportunities
      ON opportunities.id = interviews.opportunity_id WHERE interviews.id = ? AND opportunities.agreement_id = ?`)
    .bind(id, agreement.id).first()) throw new WorkflowError('De gekozen plek hoort niet bij deze opdracht.');
  return 'Het gesprek is geregistreerd.';
}

async function correctInterview(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const id = field(form, 'conversationId', 36);
  const status = form.get('status');
  const scheduled = field(form, 'scheduledAt', 16, true);
  if (status !== 'scheduled' && !isReplyStatus(status)) throw new WorkflowError('Kies een geldige gespreksstatus.');
  const now = nowIso();
  const current = await env.DB.prepare(`${interviewSelection} WHERE interviews.id = ? AND agreements.id = ?`)
    .bind(id, agreement.id).first<Interview>();
  if (!current) throw new WorkflowError('Dat gesprek hoort niet bij deze opdracht.');
  if (status !== 'scheduled' && scheduled && interviewDate(scheduled) !== current.scheduled_at) {
    throw new WorkflowError('Vul alleen een nieuwe datum in als je het gesprek opnieuw plant.');
  }
  const scheduledAt = scheduled ? interviewDate(scheduled) : current.scheduled_at;
  if (current.status === 'rescheduled' && status === 'scheduled' && !scheduled) {
    throw new WorkflowError('Vul de nieuwe datum en tijd in voor het verplaatste gesprek.');
  }
  if (status === 'held' && scheduledAt > now) throw new WorkflowError('Dit gesprek staat nog in de toekomst.');
  if (status === current.status && scheduledAt === current.scheduled_at) return 'Het gesprek stond al op deze status.';
  const reset = status === 'scheduled';
  const mutation = mutationId(form);
  const attempt = createToken();
  const sql = `UPDATE interviews SET status = ?, scheduled_at = ?, updated_at = ?,
    token_hash = CASE WHEN ? THEN NULL ELSE token_hash END,
    token_expires_at = CASE WHEN ? THEN NULL ELSE token_expires_at END,
    prompted_at = CASE WHEN ? THEN NULL ELSE prompted_at END
    WHERE id = ? AND updated_at = ? AND EXISTS (SELECT 1 FROM workflow_mutations WHERE id = ? AND attempt = ?)`;
  const result = await env.DB.batch([
    env.DB.prepare('INSERT INTO workflow_mutations (id, attempt) VALUES (?, ?) ON CONFLICT(id) DO NOTHING').bind(mutation, attempt),
    env.DB.prepare(sql).bind(status, scheduledAt, now, Number(reset), Number(reset), Number(reset), id, current.updated_at, mutation, attempt),
    env.DB.prepare(`UPDATE workflow_mail SET cancelled_at = ?, recipient = NULL, body = NULL
      WHERE interview_id = ? AND sent_at IS NULL AND cancelled_at IS NULL AND EXISTS (
        SELECT 1 FROM interviews WHERE id = ? AND updated_at = ?) AND ? = 'scheduled'
        AND EXISTS (SELECT 1 FROM workflow_mutations WHERE id = ? AND attempt = ?)`).bind(now, id, id, now, status, mutation, attempt),
  ]);
  if (result[0].meta.changes === 1 && result[1].meta.changes !== 1) {
    throw new WorkflowError('De gespreksstatus is intussen aangepast. Controleer de huidige status.');
  }
  return 'Het gesprek is bijgewerkt.';
}

async function savePlacement(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const operation = form.get('operation');
  const placeId = field(form, 'placeId', 36);
  if (operation !== 'revoke' && (operation !== 'confirm' || !form.has('schoolApproved'))) {
    throw new WorkflowError('Bevestig dat de student de plek heeft geaccepteerd en dat een eventueel vereiste opleidingsgoedkeuring rond is.');
  }
  const mutation = mutationId(form);
  const attempt = createToken();
  const claim = env.DB.prepare('INSERT INTO workflow_mutations (id, attempt) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(mutation, attempt);
  const guard = 'AND EXISTS (SELECT 1 FROM workflow_mutations WHERE id = ? AND attempt = ?)';
  if (operation === 'revoke') {
    await env.DB.batch([claim, env.DB.prepare(`DELETE FROM placements WHERE agreement_id = ? AND opportunity_id = ? ${guard}`)
      .bind(agreement.id, placeId, mutation, attempt)]);
    return 'De plaatsing is ingetrokken. Controleer eventuele facturen of terugbetalingen.';
  }
  const result = await env.DB.batch([claim, env.DB.prepare(`INSERT INTO placements (agreement_id, opportunity_id, approved_at)
    SELECT agreement_id, id, ? FROM opportunities WHERE id = ? AND agreement_id = ? AND source = 'internscout' ${guard}
    ON CONFLICT(agreement_id) DO NOTHING`).bind(nowIso(), placeId, agreement.id, mutation, attempt)]);
  if (result[0].meta.changes === 1 && result[1].meta.changes !== 1) {
    const current = await env.DB.prepare('SELECT opportunity_id FROM placements WHERE agreement_id = ?')
      .bind(agreement.id).first<{ opportunity_id: string }>();
    if (current?.opportunity_id !== placeId) throw new WorkflowError('Kies een door InternScout aangedragen plek. Trek een eerdere plaatsing eerst in als die onjuist is.');
  }
  return 'De plaatsing is bevestigd.';
}

function euros(form: FormData, name: string): number {
  const value = field(form, name, 5);
  if (!/^\d{1,2}(?:[.,]\d{1,2})?$/.test(value)) throw new WorkflowError('Vul bedragen in euro in met maximaal twee decimalen.');
  const [whole, fraction = ''] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function numeric(form: FormData, name: string): number {
  const value = field(form, name, 10);
  if (!/^\d+$/.test(value)) throw new WorkflowError('Laad het formulier opnieuw en probeer het nog eens.');
  return Number(value);
}

async function recordBalance(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const saved = await saveBalance(env.DB, agreement.id,
    { invoiced_cents: numeric(form, 'previousInvoiced'), paid_cents: numeric(form, 'previousPaid'),
      revision: numeric(form, 'previousRevision') },
    { invoiced_cents: euros(form, 'invoiced'), paid_cents: euros(form, 'paid') });
  if (!saved) throw new WorkflowError('De bedragen zijn gewijzigd of overschrijden het verschuldigde bedrag. Controleer de huidige totalen.');
  return 'De bedragen zijn bijgewerkt.';
}

async function applicant(env: Env, id: string): Promise<Applicant | null> {
  if (!uuidPattern.test(id)) return null;
  return env.DB.prepare('SELECT * FROM applications WHERE id = ? AND stored_at IS NOT NULL').bind(id).first<Applicant>();
}

async function adminMutation(env: Env, form: FormData, appId: string): Promise<string> {
  const app = await applicant(env, appId);
  if (!app) throw new WorkflowError('Deze aanvraag is niet beschikbaar.');
  const intent = form.get('intent');
  if (intent === 'agreement') return offerAgreement(env, app, form);
  const agreement = await currentAgreement(env, app.id);
  if (!agreement?.consented_at) throw new WorkflowError('De student heeft de opdracht nog niet geaccepteerd.');
  switch (intent) {
    case 'place': return registerPlace(env, agreement, form);
    case 'conversation': return registerInterview(env, agreement, form);
    case 'correct-conversation': return correctInterview(env, agreement, form);
    case 'placement': return savePlacement(env, agreement, form);
    case 'payment': return recordBalance(env, agreement, form);
    default: throw new WorkflowError('Kies een geldige beheeractie.');
  }
}

async function cvResponse(env: Env, id: string, method: string): Promise<Response> {
  const app = await applicant(env, id);
  const cv = app && env.CVS && !app.cv_key.startsWith(EMAILED_CV_PREFIX) ? await env.CVS.get(app.cv_key) : null;
  if (!app || !cv) return privatePage(env, 'Cv niet gevonden', '<section class="container content-page page-intro"><h1>Cv niet gevonden</h1><a href="/beheer">Terug naar beheer</a></section>', 404);
  const filename = encodeURIComponent(app.cv_filename).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(method === 'HEAD' ? null : cv.body, { headers: {
    'Content-Type': 'application/pdf', 'Content-Length': String(cv.size), 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename="cv.pdf"; filename*=UTF-8''${filename}`,
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
  } });
}

async function receiptResponse(env: Env, appId: string): Promise<Response> {
  const agreement = await currentAgreement(env, appId);
  if (!agreement?.consented_at) return privatePage(env, 'Akkoord niet gevonden', '<section class="container content-page page-intro"><h1>Akkoord niet gevonden</h1><a href="/beheer">Terug naar beheer</a></section>', 404);
  const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
  return new Response(receipt(snapshot, agreement, agreement.consented_at, Boolean(agreement.start_during_cooling_off)), { headers: {
    'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="internscout-zoekopdracht.txt"',
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  } });
}

async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
  const identity = await adminIdentity(request, env);
  if (!identity) return privatePage(env, 'Beheer', '<section class="container content-page page-intro"><h1>Toegang geweigerd</h1><p>Open deze pagina met een bevoegd InternScout-account.</p></section>', 403);
  const cv = /^\/beheer\/cv\/([a-fA-F0-9-]+)$/.exec(path);
  if (cv && (request.method === 'GET' || request.method === 'HEAD')) return cvResponse(env, cv[1], request.method);
  const accepted = /^\/beheer\/akkoord\/([a-fA-F0-9-]+)$/.exec(path);
  if (accepted && (request.method === 'GET' || request.method === 'HEAD')) return receiptResponse(env, accepted[1]);
  if (path !== '/beheer' && path !== '/beheer/') return privatePage(env, 'Beheer', '<section class="container content-page page-intro"><h1>Pagina niet gevonden</h1><a href="/beheer">Terug naar beheer</a></section>', 404);
  const csrf = await hashToken(`admin:${identity}`);
  let applicationId: string | undefined;
  let notice: string | undefined;
  let error: string | undefined;
  if (request.method === 'POST') {
    try {
      const form = await formData(request, env, csrf);
      applicationId = field(form, 'applicationId', 36);
      notice = await adminMutation(env, form, applicationId);
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  return privatePage(env, 'Aanvragen beheren', adminPage({
    applications: await getAdminApplications(env), csrf, paidEnabled: Boolean(agreementConfiguration(env)), applicationId, notice, error,
  }), error ? 400 : 200);
}

export async function handleWorkflow(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path === '/beheer' || path.startsWith('/beheer/')) return handleAdmin(request, env, path);
  const privateLink = /^\/(opdracht|gesprek)\/([A-Za-z0-9_-]{43})$/.exec(path);
  if (!privateLink) return null;
  return privateLink[1] === 'opdracht' ? handleAgreement(request, env, privateLink[2]) : handleConversation(request, env, privateLink[2]);
}

async function queueFollowups(env: Env, base: URL): Promise<void> {
  const now = nowIso();
  const { results } = await env.DB.prepare(`${interviewSelection} WHERE interviews.status = 'scheduled'
    AND interviews.scheduled_at <= ? AND interviews.prompted_at IS NULL AND agreements.consented_at IS NOT NULL
    ORDER BY interviews.scheduled_at LIMIT 8`).bind(now).all<Interview>();
  for (const interview of results) {
    const token = createToken();
    const hash = await hashToken(token);
    const expires = addTime(now, 21 * DAY);
    const url = new URL(`/gesprek/${token}`, base).href;
    const message = `Is je gesprek met ${interview.team} over ${interview.title} doorgegaan?

Gevoerd: ${url}?status=held
Verplaatst: ${url}?status=rescheduled
Afgezegd: ${url}?status=cancelled

Bevestig je keuze op de pagina.

InternScout`;
    await env.DB.batch([
      env.DB.prepare(`UPDATE interviews SET prompted_at = ?, token_hash = ?, token_expires_at = ?
        WHERE id = ? AND scheduled_at = ? AND status = 'scheduled' AND prompted_at IS NULL`)
        .bind(now, hash, expires, interview.id, interview.scheduled_at),
      env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, interview_id, recipient, subject, body, created_at, next_attempt_at)
        SELECT ?, 'followup', ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM interviews WHERE id = ? AND token_hash = ?)
        ON CONFLICT(id) DO NOTHING`).bind(`followup-${interview.id}-${hash.slice(0, 16)}`, interview.agreement_id,
        interview.id, interview.email, 'Is je sollicitatiegesprek doorgegaan?', message, now, now, interview.id, hash),
    ]);
  }
}

export async function runWorkflowCron(env: Env): Promise<void> {
  const now = nowIso();
  await env.DB.prepare(`UPDATE workflow_mail SET failed_at = ?, recipient = NULL, body = NULL, lease_until = NULL
    WHERE sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL AND created_at < ?
      AND (lease_until IS NULL OR lease_until <= ?)`).bind(now, addTime(now, -mailRetryWindow), now).run();
  const base = publicSiteUrl(env);
  if (!base || !mailConfigured(env)) return;
  await queueFollowups(env, base);
  await deliverMail(env);
}
