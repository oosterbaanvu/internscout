export interface Env {
  DB: D1Database;
  CVS?: R2Bucket;
  ASSETS: Fetcher;
  SITE_URL?: string;
  TRUSTPILOT_REVIEW_URL?: string;
  GOOGLE_REVIEW_URL?: string;
  PAID_ENABLED?: string;
  PAYMENT_IBAN?: string;
  PAYMENT_NAME?: string;
  COMPANY_NAME?: string;
  COMPANY_ADDRESS?: string;
  COMPANY_KVK?: string;
  COMPANY_VAT?: string;
  CONTACT_EMAIL?: string;
  CV_INBOX?: string;
  INTAKE_EMAIL_ONLY?: string;
  PRIVACY_TEXT?: string;
  AGREEMENT_TERMS?: string;
  AGREEMENT_WITHDRAWAL?: string;
  AGREEMENT_VERSION?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
  GMAIL_WEB_APP_URL?: string;
  GMAIL_WEB_APP_SECRET?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_REPLY_TO?: string;
}

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

export function createToken(): string {
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...randomBytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function publicSiteUrl(env: Env): URL | null {
  if (!env.SITE_URL) return null;

  try {
    const url = new URL(env.SITE_URL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const validProtocol = url.protocol === 'https:' || (local && url.protocol === 'http:');
    if (!validProtocol || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

export function isSameOrigin(request: Request, env?: Env): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null) return request.headers.get('Sec-Fetch-Site') === 'same-origin';
  return origin === new URL(request.url).origin || Boolean(env && origin === publicSiteUrl(env)?.origin);
}

export const EMAILED_CV_PREFIX = "mail/";

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function httpsUrl(value?: string | null): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function emailAddress(value?: string | null): string | null {
  const address = value?.trim();
  return address && address.length <= 254 && /^[^@\s,<>;]+@[^@\s,<>;]+\.[^@\s,<>;]+$/.test(address) ? address : null;
}

export function contactInbox(env: Env): string | null {
  return emailAddress(env.CV_INBOX) ?? emailAddress(env.CONTACT_EMAIL);
}

interface Mail {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
  replyTo?: string;
  attachments?: { filename: string; content: string }[];
}

const gmailWebApp = /^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/;

export function mailConfigured(env: Env): boolean {
  if (env.GMAIL_WEB_APP_URL?.trim() || env.GMAIL_WEB_APP_SECRET?.trim()) {
    return gmailWebApp.test(env.GMAIL_WEB_APP_URL?.trim() ?? '') && /^[a-f0-9]{64}$/.test(env.GMAIL_WEB_APP_SECRET ?? '');
  }
  return Boolean(env.RESEND_API_KEY?.trim() && env.MAIL_FROM?.trim());
}

async function sendGmail(url: string, secret: string, mail: Mail, replyTo?: string): Promise<boolean> {
  const timestamp = String(Date.now());
  const payload = JSON.stringify({ ...mail, replyTo });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}\n${payload}`)));
  const signature = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const signal = AbortSignal.timeout(20000);
  let response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timestamp, payload, signature }),
    redirect: 'manual',
    signal,
  });

  // Apps Script serves ContentService results from a one-time URL on a separate host.
  if (response.status === 302 || response.status === 303) {
    const location = new URL(response.headers.get('Location') ?? '');
    if (location.origin !== 'https://script.googleusercontent.com' || location.pathname !== '/macros/echo' || location.username || location.password) return false;
    response = await fetch(location, { redirect: 'manual', signal });
  }
  return response.ok && (await response.json<{ ok?: unknown }>())?.ok === true;
}

export async function sendMail(env: Env, mail: Mail): Promise<void> {
  if (!mailConfigured(env)) {
    throw new Error('De maildienst is niet ingesteld.');
  }

  try {
    const gmailUrl = env.GMAIL_WEB_APP_URL?.trim();
    if (gmailUrl && env.GMAIL_WEB_APP_SECRET) {
      if (await sendGmail(gmailUrl, env.GMAIL_WEB_APP_SECRET, mail, mail.replyTo || env.MAIL_REPLY_TO || undefined)) return;
      throw new Error('Gmail-verzending onbevestigd.');
    }
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': mail.idempotencyKey,
      },
      body: JSON.stringify({
        from: env.MAIL_FROM,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        attachments: mail.attachments,
        reply_to: mail.replyTo || env.MAIL_REPLY_TO || env.CONTACT_EMAIL || undefined,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const result = await response.json<{ id?: unknown }>();
      if (typeof result?.id === 'string' && result.id.length > 0) return;
    }
  } catch {
    // Provider errors can contain private payload data and must not reach logs or the site.
  }
  throw new Error('De maildienst kon de verzending niet bevestigen.');
}
