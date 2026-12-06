import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, FormData, Miniflare, Response } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = 'https://internscout.example';
const accessIssuer = 'https://internscout-test.cloudflareaccess.com';
const audience = 'internscout-acceptance-test';
const adminEmail = 'beheer@example.test';
const keyId = 'internscout-test-key';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: keyId, alg: 'RS256', use: 'sig' };

const bindings = {
  SITE_URL: site,
  PAID_ENABLED: 'true',
  INTRO_ENABLED: 'true',
  LINK_SIGNING_SECRET: 'internscout-fixture-only-secret-83db7dc5cbe6c82d',
  COMPANY_NAME: 'InternScout Test',
  COMPANY_ADDRESS: 'Testadres 1, 1000 AA Testplaats',
  COMPANY_KVK: '00000000',
  CONTACT_EMAIL: 'contact@example.test',
  PRIVACY_TEXT: 'Privacytekst voor deze geautomatiseerde test.',
  CHECKOUT_TERMS: 'Voorwaarden voor deze geautomatiseerde test.',
  CHECKOUT_WITHDRAWAL: 'Bedenktijdtekst voor deze geautomatiseerde test.',
  CHECKOUT_TERMS_VERSION: 'test-1',
  MAIL_FROM: 'InternScout <stage@example.test>',
  RESEND_API_KEY: 're_test_fixture',
  STRIPE_MODE: 'test',
  STRIPE_SECRET_KEY: 'sk_test_fixture',
  STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  ACCESS_TEAM_DOMAIN: new URL(accessIssuer).hostname,
  ACCESS_AUD: audience,
  ADMIN_EMAILS: adminEmail,
};

function accessToken(changes = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: accessIssuer,
    sub: 'internscout-test-admin',
    aud: [audience],
    iat: now,
    exp: now + 600,
    email: adminEmail,
    ...changes,
  };
  const encoded = [
    { alg: 'RS256', kid: keyId, typ: 'JWT' },
    claims,
  ].map((value) => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  return `${encoded}.${sign('sha256', Buffer.from(encoded), privateKey).toString('base64url')}`;
}

async function setup(context, overrides = {}) {
  const { outputFiles: [bundle] } = await build({
    absWorkingDir: root,
    entryPoints: ['src/index.ts'],
    write: false,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    conditions: ['workerd', 'worker', 'browser'],
    external: ['cloudflare:*', 'node:*'],
  });

  const emails = [];
  const mailAttempts = [];
  const failedRecipients = new Set();
  const stripeSessions = new Map();
  const stripeRequests = new Map();
  const validAdminToken = accessToken();
  const runtime = new Miniflare(convertV4MiniflareOptions({
    name: 'internscout-e2e',
    modules: true,
    script: bundle.text,
    compatibilityDate: '2025-11-18',
    bindings: { ...bindings, ...overrides },
    d1Databases: ['DB'],
    r2Buckets: ['CVS'],
    assets: {
      directory: join(root, 'public'),
      binding: 'ASSETS',
      run_worker_first: true,
      routerConfig: { has_user_worker: true },
    },
    unsafeTriggerHandlers: true,
    logRequests: false,
    outboundService: async (request) => {
      if (request.url === `${accessIssuer}/cdn-cgi/access/certs`) {
        return Response.json({ keys: [jwk], public_cert: { kid: keyId, cert: '' }, public_certs: [] });
      }
      if (request.url === 'https://api.resend.com/emails' && request.method === 'POST') {
        assert.equal(request.headers.get('authorization'), 'Bearer re_test_fixture');
        const mail = await request.json();
        const key = request.headers.get('idempotency-key');
        assert.ok(key, 'Each real mail call should carry an idempotency key');
        const recipients = [mail.to].flat();
        mailAttempts.push({ ...mail, recipients, key });
        if (recipients.some((recipient) => failedRecipients.delete(recipient))) {
          return Response.json({ message: 'Temporary test outage' }, { status: 503 });
        }
        if (!emails.some((entry) => entry.key === key)) emails.push({ ...mail, recipients, key });
        return Response.json({ id: `test-${emails.length}` });
      }
      const stripeUrl = new URL(request.url);
      if (stripeUrl.origin === 'https://api.stripe.com') {
        assert.equal(request.headers.get('authorization'), 'Bearer sk_test_fixture');
        if (request.method === 'POST' && stripeUrl.pathname === '/v1/checkout/sessions') {
          const key = request.headers.get('idempotency-key');
          const body = await request.text();
          assert.ok(key);
          const existing = stripeRequests.get(key);
          if (existing) {
            assert.equal(body, existing.body, 'Stripe retries must have identical parameters');
            return Response.json(stripeSessions.get(existing.id));
          }
          const data = new URLSearchParams(body);
          const id = `cs_test_invite${stripeSessions.size + 1}`;
          stripeRequests.set(key, { id, body });
          const session = {
            id, url: `https://checkout.stripe.com/c/pay/${id}`, livemode: false, mode: 'payment',
            currency: 'eur', payment_status: 'unpaid', status: 'open', payment_intent: null,
            client_reference_id: data.get('client_reference_id'),
            amount_total: Number(data.get('line_items[0][price_data][unit_amount]')),
          };
          stripeSessions.set(id, session);
          return Response.json(session);
        }
        const id = stripeUrl.pathname.split('/').at(-1);
        if (stripeSessions.has(id)) return Response.json(stripeSessions.get(id));
        if (stripeUrl.pathname === '/v1/charges/ch_test_refund') {
          return Response.json({ payment_intent: 'pi_test_cs_test_invite1', refunded: true, livemode: false });
        }
      }
      throw new Error(`The integration suite did not expect an outbound request to ${request.url}`);
    },
  }));
  context.after(() => runtime.dispose());
  const db = await runtime.getD1Database('DB');
  const migrations = (await readdir(join(root, 'migrations'))).filter((file) => file.endsWith('.sql')).sort();
  for (const migration of migrations) {
    const sql = await readFile(join(root, 'migrations', migration), 'utf8');
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }

  return {
    runtime,
    db,
    bucket: await runtime.getR2Bucket('CVS'),
    emails,
    mailAttempts,
    failedRecipients,
    stripeSessions,
    async cron() {
      const { outcome } = await (await runtime.getWorker()).scheduled({ cron: '*/15 * * * *' });
      assert.equal(outcome, 'ok');
    },
    async request(path, { method = 'GET', body, admin = false, token, origin = site, headers = {} } = {}) {
      const requestHeaders = {
        ...(method === 'POST' && origin ? { Origin: origin } : {}),
        ...(admin || token ? { 'Cf-Access-Jwt-Assertion': token ?? validAdminToken } : {}),
        ...headers,
      };
      let payload = body;
      if (body instanceof FormData) {
        const multipart = new Response(body);
        requestHeaders['Content-Type'] = multipart.headers.get('Content-Type');
        payload = new Uint8Array(await multipart.arrayBuffer());
      } else if (body && typeof body !== 'string') {
        payload = new URLSearchParams(body);
      }
      return runtime.dispatchFetch(new URL(path, site).href, {
        method,
        body: payload,
        headers: requestHeaders,
        redirect: 'manual',
      });
    },
  };
}

async function expectStatus(response, expected) {
  const body = await response.text();
  const statuses = [expected].flat();
  assert.ok(statuses.includes(response.status), `Expected HTTP ${statuses.join(' or ')} but got ${response.status} for ${response.url}: ${body.slice(0, 1000)}`);
  return body;
}

function htmlValue(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, (entity) => ({
    '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>',
  })[entity]);
}

function attr(tag, name) {
  const value = tag.match(new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return value ? htmlValue(value[1] ?? value[2] ?? value[3]) : undefined;
}

function hiddenFields(html) {
  return Object.fromEntries([...html.matchAll(/<input\b[^>]*>/gi)]
    .flatMap(([tag]) => attr(tag, 'type')?.toLowerCase() === 'hidden' && attr(tag, 'name')
      ? [[attr(tag, 'name'), attr(tag, 'value') ?? '']]
      : []));
}

function matchingForm(html, required) {
  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)];
  for (const [markup] of forms) {
    const hidden = hiddenFields(markup);
    if (Object.entries(required).every(([name, value]) => hidden[name] === value)) return hidden;
  }
  assert.fail(`Missing form matching ${JSON.stringify(required)}. The page contained: ${JSON.stringify(forms.map(([markup]) => hiddenFields(markup)))}`);
}

function linkedPath(mails, pattern, recipient) {
  for (const message of [...mails].reverse()) {
    if (recipient && !message.recipients.includes(recipient)) continue;
    const match = [message.text, message.html].filter(Boolean).join('\n').match(pattern);
    if (match) return new URL(htmlValue(match[0]), site).pathname;
  }
  assert.fail(`No email contained a link matching ${pattern}`);
}

function fixturePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${pdf}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

function intakeBody(hidden, values = {}, pdf = fixturePdf()) {
  const form = new FormData();
  const fields = {
    ...hidden,
    name: 'Student Test',
    email: 'student@example.test',
    study_program: 'Informatica',
    institution: 'Universiteit Test',
    level: 'wo',
    linkedin_url: 'https://www.linkedin.com/in/student-test',
    placement_type: 'masterthesis',
    subject: 'Data en toegankelijkheid',
    start_period: '2027-02',
    duration: '6 maanden',
    region: 'Amsterdam',
    transport: 'ov',
    max_travel_minutes: '45',
    education_requirements: 'Een begeleider met onderzoekservaring',
    current_applications: 'Een lopende aanvraag bij een zelfstandig gevonden organisatie',
    motivation: 'Ik wil werken aan betrouwbare, toegankelijke dataproducten.',
    ...values,
  };
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set('cv', new Blob([pdf], { type: 'application/pdf' }), 'student-test.pdf');
  return form;
}

function dateAfter(days) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function application(runtime, options = {}) {
  const signupPage = await expectStatus(await runtime.request('/aanmelden'), 200);
  const fields = hiddenFields(signupPage);
  assert.match(fields.submission_id, /^[0-9a-f-]{36}$/i);
  const submit = (values, pdf) => runtime.request('/aanmelden', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: intakeBody(fields, { ...options, ...values }, pdf),
  });
  const result = await expectStatus(await submit(), [200, 201]);
  const email = options.email ?? 'student@example.test';
  const stored = await runtime.db.prepare('SELECT * FROM applications WHERE email = ?').bind(email).first();
  assert.ok(stored?.stored_at, `Application was not fully saved: ${result}`);
  return { stored, submit };
}

async function adminForm(runtime, applicationId) {
  const html = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  return matchingForm(html, { applicationId });
}

async function adminPost(runtime, form, fields = {}, expected = [200, 302, 303]) {
  const response = await runtime.request('/beheer', { admin: true, method: 'POST', body: { ...form, ...fields } });
  return expectStatus(response, expected);
}

test('intake validates the PDF, retains the same submission, retries mail, and works with paid orders disabled', async (context) => {
  const runtime = await setup(context, { PAID_ENABLED: 'false' });
  const signupPage = await expectStatus(await runtime.request('/aanmelden'), 200);
  const hidden = hiddenFields(signupPage);
  const email = 'mail-retry@example.test';
  const submit = (values, pdf, origin) => runtime.request('/aanmelden', {
    method: 'POST',
    origin,
    headers: { Accept: 'application/json' },
    body: intakeBody(hidden, { email, ...values }, pdf),
  });

  await expectStatus(await submit({}, 'Dit is geen PDF, ook met de juiste extensie.'), [400, 422]);
  await expectStatus(await submit({ placement_type: 'traineeship' }), [400, 422]);
  await expectStatus(await submit({}, fixturePdf(), 'https://extern.example'), [400, 403]);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 0);
  assert.deepEqual((await runtime.bucket.list()).objects, []);
  assert.equal(runtime.mailAttempts.length, 0);

  runtime.failedRecipients.add(email);
  const initialReceipt = await expectStatus(await submit(), [200, 201, 202]);
  const [stored] = (await runtime.db.prepare('SELECT * FROM applications').all()).results;
  assert.ok(stored.stored_at, `Savings were not reported correctly: ${initialReceipt}`);
  assert.equal(stored.email_sent_at, null, 'A failed provider call is not a successful mail delivery');
  assert.equal(runtime.mailAttempts.length, 1);
  assert.equal(runtime.emails.length, 0);

  await expectStatus(await submit(), [200, 201, 202]);
  await runtime.db.prepare('UPDATE applications SET email_next_attempt_at = ? WHERE id = ?')
    .bind('2020-01-01T00:00:00.000Z', stored.id).run();
  await runtime.cron();
  await runtime.cron();
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 1);
  assert.equal((await runtime.bucket.list()).objects.length, 1);
  assert.equal(runtime.emails.length, 1);
  assert.equal(runtime.mailAttempts.length, 2);
  assert.equal(runtime.mailAttempts[0].key, runtime.mailAttempts[1].key);

  const intro = linkedPath(runtime.emails, /https:\/\/internscout\.example\/aanmelden\/kennismaken\/[A-Za-z0-9_.-]+/, email);
  const introPage = await expectStatus(await runtime.request(intro), 200);
  assert.match(introPage, /Vraag een kennismaking aan/i);
  assert.equal(await runtime.db.prepare('SELECT introduction_requested_at FROM applications WHERE id = ?').bind(stored.id).first('introduction_requested_at'), null);
  const introForm = hiddenFields(introPage);
  await expectStatus(await runtime.request(intro, { method: 'POST', body: introForm }), [200, 302, 303]);
  const admin = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  assert.match(admin, /Kennismaking gevraagd/);
  assert.match(admin, /Online betalen is uitgeschakeld/i);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM invitation_orders').first('count'), 0);
});

const invitationPattern = /https:\/\/internscout\.example\/uitnodiging\/[A-Za-z0-9_-]+/;
const invitationFields = {
  company: 'Vertrouwelijk Bedrijf',
  senderName: 'Contactpersoon Test',
  senderEmail: 'contact@bedrijf.example',
  placementType: 'Onderzoeksstage',
  region: 'Amsterdam',
  interviewDate: dateAfter(5),
  interviewTime: '15:30',
  original: 'We nodigen jou graag uit voor een gesprek. Dit is de originele uitnodiging.',
  confirmed: 'yes',
};

async function register(runtime, app, fields = {}) {
  const form = await adminForm(runtime, app.id);
  await adminPost(runtime, form, { ...invitationFields, ...fields });
  return { path: linkedPath(runtime.emails, invitationPattern, app.email.trim().toLowerCase()), form };
}

async function post(runtime, path, intent, fields = {}, expected = 200) {
  const html = await expectStatus(await runtime.request(path), 200);
  const form = matchingForm(html, { intent });
  const result = await runtime.request(path, { method: 'POST', body: { ...form, ...fields } });
  if (expected === 303) {
    await expectStatus(result, 303);
    return new URL(result.headers.get('location')).pathname.split('/').at(-1);
  }
  return expectStatus(result, expected);
}

function markPaid(runtime, id) {
  const checkout = runtime.stripeSessions.get(id);
  assert.ok(checkout);
  Object.assign(checkout, {
    status: 'complete',
    payment_status: 'paid',
    payment_intent: { id: `pi_test_${id}`, latest_charge: { refunded: false } },
  });
}

function webhook(runtime, id, type = 'checkout.session.completed', signed = true) {
  const raw = JSON.stringify({ livemode: false, type, data: { object: { id } } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', signed ? 'whsec_fixture' : 'wrong').update(`${timestamp}.${raw}`).digest('hex');
  return runtime.request('/stripe/webhook', {
    method: 'POST', body: raw,
    headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}`, 'Content-Type': 'application/json' },
  });
}

async function amounts(runtime, student) {
  const { results } = await runtime.db.prepare('SELECT amount_cents, paid_at FROM invitation_orders WHERE student_key = ?')
    .bind(student).all();
  return results.filter(order => order.paid_at).map(order => order.amount_cents).sort((a, b) => a - b);
}

test('een bevestigde betaling toont uitnodigingen, plaatsing vereist expliciete bevestiging en het totaal is €50', async context => {
  const runtime = await setup(context);
  const { stored } = await application(runtime);
  const student = stored.email;
  const rejected = [401, 403, 404];
  await expectStatus(await runtime.request('/beheer'), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ email: 'outsider@example.test' }) }), rejected);
  await expectStatus(await runtime.request(`/beheer/cv/${stored.id}`), rejected);
  assert.equal(await expectStatus(await runtime.request(`/beheer/cv/${stored.id}`, { admin: true }), 200), fixturePdf());
  const home = await expectStatus(await runtime.request('/'), 200);
  assert.doesNotMatch(home, /Persoonlijke stagezoekdienst|Na het eerste gevoerde gesprek/);
  assert.match(home, /Veelgestelde vragen/);
  assert.match(home, /één keer €5.*€45 extra.*maximaal €50/);

  const firstForm = await adminForm(runtime, stored.id);
  await adminPost(runtime, firstForm, { ...invitationFields, confirmed: '' }, 400);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM invitations').first('count'), 0);
  const { path, form } = await register(runtime, stored);
  await adminPost(runtime, form, invitationFields);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM invitations').first('count'), 1);
  const inviteMail = runtime.emails.at(-1);
  assert.doesNotMatch(inviteMail.text, /Vertrouwelijk Bedrijf|originele uitnodiging/);

  const preview = await expectStatus(await runtime.request(path), 200);
  assert.match(preview, /Onderzoeksstage.*Amsterdam.*15:30/s);
  assert.doesNotMatch(preview, /Vertrouwelijk Bedrijf|originele uitnodiging|contact@bedrijf.example/);
  assert.match(preview, /Betaal €5 en bekijk mijn uitnodiging/);
  assert.doesNotMatch(preview, /name="(?:agreement|directDelivery)"[^>]*checked/);
  await expectStatus(await runtime.request(`/uitnodiging/${'x'.repeat(43)}`), 404);
  const expiry = await runtime.db.prepare('SELECT token_expires_at FROM invitations WHERE id = ?').bind(form.mutationId).first('token_expires_at');
  await runtime.db.prepare('UPDATE invitations SET token_expires_at = ? WHERE id = ?').bind(Date.now() - 1, form.mutationId).run();
  await expectStatus(await runtime.request(path), 404);
  await runtime.db.prepare('UPDATE invitations SET token_expires_at = ? WHERE id = ?').bind(expiry, form.mutationId).run();
  await post(runtime, path, 'unlock', {}, 400);
  assert.equal(runtime.stripeSessions.size, 0);
  const [first, repeated] = await Promise.all([
    post(runtime, path, 'unlock', { agreement: 'yes', directDelivery: 'yes' }, 303),
    post(runtime, path, 'unlock', { agreement: 'yes', directDelivery: 'yes' }, 303),
  ]);
  assert.equal(first, repeated);
  assert.equal(runtime.stripeSessions.size, 1);
  const access = await runtime.db.prepare('SELECT * FROM invitation_orders WHERE kind = ?').bind('access').first();
  assert.match(access.agreement_copy, /Ik betaal één keer €5.*schriftelijk.*binnen zeven dagen/s);
  assert.ok(access.accepted_at && access.invitation_id);
  await assert.rejects(() => runtime.db.prepare('UPDATE invitation_orders SET agreement_copy = ? WHERE id = ?').bind('gewijzigd', access.id).run(), /immutable/);

  await expectStatus(await webhook(runtime, first), 204);
  const premature = await expectStatus(await runtime.request(`${path}?betaling=controleren`), 200);
  assert.doesNotMatch(premature, /Vertrouwelijk Bedrijf|originele uitnodiging/);
  markPaid(runtime, first);
  await expectStatus(await webhook(runtime, first, 'checkout.session.completed', false), 400);
  assert.deepEqual(await amounts(runtime, student), []);
  runtime.stripeSessions.get(first).amount_total = 600;
  await expectStatus(await webhook(runtime, first), 204);
  assert.deepEqual(await amounts(runtime, student), []);
  runtime.stripeSessions.get(first).amount_total = 500;
  await expectStatus(await webhook(runtime, first), 204);
  await expectStatus(await webhook(runtime, first), 204);
  const original = await expectStatus(await runtime.request(path), 200);
  assert.match(original, /Vertrouwelijk Bedrijf.*contact@bedrijf.example.*originele uitnodiging/s);
  assert.equal(runtime.emails.filter(mail => /Bevestiging van je betaling van €5 aan/.test(mail.subject)).length, 1);
  assert.match(runtime.emails.at(-1).text, /Ik betaal één keer €5.*Ik verzoek InternScout/s);

  const sameStudent = (await application(runtime, { email: student.toUpperCase() })).stored;
  const next = await register(runtime, sameStudent, { company: 'Volgende werkgever' });
  assert.match(await expectStatus(await runtime.request(next.path), 200), /Volgende werkgever/);
  assert.equal(runtime.stripeSessions.size, 1);
  for (const outcome of ['held', 'offer', 'accepted', 'independent']) {
    await post(runtime, path, 'outcome', { outcome });
    assert.deepEqual(await amounts(runtime, student), [500]);
    assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM invitation_placements').first('count'), 0);
  }
  await post(runtime, path, 'confirm-placement', { written: 'yes', schoolApproval: 'pending' });
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM invitation_placements').first('count'), 0);
  assert.equal(runtime.stripeSessions.size, 1);
  await post(runtime, path, 'confirm-placement', { written: 'yes', schoolApproval: 'approved' });
  const otherInvite = await expectStatus(await runtime.request(next.path), 200);
  assert.match(otherInvite, /al een stageovereenkomst bij een andere uitnodiging/);
  assert.doesNotMatch(otherInvite, /name="intent" value="(?:confirm-placement|pay-placement)"/);
  const payment = await post(runtime, path, 'pay-placement', {}, 303);
  assert.equal(await post(runtime, path, 'pay-placement', {}, 303), payment);
  assert.equal(runtime.stripeSessions.get(payment).amount_total, 4500);
  assert.equal(runtime.stripeSessions.size, 2);
  markPaid(runtime, payment);
  await expectStatus(await webhook(runtime, payment), 204);
  await expectStatus(await webhook(runtime, payment), 204);
  assert.deepEqual(await amounts(runtime, student), [500, 4500]);
  assert.match(await expectStatus(await runtime.request(path), 200), /In totaal heb je €50 betaald/);
});

test('zonder verzoek om directe levering ziet de student de uitnodiging pas na de bedenktijd', async context => {
  const runtime = await setup(context);
  const { stored } = await application(runtime);
  const { path } = await register(runtime, stored);
  const checkout = await post(runtime, path, 'unlock', { agreement: 'yes' }, 303);
  markPaid(runtime, checkout);
  const delayed = await expectStatus(await runtime.request(`${path}?betaling=controleren`), 200);
  assert.match(delayed, /Je betaling van €5 is bevestigd/);
  assert.doesNotMatch(delayed, /Vertrouwelijk Bedrijf/);
  const row = await runtime.db.prepare('SELECT direct_delivery, agreement_copy FROM invitation_orders').first();
  assert.equal(row.direct_delivery, 0);
  assert.match(row.agreement_copy, /levering na de bedenktijd/);
  await runtime.db.prepare('UPDATE invitation_orders SET paid_at = ?').bind(Date.now() - 16 * 86_400_000).run();
  assert.match(await expectStatus(await runtime.request(path), 200), /Vertrouwelijk Bedrijf/);
  await expectStatus(await webhook(runtime, 'ch_test_refund', 'charge.refunded'), 204);
  assert.doesNotMatch(await expectStatus(await runtime.request(path), 200), /Vertrouwelijk Bedrijf/);
});

test('zonder Stripe-instellingen wordt een uitnodiging nooit als betaald getoond', async context => {
  const runtime = await setup(context, { STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' });
  const { stored } = await application(runtime);
  const { path } = await register(runtime, stored);
  const preview = await expectStatus(await runtime.request(path), 200);
  assert.match(preview, /Online betalen is op dit moment niet beschikbaar/);
  assert.doesNotMatch(preview, /Vertrouwelijk Bedrijf|Betaal €5/);
  assert.equal(runtime.stripeSessions.size, 0);
});
