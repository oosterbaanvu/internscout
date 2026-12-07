export interface Env {
  DB: D1Database;
  CVS?: R2Bucket;
  ASSETS: Fetcher;
  SITE_URL?: string;
  TRUSTPILOT_REVIEW_URL?: string;
  GOOGLE_REVIEW_URL?: string;
  PAID_ENABLED?: string;
  INTRO_ENABLED?: string;
  INTRO_BOOKING_URL?: string;
  LINK_SIGNING_SECRET?: string;
  COMPANY_NAME?: string;
  COMPANY_ADDRESS?: string;
  COMPANY_KVK?: string;
  COMPANY_VAT?: string;
  CONTACT_EMAIL?: string;
  CV_INBOX?: string;
  PRIVACY_TEXT?: string;
  AGREEMENT_TERMS?: string;
  AGREEMENT_WITHDRAWAL?: string;
  AGREEMENT_VERSION?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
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

interface Mail {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
  attachments?: { filename: string; content: string }[];
}

export async function sendMail(env: Env, mail: Mail): Promise<void> {
  if (!env.RESEND_API_KEY?.trim() || !env.MAIL_FROM?.trim()) {
    throw new Error('De maildienst is niet ingesteld.');
  }

  try {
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
        reply_to: env.MAIL_REPLY_TO || env.CONTACT_EMAIL || undefined,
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
