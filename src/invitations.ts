import { buyerPage, invitationPage } from './invitation-pages';
import {
  commerceSettings, deliverInvitationMail, formatEuros, mailStatement, orderAmount, outcomeLabels, readAction,
  releaseAt, RequestError, tsDate, type Invitation, type Order, type Placement,
} from './invitation-data';
import { hashToken, publicSiteUrl, type Env } from './platform';
import { DIRECT_DELIVERY, PRICE_AGREEMENT, PRICE_VERSION } from './pricing';
import { checkoutIdPattern, createCheckout, getCheckout, getRefund, isStripeLive, signedEvent, stripeConfigured, type Checkout } from './stripe';

type Terms = NonNullable<ReturnType<typeof commerceSettings>>;

async function byToken(env: Env, token: string) {
  return env.DB.prepare('SELECT * FROM invitations WHERE token_hash = ? AND token_expires_at > ?')
    .bind(await hashToken(token), Date.now()).first<Invitation>();
}

async function ordersFor(env: Env, key: string) {
  const { results } = await env.DB.prepare('SELECT * FROM invitation_orders WHERE student_key = ?').bind(key).all<Order>();
  return { order: results.find(order => order.kind === 'access'), placementOrder: results.find(order => order.kind === 'placement') };
}

function placementFor(env: Env, key: string) {
  return env.DB.prepare('SELECT * FROM invitation_placements WHERE student_key = ?').bind(key).first<Placement>();
}

function allowedCheckout(env: Env, order: Order, session: Checkout): boolean {
  return checkoutIdPattern.test(session.id) && session.client_reference_id === order.id &&
    session.mode === 'payment' && session.currency === 'eur' && session.amount_total === order.amount_cents &&
    session.livemode === isStripeLive(env) && (!order.checkout_session || order.checkout_session === session.id);
}

async function settle(env: Env, order: Order, session: Checkout): Promise<void> {
  const intent = session.payment_intent;
  if (!allowedCheckout(env, order, session) || !order.checkout_session ||
      session.status !== 'complete' || session.payment_status !== 'paid' ||
      !intent || typeof intent !== 'object' || !/^pi_[a-zA-Z0-9_]+$/.test(intent.id)) return;
  const now = Date.now();
  const refunded = intent.latest_charge?.refunded === true;
  const amount = formatEuros(order.amount_cents);
  const base = publicSiteUrl(env);
  const received = `We hebben je betaling van ${amount} ontvangen op ${tsDate(now, true)}.`;
  const link = base ? new URL(order.callback_path, base).href : '';
  const delivery = order.kind === 'access' ? order.direct_delivery
    ? 'Je kunt je uitnodiging nu bekijken.'
    : 'Je kunt je uitnodiging bekijken zodra de bedenktijd na de betaling voorbij is.' : 'Je hebt in totaal €50 betaald.';
  const copy = [received, delivery, link, order.agreement_copy, 'InternScout'].filter(Boolean).join('\n\n');
  await env.DB.batch([
    env.DB.prepare(`UPDATE invitation_orders SET paid_at = COALESCE(paid_at, ?),
      payment_intent = ?, refunded_at = COALESCE(refunded_at, ?)
      WHERE id = ? AND checkout_session = ?`).bind(now, intent.id, refunded ? now : null, order.id, session.id),
    env.DB.prepare(`INSERT INTO invitation_mail (id, recipient, subject, body, created_at)
      SELECT ?, student_key, ?, ?, ? FROM invitation_orders
      WHERE id = ? AND checkout_session = ? AND paid_at IS NOT NULL AND refunded_at IS NULL
      ON CONFLICT(id) DO NOTHING`)
      .bind(`payment-${order.id}`, `Bevestiging van je betaling van ${amount} aan InternScout`, copy, now, order.id, session.id),
  ]);
  if (!refunded) await deliverInvitationMail(env, `payment-${order.id}`).catch(() => undefined);
}

function agreementCopy(invitation: Invitation, kind: Order['kind'], terms: Terms, direct: boolean, now: number): string {
  const headings = [
    `Afspraak bevestigd op ${tsDate(now, true)} (Nederlandse tijd).`,
    `Uitnodiging ${invitation.id} · ${invitation.placement_type} · ${invitation.region}`,
    `Voorwaardenversie ${PRICE_VERSION} / ${terms.version}`,
  ];
  if (kind === 'placement') return [...headings,
    'Je betaalt €45 voor de door jou bevestigde stageovereenkomst na de eerder betaalde €5.',
    terms.supplier, terms.contact, terms.terms, terms.withdrawal, new URL('/privacy', terms.base).href,
  ].join('\n\n');
  return [...headings,
    PRICE_AGREEMENT,
    direct ? DIRECT_DELIVERY : 'Je hebt gekozen voor levering na de bedenktijd.',
    'Dit akkoord houdt je recht op bedenktijd in stand.',
    terms.supplier, terms.contact, terms.terms, terms.withdrawal, new URL('/privacy', terms.base).href,
  ].join('\n\n');
}

async function newOrder(env: Env, kind: Order['kind'], invitation: Invitation, path: string, terms: Terms, direct: boolean) {
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO invitation_orders
    (id, student_key, invitation_id, kind, amount_cents, agreement_copy, terms_version, accepted_at,
      direct_delivery, callback_path, checkout_attempt, attempt_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(student_key, kind) DO NOTHING`)
    .bind(crypto.randomUUID(), invitation.student_key, invitation.id, kind, orderAmount(kind),
      agreementCopy(invitation, kind, terms, direct, now), `${PRICE_VERSION}/${terms.version}`, now, Number(direct), path,
      crypto.randomUUID(), now).run();
  const order = await env.DB.prepare('SELECT * FROM invitation_orders WHERE student_key = ? AND kind = ?')
    .bind(invitation.student_key, kind).first<Order>();
  if (!order) throw new RequestError('We konden je bestelling niet opslaan. Probeer het opnieuw.', 503);
  return order;
}

async function checkoutLink(env: Env, order: Order, terms: Terms): Promise<string | null> {
  if (order.paid_at) return null;
  let session = order.checkout_session ? await getCheckout(env, order.checkout_session) : null;
  if (session && !allowedCheckout(env, order, session)) throw new Error('Stripe-sessie komt niet overeen.');
  if (session?.status === 'complete') {
    await settle(env, order, session);
    return null;
  }
  if (session?.status === 'expired' && session.payment_status === 'unpaid' ||
      !session && Date.now() - order.attempt_at > 22 * 3_600_000) {
    // An expired session cannot be paid. An unrecorded session was never sent to the student.
    const reissued = await env.DB.prepare(`UPDATE invitation_orders SET checkout_session = NULL, checkout_attempt = ?, attempt_at = ?
      WHERE id = ? AND paid_at IS NULL AND checkout_attempt = ? RETURNING *`)
      .bind(crypto.randomUUID(), Date.now(), order.id, order.checkout_attempt).first<Order>();
    if (!reissued) return null;
    order = reissued;
    session = null;
  }
  if (!session) {
    session = await createCheckout(env, {
      orderId: order.id, attempt: order.checkout_attempt, amount: order.amount_cents,
      label: order.kind === 'access' ? 'InternScout · toegang tot je uitnodigingen' : 'InternScout · bevestigde stageovereenkomst',
      returnUrl: new URL(order.callback_path, terms.base).href, email: order.student_key,
    });
    if (!allowedCheckout(env, order, session)) throw new Error('Stripe-sessie komt niet overeen.');
    // Only expose the checkout after the unique session binding has been persisted.
    const saved = await env.DB.prepare(`UPDATE invitation_orders SET checkout_session = ?
      WHERE id = ? AND checkout_attempt = ? AND paid_at IS NULL
      AND (checkout_session IS NULL OR checkout_session = ?) RETURNING id`)
      .bind(session.id, order.id, order.checkout_attempt, session.id).first();
    if (!saved) return null;
  }
  if (session.status !== 'open' || session.payment_status !== 'unpaid' || !session.url) return null;
  const url = new URL(session.url);
  if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('Onverwacht betaaladres.');
  return url.href;
}

function checkoutPending(orders: Awaited<ReturnType<typeof ordersFor>>) {
  return [orders.order, orders.placementOrder].find(order => order?.checkout_session && !order.paid_at);
}

async function submitOutcome(env: Env, invitation: Invitation, form: URLSearchParams, path: string) {
  const intent = form.get('intent');
  const { id, student_key } = invitation;
  const now = Date.now();
  const approval = form.get('schoolApproval');

  if (intent === 'outcome' || approval === 'pending') {
    const status = intent === 'outcome' ? form.get('outcome') : 'approval_pending';
    if (!status || !Object.hasOwn(outcomeLabels, status) || status === 'placed' ||
        (intent === 'confirm-placement' && form.get('written') !== 'yes')) {
      throw new RequestError('Kies een geldige uitkomst of bevestig dat de stage schriftelijk is bevestigd.');
    }
    await env.DB.prepare(`UPDATE invitations SET outcome = ?, outcome_at = ? WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM invitation_placements WHERE student_key = ?)`).bind(status, now, id, student_key).run();
    return 'Je uitkomst is opgeslagen.';
  }

  if (form.get('written') !== 'yes' || (approval !== 'approved' && approval !== 'not_required')) {
    throw new RequestError('Bevestig de schriftelijke afspraak en geef aan of je opleiding de stage heeft goedgekeurd.');
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO invitation_placements (student_key, invitation_id, school_approval, confirmed_at)
      SELECT ?, ?, ?, ? FROM invitation_orders WHERE student_key = ? AND kind = 'access' AND paid_at IS NOT NULL AND refunded_at IS NULL
      ON CONFLICT(student_key) DO NOTHING`)
      .bind(student_key, id, approval, now, student_key),
    env.DB.prepare(`UPDATE invitations SET outcome = 'placed', outcome_at = ? WHERE id = ?
      AND EXISTS (SELECT 1 FROM invitation_placements WHERE invitation_id = ? AND student_key = ? AND confirmed_at = ?)`)
      .bind(now, id, id, student_key, now),
  ]);
  const placement = await placementFor(env, student_key);
  if (placement?.invitation_id !== id) throw new RequestError(placement
    ? 'Je hebt in dit traject al een stageovereenkomst doorgegeven.' : 'De plaatsing kon nog niet worden bevestigd.');
  const base = publicSiteUrl(env);
  if (base) {
    const mailId = `placement-confirmation-${id}`;
    await mailStatement(env, mailId, student_key, 'Je bevestigde stageovereenkomst bij InternScout',
      `Je hebt bevestigd dat jij en het bedrijf de stage schriftelijk hebben afgesproken en dat de eventueel vereiste goedkeuring rond is. Er staat nog €45 open voor deze stageovereenkomst.\n\nBekijk je bevestiging en betaal via ${new URL(path, base).href}\n\nInternScout`,
      now).run();
    await deliverInvitationMail(env, mailId).catch(() => undefined);
  }
  return 'Je stageovereenkomst is bevestigd.';
}

export async function handleInvitation(request: Request, env: Env, path: string): Promise<Response> {
  const token = /^\/uitnodiging\/([A-Za-z0-9_-]{43})$/.exec(path)?.[1];
  const invitation = token ? await byToken(env, token) : null;
  if (!token || !invitation) return buyerPage(env, 'Uitnodiging niet beschikbaar',
    '<h1>Deze uitnodiging is niet beschikbaar</h1><p>De link is verlopen of ongeldig. Neem contact op met InternScout.</p>', 404);

  const csrf = await hashToken(`invitation:${token}`);
  let orders = await ordersFor(env, invitation.student_key);
  let placement = await placementFor(env, invitation.student_key);
  let notice: string | undefined;
  let error: string | undefined;
  let status = 200;

  try {
    if (request.method === 'POST') {
      const form = await readAction(request, env, csrf);
      const intent = form.get('intent');
      const release = releaseAt(orders.order);
      const unlocked = release !== null && release <= Date.now();
      if (intent === 'outcome' || intent === 'confirm-placement') {
        if (!unlocked) throw new RequestError('Bekijk eerst de uitnodiging.', 403);
        notice = await submitOutcome(env, invitation, form, path);
        placement = await placementFor(env, invitation.student_key);
        invitation.outcome = await env.DB.prepare('SELECT outcome FROM invitations WHERE id = ?')
          .bind(invitation.id).first<Invitation['outcome']>('outcome');
      } else if (intent === 'unlock' || intent === 'pay-placement') {
        const terms = commerceSettings(env);
        if (!terms) throw new RequestError('Online betalen is op dit moment niet beschikbaar.', 503);
        const first = intent === 'unlock';
        if (!first && (!unlocked || placement?.invitation_id !== invitation.id)) {
          throw new RequestError('Voor deze uitnodiging staat geen plaatsingsbedrag open.', 403);
        }
        let order = first ? orders.order : orders.placementOrder;
        if (!order) {
          if (first && form.get('agreement') !== 'yes') throw new RequestError('Ga eerst akkoord met de prijsafspraak.');
          order = await newOrder(env, first ? 'access' : 'placement', invitation, path, terms, first && form.get('directDelivery') === 'yes');
        }
        const checkout = await checkoutLink(env, order, terms);
        if (checkout) return new Response(null, { status: 303, headers: { Location: checkout, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
        orders = await ordersFor(env, invitation.student_key);
        if (!order.paid_at && checkoutPending(orders)) notice = 'We hebben nog geen bevestiging van Stripe. Probeer het over even opnieuw.';
      } else {
        throw new RequestError('Deze actie is niet beschikbaar.');
      }
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      if (request.method === 'GET' && new URL(request.url).searchParams.get('betaling') === 'controleren') {
        const pending = checkoutPending(orders);
        if (stripeConfigured(env) && pending?.checkout_session) {
          await settle(env, pending, await getCheckout(env, pending.checkout_session));
          orders = await ordersFor(env, invitation.student_key);
        }
        if (checkoutPending(orders)) notice = 'We hebben nog geen bevestiging van Stripe. Vernieuw de pagina over even.';
      }
    } else {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
    }
  } catch (caught) {
    error = caught instanceof RequestError ? caught.message : 'Deze actie lukte even niet. Probeer het opnieuw met dezelfde link.';
    status = caught instanceof RequestError ? caught.status : 503;
  }
  return invitationPage(env, { invitation, path, csrf, ...orders, placement: placement ?? undefined, notice, error, status });
}

export async function handleStripeWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (!stripeConfigured(env)) return new Response(null, { status: 503 });
  const event = await signedEvent(request, env);
  if (!event || event.livemode !== isStripeLive(env)) return new Response(null, { status: 400 });
  const id = event.data?.object?.id;
  if (!id) return new Response(null, { status: 400 });
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const order = await env.DB.prepare('SELECT * FROM invitation_orders WHERE checkout_session = ?').bind(id).first<Order>();
    if (order) await settle(env, order, await getCheckout(env, id));
  } else if (event.type === 'charge.refunded') {
    const charge = await getRefund(env, id);
    if (charge?.refunded && charge.livemode === isStripeLive(env)) {
      await env.DB.prepare('UPDATE invitation_orders SET refunded_at = ? WHERE payment_intent = ? AND refunded_at IS NULL')
        .bind(Date.now(), charge.payment_intent).run();
    }
  }
  return new Response(null, { status: 204 });
}
