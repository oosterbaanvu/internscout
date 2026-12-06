import { createRemoteJWKSet, jwtVerify } from 'jose';
import { buyerPage, hidden } from './invitation-pages';
import {
  commerceSettings, DAY, deliverInvitationMail, emailPattern, field, formatEuros, mailStatement, outcomeLabels, readAction,
  RequestError, tsDate, uuidPattern, type Invitation, type Order, type Placement,
} from './invitation-data';
import { createToken, escapeHtml as esc, hashToken, publicSiteUrl, type Env } from './platform';
import { PLACEMENT_CENTS, PRICE_SUMMARY } from './pricing';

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

interface Application {
  id: string;
  name: string;
  email: string;
  cv_key: string;
  cv_filename: string;
  study_program: string;
  institution: string;
  level: string;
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
  linkedin_url: string | null;
  introduction_requested_at: string | null;
}

function applicationById(env: Env, id: string) {
  return uuidPattern.test(id)
    ? env.DB.prepare('SELECT * FROM applications WHERE id = ? AND stored_at IS NOT NULL').bind(id).first<Application>()
    : null;
}

async function cvResponse(env: Env, id: string, method: string) {
  const app = await applicationById(env, id);
  const cv = app ? await env.CVS.get(app.cv_key) : null;
  if (!app || !cv) return buyerPage(env, 'Cv niet gevonden', '<h1>Cv niet gevonden</h1>', 404);
  const filename = encodeURIComponent(app.cv_filename).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(method === 'HEAD' ? null : cv.body, { headers: {
    'Content-Type': 'application/pdf', 'Content-Length': String(cv.size), 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename="cv.pdf"; filename*=UTF-8''${filename}`,
    'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
  } });
}

async function archiveResponse(env: Env, id: string) {
  const previous = await env.DB.prepare(
    'SELECT snapshot, consented_at, start_date, end_date, start_during_cooling_off FROM agreements WHERE application_id = ? AND consented_at IS NOT NULL',
  ).bind(id).first();
  if (!previous) return buyerPage(env, 'Archiefstuk niet gevonden', '<h1>Archiefstuk niet gevonden</h1>', 404);
  return new Response(JSON.stringify({ ...previous, snapshot: JSON.parse(String(previous.snapshot)) }, null, 2), { headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="internscout-archief.json"',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  } });
}

function validDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function registerInvitation(env: Env, app: Application, form: URLSearchParams) {
  const base = publicSiteUrl(env);
  if (!base) throw new RequestError('Stel eerst het adres van InternScout in voor privélinks.');
  const id = field(form, 'mutationId', 36);
  const student = app.email.trim().toLowerCase();
  const company = field(form, 'company', 180);
  const senderName = field(form, 'senderName', 160);
  const senderEmail = field(form, 'senderEmail', 254);
  const placementType = field(form, 'placementType', 120);
  const region = field(form, 'region', 160);
  const date = field(form, 'interviewDate', 10, true);
  const time = field(form, 'interviewTime', 5, true);
  const original = field(form, 'original', 7000);
  if (!uuidPattern.test(id) || !emailPattern.test(senderEmail) ||
      (date && !validDate(date)) || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw new RequestError('Controleer de afzender en de eventuele gespreksdatum en tijd.');
  }
  if (form.get('confirmed') !== 'yes') throw new RequestError('Bevestig eerst dat het bedrijf deze student persoonlijk heeft uitgenodigd.');
  const now = Date.now();
  const token = createToken();
  const tokenHash = await hashToken(token);
  const url = new URL(`/uitnodiging/${token}`, base).href;
  const mailId = `invitation-${id}`;
  const message = `Een bedrijf heeft jou uitgenodigd voor een stagegesprek. Bekijk de preview via je persoonlijke link.\n\n${url}\n\n${PRICE_SUMMARY}\nHeb je al €5 betaald in dit traject? Dan kun je deze uitnodiging zonder extra betaling bekijken.\n\nInternScout`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO invitations (id, application_id, student_key, placement_type, region, interview_date, interview_time,
      company, sender_name, sender_email, original_invitation, confirmed_at, token_hash, token_expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .bind(id, app.id, student, placementType, region, date || null, time || null, company, senderName,
        senderEmail, original, now, tokenHash, now + 90 * DAY),
    env.DB.prepare(`INSERT INTO invitation_mail (id, recipient, subject, body, created_at)
      SELECT ?, student_key, ?, ?, ? FROM invitations WHERE id = ? AND token_hash = ? ON CONFLICT(id) DO NOTHING`)
      .bind(mailId, 'Je hebt een uitnodiging voor een stagegesprek', message, now, id, tokenHash),
  ]);
  await deliverInvitationMail(env, mailId).catch(() => undefined);
  const sent = await env.DB.prepare('SELECT sent_at FROM invitation_mail WHERE id = ?').bind(mailId).first<number>('sent_at');
  return sent ? 'De uitnodiging is opgeslagen en de preview is gemaild.' : 'De uitnodiging is opgeslagen. De e-mail is nog niet bevestigd.';
}

function applicantDetails(app: Application) {
  const values = [
    ['Opleiding', `${app.study_program}, ${app.institution} (${app.level})`],
    ['Soort plek', app.placement_type],
    ['Richting', app.subject],
    ['Start en duur', `${app.start_period} · ${app.duration}`],
    ['Regio en reistijd', `${app.region} · ${app.transport} · maximaal ${app.max_travel_minutes} minuten`],
    ['Waar de student aan wil werken', app.motivation],
    ['Eisen opleiding', app.education_requirements],
    ['Lopende sollicitaties', app.current_applications],
    ['LinkedIn', app.linkedin_url],
  ];
  return `<dl class="journey-details">${values.filter(([, value]) => value).map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function formText(name: string, label: string, maxLength: number, value = '', type = 'text') {
  return `<label class="field"><span class="field-label">${label}</span><input name="${name}" type="${type}" maxlength="${maxLength}" value="${esc(value)}" required></label>`;
}

function addForm(app: Application, csrf: string, previous: URLSearchParams | undefined) {
  const value = (name: string) => previous?.get(name) || '';
  return `<details class="journey-section"${previous ? ' open' : ''}>
    <summary>Registreer een bevestigde uitnodiging</summary>
    <form action="/beheer" method="post" class="journey-form">
      ${hidden('csrf', csrf)}${hidden('applicationId', app.id)}
      ${hidden('mutationId', value('mutationId') || crypto.randomUUID())}
      <div class="form-grid">
        ${formText('company', 'Bedrijf', 180, value('company'))}
        ${formText('senderName', 'Naam afzender', 160, value('senderName'))}
        ${formText('senderEmail', 'E-mail afzender', 254, value('senderEmail'), 'email')}
        ${formText('placementType', 'Soort stage', 120, value('placementType') || app.placement_type)}
        ${formText('region', 'Regio', 160, value('region') || app.region)}
        <label class="field"><span class="field-label">Gespreksdatum (indien bekend)</span><input type="date" name="interviewDate" value="${esc(value('interviewDate'))}"></label>
        <label class="field"><span class="field-label">Tijd in Nederland (indien bekend)</span><input type="time" name="interviewTime" value="${esc(value('interviewTime'))}"></label>
      </div>
      <label class="field"><span class="field-label">Originele uitnodiging</span><textarea rows="7" name="original" required maxlength="7000">${esc(value('original'))}</textarea></label>
      <label class="journey-check"><input name="confirmed" type="checkbox" value="yes" required><span>Ik heb gecontroleerd dat het bedrijf deze student persoonlijk heeft uitgenodigd voor een stagegesprek.</span></label>
      <button class="button" type="submit">Sla op en mail de preview</button>
    </form>
  </details>`;
}

interface AdminInvitation extends Invitation {
  sent_at: number | null;
  first_attempt_at: number | null;
}

function invitationList(invitations: AdminInvitation[]) {
  if (!invitations.length) return '';
  return `<section class="journey-section"><h3>Uitnodigingen</h3><ul class="admin-invitations">${invitations.map(invite => {
    const mail = invite.sent_at ? 'Preview gemaild' : invite.first_attempt_at && Date.now() - invite.first_attempt_at > 23 * 3_600_000
      ? 'Mail niet bevestigd, controleer Resend' : 'Preview wacht op verzending';
    return `<li><strong>${esc(invite.company)}</strong> · ${esc(invite.region)}
      <p class="helper">${mail}${invite.outcome ? ` · ${outcomeLabels[invite.outcome]}` : ''}</p>
    </li>`;
  }).join('')}</ul></section>`;
}

async function overview(env: Env, csrf: string, notice?: string, error?: string, fields?: URLSearchParams, status = 200) {
  const [apps, invites, orders, placements, history] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM applications WHERE stored_at IS NOT NULL ORDER BY stored_at DESC'),
    env.DB.prepare(`SELECT invitations.*, invitation_mail.sent_at, invitation_mail.first_attempt_at FROM invitations
      LEFT JOIN invitation_mail ON invitation_mail.id = 'invitation-' || invitations.id ORDER BY confirmed_at DESC`),
    env.DB.prepare('SELECT * FROM invitation_orders'),
    env.DB.prepare('SELECT * FROM invitation_placements'),
    env.DB.prepare('SELECT application_id FROM agreements WHERE consented_at IS NOT NULL'),
  ]);
  const applications = apps.results as unknown as Application[];
  const byApp = new Map<string, AdminInvitation[]>();
  for (const invite of invites.results as unknown as AdminInvitation[]) {
    const list = byApp.get(invite.application_id) ?? [];
    list.push(invite);
    byApp.set(invite.application_id, list);
  }
  const byStudent = new Map<string, Order[]>();
  for (const order of orders.results as unknown as Order[]) {
    const list = byStudent.get(order.student_key) ?? [];
    list.push(order);
    byStudent.set(order.student_key, list);
  }
  const placed = new Map((placements.results as unknown as Placement[]).map(placement => [placement.student_key, placement]));
  const archive = new Set((history.results as { application_id: string }[]).map(row => row.application_id));
  return buyerPage(env, 'Aanvragen beheren', `
    <header class="page-intro"><h1>Aanvragen beheren</h1></header>
    ${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ''}
    ${error ? `<p class="notice notice--error" role="alert">${esc(error)}</p>` : ''}
    ${commerceSettings(env) ? '' : '<p class="helper">Online betalen is uitgeschakeld. Aanvragen en bevestigde uitnodigingen blijven beschikbaar.</p>'}
    ${applications.length ? `<div class="admin-applications">${applications.map(app => {
      const key = app.email.trim().toLowerCase();
      const studentOrders = byStudent.get(key) || [];
      const received = studentOrders.filter(order => order.paid_at && !order.refunded_at).reduce((sum, order) => sum + order.amount_cents, 0);
      const placement = placed.get(key);
      const placementOrder = studentOrders.find(order => order.kind === 'placement');
      const accessOrder = studentOrders.find(order => order.kind === 'access');
      const open = placement && accessOrder?.paid_at && !accessOrder.refunded_at && !placementOrder?.paid_at
        ? PLACEMENT_CENTS : 0;
      const previous = fields?.get('applicationId') === app.id ? fields : undefined;
      return `<details class="panel"${previous ? ' open' : ''}><summary>${esc(app.name)} · ${esc(app.placement_type)}</summary>
        <p>${esc(app.email)}</p>
        ${app.introduction_requested_at ? '<p>Kennismaking gevraagd.</p>' : ''}
        ${applicantDetails(app)}
        <p><a href="/beheer/cv/${esc(app.id)}">Download cv (pdf)</a></p>
        ${archive.has(app.id) ? `<p><a href="/beheer/archief/${esc(app.id)}">Download eerder geaccepteerde afspraak</a></p>` : ''}
        <p><strong>${formatEuros(received)} betaald</strong> · ${formatEuros(open)} openstaand voor plaatsing</p>
        ${placement ? `<p>Plaatsing door student bevestigd op ${tsDate(placement.confirmed_at)}.</p>` : ''}
        ${invitationList(byApp.get(app.id) || [])}
        ${addForm(app, csrf, previous)}
      </details>`;
    }).join('')}</div>` : '<p>Er zijn nog geen aanvragen.</p>'}
  `, status);
}

export async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
  const identity = await adminIdentity(request, env);
  if (!identity) return buyerPage(env, 'Toegang geweigerd', '<h1>Toegang geweigerd</h1><p>Open deze pagina met een bevoegd InternScout-account.</p>', 403);
  const read = request.method === 'GET' || request.method === 'HEAD';
  const download = /^\/beheer\/(cv|archief|akkoord)\/([a-fA-F0-9-]+)$/.exec(path);
  if (download && read) return download[1] === 'cv' ? cvResponse(env, download[2], request.method) : archiveResponse(env, download[2]);
  if (path !== '/beheer' && path !== '/beheer/') return buyerPage(env, 'Pagina niet gevonden', '<h1>Pagina niet gevonden</h1>', 404);
  const csrf = await hashToken(`admin:${identity}`);
  if (read) return overview(env, csrf);
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  let form: URLSearchParams | undefined;
  try {
    form = await readAction(request, env, csrf);
    const app = await applicationById(env, field(form, 'applicationId', 36));
    if (!app) throw new RequestError('Deze aanvraag is niet beschikbaar.', 404);
    return overview(env, csrf, await registerInvitation(env, app, form));
  } catch (caught) {
    return overview(env, csrf, undefined, caught instanceof RequestError ? caught.message : 'De uitnodiging kon niet worden opgeslagen. Probeer het nog eens.',
      form, caught instanceof RequestError ? caught.status : 503);
  }
}
