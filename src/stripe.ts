import type { Env } from './platform';

export interface Checkout {
  id: string;
  url: string | null;
  client_reference_id: string | null;
  mode: string;
  currency: string | null;
  amount_total: number | null;
  payment_status: string;
  status: string;
  livemode: boolean;
  payment_intent: {
    id: string;
    latest_charge: { refunded: boolean } | null;
  } | string | null;
}

export function stripeConfigured(env: Env): boolean {
  const keyMode = /^(sk|rk)_(test|live)_\S+$/.exec(env.STRIPE_SECRET_KEY || '')?.[2];
  return keyMode === (env.STRIPE_MODE || 'live') && /^whsec_\S+$/.test(env.STRIPE_WEBHOOK_SECRET || '');
}

export function isStripeLive(env: Env): boolean {
  return /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '');
}

async function stripeFetch<T>(env: Env, path: string, body?: URLSearchParams, key?: string): Promise<T> {
  const headers = new Headers({ Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` });
  if (key) headers.set('Idempotency-Key', key);
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: body ? 'POST' : 'GET', headers, body, redirect: 'manual', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Stripe kon de betaling niet controleren.');
  return response.json<T>();
}

export function createCheckout(env: Env, details: {
  orderId: string; attempt: string; amount: number; label: string; returnUrl: string; email: string;
}) {
  const form = new URLSearchParams({
    mode: 'payment',
    'adaptive_pricing[enabled]': 'false',
    success_url: `${details.returnUrl}?betaling=controleren`,
    cancel_url: details.returnUrl,
    client_reference_id: details.orderId,
    customer_email: details.email,
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][product_data][name]': details.label,
    'line_items[0][price_data][unit_amount]': String(details.amount),
    'line_items[0][quantity]': '1',
  });
  return stripeFetch<Checkout>(env, 'checkout/sessions', form, `internscout-${details.attempt}`);
}

export const checkoutIdPattern = /^cs_(test|live)_[a-zA-Z0-9_]+$/;

export function getCheckout(env: Env, id: string): Promise<Checkout> {
  if (!checkoutIdPattern.test(id)) throw new Error('Ongeldige Stripe-sessie.');
  return stripeFetch(env, `checkout/sessions/${id}?expand%5B%5D=payment_intent.latest_charge`);
}

export async function getRefund(env: Env, charge: string) {
  if (!/^ch_[a-zA-Z0-9_]+$/.test(charge)) return null;
  return stripeFetch<{ payment_intent: string; refunded: boolean; livemode: boolean }>(env, `charges/${charge}`);
}

interface StripeEvent {
  type: string;
  livemode: boolean;
  data?: { object?: { id?: string } };
}

export async function signedEvent(request: Request, env: Env): Promise<StripeEvent | null> {
  const fields = (request.headers.get('Stripe-Signature') ?? '').split(',').map(part => part.trim());
  const timestamp = fields.find(part => /^t=\d+$/.test(part))?.slice(2);
  const signatures = fields.filter(part => /^v1=[a-f\d]{64}$/i.test(part));
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !timestamp || !signatures.length || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
      Number(request.headers.get('Content-Length') || 0) > 256_000) return null;
  const body = await request.text();
  if (body.length > 256_000) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  for (const signature of signatures) {
    const bytes = Uint8Array.from(signature.slice(3).match(/../g)!, pair => parseInt(pair, 16));
    if (await crypto.subtle.verify('HMAC', key, bytes, encoder.encode(`${timestamp}.${body}`))) {
      try {
        return JSON.parse(body) as StripeEvent;
      } catch {
        return null;
      }
    }
  }
  return null;
}
