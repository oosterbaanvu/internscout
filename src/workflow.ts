import { createRemoteJWKSet, jwtVerify } from 'jose';
import { page } from './layout';
import { EMAILED_CV_PREFIX, contactInbox, createToken, firstName, hashToken, httpsUrl, isSameOrigin, mailConfigured, publicSiteUrl, sendMail } from './platform';
import type { Env } from './platform';
import { fields as intakeFields } from './intake-pages';
import { INTERVIEW_PRICE_CENTS, MAX_TOTAL_CENTS, PRICE_TERMS, euro } from './pricing';
import { adminPage, agreementPage, offerPage, surveyPage } from './workflow-pages';
import type { AdminInterview, AdminOffer, AdminOutreach, AdminStudent, CallOutcome, Detail, InterviewStatus, OfferState, OutreachStatus, PilotStats, SurveyAnswers } from './workflow-pages';

const WORK_TERMS = `Je geeft InternScout toestemming om:
- je cv en sollicitatieteksten te verbeteren op basis van de feiten die jij aanlevert;
- in jouw naam bedrijven te mailen die passen bij je zoekprofiel, ook bedrijven zonder vacature;
- reacties van die bedrijven te beantwoorden en gesprekken voor je te plannen;
- je cv en de afgesproken gegevens met die bedrijven te delen.

Jij beslist of je een gesprek aanneemt en welke stage je accepteert. Voordat je een gesprek voert, krijg je de tekst die we in jouw naam stuurden.`;

const DAY = 86_400_000;
const HOUR = 3_600_000;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mailRetryWindow = 23 * HOUR;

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
  questions: string | null;
  call_outcome: CallOutcome | null;
  call_note: string | null;
  called_at: string | null;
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
  offer_failed_at: string | null;
  receipt_sent_at: string | null;
  receipt_failed_at: string | null;
}

interface OfferRow {
  id: string;
  agreement_id: string;
  opportunity_id: string;
  teaser: string;
  location: string;
  scheduled_at: string;
  meeting_url: string | null;
  reveal_details: string;
  payment_url: string | null;
  price_cents: number;
  token_expires_at: string;
  respond_before: string;
  created_at: string;
  accepted_at: string | null;
  declined_at: string | null;
  withdrawn_at: string | null;
  paid_at: string | null;
  interview_id: string | null;
  refund_due_at: string | null;
  refunded_at: string | null;
  company: string;
  title: string;
}

interface StudentOffer extends OfferRow {
  name: string;
  email: string;
  interview_status: InterviewStatus | null;
}

interface InterviewRow {
  id: string;
  opportunity_id: string;
  scheduled_at: string;
  status: InterviewStatus;
  prompted_at: string | null;
  location: string | null;
  meeting_url: string | null;
  details: string | null;
  updated_at: string;
  company: string;
  title: string;
  agreement_id: string;
  name: string;
  email: string;
  feedback_at: string | null;
  outcome: SurveyAnswers['outcome'] | null;
  rating: number | null;
  interest: SurveyAnswers['interest'] | null;
  feedback_questions: string | null;
  feedback_notes: string | null;
}

interface OutreachRow {
  id: string;
  agreement_id: string;
  company: string;
  company_key: string;
  contact: string | null;
  sent_on: string;
  status: OutreachStatus;
}

interface PlacementRow {
  agreement_id: string;
  opportunity_id: string;
  approved_at: string;
  amount_cents: number | null;
  paid_at: string | null;
}

class WorkflowError extends Error {}

const agreementsWithMail = `SELECT agreements.*, offer.sent_at AS offer_sent_at,
  offer.failed_at AS offer_failed_at, receipt.sent_at AS receipt_sent_at, receipt.failed_at AS receipt_failed_at
  FROM agreements LEFT JOIN workflow_mail AS offer ON offer.id = 'offer-' || agreements.id
  LEFT JOIN workflow_mail AS receipt ON receipt.id = 'acceptance-' || agreements.id`;

const offerSelection = `SELECT interview_offers.*, COALESCE(opportunities.company, opportunities.team) AS company, opportunities.title
  FROM interview_offers JOIN opportunities ON opportunities.id = interview_offers.opportunity_id`;

const interviewSelection = `SELECT interviews.*, COALESCE(opportunities.company, opportunities.team) AS company, opportunities.title,
  opportunities.agreement_id, applications.name, applications.email,
  interview_feedback.submitted_at AS feedback_at, interview_feedback.outcome, interview_feedback.rating, interview_feedback.interest,
  interview_feedback.questions AS feedback_questions, interview_feedback.notes AS feedback_notes
  FROM interviews JOIN opportunities ON opportunities.id = interviews.opportunity_id
  JOIN agreements ON agreements.id = opportunities.agreement_id
  JOIN applications ON applications.id = agreements.application_id
  LEFT JOIN interview_feedback ON interview_feedback.interview_id = interviews.id`;

function privatePage(env: Env, title: string, body: string, status = 200): Response {
  return page({ env, title, body, status, privatePage: true, styles: ['/workflow.css'] });
}

function unavailable(env: Env): Response {
  return privatePage(env, 'Link niet beschikbaar', `<section class="container content-page page-intro"><h1>Deze link is niet beschikbaar</h1><p>De link is verlopen, vervangen of ongeldig. Neem contact op met InternScout als je hulp nodig hebt.</p></section>`, 404);
}

function optionLabel(name: string, value: string): string {
  return intakeFields.flat().find(field => field.name === name)?.options?.find(([key]) => key === value)?.[1] ?? value;
}

function appFields(app: Applicant): Detail[] {
  return [
    ...(app.study_program ? [{ label: 'Opleiding', value: app.study_program }] : []),
    ...(app.institution ? [{ label: 'School of universiteit', value: app.institution }] : []),
    ...(app.education_level ? [{ label: 'Niveau', value: app.education_level }] : []),
    { label: 'Soort plek', value: optionLabel('placement_type', app.placement_type) },
    { label: 'Richting of onderwerp', value: app.subject },
    { label: 'Vanaf', value: app.start_period },
    { label: 'Duur', value: app.duration },
    { label: 'Woonplaats', value: app.region },
    { label: 'Vervoer', value: optionLabel('transport', app.transport) },
    { label: 'Maximale reistijd', value: `${app.max_travel_minutes} minuten` },
    { label: 'Wil graag werken aan', value: app.motivation },
    { label: 'Eisen opleiding', value: app.education_requirements || '' },
    { label: 'Al gesolliciteerd bij', value: app.current_applications || '' },
    { label: 'Opmerkingen', value: app.questions || '' },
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
    version: `pilot-1 / ${AGREEMENT_VERSION}`, priceTerms: PRICE_TERMS, work: WORK_TERMS,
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
      Number(request.headers.get('Content-Length') || 0) > 48_000) throw new WorkflowError('Deze verzending is geweigerd. Laad de pagina opnieuw.');
  const raw = await request.text();
  if (raw.length > 48_000) throw new WorkflowError('Deze verzending is te groot.');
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

function choice<T extends string>(form: FormData, name: string, options: readonly T[], message: string): T {
  const value = form.get(name);
  if (typeof value !== 'string' || !options.includes(value as T)) throw new WorkflowError(message);
  return value as T;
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

function formatMoment(value: string): string {
  return new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' })
    .format(new Date(value));
}

const amsterdamTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const amsterdamDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function localInputValue(iso: string): string {
  return amsterdamTime.format(new Date(iso)).replace(' ', 'T');
}

function interviewDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new WorkflowError('Kies een geldige datum en tijd.');
  const utc = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(utc)) throw new WorkflowError('Kies een geldige datum en tijd.');
  const candidates = [utc - HOUR, utc - 2 * HOUR].filter(candidate => amsterdamTime.format(candidate).replace(' ', 'T') === value);
  if (candidates.length !== 1) throw new WorkflowError('Kies een eenduidige Nederlandse tijd buiten de omschakeling tussen zomer- en wintertijd.');
  return new Date(candidates[0]).toISOString();
}

function dateField(form: FormData, name: string): string {
  const value = field(form, name, 10);
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new WorkflowError('Kies een geldige datum.');
  }
  return value;
}

function urlField(form: FormData, name: string): string | null {
  const value = field(form, name, 600, true);
  if (!value) return null;
  const url = httpsUrl(value);
  if (!url) throw new WorkflowError('Gebruik een volledige link die begint met https://.');
  return url;
}

function companyKey(company: string): string {
  return company.normalize('NFKC').toLocaleLowerCase('nl-NL').replace(/\s+/g, ' ').trim();
}

function paymentReference(id: string): string {
  return `IS-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

function paymentInstructions(env: Env, cents: number, reference: string, url?: string | null): string {
  if (url) return `Betaal ${euro(cents)} via deze link:\n${url}`;
  if (env.PAYMENT_IBAN?.trim() && env.PAYMENT_NAME?.trim()) {
    return `Maak ${euro(cents)} over naar ${env.PAYMENT_IBAN.trim()} ten name van ${env.PAYMENT_NAME.trim()}, onder vermelding van ${reference}.`;
  }
  return `Je krijgt van ons een betaalverzoek van ${euro(cents)}.`;
}

function signature(): string {
  return 'Groet,\nInternScout';
}

/* Mail queue. New notifications use the kind 'followup'; only agreement offers use 'offer', because those are cancelled when replaced. */

function queueMail(env: Env, id: string, agreementId: string, recipient: string, subject: string, body: string, condition?: { sql: string; values: unknown[] }) {
  const now = nowIso();
  return env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, recipient, subject, body, created_at, next_attempt_at)
    SELECT ?, 'followup', ?, ?, ?, ?, ?, ? WHERE ${condition?.sql ?? '1'} ON CONFLICT(id) DO NOTHING`)
    .bind(id, agreementId, recipient, subject, body, now, now, ...(condition?.values ?? []));
}

function adminMail(env: Env, id: string, agreementId: string, subject: string, body: string, condition?: { sql: string; values: unknown[] }) {
  const inbox = contactInbox(env);
  return inbox ? [queueMail(env, `admin-${id}`, agreementId, inbox, subject, body, condition)] : [];
}

async function deliverMail(env: Env, ids?: string[]): Promise<void> {
  const now = nowIso();
  const condition = ids?.length ? `AND id IN (${ids.map(() => '?').join(', ')})` : '';
  const { results } = await env.DB.prepare(`SELECT id FROM workflow_mail WHERE sent_at IS NULL AND cancelled_at IS NULL
    AND failed_at IS NULL AND next_attempt_at <= ? AND (lease_until IS NULL OR lease_until <= ?) AND created_at >= ? ${condition}
    ORDER BY created_at LIMIT 8`).bind(now, now, addTime(now, -mailRetryWindow), ...(ids ?? [])).all<{ id: string }>();
  for (const item of results) {
    const row = await env.DB.prepare(`UPDATE workflow_mail SET lease_until = ? WHERE id = ?
      AND sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until <= ?) AND next_attempt_at <= ?
      RETURNING id, recipient, subject, body, lease_until`)
      .bind(addTime(now, 300_000), item.id, now, now).first<{ id: string; recipient: string | null; subject: string; body: string | null; lease_until: string }>();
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

async function mailSent(env: Env, id: string): Promise<boolean> {
  return Boolean(await env.DB.prepare('SELECT sent_at FROM workflow_mail WHERE id = ? AND sent_at IS NOT NULL').bind(id).first());
}

/* Agreement (voorstel) */

async function offerAgreement(env: Env, app: Applicant, form: FormData): Promise<string> {
  const config = agreementConfiguration(env);
  const base = publicSiteUrl(env);
  if (!config || !base) throw new WorkflowError('Voorstellen versturen staat uit of verplichte instellingen ontbreken.');
  const id = mutationId(form);
  const start = dateField(form, 'startDate');
  const end = dateField(form, 'endDate');
  if (end < start) throw new WorkflowError('De einddatum moet op of na de begindatum vallen.');
  if (end < amsterdamDay.format(new Date())) throw new WorkflowError('Kies een zoekperiode die nog niet is afgelopen.');
  const profile = field(form, 'profile', 6000);
  const education = [app.study_program, app.institution, app.education_level].filter(Boolean).join(' · ');
  const snapshot: Snapshot = {
    ...config,
    profile: [
      { label: 'Student', value: app.name },
      ...(education ? [{ label: 'Opleiding', value: education }] : []),
      { label: 'Wat we voor je zoeken', value: profile },
    ],
  };
  const now = nowIso();
  const token = createToken();
  const hash = await hashToken(token);
  const linkLimit = addTime(now, 14 * DAY);
  const searchLimit = addTime(interviewDate(`${end}T23:59`), 60_000);
  const expires = linkLimit < searchLimit ? linkLimit : searchLimit;
  const url = new URL(`/opdracht/${token}`, base).href;
  const old = 'SELECT id FROM agreements WHERE application_id = ? AND superseded_at IS NULL AND consented_at IS NULL AND id <> ?';
  const createGuard = 'AND NOT EXISTS (SELECT 1 FROM agreements WHERE id = ?)';
  await env.DB.batch([
    env.DB.prepare(`UPDATE workflow_mail SET cancelled_at = ?, recipient = NULL, body = NULL
      WHERE kind = 'offer' AND sent_at IS NULL AND agreement_id IN (${old}) ${createGuard}`).bind(now, app.id, id, id),
    env.DB.prepare(`UPDATE agreements SET superseded_at = ? WHERE id IN (${old}) ${createGuard}`).bind(now, app.id, id, id),
    env.DB.prepare(`INSERT INTO agreements (id, application_id, token_hash, token_expires_at, created_at, start_date, end_date, profile, snapshot, charge_per_company)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM agreements WHERE application_id = ? AND superseded_at IS NULL)
      ON CONFLICT(id) DO NOTHING`).bind(id, app.id, hash, expires, now, start, end, profile, JSON.stringify(snapshot), app.id),
    env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, recipient, subject, body, created_at, next_attempt_at)
      SELECT ?, 'offer', ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM agreements WHERE id = ? AND token_hash = ?)
      ON CONFLICT(id) DO NOTHING`).bind(`offer-${id}`, id, app.email, 'Je voorstel van InternScout',
      `Hoi ${firstName(app.name)},\n\nBedankt voor het gesprek. Hieronder staat ons voorstel: wat we voor je gaan zoeken, wat we in jouw naam doen en wat het kost. Geef je akkoord, dan gaan we voor je aan de slag.\n\n${url}\n\nDe link werkt tot ${formatDate(expires)}.\n\n${signature()}`,
      now, now, id, hash),
  ]);
  if (!await env.DB.prepare('SELECT id FROM agreements WHERE id = ? AND application_id = ?').bind(id, app.id).first()) {
    throw new WorkflowError('Deze student heeft al een voorstel geaccepteerd.');
  }
  await deliverMail(env, [`offer-${id}`]);
  return await mailSent(env, `offer-${id}`) ? 'Het voorstel is verstuurd.' : 'Het voorstel staat klaar. Bij een mailstoring proberen we het opnieuw.';
}

async function agreementByToken(env: Env, hash: string): Promise<(Agreement & { name: string; email: string }) | null> {
  return env.DB.prepare(`SELECT item.*, applications.name, applications.email FROM (${agreementsWithMail}) AS item
    JOIN applications ON applications.id = item.application_id
    WHERE item.token_hash = ? AND item.superseded_at IS NULL AND item.token_expires_at > ?`)
    .bind(hash, nowIso()).first<Agreement & { name: string; email: string }>();
}

function receipt(snapshot: Snapshot, agreement: Agreement, accepted: string, earlyStart: boolean): string {
  const rows = [...snapshot.profile, ...snapshot.provider].map(({ label, value }) => `${label}: ${value}`).join('\n');
  return `Kopie van je afspraken met InternScout

Akkoord gegeven op ${formatDate(accepted)} om ${new Intl.DateTimeFormat('nl-NL', { timeStyle: 'short', timeZone: 'Europe/Amsterdam' }).format(new Date(accepted))}.
Versie: ${snapshot.version}
Zoekperiode: ${formatDate(agreement.start_date)} tot en met ${formatDate(agreement.end_date)}
${rows}
Contact: ${snapshot.contactEmail}

Wat we doen
${snapshot.work}

Afspraken
${snapshot.terms}

Prijs
${snapshot.priceTerms}

Bedenktijd en stoppen
${snapshot.withdrawal}
${earlyStart ? 'Je hebt uitdrukkelijk gevraagd om tijdens de bedenktijd te beginnen.' : 'Je hebt niet gevraagd om tijdens de bedenktijd te beginnen.'}

Privacy
${snapshot.privacy}

InternScout`;
}

async function handleAgreement(request: Request, env: Env, token: string): Promise<Response> {
  const hash = await hashToken(token);
  const csrf = await hashToken(`agreement:${token}`);
  const initialAgreement = await agreementByToken(env, hash);
  if (!initialAgreement) return unavailable(env);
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
        throw new WorkflowError('Je kunt dit voorstel nu niet aanpassen. Neem contact op met InternScout.');
      } else if (intent === 'change') {
        const note = field(form, 'changeNote', 2000);
        const result = await env.DB.prepare(`UPDATE agreements SET change_requested_at = ?, change_note = ?
          WHERE id = ? AND token_expires_at > ? AND superseded_at IS NULL AND consented_at IS NULL AND change_requested_at IS NULL`)
          .bind(now, note, agreement.id, now).run();
        if (result.meta.changes === 1) notice = 'Je wijzigingsverzoek is opgeslagen. We nemen contact met je op.';
      } else if (intent === 'accept') {
        const earlyStart = form.has('earlyStart');
        const agreementId = agreement.id;
        const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
        const accepted = { sql: 'EXISTS (SELECT 1 FROM agreements WHERE id = ? AND consented_at = ?)', values: [agreementId, now] };
        await env.DB.batch([
          env.DB.prepare(`UPDATE agreements SET consented_at = ?, start_during_cooling_off = ? WHERE id = ?
            AND token_expires_at > ? AND superseded_at IS NULL AND consented_at IS NULL AND change_requested_at IS NULL`)
            .bind(now, Number(earlyStart), agreementId, now),
          env.DB.prepare(`INSERT INTO workflow_mail (id, kind, agreement_id, recipient, subject, body, created_at, next_attempt_at)
            SELECT ?, 'acceptance', ?, ?, ?, ?, ?, ? WHERE ${accepted.sql}
            ON CONFLICT(id) DO NOTHING`)
            .bind(`acceptance-${agreementId}`, agreementId, agreement.email, 'Kopie van je afspraken met InternScout', receipt(snapshot, agreement, now, earlyStart), now, now, ...accepted.values),
          ...adminMail(env, `acceptance-${agreementId}`, agreementId, `Akkoord: ${agreement.name}`,
            `${agreement.name} heeft het voorstel geaccepteerd${earlyStart ? ' en wil dat je meteen begint' : ''}.`, accepted),
        ]);
        await deliverMail(env, [`acceptance-${agreementId}`, `admin-acceptance-${agreementId}`]);
      } else {
        throw new WorkflowError('Kies een geldige actie.');
      }
      const updatedAgreement = await agreementByToken(env, hash);
      if (!updatedAgreement) return unavailable(env);
      agreement = updatedAgreement;
      if (intent === 'accept' && agreement.consented_at) {
        notice ||= await mailSent(env, `acceptance-${agreement.id}`)
          ? 'Je akkoord is opgeslagen. Je krijgt een kopie per mail.'
          : 'Je akkoord is opgeslagen. De kopie van je afspraken volgt per mail.';
      }
      if (!notice && intent === 'accept') throw new WorkflowError('Je akkoord is niet opgeslagen. Bekijk de huidige status.');
      if (!notice && intent === 'change') throw new WorkflowError('Je wijzigingsverzoek is niet opgeslagen. Bekijk de huidige status.');
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
  return privatePage(env, 'Je voorstel', agreementPage({
    action: `/opdracht/${token}`, csrf, profile: snapshot.profile,
    searchPeriod: `${formatDate(agreement.start_date)} tot en met ${formatDate(agreement.end_date)}`,
    work: snapshot.work, terms: snapshot.terms, priceTerms: snapshot.priceTerms,
    provider: snapshot.provider, contactEmail: snapshot.contactEmail, privacy: snapshot.privacy,
    withdrawal: snapshot.withdrawal, termsVersion: snapshot.version,
    acceptedAt: agreement.consented_at || undefined,
    earlyStart: Boolean(agreement.start_during_cooling_off),
    changeRequested: Boolean(agreement.change_requested_at),
    accepting: Boolean(agreementConfiguration(env)), notice, error,
  }), error ? 400 : 200);
}

/* Interview offers (gespreksaanbod) */

export function offerState(offer: Pick<OfferRow, 'refunded_at' | 'refund_due_at' | 'interview_id' | 'withdrawn_at' | 'declined_at' | 'accepted_at' | 'respond_before'>, now = nowIso()): OfferState {
  if (offer.refunded_at) return 'refunded';
  if (offer.refund_due_at) return 'refund-due';
  if (offer.interview_id) return 'confirmed';
  if (offer.withdrawn_at) return 'withdrawn';
  if (offer.declined_at) return 'declined';
  if (offer.accepted_at) return 'awaiting-payment';
  if (offer.respond_before <= now) return 'expired';
  return 'open';
}

interface Money {
  keptCents: number;
  receivedCents: number;
  outstandingCents: number;
  refundCents: number;
  committedCents: number;
}

export function money(offers: Pick<OfferRow, 'price_cents' | 'paid_at' | 'refunded_at' | 'refund_due_at' | 'interview_id' | 'withdrawn_at' | 'declined_at' | 'accepted_at' | 'respond_before'>[], placement?: Pick<PlacementRow, 'amount_cents' | 'paid_at'> | null, now = nowIso()): Money {
  let keptCents = 0;
  let receivedCents = 0;
  let outstandingCents = 0;
  let refundCents = 0;
  let pendingCents = 0;
  for (const offer of offers) {
    const state = offerState(offer, now);
    if (offer.paid_at && !offer.refunded_at) receivedCents += offer.price_cents;
    if (offer.paid_at && !offer.refund_due_at) keptCents += offer.price_cents;
    if (state === 'refund-due') refundCents += offer.price_cents;
    if (state === 'awaiting-payment') outstandingCents += offer.price_cents;
    if (state === 'awaiting-payment' || state === 'open') pendingCents += offer.price_cents;
  }
  const placementCents = placement?.amount_cents ?? 0;
  if (placement?.paid_at) receivedCents += placementCents;
  else if (placement) outstandingCents += placementCents;
  return {
    keptCents, receivedCents, outstandingCents, refundCents,
    committedCents: placement ? MAX_TOTAL_CENTS : keptCents + pendingCents,
  };
}

async function agreementOffers(env: Env, agreementId: string): Promise<OfferRow[]> {
  const { results } = await env.DB.prepare(`${offerSelection} WHERE interview_offers.agreement_id = ?`).bind(agreementId).all<OfferRow>();
  return results;
}

async function placementFor(env: Env, agreementId: string): Promise<PlacementRow | null> {
  return env.DB.prepare('SELECT * FROM placements WHERE agreement_id = ?').bind(agreementId).first<PlacementRow>();
}

function startAllowedAt(agreement: Agreement): string {
  const planned = interviewDate(`${agreement.start_date}T00:00`);
  const accepted = agreement.consented_at || planned;
  const coolingOff = agreement.start_during_cooling_off ? accepted : addTime(accepted, 14 * DAY);
  return planned > coolingOff ? planned : coolingOff;
}

async function createOffer(env: Env, app: Applicant, agreement: Agreement, form: FormData): Promise<string> {
  const base = publicSiteUrl(env);
  if (!base || !mailConfigured(env)) throw new WorkflowError('Stel eerst SITE_URL en de maildienst in.');
  if (nowIso() < startAllowedAt(agreement)) throw new WorkflowError('De zoekopdracht mag nog niet starten. Controleer de zoekperiode en de bedenktijd.');
  const id = mutationId(form);
  const company = field(form, 'company', 160);
  const key = companyKey(company);
  const title = field(form, 'title', 200);
  const teaser = field(form, 'teaser', 800);
  const location = field(form, 'location', 160);
  const scheduledAt = interviewDate(field(form, 'scheduledAt', 16));
  const respondBefore = interviewDate(field(form, 'respondBefore', 16));
  const meetingUrl = urlField(form, 'meetingUrl');
  const paymentUrl = urlField(form, 'paymentUrl');
  const revealDetails = field(form, 'revealDetails', 6000, true);
  const now = nowIso();
  if (respondBefore <= now) throw new WorkflowError('Kies een reactietermijn in de toekomst.');
  if (respondBefore > scheduledAt) throw new WorkflowError('De reactietermijn moet vóór het gesprek liggen.');

  const existing = await env.DB.prepare('SELECT id FROM interview_offers WHERE id = ?').bind(id).first();
  if (existing) return 'Het gespreksaanbod was al verstuurd.';
  const offers = await agreementOffers(env, agreement.id);
  const sameCompany = offers.find(offer => companyKey(offer.company) === key && ['open', 'awaiting-payment', 'confirmed'].includes(offerState(offer, now)));
  if (sameCompany) throw new WorkflowError('Voor dit bedrijf loopt al een aanbod of gesprek. Plan bij een vervolggesprek een gesprek bij die plek.');
  const price = Math.min(INTERVIEW_PRICE_CENTS, Math.max(0, MAX_TOTAL_CENTS - money(offers, await placementFor(env, agreement.id), now).committedCents));

  const token = createToken();
  const hash = await hashToken(token);
  const url = new URL(`/aanbod/${token}`, base).href;
  const expires = addTime(scheduledAt, 30 * DAY);
  const created = { sql: 'EXISTS (SELECT 1 FROM interview_offers WHERE id = ? AND token_hash = ?)', values: [id, hash] };
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO opportunities (id, agreement_id, team, title, source, created_at, company, company_key)
      VALUES (?, ?, ?, ?, 'internscout', ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, agreement.id, company, title, now, company, key),
    env.DB.prepare(`INSERT INTO interview_offers (id, agreement_id, opportunity_id, teaser, location, scheduled_at, meeting_url, reveal_details,
      payment_url, price_cents, token_hash, token_expires_at, respond_before, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(id, agreement.id, id, teaser, location, scheduledAt, meetingUrl, revealDetails, paymentUrl, price, hash, expires, respondBefore, now),
    env.DB.prepare(`UPDATE outreach SET status = 'interview', updated_at = ? WHERE agreement_id = ? AND company_key = ?`).bind(now, agreement.id, key),
    queueMail(env, `interview-offer-${id}`, agreement.id, app.email, 'We hebben een sollicitatiegesprek voor je',
      `Hoi ${firstName(app.name)},\n\nGoed nieuws: een bedrijf wil een sollicitatiegesprek met je.\n\nOpdracht: ${teaser}\nPlaats: ${location}\nDatum en tijd: ${formatMoment(scheduledAt)}\n\n${price
        ? `Wil je dit gesprek? Dan betaal je ${euro(price)}. Daarna krijg je de naam van het bedrijf en alle gegevens.`
        : 'Dit gesprek kost je niets. Laat weten of je het wilt, dan krijg je de naam van het bedrijf en alle gegevens.'}\n\nLaat het ons weten vóór ${formatMoment(respondBefore)}:\n${url}\n\n${signature()}`,
      created),
  ]);
  if (!await env.DB.prepare('SELECT id FROM interview_offers WHERE id = ?').bind(id).first()) {
    throw new WorkflowError('Voor deze plek loopt al een aanbod.');
  }
  await deliverMail(env, [`interview-offer-${id}`]);
  return `Het gespreksaanbod is verstuurd${await mailSent(env, `interview-offer-${id}`) ? '' : ' zodra de maildienst het bevestigt'}. Prijs voor de student: ${euro(price)}.`;
}

function revealMail(offer: { company: string; title: string; scheduled_at: string; location: string; meeting_url: string | null; reveal_details: string }, name: string, guide: string): string {
  return `Hoi ${firstName(name)},\n\nJe sollicitatiegesprek staat vast.\n\nBedrijf: ${offer.company}\nFunctie of opdracht: ${offer.title}\nDatum en tijd: ${formatMoment(offer.scheduled_at)}\nPlaats: ${offer.location}${offer.meeting_url ? `\nLink: ${offer.meeting_url}` : ''}${offer.reveal_details ? `\n\n${offer.reveal_details}` : ''}\n\nHet bedrijf kent je van je sollicitatie. Neem tot het gesprek geen eigen contact op met het bedrijf; dat loopt via ons.\n\nZo bereid je je voor:\n${guide}\n\nSucces!\n${signature()}`;
}

async function confirmOffer(env: Env, offer: StudentOffer, interviewId: string, paid: boolean): Promise<void> {
  const now = nowIso();
  const base = publicSiteUrl(env);
  const guide = base ? new URL('/je-sollicitatiegesprek', base).href : '/je-sollicitatiegesprek';
  const confirmed = { sql: 'EXISTS (SELECT 1 FROM interview_offers WHERE id = ? AND interview_id = ?)', values: [offer.id, interviewId] };
  await env.DB.batch([
    env.DB.prepare(`UPDATE interview_offers SET paid_at = ?, interview_id = ? WHERE id = ? AND accepted_at IS NOT NULL
      AND interview_id IS NULL AND withdrawn_at IS NULL AND declined_at IS NULL`).bind(paid ? now : null, interviewId, offer.id),
    env.DB.prepare(`INSERT INTO interviews (id, opportunity_id, scheduled_at, updated_at, location, meeting_url, details)
      SELECT ?, opportunity_id, scheduled_at, ?, location, meeting_url, reveal_details FROM interview_offers WHERE id = ? AND interview_id = ?
      ON CONFLICT(id) DO NOTHING`).bind(interviewId, now, offer.id, interviewId),
    queueMail(env, `reveal-${offer.id}`, offer.agreement_id, offer.email, `Je sollicitatiegesprek bij ${offer.company}`, revealMail(offer, offer.name, guide), confirmed),
  ]);
  await deliverMail(env, [`reveal-${offer.id}`]);
}

async function studentOffer(env: Env, where: string, value: string): Promise<StudentOffer | null> {
  return env.DB.prepare(`SELECT item.*, applications.name, applications.email, interviews.status AS interview_status FROM (${offerSelection}) AS item
    JOIN agreements ON agreements.id = item.agreement_id JOIN applications ON applications.id = agreements.application_id
    LEFT JOIN interviews ON interviews.id = item.interview_id
    WHERE ${where}`).bind(value).first<StudentOffer>();
}

async function handleOffer(request: Request, env: Env, token: string): Promise<Response> {
  const hash = await hashToken(token);
  const csrf = await hashToken(`offer:${token}`);
  const load = () => studentOffer(env, 'item.token_hash = ?', hash)
    .then(offer => offer && offer.token_expires_at > nowIso() ? offer : null);
  let offer = await load();
  if (!offer) return unavailable(env);
  let error: string | undefined;
  let notice: string | undefined;
  if (request.method === 'POST') {
    try {
      const form = await formData(request, env, csrf);
      const intent = choice(form, 'intent', ['accept', 'decline'] as const, 'Kies of je het gesprek wilt.');
      const now = nowIso();
      const state = offerState(offer, now);
      if (state === 'expired') throw new WorkflowError('De reactietermijn is verlopen. Neem contact op met InternScout.');
      if (state !== 'open') {
        notice = 'Je antwoord was al opgeslagen.';
      } else if (intent === 'decline') {
        await env.DB.batch([
          env.DB.prepare(`UPDATE interview_offers SET declined_at = ? WHERE id = ? AND accepted_at IS NULL AND declined_at IS NULL
            AND withdrawn_at IS NULL AND respond_before > ?`).bind(now, offer.id, now),
          ...adminMail(env, `declined-${offer.id}`, offer.agreement_id, `Afgeslagen: ${offer.name} · ${offer.company}`,
            `${offer.name} wil het gesprek bij ${offer.company} (${formatMoment(offer.scheduled_at)}) niet. Zeg het gesprek af bij het bedrijf.`,
            { sql: 'EXISTS (SELECT 1 FROM interview_offers WHERE id = ? AND declined_at = ?)', values: [offer.id, now] }),
        ]);
        await deliverMail(env, [`admin-declined-${offer.id}`]);
        notice = 'Je antwoord is opgeslagen. We zoeken verder voor je.';
      } else {
        const reference = paymentReference(offer.id);
        await env.DB.batch([
          env.DB.prepare(`UPDATE interview_offers SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND declined_at IS NULL
            AND withdrawn_at IS NULL AND respond_before > ?`).bind(now, offer.id, now),
          ...adminMail(env, `accepted-${offer.id}`, offer.agreement_id, `${offer.price_cents ? 'Wacht op betaling' : 'Bevestigd'}: ${offer.name} · ${offer.company}`,
            `${offer.name} wil het gesprek bij ${offer.company} op ${formatMoment(offer.scheduled_at)}.${offer.price_cents
              ? ` Bedrag: ${euro(offer.price_cents)}, kenmerk ${reference}. Markeer de betaling in het beheer; dan krijgt de student de gegevens.`
              : ' Het gesprek is gratis; de student heeft de gegevens gekregen.'}`,
            { sql: 'EXISTS (SELECT 1 FROM interview_offers WHERE id = ? AND accepted_at = ?)', values: [offer.id, now] }),
        ]);
        const accepted = await load();
        if (accepted && !accepted.price_cents && accepted.accepted_at === now) await confirmOffer(env, accepted, crypto.randomUUID(), false);
        await deliverMail(env, [`admin-accepted-${offer.id}`]);
        notice = offer.price_cents ? 'Top. Rond de betaling af, dan sturen we je de gegevens van het bedrijf.' : 'Top. Je hebt de gegevens van het gesprek per mail gekregen.';
      }
      offer = await load() ?? offer;
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  const state = offerState(offer);
  const reference = paymentReference(offer.id);
  return privatePage(env, 'Je sollicitatiegesprek', offerPage({
    action: `/aanbod/${token}`, csrf, state, notice, error,
    teaser: offer.teaser, location: offer.location, scheduledAt: offer.scheduled_at, respondBefore: offer.respond_before,
    priceCents: offer.price_cents,
    payment: state === 'awaiting-payment' ? {
      reference, url: offer.payment_url ?? undefined,
      instructions: paymentInstructions(env, offer.price_cents, reference, null),
    } : undefined,
    revealed: state === 'confirmed' ? {
      company: offer.company, title: offer.title, meetingUrl: offer.meeting_url ?? undefined, details: offer.reveal_details,
      interviewStatus: offer.interview_status ?? 'scheduled',
    } : undefined,
  }), error ? 400 : 200);
}

/* Survey after the interview */

const surveyOutcomes = ['held', 'rescheduled', 'cancelled-company', 'cancelled-student'] as const;
const interests = ['yes', 'maybe', 'no'] as const;

async function interviewByToken(env: Env, hash: string): Promise<InterviewRow | null> {
  return env.DB.prepare(`${interviewSelection} WHERE interviews.token_hash = ? AND interviews.token_expires_at > ?`)
    .bind(hash, nowIso()).first<InterviewRow>();
}

function surveyAnswers(row: InterviewRow): SurveyAnswers | undefined {
  return row.feedback_at && row.outcome ? {
    outcome: row.outcome, rating: row.rating ?? undefined, interest: row.interest ?? undefined,
    questions: row.feedback_questions ?? undefined, notes: row.feedback_notes ?? undefined, submittedAt: row.feedback_at,
  } : undefined;
}

async function handleSurvey(request: Request, env: Env, token: string): Promise<Response> {
  const hash = await hashToken(token);
  const csrf = await hashToken(`survey:${token}`);
  let interview = await interviewByToken(env, hash);
  if (!interview) return unavailable(env);
  let error: string | undefined;
  let notice: string | undefined;
  if (request.method === 'POST') {
    try {
      const form = await formData(request, env, csrf);
      const outcome = choice(form, 'outcome', surveyOutcomes, 'Kies of het gesprek is doorgegaan.');
      const ratingValue = field(form, 'rating', 1, true);
      const rating = ratingValue ? Number(ratingValue) : null;
      if (rating !== null && !(rating >= 1 && rating <= 5)) throw new WorkflowError('Kies een cijfer van 1 tot 5.');
      const interestValue = field(form, 'interest', 5, true);
      if (interestValue && !interests.includes(interestValue as typeof interests[number])) throw new WorkflowError('Kies of je hier stage wilt lopen.');
      const questions = field(form, 'questions', 4000, true);
      const notes = field(form, 'notes', 2000, true);
      const now = nowIso();
      const status: InterviewStatus = outcome === 'held' ? 'held' : outcome === 'rescheduled' ? 'rescheduled' : 'cancelled';
      const saved = { sql: 'EXISTS (SELECT 1 FROM interview_feedback WHERE interview_id = ? AND submitted_at = ?)', values: [interview.id, now] };
      const labels: Record<typeof surveyOutcomes[number], string> = {
        held: 'gevoerd', rescheduled: 'verplaatst', 'cancelled-company': 'afgezegd door het bedrijf', 'cancelled-student': 'afgezegd door de student',
      };
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO interview_feedback (interview_id, submitted_at, outcome, rating, interest, questions, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(interview_id) DO NOTHING`)
          .bind(interview.id, now, outcome, rating, interestValue || null, questions || null, notes || null),
        env.DB.prepare(`UPDATE interviews SET status = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'
          AND EXISTS (SELECT 1 FROM interview_feedback WHERE interview_id = ? AND submitted_at = ?)`).bind(status, now, interview.id, interview.id, now),
        ...adminMail(env, `survey-${interview.id}`, interview.agreement_id, `Vragenlijst: ${interview.name} · ${interview.company}`,
          `${interview.name} over het gesprek bij ${interview.company}: ${labels[outcome]}.${rating ? ` Cijfer: ${rating} van 5.` : ''}${interestValue ? ` Wil hier stage lopen: ${{ yes: 'ja', maybe: 'twijfelt', no: 'nee' }[interestValue as typeof interests[number]]}.` : ''}${questions ? `\n\nVragen in het gesprek:\n${questions}` : ''}${notes ? `\n\nOpmerkingen:\n${notes}` : ''}`,
          saved),
      ]);
      await deliverMail(env, [`admin-survey-${interview.id}`]);
      notice = 'Bedankt. Je antwoorden zijn opgeslagen.';
      interview = await interviewByToken(env, hash) ?? interview;
    } catch (caught) {
      if (!(caught instanceof WorkflowError)) throw caught;
      error = caught.message;
    }
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  return privatePage(env, 'Hoe ging je gesprek?', surveyPage({
    action: `/gesprek/${token}`, csrf, company: interview.company, title: interview.title, scheduledAt: interview.scheduled_at,
    answers: surveyAnswers(interview), notice, error,
  }), error ? 400 : 200);
}

/* Admin */

async function applicant(env: Env, id: string): Promise<Applicant | null> {
  if (!uuidPattern.test(id)) return null;
  return env.DB.prepare('SELECT * FROM applications WHERE id = ? AND stored_at IS NOT NULL').bind(id).first<Applicant>();
}

async function currentAgreement(env: Env, appId: string): Promise<Agreement | null> {
  return env.DB.prepare(`${agreementsWithMail} WHERE agreements.application_id = ? AND agreements.superseded_at IS NULL`).bind(appId).first<Agreement>();
}

async function adminOffer(env: Env, agreementId: string, form: FormData): Promise<StudentOffer> {
  const id = field(form, 'offerId', 36);
  const offer = await studentOffer(env, 'item.id = ?', id);
  if (!offer || offer.agreement_id !== agreementId) throw new WorkflowError('Dit aanbod hoort niet bij deze student.');
  return offer;
}

async function recordCall(env: Env, app: Applicant, form: FormData): Promise<string> {
  const outcome = choice(form, 'outcome', ['serious', 'not-suitable', 'no-answer'] as const, 'Kies de uitkomst van het belgesprek.');
  const note = field(form, 'note', 4000, true);
  await env.DB.prepare('UPDATE applications SET call_outcome = ?, call_note = ?, called_at = ? WHERE id = ?')
    .bind(outcome, note || null, nowIso(), app.id).run();
  return 'Het belgesprek is opgeslagen.';
}

async function addOutreach(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const id = mutationId(form);
  const sentOn = dateField(form, 'sentOn');
  const lines = field(form, 'companies', 20_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > 200) throw new WorkflowError('Voeg maximaal 200 bedrijven tegelijk toe.');
  const now = nowIso();
  const rows = lines.map((line, index) => {
    const [company, contact] = line.split('|').map(part => part.trim());
    if (!company || company.length > 160 || (contact?.length ?? 0) > 254) throw new WorkflowError(`Controleer regel ${index + 1}.`);
    return env.DB.prepare(`INSERT INTO outreach (id, agreement_id, company, company_key, contact, sent_on, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(`${id}-${index}`, agreement.id, company, companyKey(company), contact || null, sentOn, now, now);
  });
  const results = await env.DB.batch(rows);
  const added = results.reduce((sum, result) => sum + result.meta.changes, 0);
  const skipped = lines.length - added;
  return `${added} ${added === 1 ? 'bedrijf' : 'bedrijven'} toegevoegd.${skipped ? ` ${skipped} stond${skipped === 1 ? '' : 'en'} er al in.` : ''}`;
}

async function updateOutreach(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const id = field(form, 'outreachId', 80);
  const status = choice(form, 'status', ['sent', 'reminded', 'no-response', 'declined', 'interview'] as const, 'Kies een geldige status.');
  const result = await env.DB.prepare('UPDATE outreach SET status = ?, updated_at = ? WHERE id = ? AND agreement_id = ?')
    .bind(status, nowIso(), id, agreement.id).run();
  if (result.meta.changes !== 1) throw new WorkflowError('Dit bedrijf hoort niet bij deze student.');
  return 'De status is bijgewerkt.';
}

async function markOfferPaid(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const offer = await adminOffer(env, agreement.id, form);
  const state = offerState(offer);
  if (state === 'confirmed') return 'De betaling was al verwerkt.';
  if (state !== 'awaiting-payment') throw new WorkflowError('Dit aanbod wacht niet op betaling.');
  await confirmOffer(env, offer, mutationId(form), true);
  return await mailSent(env, `reveal-${offer.id}`)
    ? 'De betaling is verwerkt en de student heeft de gegevens gekregen.'
    : 'De betaling is verwerkt. De mail met gegevens volgt zodra de maildienst het bevestigt.';
}

async function withdrawOffer(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const offer = await adminOffer(env, agreement.id, form);
  const state = offerState(offer);
  if (state === 'withdrawn') return 'Het aanbod was al ingetrokken.';
  if (!['open', 'awaiting-payment', 'expired'].includes(state)) throw new WorkflowError('Dit aanbod kan niet meer worden ingetrokken.');
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare('UPDATE interview_offers SET withdrawn_at = ? WHERE id = ? AND interview_id IS NULL AND withdrawn_at IS NULL').bind(now, offer.id),
    ...(state === 'awaiting-payment' ? [queueMail(env, `withdrawn-${offer.id}`, agreement.id, offer.email, 'Je gesprek gaat niet door',
      `Hoi ${firstName(offer.name)},\n\nHet gesprek van ${formatMoment(offer.scheduled_at)} gaat helaas niet door. Je hoeft niets te betalen. Heb je al betaald, dan krijg je het bedrag terug.\n\nWe zoeken verder voor je.\n\n${signature()}`,
      { sql: 'EXISTS (SELECT 1 FROM interview_offers WHERE id = ? AND withdrawn_at = ?)', values: [offer.id, now] })] : []),
  ]);
  await deliverMail(env, [`withdrawn-${offer.id}`]);
  return 'Het aanbod is ingetrokken.';
}

async function companyCancelled(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const offer = await adminOffer(env, agreement.id, form);
  if (offerState(offer) !== 'confirmed' || !offer.interview_id) throw new WorkflowError('Dit gesprek staat niet gepland.');
  const now = nowIso();
  const refund = Boolean(offer.paid_at && offer.price_cents);
  await env.DB.batch([
    env.DB.prepare(`UPDATE interviews SET status = 'cancelled', updated_at = ? WHERE id = ?`).bind(now, offer.interview_id),
    ...(refund ? [env.DB.prepare('UPDATE interview_offers SET refund_due_at = ? WHERE id = ? AND refund_due_at IS NULL').bind(now, offer.id)] : []),
    queueMail(env, `cancelled-${offer.id}`, agreement.id, offer.email, `Je gesprek bij ${offer.company} gaat niet door`,
      `Hoi ${firstName(offer.name)},\n\n${offer.company} heeft het gesprek van ${formatMoment(offer.scheduled_at)} afgezegd. ${refund ? `Je krijgt je ${euro(offer.price_cents)} terug. ` : ''}We zoeken verder voor je.\n\n${signature()}`),
  ]);
  await deliverMail(env, [`cancelled-${offer.id}`]);
  return refund ? 'Het gesprek is afgezegd. Betaal de student terug en markeer dat daarna.' : 'Het gesprek is afgezegd.';
}

async function markRefunded(env: Env, agreement: Agreement, form: FormData): Promise<string> {
  const offer = await adminOffer(env, agreement.id, form);
  const result = await env.DB.prepare('UPDATE interview_offers SET refunded_at = ? WHERE id = ? AND refund_due_at IS NOT NULL AND refunded_at IS NULL')
    .bind(nowIso(), offer.id).run();
  return result.meta.changes ? 'De terugbetaling is vastgelegd.' : 'Er stond geen terugbetaling open.';
}

async function opportunityFor(env: Env, agreement: Agreement, form: FormData): Promise<{ id: string; company: string; title: string }> {
  const placeId = field(form, 'placeId', 36);
  const place = await env.DB.prepare(`SELECT opportunities.id, COALESCE(opportunities.company, opportunities.team) AS company, opportunities.title
    FROM opportunities JOIN interview_offers ON interview_offers.opportunity_id = opportunities.id
    WHERE opportunities.id = ? AND opportunities.agreement_id = ? AND interview_offers.interview_id IS NOT NULL`)
    .bind(placeId, agreement.id).first<{ id: string; company: string; title: string }>();
  if (!place) throw new WorkflowError('Kies een bedrijf waar de student al een bevestigd gesprek had.');
  return place;
}

async function followupInterview(env: Env, app: Applicant, agreement: Agreement, form: FormData): Promise<string> {
  const place = await opportunityFor(env, agreement, form);
  const id = mutationId(form);
  const scheduledAt = interviewDate(field(form, 'scheduledAt', 16));
  const location = field(form, 'location', 160);
  const meetingUrl = urlField(form, 'meetingUrl');
  const details = field(form, 'details', 6000, true);
  const now = nowIso();
  const created = { sql: 'EXISTS (SELECT 1 FROM interviews WHERE id = ? AND updated_at = ?)', values: [id, now] };
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO interviews (id, opportunity_id, scheduled_at, updated_at, location, meeting_url, details)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, place.id, scheduledAt, now, location, meetingUrl, details || null),
    queueMail(env, `followup-interview-${id}`, agreement.id, app.email, `Je vervolggesprek bij ${place.company}`,
      `Hoi ${firstName(app.name)},\n\n${place.company} wil je nog een keer spreken. Dit vervolggesprek is gratis.\n\nDatum en tijd: ${formatMoment(scheduledAt)}\nPlaats: ${location}${meetingUrl ? `\nLink: ${meetingUrl}` : ''}${details ? `\n\n${details}` : ''}\n\nSucces!\n${signature()}`,
      created),
  ]);
  await deliverMail(env, [`followup-interview-${id}`]);
  return 'Het vervolggesprek is gepland en de student is gemaild.';
}

async function updateInterview(env: Env, app: Applicant, agreement: Agreement, form: FormData): Promise<string> {
  const id = field(form, 'interviewId', 36);
  const status = choice(form, 'status', ['scheduled', 'held', 'cancelled'] as const, 'Kies een geldige status.');
  const newTime = field(form, 'scheduledAt', 16, true);
  const interview = await env.DB.prepare(`${interviewSelection} WHERE interviews.id = ? AND opportunities.agreement_id = ?`)
    .bind(id, agreement.id).first<InterviewRow>();
  if (!interview) throw new WorkflowError('Dit gesprek hoort niet bij deze student.');
  const scheduledAt = newTime ? interviewDate(newTime) : interview.scheduled_at;
  const moved = scheduledAt !== interview.scheduled_at;
  if (moved && status !== 'scheduled') throw new WorkflowError('Kies ‘Gepland’ als je een nieuwe tijd invult.');
  if (status === 'held' && scheduledAt > nowIso()) throw new WorkflowError('Dit gesprek ligt nog in de toekomst.');
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(`UPDATE interviews SET status = ?, scheduled_at = ?, updated_at = ?,
      prompted_at = CASE WHEN ? THEN NULL ELSE prompted_at END, token_hash = CASE WHEN ? THEN NULL ELSE token_hash END,
      token_expires_at = CASE WHEN ? THEN NULL ELSE token_expires_at END WHERE id = ?`)
      .bind(status, scheduledAt, now, Number(moved), Number(moved), Number(moved), id),
    ...(moved ? [queueMail(env, `moved-${id}-${scheduledAt}`, agreement.id, app.email, `Nieuwe tijd voor je gesprek bij ${interview.company}`,
      `Hoi ${firstName(app.name)},\n\nJe gesprek bij ${interview.company} is verplaatst naar ${formatMoment(scheduledAt)}.${interview.location ? `\nPlaats: ${interview.location}` : ''}${interview.meeting_url ? `\nLink: ${interview.meeting_url}` : ''}\n\n${signature()}`)] : []),
  ]);
  if (moved) await deliverMail(env, [`moved-${id}-${scheduledAt}`]);
  return moved ? 'Het gesprek is verplaatst en de student is gemaild.' : 'Het gesprek is bijgewerkt.';
}

async function confirmPlacement(env: Env, app: Applicant, agreement: Agreement, form: FormData): Promise<string> {
  const place = await opportunityFor(env, agreement, form);
  if (!form.has('schoolApproved')) throw new WorkflowError('Bevestig dat de student de plek heeft aangenomen en dat een eventuele goedkeuring van de opleiding rond is.');
  const existing = await placementFor(env, agreement.id);
  if (existing) return existing.opportunity_id === place.id ? 'De plaatsing was al bevestigd.' : 'Er is al een andere plaatsing bevestigd. Trek die eerst in.';
  const offers = await agreementOffers(env, agreement.id);
  const amount = Math.max(0, MAX_TOTAL_CENTS - money(offers).keptCents);
  const now = nowIso();
  const reference = paymentReference(agreement.id);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO placements (agreement_id, opportunity_id, approved_at, amount_cents) VALUES (?, ?, ?, ?)
      ON CONFLICT(agreement_id) DO NOTHING`).bind(agreement.id, place.id, now, amount),
    queueMail(env, `placement-${agreement.id}-${place.id}`, agreement.id, app.email, 'Gefeliciteerd met je stage',
      `Hoi ${firstName(app.name)},\n\nGefeliciteerd met je stage bij ${place.company}!\n\n${amount
        ? `Zoals afgesproken betaal je voor een stage via InternScout in totaal ${euro(MAX_TOTAL_CENTS)}. Je betaalde al ${euro(MAX_TOTAL_CENTS - amount)} voor gesprekken, dus je betaalt nog ${euro(amount)}.\n\n${paymentInstructions(env, amount, reference)}`
        : `Je hebt het maximum van ${euro(MAX_TOTAL_CENTS)} al betaald. Je hoeft niets meer te betalen.`}\n\nVeel succes en plezier tijdens je stage.\n\n${signature()}`,
      { sql: 'EXISTS (SELECT 1 FROM placements WHERE agreement_id = ? AND opportunity_id = ? AND approved_at = ?)', values: [agreement.id, place.id, now] }),
  ]);
  await deliverMail(env, [`placement-${agreement.id}-${place.id}`]);
  return `De plaatsing is bevestigd. De student betaalt nog ${euro(amount)}${amount ? ` (kenmerk ${reference})` : ''}.`;
}

async function placementPaid(env: Env, agreement: Agreement): Promise<string> {
  const result = await env.DB.prepare('UPDATE placements SET paid_at = ? WHERE agreement_id = ? AND paid_at IS NULL').bind(nowIso(), agreement.id).run();
  return result.meta.changes ? 'De betaling van de plaatsing is vastgelegd.' : 'Er stond geen betaling voor een plaatsing open.';
}

async function revokePlacement(env: Env, agreement: Agreement): Promise<string> {
  const result = await env.DB.prepare('DELETE FROM placements WHERE agreement_id = ? AND paid_at IS NULL').bind(agreement.id).run();
  return result.meta.changes ? 'De plaatsing is ingetrokken.' : 'Een betaalde plaatsing kun je niet intrekken.';
}

async function adminMutation(env: Env, form: FormData, appId: string): Promise<string> {
  const app = await applicant(env, appId);
  if (!app) throw new WorkflowError('Deze aanmelding is niet beschikbaar.');
  const intent = form.get('intent');
  if (intent === 'call') return recordCall(env, app, form);
  if (intent === 'agreement') return offerAgreement(env, app, form);
  const agreement = await currentAgreement(env, app.id);
  if (!agreement?.consented_at) throw new WorkflowError('De student heeft het voorstel nog niet geaccepteerd.');
  switch (intent) {
    case 'outreach-add': return addOutreach(env, agreement, form);
    case 'outreach-status': return updateOutreach(env, agreement, form);
    case 'offer': return createOffer(env, app, agreement, form);
    case 'offer-paid': return markOfferPaid(env, agreement, form);
    case 'offer-withdraw': return withdrawOffer(env, agreement, form);
    case 'offer-cancelled': return companyCancelled(env, agreement, form);
    case 'offer-refunded': return markRefunded(env, agreement, form);
    case 'interview-followup': return followupInterview(env, app, agreement, form);
    case 'interview-update': return updateInterview(env, app, agreement, form);
    case 'placement': return confirmPlacement(env, app, agreement, form);
    case 'placement-paid': return placementPaid(env, agreement);
    case 'placement-revoke': return revokePlacement(env, agreement);
    default: throw new WorkflowError('Kies een geldige beheeractie.');
  }
}

function agreementStatus(agreement: Agreement | undefined, now: string): AdminStudent['agreement'] {
  if (!agreement) return { status: 'none' };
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
  };
}

function profileDraft(app: Applicant): string {
  return [
    `${optionLabel('placement_type', app.placement_type)}: ${app.subject}`,
    `Vanaf ${app.start_period}, ${app.duration}.`,
    `Rond ${app.region}, maximaal ${app.max_travel_minutes} minuten reizen (${optionLabel('transport', app.transport).toLowerCase()}).`,
    app.motivation,
  ].filter(Boolean).join('\n');
}

async function getAdminData(env: Env): Promise<{ students: AdminStudent[]; stats: PilotStats }> {
  const [applications, agreements, outreach, offers, interviews, placements] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM applications WHERE stored_at IS NOT NULL ORDER BY created_at DESC'),
    env.DB.prepare(`${agreementsWithMail} WHERE agreements.superseded_at IS NULL`),
    env.DB.prepare('SELECT * FROM outreach ORDER BY sent_on DESC, company'),
    env.DB.prepare(`${offerSelection} ORDER BY interview_offers.scheduled_at DESC`),
    env.DB.prepare(`${interviewSelection} ORDER BY interviews.scheduled_at DESC`),
    env.DB.prepare('SELECT * FROM placements'),
  ]);
  const now = nowIso();
  const group = <T, K>(rows: T[], key: (row: T) => K) => {
    const map = new Map<K, T[]>();
    for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), row]);
    return map;
  };
  const agreementsByApp = new Map((agreements.results as unknown as Agreement[]).map(row => [row.application_id, row]));
  const outreachByAgreement = group(outreach.results as unknown as OutreachRow[], row => row.agreement_id);
  const offersByAgreement = group(offers.results as unknown as OfferRow[], row => row.agreement_id);
  const interviewsByPlace = group(interviews.results as unknown as InterviewRow[], row => row.opportunity_id);
  const placementByAgreement = new Map((placements.results as unknown as PlacementRow[]).map(row => [row.agreement_id, row]));

  const toInterview = (row: InterviewRow): AdminInterview => ({
    id: row.id, scheduledAt: row.scheduled_at, status: row.status, location: row.location ?? undefined,
    meetingUrl: row.meeting_url ?? undefined, surveySentAt: row.prompted_at ?? undefined, answers: surveyAnswers(row),
  });

  const students = (applications.results as unknown as Applicant[]).map((app): AdminStudent => {
    const agreement = agreementsByApp.get(app.id);
    const agreementOffers = agreement ? offersByAgreement.get(agreement.id) ?? [] : [];
    const placement = agreement ? placementByAgreement.get(agreement.id) : undefined;
    const balance = money(agreementOffers, placement, now);
    const adminOffers = agreementOffers.map((offer): AdminOffer => ({
      id: offer.id, placeId: offer.opportunity_id, company: offer.company, title: offer.title, teaser: offer.teaser,
      location: offer.location, scheduledAt: offer.scheduled_at, respondBefore: offer.respond_before, priceCents: offer.price_cents,
      state: offerState(offer, now), reference: paymentReference(offer.id), paidAt: offer.paid_at ?? undefined,
      placed: placement?.opportunity_id === offer.opportunity_id,
      interviews: (interviewsByPlace.get(offer.opportunity_id) ?? []).map(toInterview).reverse(),
    }));
    return {
      id: app.id, name: app.name, email: app.email, phone: app.phone ?? undefined, details: appFields(app),
      cvInMailbox: app.cv_key.startsWith(EMAILED_CV_PREFIX), createdAt: app.created_at,
      education: [app.study_program, app.education_level].filter(Boolean).join(' · '),
      call: { outcome: app.call_outcome ?? undefined, note: app.call_note ?? undefined, at: app.called_at ?? undefined },
      profileDraft: profileDraft(app),
      agreement: agreementStatus(agreement, now),
      outreach: (agreement ? outreachByAgreement.get(agreement.id) ?? [] : []).map((row): AdminOutreach => ({
        id: row.id, company: row.company, contact: row.contact ?? undefined, sentOn: row.sent_on, status: row.status,
      })),
      offers: adminOffers,
      placement: placement ? {
        placeId: placement.opportunity_id, amountCents: placement.amount_cents ?? 0, paidAt: placement.paid_at ?? undefined,
        company: adminOffers.find(offer => offer.placeId === placement.opportunity_id)?.company ?? '',
      } : undefined,
      receivedCents: balance.receivedCents, outstandingCents: balance.outstandingCents, refundCents: balance.refundCents,
    };
  });

  const allOutreach = outreach.results as unknown as OutreachRow[];
  const allOffers = offers.results as unknown as OfferRow[];
  const allInterviews = interviews.results as unknown as InterviewRow[];
  const stats: PilotStats = {
    applications: students.length,
    called: students.filter(student => student.call.outcome && student.call.outcome !== 'no-answer').length,
    serious: students.filter(student => student.call.outcome === 'serious').length,
    accepted: students.filter(student => student.agreement.status === 'accepted').length,
    companies: allOutreach.length,
    replies: allOutreach.filter(row => row.status === 'interview' || row.status === 'declined').length,
    offers: allOffers.length,
    confirmed: allOffers.filter(offer => offer.interview_id).length,
    held: allInterviews.filter(row => row.status === 'held').length,
    placements: placementByAgreement.size,
    receivedCents: students.reduce((sum, student) => sum + student.receivedCents, 0),
    outstandingCents: students.reduce((sum, student) => sum + student.outstandingCents, 0),
    refundCents: students.reduce((sum, student) => sum + student.refundCents, 0),
  };
  return { students, stats };
}

async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
  const identity = await adminIdentity(request, env);
  if (!identity) return privatePage(env, 'Beheer', '<section class="container content-page page-intro"><h1>Toegang geweigerd</h1><p>Open deze pagina met een bevoegd InternScout-account.</p></section>', 403);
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
  const { students, stats } = await getAdminData(env);
  const now = nowIso();
  return privatePage(env, 'Beheer', adminPage({
    students, stats, csrf, applicationId, notice, error,
    paidEnabled: Boolean(agreementConfiguration(env)),
    defaults: { respondBefore: localInputValue(addTime(now, 2 * DAY)), today: amsterdamDay.format(new Date(now)) },
  }), error ? 400 : 200);
}

async function receiptResponse(env: Env, appId: string): Promise<Response> {
  const agreement = await currentAgreement(env, appId);
  if (!agreement?.consented_at) return privatePage(env, 'Akkoord niet gevonden', '<section class="container content-page page-intro"><h1>Akkoord niet gevonden</h1><a href="/beheer">Terug naar beheer</a></section>', 404);
  const snapshot = JSON.parse(agreement.snapshot) as Snapshot;
  return new Response(receipt(snapshot, agreement, agreement.consented_at, Boolean(agreement.start_during_cooling_off)), { headers: {
    'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="internscout-afspraken.txt"',
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  } });
}

export async function handleWorkflow(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path === '/beheer' || path.startsWith('/beheer/')) return handleAdmin(request, env, path);
  const privateLink = /^\/(opdracht|aanbod|gesprek)\/([A-Za-z0-9_-]{43})$/.exec(path);
  if (!privateLink) return null;
  if (privateLink[1] === 'opdracht') return handleAgreement(request, env, privateLink[2]);
  if (privateLink[1] === 'aanbod') return handleOffer(request, env, privateLink[2]);
  return handleSurvey(request, env, privateLink[2]);
}

/* Cron */

async function queueSurveys(env: Env, base: URL): Promise<void> {
  const now = nowIso();
  const { results } = await env.DB.prepare(`${interviewSelection} WHERE interviews.status = 'scheduled'
    AND interviews.scheduled_at <= ? AND interviews.prompted_at IS NULL AND agreements.consented_at IS NOT NULL
    ORDER BY interviews.scheduled_at LIMIT 8`).bind(addTime(now, -HOUR)).all<InterviewRow>();
  for (const interview of results) {
    const token = createToken();
    const hash = await hashToken(token);
    const url = new URL(`/gesprek/${token}`, base).href;
    await env.DB.batch([
      env.DB.prepare(`UPDATE interviews SET prompted_at = ?, token_hash = ?, token_expires_at = ?
        WHERE id = ? AND scheduled_at = ? AND status = 'scheduled' AND prompted_at IS NULL`)
        .bind(now, hash, addTime(now, 21 * DAY), interview.id, interview.scheduled_at),
      queueMail(env, `survey-${interview.id}-${hash.slice(0, 16)}`, interview.agreement_id, interview.email, `Hoe ging je gesprek bij ${interview.company}?`,
        `Hoi ${firstName(interview.name)},\n\nHoe ging je gesprek bij ${interview.company}? Wil je een paar korte vragen beantwoorden? Het kost twee minuten en helpt ons om jou en andere studenten beter voor te bereiden.\n\n${url}\n\n${signature()}`,
        { sql: 'EXISTS (SELECT 1 FROM interviews WHERE id = ? AND token_hash = ?)', values: [interview.id, hash] }),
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
  await queueSurveys(env, base);
  await deliverMail(env);
}
