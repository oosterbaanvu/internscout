import { isSameOrigin, publicSiteUrl, sendMail, type Env } from './platform';
import { ACCESS_CENTS, PLACEMENT_CENTS } from './pricing';
import { stripeConfigured } from './stripe';

export const DAY = 86_400_000;
export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type Outcome = 'held' | 'offer' | 'accepted' | 'approval_pending' | 'placed' | 'independent' | 'declined';
export const outcomeLabels: Record<Outcome, string> = {
  held: 'Gesprek gevoerd',
  offer: 'Aanbod ontvangen',
  accepted: 'Aanbod geaccepteerd, wacht op schriftelijke bevestiging',
  approval_pending: 'Schriftelijk bevestigd, wacht op goedkeuring',
  placed: 'Stageovereenkomst bevestigd',
  independent: 'Zelf een andere stage gevonden',
  declined: 'Uitnodiging afgeslagen',
};

export interface Invitation {
  id: string;
  application_id: string;
  student_key: string;
  placement_type: string;
  region: string;
  interview_date: string | null;
  interview_time: string | null;
  company: string;
  sender_name: string;
  sender_email: string;
  original_invitation: string;
  outcome: Outcome | null;
}

export interface Order {
  id: string;
  student_key: string;
  invitation_id: string;
  kind: 'access' | 'placement';
  amount_cents: number;
  agreement_copy: string;
  accepted_at: number;
  direct_delivery: number;
  callback_path: string;
  checkout_attempt: string;
  attempt_at: number;
  checkout_session: string | null;
  paid_at: number | null;
  refunded_at: number | null;
}

export interface Placement {
  student_key: string;
  invitation_id: string;
  school_approval: 'approved' | 'not_required';
  confirmed_at: number;
}

export class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function tsDate(value: number, withTime = false): string {
  return new Intl.DateTimeFormat('nl-NL', {
    dateStyle: 'long', ...(withTime ? { timeStyle: 'short' } : {}), timeZone: 'Europe/Amsterdam',
  }).format(value);
}

export function meetingDate(value: string): string {
  return tsDate(Date.parse(`${value}T12:00:00Z`));
}

export function formatEuros(cents: number): string {
  return `€${cents / 100}`;
}

export function orderAmount(kind: Order['kind']): number {
  return kind === 'access' ? ACCESS_CENTS : PLACEMENT_CENTS;
}

export function releaseAt(order: Order | undefined): number | null {
  if (!order?.paid_at || order.refunded_at) return null;
  if (order.direct_delivery) return order.paid_at;
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const start = Date.parse(`${localDay.format(order.paid_at)}T00:00:00Z`);
  const afterCoolingOff = start + 15 * DAY;
  const releaseDay = new Date(afterCoolingOff).toISOString().slice(0, 10);
  return [2, 1].map(offset => afterCoolingOff - offset * 3_600_000)
    .find(time => localDay.format(time) === releaseDay) ?? afterCoolingOff;
}

export function commerceSettings(env: Env) {
  const base = publicSiteUrl(env);
  const contact = env.CONTACT_EMAIL?.trim();
  const supplier = [env.COMPANY_NAME?.trim(), env.COMPANY_ADDRESS?.trim(),
    env.COMPANY_KVK?.trim() && `KvK ${env.COMPANY_KVK.trim()}`, env.COMPANY_VAT?.trim() && `Btw ${env.COMPANY_VAT.trim()}`
  ].filter(Boolean).join('\n');
  if (env.PAID_ENABLED !== 'true' || !stripeConfigured(env) || !base || !env.COMPANY_NAME?.trim() ||
      !env.COMPANY_ADDRESS?.trim() || !env.COMPANY_KVK?.trim() || !contact || !emailPattern.test(contact) ||
      !env.CHECKOUT_TERMS?.trim() || !env.CHECKOUT_WITHDRAWAL?.trim() || !env.CHECKOUT_TERMS_VERSION?.trim() ||
      !env.PRIVACY_TEXT?.trim() || !env.MAIL_FROM?.trim() || !env.RESEND_API_KEY?.trim()) return null;
  return {
    base, contact, supplier, withdrawal: env.CHECKOUT_WITHDRAWAL.trim(),
    terms: env.CHECKOUT_TERMS.trim(), version: env.CHECKOUT_TERMS_VERSION.trim(),
  };
}

export async function readAction(request: Request, env: Env, csrf: string): Promise<URLSearchParams> {
  const contentType = request.headers.get('Content-Type') || '';
  if (!isSameOrigin(request, env) || !contentType.startsWith('application/x-www-form-urlencoded') ||
      Number(request.headers.get('Content-Length') || 0) > 48_000) {
    throw new RequestError('Open de pagina opnieuw en probeer het nog eens.', 403);
  }
  const raw = await request.text();
  if (raw.length > 48_000) throw new RequestError('De tekst is te lang.', 413);
  const form = new URLSearchParams(raw);
  if (form.get('csrf') !== csrf) throw new RequestError('Open de pagina opnieuw en probeer het nog eens.', 403);
  return form;
}

export function field(form: URLSearchParams, name: string, maxLength: number, optional = false): string {
  const value = (form.get(name) || '').trim();
  if ((!value && !optional) || value.length > maxLength) throw new RequestError('Controleer de gemarkeerde verplichte velden en de tekstlengte.');
  return value;
}

export function mailStatement(env: Env, id: string, to: string, subject: string, body: string, time: number) {
  return env.DB.prepare(`INSERT INTO invitation_mail (id, recipient, subject, body, created_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, to, subject, body, time);
}

interface MailRow {
  id: string;
  recipient: string | null;
  subject: string;
  body: string | null;
  lease_until: number;
}

export async function deliverInvitationMail(env: Env, onlyId?: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return;
  const now = Date.now();
  // Resend's idempotency key lasts 24 hours after the first attempt.
  const limit = now - 23 * 3_600_000;
  const filters = `sent_at IS NULL AND (first_attempt_at IS NULL OR first_attempt_at > ?)
    AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND (lease_until IS NULL OR lease_until <= ?)`;
  const lease = now + 120_000;
  const { results } = await env.DB.prepare(`SELECT id FROM invitation_mail WHERE ${filters}
    ${onlyId ? 'AND id = ?' : ''} ORDER BY created_at LIMIT 12`)
    .bind(limit, now, now, ...(onlyId ? [onlyId] : [])).all<{ id: string }>();
  await Promise.all(results.map(async ({ id }) => {
    const row = await env.DB.prepare(`UPDATE invitation_mail
      SET lease_until = ?, first_attempt_at = COALESCE(first_attempt_at, ?)
      WHERE id = ? AND ${filters} RETURNING id, recipient, subject, body, lease_until`)
      .bind(lease, now, id, limit, now, now).first<MailRow>();
    if (!row?.recipient || !row.body) return;
    try {
      await sendMail(env, { to: row.recipient, subject: row.subject, text: row.body, idempotencyKey: row.id });
    } catch {
      await env.DB.prepare('UPDATE invitation_mail SET next_attempt_at = ?, lease_until = NULL WHERE id = ? AND lease_until = ?')
        .bind(now + 600_000, id, row.lease_until).run();
      return;
    }
    await env.DB.prepare('UPDATE invitation_mail SET sent_at = ?, lease_until = NULL, recipient = NULL, body = NULL WHERE id = ? AND lease_until = ?')
      .bind(Date.now(), id, row.lease_until).run();
  }));
}
