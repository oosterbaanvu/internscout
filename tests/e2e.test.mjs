import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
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

const cvInbox = 'cv@example.test';
const gmailUrl = 'https://script.google.com/macros/s/test-deployment/exec';
const gmailResultUrl = 'https://script.googleusercontent.com/macros/echo';
const gmailSecret = 'ab'.repeat(32);

const bindings = {
  SITE_URL: site,
  PAID_ENABLED: 'true',
  PAYMENT_IBAN: 'NL00TEST0123456789',
  PAYMENT_NAME: 'InternScout Test',
  COMPANY_NAME: 'InternScout Test',
  COMPANY_ADDRESS: 'Testadres 1, 1000 AA Testplaats',
  COMPANY_KVK: '00000000',
  CONTACT_EMAIL: 'contact@example.test',
  PRIVACY_TEXT: 'Privacytekst voor deze geautomatiseerde test.',
  AGREEMENT_TERMS: 'Voorwaarden voor deze geautomatiseerde test.',
  AGREEMENT_WITHDRAWAL: 'Bedenktijdtekst voor deze geautomatiseerde test.',
  AGREEMENT_VERSION: 'test-1',
  MAIL_FROM: 'InternScout <stage@example.test>',
  CV_INBOX: cvInbox,
  RESEND_API_KEY: 're_test_fixture',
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

async function gmailWebApp(sendEmail) {
  const properties = new Map([['GMAIL_WEB_APP_SECRET', gmailSecret]]);
  const source = await readFile(join(root, 'tools/gmail-relay.gs'), 'utf8');
  return runInNewContext(`${source}\ndoPost`, {
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (key) => properties.get(key),
      getProperties: () => Object.fromEntries(properties),
      setProperty: (key, value) => properties.set(key, value),
      deleteProperty: (key) => properties.delete(key),
    }) },
    Utilities: {
      Charset: { UTF_8: 'utf8' },
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeHmacSha256Signature: (value, key) => [...createHmac('sha256', key).update(value).digest()],
      computeDigest: (algorithm, value) => [...createHash(algorithm).update(value).digest()],
      base64Decode: (value) => Buffer.from(value, 'base64'),
      newBlob: (bytes, type, filename) => ({ bytes, type, filename }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    MailApp: { getRemainingDailyQuota: () => 100, sendEmail },
    ContentService: { createTextOutput: (body) => ({ setMimeType: () => body }), MimeType: { JSON: 'json' } },
  });
}

async function setup(context, overrides = {}, { migrate = true } = {}) {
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
  const gmailResults = new Map();
  const gmail = overrides.GMAIL_WEB_APP_URL ? await gmailWebApp((mail) => emails.push(mail)) : null;
  const validAdminToken = accessToken();
  const runtime = new Miniflare(convertV4MiniflareOptions({
    name: 'internscout-e2e',
    modules: true,
    script: bundle.text,
    compatibilityDate: '2025-11-18',
    bindings: { ...bindings, ...overrides },
    d1Databases: ['DB'],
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
      if (gmail && request.url === gmailUrl && request.method === 'POST') {
        const contents = await request.text();
        const mail = JSON.parse(JSON.parse(contents).payload);
        const result = gmail({ postData: { contents } });
        mailAttempts.push(mail);
        const location = `${gmailResultUrl}?receipt=${mailAttempts.length}`;
        gmailResults.set(location, failedRecipients.delete(mail.to) ? new Response('Temporary failure', { status: 503 }) : new Response(result));
        return new Response(null, { status: 302, headers: { Location: location } });
      }
      if (gmailResults.has(request.url)) {
        assert.equal(request.method, 'GET');
        assert.equal(await request.text(), '', 'The signed payload must never be forwarded to the result URL');
        const result = gmailResults.get(request.url);
        gmailResults.delete(request.url);
        return result;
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
      throw new Error(`The integration suite did not expect an outbound request to ${request.url}`);
    },
  }));
  context.after(() => runtime.dispose());
  const db = await runtime.getD1Database('DB');
  const migrations = (await readdir(join(root, 'migrations'))).filter((file) => file.endsWith('.sql')).sort();
  for (const migration of migrate ? migrations : []) {
    const sql = await readFile(join(root, 'migrations', migration), 'utf8');
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }

  return {
    runtime,
    db,
    emails,
    mailAttempts,
    failedRecipients,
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
      } else if (body) {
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
    phone: '06 12345678',
    study_program: 'Informatica',
    institution: 'Universiteit Test',
    level: 'Wo',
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

async function adminForm(runtime, applicationId, intent, extras = {}) {
  const html = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  return matchingForm(html, { applicationId, intent, ...extras });
}

async function adminPost(runtime, form, fields = {}, expected = 200) {
  const response = await runtime.request('/beheer', { admin: true, method: 'POST', body: { ...form, ...fields } });
  return expectStatus(response, expected);
}

const agreementLink = /https:\/\/internscout\.example\/opdracht\/[A-Za-z0-9_-]{43}/;
const offerLink = /https:\/\/internscout\.example\/aanbod\/[A-Za-z0-9_-]{43}/;
const surveyLink = /https:\/\/internscout\.example\/gesprek\/[A-Za-z0-9_-]{43}/;
const teaser = 'Datateam van een middelgroot softwarebedrijf dat dashboards bouwt voor zorginstellingen.';

function local(days, time = '10:00') {
  return `${dateAfter(days)}T${time}`;
}

async function adminPage(runtime) {
  return expectStatus(await runtime.request('/beheer', { admin: true }), 200);
}

function mailsWithSubject(runtime, subject) {
  return runtime.emails.filter((mail) => mail.subject === subject);
}

async function acceptedAgreement(runtime, options = {}) {
  const { stored } = await application(runtime, options);
  const form = await adminForm(runtime, stored.id, 'agreement');
  await adminPost(runtime, form, { startDate: dateAfter(-2), endDate: dateAfter(60), profile: 'Stage data-analyse rond Amsterdam.' });
  const path = linkedPath(runtime.emails, agreementLink, stored.email);
  const agreementPage = await expectStatus(await runtime.request(path), 200);
  await expectStatus(await runtime.request(path, { method: 'POST', body: { ...matchingForm(agreementPage, { intent: 'accept' }), earlyStart: 'on' } }), 200);
  return { applicationId: stored.id, agreementId: form.mutationId, email: stored.email };
}

async function sendOffer(runtime, applicationId, company, changes = {}, expected = 200) {
  const form = await adminForm(runtime, applicationId, 'offer');
  const values = {
    company, title: 'Stage data-analyse', teaser, location: 'Amsterdam',
    scheduledAt: local(5), respondBefore: local(2), ...changes,
  };
  const html = await adminPost(runtime, form, values, expected);
  return { id: form.mutationId, form, values, html };
}

async function studentAccepts(runtime, email) {
  const path = linkedPath(runtime.emails, offerLink, email);
  const page = await expectStatus(await runtime.request(path), 200);
  const html = await expectStatus(await runtime.request(path, { method: 'POST', body: matchingForm(page, { intent: 'accept' }) }), 200);
  return { path, html };
}

async function offerRow(runtime, id) {
  return runtime.db.prepare('SELECT * FROM interview_offers WHERE id = ?').bind(id).first();
}

test('intake validates the PDF and phone number, saves once, retries mail, and works with proposals disabled', async (context) => {
  const runtime = await setup(context, {
    PAID_ENABLED: 'false',
    TRUSTPILOT_REVIEW_URL: 'https://nl.trustpilot.com/review/internscout.example',
    GOOGLE_REVIEW_URL: 'https://g.page/r/example/review',
  });
  const experiences = await expectStatus(await runtime.request('/ervaringen'), 200);
  assert.match(experiences, /href="https:\/\/nl.trustpilot.com\/review\/internscout.example"/);
  assert.match(experiences, /href="https:\/\/g.page\/r\/example\/review"/);
  const signupPage = await expectStatus(await runtime.request('/aanmelden'), 200);
  assert.match(signupPage, /name="phone"[^>]*type="tel"|type="tel"[^>]*name="phone"/);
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
  await expectStatus(await submit({ phone: 'bel me maar' }), 422);
  await expectStatus(await submit({ level: 'Mbo 4' }), 422);
  await expectStatus(await submit({}, fixturePdf(), 'https://extern.example'), [400, 403]);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 0);
  assert.equal(runtime.mailAttempts.length, 0);

  runtime.failedRecipients.add(cvInbox);
  await expectStatus(await submit(), 503);
  assert.equal(await runtime.db.prepare('SELECT stored_at FROM applications').first('stored_at'), null);
  assert.equal(runtime.emails.length, 0, 'No student confirmation if the CV could not be sent');

  runtime.failedRecipients.add(email);
  const initialReceipt = await expectStatus(await submit(), [200, 201, 202]);
  const [stored] = (await runtime.db.prepare('SELECT * FROM applications').all()).results;
  assert.ok(stored.stored_at, `Savings were not reported correctly: ${initialReceipt}`);
  assert.equal(stored.phone, '06 12345678');
  assert.equal(stored.email_sent_at, null, 'A failed provider call is not a successful mail delivery');
  assert.equal(runtime.mailAttempts.length, 3);
  assert.equal(runtime.emails.length, 1);
  const forwardedCv = runtime.emails[0];
  assert.deepEqual(forwardedCv.recipients, [cvInbox]);
  assert.equal(forwardedCv.subject, 'Aanmelding Student Test · InternScout');
  assert.match(forwardedCv.text, /Telefoonnummer\n06 12345678/);
  assert.equal(forwardedCv.attachments[0].filename, 'student-test.pdf');
  assert.equal(Buffer.from(forwardedCv.attachments[0].content, 'base64').toString(), fixturePdf());
  assert.equal(runtime.mailAttempts[0].key, runtime.mailAttempts[1].key);

  await expectStatus(await submit(), [200, 201, 202]);
  await runtime.db.prepare('UPDATE applications SET email_next_attempt_at = ? WHERE id = ?')
    .bind('2020-01-01T00:00:00.000Z', stored.id).run();
  await runtime.cron();
  await runtime.cron();
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 1);
  assert.equal(runtime.emails.length, 2);
  assert.equal(runtime.mailAttempts.length, 4);
  assert.equal(runtime.mailAttempts[2].key, runtime.mailAttempts[3].key);
  const confirmation = runtime.emails.find((mail) => mail.recipients.includes(email));
  assert.equal(confirmation.attachments, undefined);
  assert.equal(confirmation.subject, 'Je aanmelding bij InternScout');
  assert.match(confirmation.text, /^Hoi Student,/);
  assert.match(confirmation.text, /We bellen je binnen een paar werkdagen/);

  const admin = await adminPage(runtime);
  assert.match(admin, /Voorstellen versturen staat uit/);
  assert.doesNotMatch(admin, /Mail het voorstel/);
  const call = matchingForm(admin, { applicationId: stored.id, intent: 'call' });
  await adminPost(runtime, call, { outcome: 'no-answer' });
  assert.equal(await runtime.db.prepare('SELECT call_outcome FROM applications').first('call_outcome'), 'no-answer');
  await adminPost(runtime, { ...call, intent: 'agreement' }, { startDate: dateAfter(0), endDate: dateAfter(30), profile: 'Test' }, 400);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM agreements').first('count'), 0);
});

test('without the database tables an application still reaches the inbox', async (context) => {
  const runtime = await setup(context, {}, { migrate: false });
  const hidden = hiddenFields(await expectStatus(await runtime.request('/aanmelden'), 200));
  const result = await expectStatus(await runtime.request('/aanmelden', {
    method: 'POST', headers: { Accept: 'application/json' }, body: intakeBody(hidden),
  }), 200);
  assert.match(result, /We bellen je binnen een paar werkdagen/);
  assert.equal(runtime.emails.length, 1);
  assert.deepEqual(runtime.emails[0].recipients, [cvInbox]);
  assert.match(runtime.emails[0].text, /Telefoonnummer\n06 12345678/);
  assert.equal(Buffer.from(runtime.emails[0].attachments[0].content, 'base64').toString(), fixturePdf());
});

test('Gmail receives the CV and application once, even if its first receipt is lost', async (context) => {
  const runtime = await setup(context, {
    GMAIL_WEB_APP_URL: gmailUrl,
    GMAIL_WEB_APP_SECRET: gmailSecret,
    RESEND_API_KEY: '',
    MAIL_FROM: '',
  });
  const hidden = hiddenFields(await expectStatus(await runtime.request('/aanmelden'), 200));
  const submit = () => runtime.request('/aanmelden', { method: 'POST', body: intakeBody(hidden) });
  runtime.failedRecipients.add(cvInbox);
  await expectStatus(await submit(), 503);
  assert.equal(runtime.emails.length, 1);
  assert.equal(await runtime.db.prepare('SELECT stored_at FROM applications').first('stored_at'), null);

  await expectStatus(await submit(), 200);
  await expectStatus(await submit(), 200);
  assert.equal(runtime.mailAttempts.length, 3);
  assert.equal(runtime.mailAttempts[0].idempotencyKey, runtime.mailAttempts[1].idempotencyKey);
  const [cv, confirmation] = runtime.emails;
  assert.equal(runtime.emails.length, 2);
  assert.equal(cv.to, cvInbox);
  assert.equal(cv.attachments[0].filename, 'student-test.pdf');
  assert.equal(cv.attachments[0].bytes.toString(), fixturePdf());
  assert.match(cv.body, /Richting of onderwerp\nData en toegankelijkheid/);
  assert.match(cv.body, /Telefoonnummer\n06 12345678/);
  assert.equal(confirmation.to, 'student@example.test');
  assert.equal(confirmation.name, 'InternScout');
  assert.match(confirmation.body, /€50/);
  assert.equal(confirmation.attachments, undefined);
});

test('email-only intake forwards remarks and the CV, and hides the private pages', async (context) => {
  const runtime = await setup(context, {
    INTAKE_EMAIL_ONLY: 'true',
    GMAIL_WEB_APP_URL: gmailUrl,
    GMAIL_WEB_APP_SECRET: gmailSecret,
  }, { migrate: false });
  const home = await expectStatus(await runtime.request('/'), 200);
  assert.ok(home.includes('href="/contact">Contact</a>'));
  assert.ok(!home.includes(cvInbox));
  assert.match(home, /<h1 id="hoofdkop">Wij zoeken je stage of afstudeeropdracht\.<\/h1>/);
  assert.deepEqual([...home.matchAll(/<dt>(€\d+)<\/dt>/g)].map(([, price]) => price), ['€0', '€5', '€50']);
  assert.doesNotMatch(home, /<script/);
  const signupPage = await expectStatus(await runtime.request('/aanmelden'), 200);
  assert.match(signupPage, /Waar heb je al gesolliciteerd\?/);
  assert.match(signupPage, /Opmerkingen/);
  await expectStatus(await runtime.request('/beheer', { admin: true }), 404);
  await expectStatus(await runtime.request(`/aanbod/${'x'.repeat(43)}`), 404);
  const hidden = hiddenFields(signupPage);
  const remark = 'Ik kan alleen op maandag en dinsdag.';
  const submit = (questions = remark) => runtime.request('/aanmelden', {
    method: 'POST',
    body: intakeBody(hidden, { questions }),
  });
  await expectStatus(await submit('x'.repeat(2001)), 422);
  assert.equal(runtime.mailAttempts.length, 0);
  runtime.failedRecipients.add(cvInbox);
  await expectStatus(await submit(), 503);
  assert.match(await expectStatus(await submit(), 200), /We bellen je binnen een paar werkdagen\./);
  assert.equal(runtime.emails.length, 1);
  assert.equal(runtime.emails[0].to, cvInbox);
  assert.ok(runtime.emails[0].body.includes(`Opmerkingen\n${remark}`));
  assert.equal(runtime.emails[0].attachments[0].bytes.toString(), fixturePdf());
  await runtime.cron();
});

test('contact sends a single message to the private inbox and lets the owner reply', async (context) => {
  const runtime = await setup(context, {
    INTAKE_EMAIL_ONLY: 'true',
    GMAIL_WEB_APP_URL: gmailUrl,
    GMAIL_WEB_APP_SECRET: gmailSecret,
  }, { migrate: false });
  const form = await expectStatus(await runtime.request('/contact'), 200);
  assert.ok(!form.includes(cvInbox));
  assert.match(form, /Je e-mailadres/);
  assert.match(form, /Je bericht/);
  const email = 'visitor@example.test';
  const message = 'Kan ik me ook aanmelden voor een onderzoeksstage?';
  const body = { ...hiddenFields(form), email, message, to: 'another-recipient@example.test' };
  await expectStatus(await runtime.request('/contact', { method: 'POST', body, origin: 'https://extern.example' }), 403);
  await expectStatus(await runtime.request('/contact', { method: 'POST', body: { ...body, email: 'ongeldig' } }), 422);
  await expectStatus(await runtime.request('/contact', { method: 'POST', body: { ...body, website: 'ingevuld' } }), 422);
  assert.equal(runtime.mailAttempts.length, 0);

  runtime.failedRecipients.add(cvInbox);
  const failed = await expectStatus(await runtime.request('/contact', { method: 'POST', body }), 503);
  assert.ok(failed.includes(message));
  assert.ok(!failed.includes(cvInbox));
  const success = await expectStatus(await runtime.request('/contact', { method: 'POST', body }), 200);
  assert.match(success, /Je bericht is verstuurd\./);
  assert.ok(!success.includes(cvInbox));
  assert.equal(runtime.emails.length, 1);
  assert.equal(runtime.emails[0].to, cvInbox);
  assert.equal(runtime.emails[0].replyTo, email);
  assert.ok(runtime.emails[0].body.includes(message));
});

test('the Gmail web app rejects an unsigned mail request', async () => {
  const gmail = await gmailWebApp(() => assert.fail('Unsigned request reached Gmail'));
  const timestamp = String(Date.now());
  const payload = JSON.stringify({ to: cvInbox, subject: 'Test', text: 'Test', idempotencyKey: 'test' });
  const contents = JSON.stringify({ timestamp, payload, signature: '0'.repeat(64) });
  assert.equal(gmail({ postData: { contents } }), '{"ok":false}');
});

test('admin access, call notes, the proposal and the outreach list', async (context) => {
  const runtime = await setup(context, { GOOGLE_REVIEW_URL: 'https://g.page.invalid/review' });
  assert.doesNotMatch(await expectStatus(await runtime.request('/ervaringen'), 200), /Schrijf een review/);
  const { stored, submit } = await application(runtime, { level: 'Mbo' });
  assert.equal(stored.education_level, 'Mbo');
  const email = stored.email;
  const applicationId = stored.id;
  const confirmationMail = runtime.emails.find((mail) => mail.recipients.includes(email));
  assert.equal(confirmationMail.subject, 'Je aanmelding bij InternScout');
  assert.match(confirmationMail.text, /We bellen je binnen een paar werkdagen/);
  assert.match(confirmationMail.text, /dan betaal je €5. Daarna krijg je de naam van het bedrijf/);
  assert.match(confirmationMail.text, /nooit meer dan €50/);
  await expectStatus(await submit(), [200, 201, 202]);
  assert.equal(runtime.emails.length, 2, 'A duplicate registration cannot resend the CV or confirmation');
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 1);

  const rejected = [401, 403, 404];
  await expectStatus(await runtime.request('/beheer'), rejected);
  await expectStatus(await runtime.request('/beheer', { headers: { 'Cf-Access-Authenticated-User-Email': adminEmail } }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ email: 'outsider@example.test' }) }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ aud: ['another-application'] }) }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ exp: Math.floor(Date.now() / 1000) - 30 }) }), rejected);
  const admin = await adminPage(runtime);
  assert.match(admin, /Data en toegankelijkheid/);
  assert.match(admin, /href="tel:0612345678"/);
  assert.match(admin, /Het cv staat in je inbox/);
  await expectStatus(await runtime.request(`/beheer/cv/${applicationId}`), rejected);
  await expectStatus(await runtime.request(`/beheer/cv/${applicationId}`, { admin: true }), 404);

  const home = await expectStatus(await runtime.request('/'), 200);
  assert.ok(!home.includes(email) && !home.includes(stored.name));
  assert.deepEqual([...home.matchAll(/<dt>(€\d+)<\/dt>/g)].map(([, price]) => price), ['€0', '€5', '€50']);
  const asset = await runtime.request('/site.css');
  assert.match(asset.headers.get('content-type') ?? '', /text\/css/);
  await expectStatus(asset, 200);
  assert.match(await expectStatus(await runtime.request('/robots.txt'), 200), /Disallow: \/aanbod\/\nDisallow: \/gesprek\//);

  const call = await adminForm(runtime, applicationId, 'call');
  const callNote = 'Gemotiveerd. Zoekt iets met data, liefst in Amsterdam.';
  await adminPost(runtime, call, { outcome: 'misschien' }, 400);
  assert.match(await adminPost(runtime, call, { outcome: 'serious', note: callNote }), /Het belgesprek is opgeslagen/);
  assert.equal(await runtime.db.prepare('SELECT call_outcome FROM applications WHERE id = ?').bind(applicationId).first('call_outcome'), 'serious');
  assert.ok((await adminPage(runtime)).includes(callNote));
  const early = await adminPost(runtime, { ...call, intent: 'outreach-add', mutationId: randomUUID() }, { companies: 'Bedrijf A', sentOn: dateAfter(0) }, 400);
  assert.match(early, /nog niet geaccepteerd/);

  const agreementForm = await adminForm(runtime, applicationId, 'agreement');
  const agreementFields = { startDate: dateAfter(-2), endDate: dateAfter(60), profile: 'Mbo-stage data en toegankelijkheid in Amsterdam.' };
  await adminPost(runtime, agreementForm, agreementFields);
  await adminPost(runtime, agreementForm, agreementFields);
  const firstOffer = linkedPath(runtime.emails, agreementLink, email);
  const original = await runtime.db.prepare('SELECT * FROM agreements WHERE application_id = ?').bind(applicationId).first();
  assert.equal(original.consented_at, null);
  assert.equal(runtime.emails.filter((mail) => agreementLink.test(mail.text)).length, 1);
  assert.equal(mailsWithSubject(runtime, 'Je voorstel van InternScout').length, 1);
  await expectStatus(await runtime.request(`/opdracht/${'x'.repeat(43)}`), [404, 410]);
  await runtime.db.prepare('UPDATE agreements SET token_expires_at = ? WHERE id = ?').bind('2020-01-01T00:00:00.000Z', original.id).run();
  await expectStatus(await runtime.request(firstOffer), [404, 410]);
  await runtime.db.prepare('UPDATE agreements SET token_expires_at = ? WHERE id = ?').bind(original.token_expires_at, original.id).run();

  const firstAgreementPage = await expectStatus(await runtime.request(firstOffer), 200);
  const changeForm = matchingForm(firstAgreementPage, { intent: 'change' });
  const changeNote = 'Graag ook bedrijven in Utrecht meenemen.';
  await expectStatus(await runtime.request(firstOffer, { method: 'POST', body: { ...changeForm, changeNote } }), 200);
  assert.ok((await adminPage(runtime)).includes(changeNote));

  const replacement = await adminForm(runtime, applicationId, 'agreement');
  const profile = 'Mbo-stage data en toegankelijkheid, in Amsterdam of Utrecht.';
  await adminPost(runtime, replacement, { ...agreementFields, profile });
  const agreementPath = linkedPath(runtime.emails, agreementLink, email);
  assert.notEqual(agreementPath, firstOffer);
  await expectStatus(await runtime.request(firstOffer), [404, 410]);
  const response = await runtime.request(agreementPath);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const agreementPage = await expectStatus(response, 200);
  assert.ok(agreementPage.includes(profile));
  assert.match(agreementPage, /in jouw naam bedrijven te mailen/);
  assert.match(agreementPage, /Opdracht geven met betalingsverplichting/);
  assert.match(agreementPage, /€50/);
  assert.doesNotMatch(agreementPage, /<input[^>]*name="earlyStart"[^>]*\bchecked\b/);
  const consent = { ...matchingForm(agreementPage, { intent: 'accept' }), earlyStart: 'on' };
  const agreementId = replacement.mutationId;

  await expectStatus(await runtime.request(agreementPath, { method: 'POST', origin: 'https://extern.example', body: consent }), [400, 403]);
  assert.equal(await runtime.db.prepare('SELECT consented_at FROM agreements WHERE id = ?').bind(agreementId).first('consented_at'), null);
  await Promise.all([1, 2].map(async () => {
    await expectStatus(await runtime.request(agreementPath, { method: 'POST', body: consent }), 200);
  }));
  const accepted = await runtime.db.prepare('SELECT * FROM agreements WHERE id = ?').bind(agreementId).first();
  assert.ok(accepted.consented_at);
  assert.equal(accepted.start_during_cooling_off, 1);
  await assert.rejects(() => runtime.db.prepare('UPDATE agreements SET snapshot = ? WHERE id = ?').bind('{}', agreementId).run(), /immutable/i);
  const receipt = mailsWithSubject(runtime, 'Kopie van je afspraken met InternScout');
  assert.equal(receipt.length, 1);
  assert.deepEqual(receipt[0].recipients, [email]);
  assert.ok(receipt[0].text.includes(profile));
  assert.match(receipt[0].text, /pilot-1 \/ test-1/);
  assert.match(receipt[0].text, /Akkoord gegeven op/);
  assert.match(receipt[0].text, /€50/);
  assert.match(receipt[0].text, /Bedenktijdtekst/);
  assert.match(receipt[0].text, /meteen te beginnen|tijdens de bedenktijd te beginnen/);
  const notification = mailsWithSubject(runtime, 'Akkoord: Student Test');
  assert.equal(notification.length, 1);
  assert.deepEqual(notification[0].recipients, [cvInbox]);
  const download = await runtime.request(`/beheer/akkoord/${applicationId}`, { admin: true });
  assert.match(download.headers.get('content-type') ?? '', /text\/plain/);
  assert.ok((await expectStatus(download, 200)).includes(profile));

  const outreach = await adminForm(runtime, applicationId, 'outreach-add');
  const companies = { companies: 'Bedrijf A | hr@a.example\nBedrijf B\n  bedrijf  a  \n', sentOn: dateAfter(-1) };
  assert.match(await adminPost(runtime, outreach, companies), /2 bedrijven toegevoegd\. 1 stond er al in\./);
  assert.match(await adminPost(runtime, outreach, companies), /0 bedrijven toegevoegd\. 3 stonden er al in\./);
  const rows = (await runtime.db.prepare('SELECT company, contact, status FROM outreach ORDER BY company').all()).results;
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { company: 'Bedrijf A', contact: 'hr@a.example', status: 'sent' },
    { company: 'Bedrijf B', contact: null, status: 'sent' },
  ]);
  const status = await adminForm(runtime, applicationId, 'outreach-status', { outreachId: `${outreach.mutationId}-1` });
  await adminPost(runtime, status, { status: 'declined' });
  await adminPost(runtime, { ...status, outreachId: 'niet-van-deze-student' }, { status: 'declined' }, 400);
  await adminPost(runtime, status, { status: 'gebeld' }, 400);
  assert.equal(await runtime.db.prepare('SELECT status FROM outreach WHERE company = ?').bind('Bedrijf B').first('status'), 'declined');
  assert.match(await adminPage(runtime), /<dt>Bedrijven benaderd<\/dt><dd>2<\/dd>/);
});

test('an interview offer hides the company until payment, then survey, follow-up, refund and placement', async (context) => {
  const runtime = await setup(context);
  const { applicationId, email } = await acceptedAgreement(runtime);
  await adminPost(runtime, await adminForm(runtime, applicationId, 'outreach-add'), { companies: 'Bedrijf A', sentOn: dateAfter(-1) });
  const secret = /Bedrijf A|teams\.example|Sanne/;

  await sendOffer(runtime, applicationId, 'Bedrijf X', { respondBefore: local(6) }, 400);
  await sendOffer(runtime, applicationId, 'Bedrijf X', { meetingUrl: 'http://teams.example/onveilig' }, 400);
  const offerA = await sendOffer(runtime, applicationId, 'Bedrijf A', {
    meetingUrl: 'https://teams.example/meet/a', revealDetails: 'Contactpersoon: Sanne de Vries.',
  });
  assert.match(offerA.html, /Prijs voor de student: €5\./);
  assert.match(await adminPost(runtime, offerA.form, offerA.values), /Het gespreksaanbod was al verstuurd/);
  const offerMails = mailsWithSubject(runtime, 'We hebben een sollicitatiegesprek voor je');
  assert.equal(offerMails.length, 1);
  assert.deepEqual(offerMails[0].recipients, [email]);
  assert.ok(offerMails[0].text.includes(teaser));
  assert.match(offerMails[0].text, /betaal je €5/);
  assert.doesNotMatch(offerMails[0].text, secret);
  assert.equal(await runtime.db.prepare('SELECT status FROM outreach WHERE company = ?').bind('Bedrijf A').first('status'), 'interview');
  assert.match((await sendOffer(runtime, applicationId, '  bedrijf a ', {}, 400)).html, /Voor dit bedrijf loopt al een aanbod/);

  const offerPath = linkedPath(runtime.emails, offerLink, email);
  const response = await runtime.request(offerPath);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const openPage = await expectStatus(response, 200);
  assert.ok(openPage.includes(teaser));
  assert.match(openPage, /Dit gesprek kost €5\./);
  assert.doesNotMatch(openPage, secret);
  const accept = matchingForm(openPage, { intent: 'accept' });
  await expectStatus(await runtime.request(offerPath, { method: 'POST', origin: 'https://extern.example', body: accept }), [400, 403]);
  assert.equal((await offerRow(runtime, offerA.id)).accepted_at, null);
  await Promise.all([1, 2].map(async () => {
    await expectStatus(await runtime.request(offerPath, { method: 'POST', body: accept }), 200);
  }));
  const waiting = await expectStatus(await runtime.request(offerPath), 200);
  assert.match(waiting, /Betaal €5/);
  assert.match(waiting, /NL00TEST0123456789/);
  assert.match(waiting, /Kenmerk: IS-[0-9A-F]{8}/);
  assert.doesNotMatch(waiting, secret);
  const decline = matchingForm(openPage, { intent: 'decline' });
  assert.match(await expectStatus(await runtime.request(offerPath, { method: 'POST', body: decline }), 200), /Je antwoord was al opgeslagen/);
  const waitingMail = mailsWithSubject(runtime, 'Wacht op betaling: Student Test · Bedrijf A');
  assert.equal(waitingMail.length, 1);
  assert.deepEqual(waitingMail[0].recipients, [cvInbox]);

  const paid = await adminForm(runtime, applicationId, 'offer-paid', { offerId: offerA.id });
  assert.match(await adminPost(runtime, paid), /De betaling is verwerkt en de student heeft de gegevens gekregen/);
  assert.match(await adminPost(runtime, paid), /De betaling was al verwerkt/);
  const reveal = mailsWithSubject(runtime, 'Je sollicitatiegesprek bij Bedrijf A');
  assert.equal(reveal.length, 1);
  assert.match(reveal[0].text, /Link: https:\/\/teams\.example\/meet\/a/);
  assert.match(reveal[0].text, /Contactpersoon: Sanne de Vries\./);
  assert.match(reveal[0].text, /https:\/\/internscout\.example\/je-sollicitatiegesprek/);
  const confirmedPage = await expectStatus(await runtime.request(offerPath), 200);
  assert.match(confirmedPage, /Je gesprek bij Bedrijf A/);
  assert.match(confirmedPage, /href="https:\/\/teams\.example\/meet\/a"/);
  const interviewId = paid.mutationId;
  const interviewStatus = (id = interviewId) => runtime.db.prepare('SELECT status FROM interviews WHERE id = ?').bind(id).first('status');
  assert.equal(await interviewStatus(), 'scheduled');
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM interviews').first('count'), 1);

  await runtime.cron();
  assert.equal(mailsWithSubject(runtime, 'Hoe ging je gesprek bij Bedrijf A?').length, 0, 'No survey before the interview');
  await runtime.db.prepare('UPDATE interviews SET scheduled_at = ? WHERE id = ?').bind(new Date(Date.now() - 2 * 3_600_000).toISOString(), interviewId).run();
  await runtime.cron();
  await runtime.cron();
  assert.equal(mailsWithSubject(runtime, 'Hoe ging je gesprek bij Bedrijf A?').length, 1);
  const surveyPath = linkedPath(runtime.emails, surveyLink, email);
  const surveyPage = await expectStatus(await runtime.request(`${surveyPath}?outcome=held`), 200);
  assert.match(surveyPage, /Hoe ging je gesprek\?/);
  assert.equal(await interviewStatus(), 'scheduled', 'Opening the link cannot change anything');
  const survey = hiddenFields(surveyPage);
  await expectStatus(await runtime.request(surveyPath, { method: 'POST', body: { ...survey, rating: '4' } }), 400);
  await expectStatus(await runtime.request(surveyPath, { method: 'POST', body: { ...survey, outcome: 'held', rating: '6' } }), 400);
  const question = 'Waarom wil je bij ons stage lopen?';
  await expectStatus(await runtime.request(surveyPath, { method: 'POST', body: { ...survey, outcome: 'held', rating: '4', interest: 'yes', questions: question } }), 200);
  await expectStatus(await runtime.request(surveyPath, { method: 'POST', body: { ...survey, outcome: 'cancelled-student' } }), 200);
  assert.equal(await interviewStatus(), 'held');
  const feedback = await runtime.db.prepare('SELECT * FROM interview_feedback WHERE interview_id = ?').bind(interviewId).first();
  assert.deepEqual([feedback.outcome, feedback.rating, feedback.interest, feedback.questions], ['held', 4, 'yes', question]);
  const surveyMail = mailsWithSubject(runtime, 'Vragenlijst: Student Test · Bedrijf A');
  assert.equal(surveyMail.length, 1);
  assert.ok(surveyMail[0].text.includes(question));
  assert.ok((await adminPage(runtime)).includes(question));

  const followup = await adminForm(runtime, applicationId, 'interview-followup', { placeId: offerA.id });
  assert.match(await adminPost(runtime, followup, { scheduledAt: local(10, '15:00'), location: 'Kantoor Amsterdam' }), /Het vervolggesprek is gepland/);
  const followupMail = mailsWithSubject(runtime, 'Je vervolggesprek bij Bedrijf A');
  assert.equal(followupMail.length, 1);
  assert.match(followupMail[0].text, /gratis/);
  const update = await adminForm(runtime, applicationId, 'interview-update', { interviewId: followup.mutationId });
  assert.match(await adminPost(runtime, update, { status: 'held' }, 400), /nog in de toekomst/);
  assert.match(await adminPost(runtime, update, { status: 'scheduled', scheduledAt: local(11, '09:30') }), /verplaatst/);
  assert.equal(mailsWithSubject(runtime, 'Nieuwe tijd voor je gesprek bij Bedrijf A').length, 1);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM interview_offers').first('count'), 1, 'A follow-up is not a new paid offer');

  const offerB = await sendOffer(runtime, applicationId, 'Bedrijf B');
  const pathB = linkedPath(runtime.emails, offerLink, email);
  const pageB = await expectStatus(await runtime.request(pathB), 200);
  assert.match(await expectStatus(await runtime.request(pathB, { method: 'POST', body: matchingForm(pageB, { intent: 'decline' }) }), 200), /We zoeken verder voor je/);
  assert.ok((await offerRow(runtime, offerB.id)).declined_at);
  assert.equal(mailsWithSubject(runtime, 'Afgeslagen: Student Test · Bedrijf B').length, 1);

  const offerC = await sendOffer(runtime, applicationId, 'Bedrijf C');
  const { path: pathC } = await studentAccepts(runtime, email);
  await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-paid', { offerId: offerC.id }));
  assert.match(await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-cancelled', { offerId: offerC.id })), /Betaal de student terug/);
  const cancelled = mailsWithSubject(runtime, 'Je gesprek bij Bedrijf C gaat niet door');
  assert.equal(cancelled.length, 1);
  assert.match(cancelled[0].text, /Je krijgt je €5 terug/);
  assert.match(await expectStatus(await runtime.request(pathC), 200), /Je krijgt je €5 terug/);
  assert.match(await adminPage(runtime), /<dt>Terug te betalen<\/dt><dd>€5<\/dd>/);
  await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-refunded', { offerId: offerC.id }));
  assert.ok((await offerRow(runtime, offerC.id)).refunded_at);

  const offerD = await sendOffer(runtime, applicationId, 'Bedrijf D', { paymentUrl: 'https://betaal.example/d' });
  const { path: pathD } = await studentAccepts(runtime, email);
  assert.match(await expectStatus(await runtime.request(pathD), 200), /href="https:\/\/betaal\.example\/d"/);
  assert.match(await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-withdraw', { offerId: offerD.id })), /Het aanbod is ingetrokken/);
  assert.equal(mailsWithSubject(runtime, 'Je gesprek gaat niet door').length, 1);
  assert.match(await expectStatus(await runtime.request(pathD), 200), /Dit aanbod is niet meer beschikbaar/);

  const placement = await adminForm(runtime, applicationId, 'placement', { placeId: offerA.id });
  await adminPost(runtime, placement, {}, 400);
  await adminPost(runtime, { ...placement, placeId: offerB.id }, { schoolApproved: 'on' }, 400);
  assert.match(await adminPost(runtime, placement, { schoolApproved: 'on' }), /De student betaalt nog €45 \(kenmerk IS-[0-9A-F]{8}\)/);
  assert.match(await adminPost(runtime, placement, { schoolApproved: 'on' }), /De plaatsing was al bevestigd/);
  assert.match(await adminPost(runtime, { ...placement, placeId: offerC.id }, { schoolApproved: 'on' }), /Er is al een andere plaatsing bevestigd/);
  const congratulations = mailsWithSubject(runtime, 'Gefeliciteerd met je stage');
  assert.equal(congratulations.length, 1);
  assert.match(congratulations[0].text, /Je betaalde al €5 voor gesprekken, dus je betaalt nog €45\./);
  assert.match(congratulations[0].text, /NL00TEST0123456789/);
  assert.equal(await runtime.db.prepare('SELECT amount_cents FROM placements').first('amount_cents'), 4500);

  const offerE = await sendOffer(runtime, applicationId, 'Bedrijf E');
  assert.match(offerE.html, /Prijs voor de student: €0\./);
  const pathE = linkedPath(runtime.emails, offerLink, email);
  assert.match(await expectStatus(await runtime.request(pathE), 200), /Dit gesprek kost je niets\./);
  const { html: acceptedE } = await studentAccepts(runtime, email);
  assert.match(acceptedE, /Je hebt de gegevens van het gesprek per mail gekregen/);
  assert.equal(mailsWithSubject(runtime, 'Je sollicitatiegesprek bij Bedrijf E').length, 1);
  const rowE = await offerRow(runtime, offerE.id);
  assert.equal(rowE.paid_at, null);
  assert.ok(rowE.interview_id);

  assert.match(await adminPost(runtime, await adminForm(runtime, applicationId, 'placement-revoke')), /De plaatsing is ingetrokken/);
  await adminPost(runtime, await adminForm(runtime, applicationId, 'placement', { placeId: offerA.id }), { schoolApproved: 'on' });
  assert.equal(await runtime.db.prepare('SELECT amount_cents FROM placements').first('amount_cents'), 4500);
  assert.match(await adminPost(runtime, await adminForm(runtime, applicationId, 'placement-paid')), /De betaling van de plaatsing is vastgelegd/);
  assert.match(await adminPost(runtime, { ...placement, intent: 'placement-revoke', mutationId: randomUUID() }), /Een betaalde plaatsing kun je niet intrekken/);
  const finalAdmin = await adminPage(runtime);
  assert.match(finalAdmin, /<dt>Ontvangen<\/dt><dd>€50<\/dd>/);
  assert.match(finalAdmin, /<dt>Nog te ontvangen<\/dt><dd>€0<\/dd>/);
  assert.match(finalAdmin, /<dt>Plaatsingen<\/dt><dd>1<\/dd>/);
});

test('interview prices stop at the €50 cap and placement deducts paid interviews', async (context) => {
  const runtime = await setup(context);
  const { applicationId, email } = await acceptedAgreement(runtime);
  const offers = new Map();
  const price = async (name) => (await offerRow(runtime, offers.get(name).id)).price_cents;
  for (let index = 1; index <= 10; index++) {
    const offer = await sendOffer(runtime, applicationId, `Bedrijf ${index}`);
    offers.set(index, { id: offer.id, path: linkedPath(runtime.emails, offerLink, email) });
    assert.equal(await price(index), 500);
  }
  offers.set(11, { id: (await sendOffer(runtime, applicationId, 'Bedrijf 11')).id });
  assert.equal(await price(11), 0, 'Open offers already add up to €50');

  await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-withdraw', { offerId: offers.get(1).id }));
  offers.set(12, { id: (await sendOffer(runtime, applicationId, 'Bedrijf 12')).id, path: linkedPath(runtime.emails, offerLink, email) });
  assert.equal(await price(12), 500, 'A withdrawn offer frees its €5');

  await runtime.db.prepare('UPDATE interview_offers SET respond_before = ? WHERE id = ?').bind('2020-01-01T00:00:00.000Z', offers.get(2).id).run();
  const expiredPage = await expectStatus(await runtime.request(offers.get(2).path), 200);
  assert.match(expiredPage, /Dit aanbod is verlopen/);
  offers.set(13, { id: (await sendOffer(runtime, applicationId, 'Bedrijf 13')).id, path: linkedPath(runtime.emails, offerLink, email) });
  assert.equal(await price(13), 500, 'An expired offer frees its €5');

  for (const index of [3, 4, 5, 6, 7, 8, 9, 10, 12, 13]) {
    const { path, id } = offers.get(index);
    const page = await expectStatus(await runtime.request(path), 200);
    await expectStatus(await runtime.request(path, { method: 'POST', body: matchingForm(page, { intent: 'accept' }) }), 200);
    await adminPost(runtime, await adminForm(runtime, applicationId, 'offer-paid', { offerId: id }));
  }
  const kept = await runtime.db.prepare('SELECT SUM(price_cents) AS total FROM interview_offers WHERE paid_at IS NOT NULL').first('total');
  assert.equal(kept, 5000);
  assert.match(await adminPost(runtime, await adminForm(runtime, applicationId, 'placement', { placeId: offers.get(3).id }), { schoolApproved: 'on' }), /De student betaalt nog €0\./);
  const congratulations = mailsWithSubject(runtime, 'Gefeliciteerd met je stage');
  assert.equal(congratulations.length, 1);
  assert.match(congratulations[0].text, /Je hebt het maximum van €50 al betaald/);
  assert.doesNotMatch(await adminPage(runtime), /Betaling plaatsing ontvangen/);
});
