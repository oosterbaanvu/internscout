import { page } from './layout';
import { contactInbox, emailAddress, escapeHtml, isSameOrigin, sendMail, type Env } from './platform';

const MAX_FORM_BYTES = 32 * 1024;
const MAX_MESSAGE_LENGTH = 2000;
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

interface ContactForm {
  id?: string;
  email?: string;
  message?: string;
  error?: string;
  status?: number;
}

function contactPage(env: Env, state: ContactForm = {}): Response {
  const { id = crypto.randomUUID(), email = '', message = '', error, status = 200 } = state;
  const response = page({
    env, title: 'Contact', status, privatePage: Boolean(error),
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Contact</h1><p>Heb je een vraag? Stuur ons een bericht.</p></header>
      <form class="panel stack prose" action="/contact" method="post">
        ${error ? `<p class="notice notice--error" role="alert">${escapeHtml(error)}</p>` : ''}
        <input type="hidden" name="request_id" value="${id}">
        <div hidden><label>Website <input name="website" autocomplete="off" tabindex="-1"></label></div>
        <div class="field">
          <label for="contact-email">Je e-mailadres</label>
          <input id="contact-email" name="email" type="email" autocomplete="email" maxlength="254" value="${escapeHtml(email)}" required>
        </div>
        <div class="field">
          <label for="contact-message">Je bericht</label>
          <textarea id="contact-message" name="message" rows="6" maxlength="${MAX_MESSAGE_LENGTH}" required>${escapeHtml(message)}</textarea>
        </div>
        <div><button class="button" type="submit">Verstuur je bericht</button></div>
      </form>
    </section>`,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

async function readContactForm(request: Request): Promise<URLSearchParams> {
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_FORM_BYTES ||
      request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    throw new Error('Ongeldig contactformulier.');
  }
  let bytes = 0;
  const limitedBody = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_FORM_BYTES) controller.error(new Error('Contactformulier te groot.'));
      else controller.enqueue(chunk);
    },
  }));
  return new URLSearchParams(await new Response(limitedBody).text());
}

export async function handleContact(request: Request, env: Env): Promise<Response> {
  if (request.method === 'GET' || request.method === 'HEAD') return contactPage(env);
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  if (!isSameOrigin(request, env)) {
    return contactPage(env, { status: 403, error: 'Open het contactformulier op InternScout en probeer het opnieuw.' });
  }

  const data = await readContactForm(request).catch(() => null);
  const id = data?.get('request_id') ?? '';
  if (!data || !REQUEST_ID.test(id) || data.get('website')) {
    return contactPage(env, { status: 422, error: 'Open het contactformulier opnieuw om je bericht te versturen.' });
  }
  const email = data.get('email')?.trim() ?? '';
  const message = data.get('message')?.trim() ?? '';
  const fields = { id, email: email.slice(0, 254), message: message.slice(0, MAX_MESSAGE_LENGTH) };
  const replyTo = emailAddress(email);
  if (!replyTo || !message || message.length > MAX_MESSAGE_LENGTH) {
    return contactPage(env, { ...fields, status: 422, error: 'Vul een geldig e-mailadres en een bericht van maximaal 2.000 tekens in.' });
  }

  const inbox = contactInbox(env);
  try {
    if (!inbox) throw new Error('Contactinbox ontbreekt.');
    await sendMail(env, {
      to: inbox,
      replyTo,
      subject: 'Nieuw bericht via InternScout',
      text: `Van: ${replyTo}\n\n${message}`,
      idempotencyKey: `contact-${id}`,
    });
  } catch {
    return contactPage(env, { ...fields, status: 503, error: 'Je bericht kon niet worden verstuurd. Probeer het nog een keer.' });
  }

  return page({
    env, title: 'Bericht verstuurd', privatePage: true,
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Je bericht is verstuurd.</h1><p>We reageren op het e-mailadres dat je hebt opgegeven.</p></header>
      <a class="text-link" href="/">Terug naar de startpagina</a>
    </section>`,
  });
}
