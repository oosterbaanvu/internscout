import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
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
  INTRO_ENABLED: 'true',
  LINK_SIGNING_SECRET: 'internscout-fixture-only-secret-83db7dc5cbe6c82d',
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
    experience: 'Een datavisualisatieproject tijdens mijn bachelor.',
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

async function adminPost(runtime, form, fields = {}, expected = [200, 302, 303]) {
  const response = await runtime.request('/beheer', { admin: true, method: 'POST', body: { ...form, ...fields } });
  return expectStatus(response, expected);
}

async function totals(runtime, agreementId, expected) {
  const balance = await runtime.db.prepare('SELECT * FROM agreement_balances WHERE agreement_id = ?').bind(agreementId).first();
  const actual = Object.fromEntries(Object.keys(expected).map((field) => [field, balance?.[field]]));
  assert.deepEqual(actual, expected);
}

test('the sitemap and metadata cover only Dutch public pages and link the official profile', async (context) => {
  const trustpilot = 'https://nl.trustpilot.com/review/intern-scout.nl';
  const runtime = await setup(context, { TRUSTPILOT_REVIEW_URL: trustpilot, INTAKE_EMAIL_ONLY: 'true' }, { migrate: false });
  const robots = await expectStatus(await runtime.request('/robots.txt'), 200);
  assert.ok(robots.includes(`Sitemap: ${site}/sitemap.xml`));
  for (const prefix of ['/beheer', '/gesprek/', '/uitnodiging/', '/opdracht/', '/aanmelden/kennismaken/']) {
    assert.ok(robots.includes(`Disallow: ${prefix}`));
  }
  const sitemap = await runtime.request('/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
  const locations = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
  const paths = ['/', '/wie-zijn-wij', '/ervaringen', '/je-sollicitatiegesprek', '/aanmelden', '/contact', '/privacy'];
  assert.deepEqual(locations.sort(), paths.map(path => site + path).sort());
  const titles = new Set();
  const descriptions = new Set();
  for (const path of paths) {
    const html = await expectStatus(await runtime.request(path + '?test=1'), 200);
    assert.ok(html.includes('<html lang="nl">'));
    assert.ok(html.includes(`<link rel="canonical" href="${site}${path}">`));
    assert.ok(html.includes(`hreflang="nl-NL" href="${site}${path}">`));
    assert.ok(html.includes(`href="${trustpilot}"`));
    assert.doesNotMatch(html, /belt je|we bellen je|na je eerste gesprek|€5\b/i);
    const navigation = html.match(/<nav class="site-nav".*?<\/nav>/s)[0];
    const current = path === '/je-sollicitatiegesprek' ? ' aria-current="page"' : '';
    assert.ok(navigation.includes(`href="/je-sollicitatiegesprek"${current}>Je sollicitatiegesprek</a>`));
    assert.match(html, /<footer[^>]*>.*?href="\/je-sollicitatiegesprek">Je sollicitatiegesprek<\/a>/s);
    titles.add(html.match(/<title>([^<]+)<\/title>/)[1]);
    descriptions.add(html.match(/<meta name="description" content="([^"]+)">/)[1]);
    if (path === '/' || path === '/wie-zijn-wij') {
      const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])['@graph'];
      const org = graph.find(item => item['@type'] === 'Organization');
      assert.deepEqual(org.sameAs, [trustpilot]);
      assert.equal(graph.find(item => item['@type'] === 'Service').provider['@id'], org['@id']);
    }
    assert.doesNotMatch(html, /veelgestelde-vragen|Veelgestelde vragen|op-de-fiets\.webp/);
    assert.ok(!html.includes('href="/afstudeeropdracht'));
    if (path === '/wie-zijn-wij') {
      assert.match(html, /studievereniging/);
      assert.match(html, /veel ervaring met het formuleren van afstudeeropdrachten/);
      assert.match(html, /We helpen je om op papier te zetten/);
      assert.doesNotMatch(html, /solliciteren namens jou|In de toekomst willen we/);
    }
  }
  assert.equal(titles.size, paths.length);
  assert.equal(descriptions.size, paths.length);
  for (const path of ['/wie-zijn-wij/', '/afstudeeropdracht', '/afstudeeropdracht/']) {
    const redirect = await runtime.request(path + '?utm_source=chatgpt.com');
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/wie-zijn-wij?utm_source=chatgpt.com');
  }
  for (const path of ['/niet-bestaand', '/veelgestelde-vragen', '/veelgestelde-vragen/', '/op-de-fiets.webp', '/opdracht/abc', '/beheer']) {
    assert.doesNotMatch(await expectStatus(await runtime.request(path), 404), /rel="canonical"|application\/ld\+json/);
  }
  for (const path of ['/favicon.svg', '/internscout.svg', '/site.js', '/roeterseiland.avif', '/roeterseiland-klein.avif', '/roeterseiland.webp']) {
    const asset = await runtime.request(path);
    assert.equal(asset.status, 200);
    assert.ok((await asset.arrayBuffer()).byteLength);
  }
});

test('AI referral counts use public paths and known sources without personal data, also in email-only mode', async (context) => {
  const runtime = await setup(context, { INTAKE_EMAIL_ONLY: 'true' }, { migrate: false });
  const headers = { Referer: 'https://chatgpt.com/c/private' };
  const page = '/wie-zijn-wij';
  await runtime.request(page + '?utm_source=chatgpt.com&mail=private', { headers });
  await runtime.request(page + '?utm_source=chatgpt.com');
  await runtime.request('/', { headers: { Referer: 'https://www.perplexity.ai/search/private' } });
  await runtime.request('/opdracht/private', { headers });
  await runtime.request('/site.css', { headers });
  await runtime.request(page, { method: 'HEAD', headers });
  await runtime.request(page, { headers: { ...headers, 'User-Agent': 'OAI-SearchBot' } });
  await runtime.request('/?utm_source=private', { headers: { Referer: 'https://chatgpt.com.invalid/' } });
  const { results } = await runtime.db.prepare('SELECT * FROM ai_referrals ORDER BY source').all();
  assert.deepEqual(results.map(({ day, ...rest }) => {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    return rest;
  }), [{ page, source: 'ChatGPT', visits: 2 }, { page: '/', source: 'Perplexity', visits: 1 }]);
});

test('intake validates the PDF, retains the same submission, retries mail, and works with paid orders disabled', async (context) => {
  const runtime = await setup(context, {
    PAID_ENABLED: 'false',
    TRUSTPILOT_REVIEW_URL: 'https://nl.trustpilot.com/review/internscout.example',
    GOOGLE_REVIEW_URL: 'https://g.page/r/example/review',
  });
  const experiences = await expectStatus(await runtime.request('/ervaringen'), 200);
  assert.match(experiences, /href="https:\/\/nl.trustpilot.com\/review\/internscout.example"/);
  assert.match(experiences, /href="https:\/\/g.page\/r\/example\/review"/);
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
  await expectStatus(await submit({ placement_type: '' }), [400, 422]);
  await expectStatus(await submit({ phone: 'bel mij' }), [400, 422]);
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
  assert.equal(stored.email_sent_at, null, 'A failed provider call is not a successful mail delivery');
  assert.equal(runtime.mailAttempts.length, 3);
  assert.equal(runtime.emails.length, 1);
  const forwardedCv = runtime.emails[0];
  assert.deepEqual(forwardedCv.recipients, [cvInbox]);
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
  assert.equal(runtime.emails.find(mail => mail.recipients.includes(email)).attachments, undefined);

  const intro = linkedPath(runtime.emails, /https:\/\/internscout\.example\/aanmelden\/kennismaken\/[A-Za-z0-9_.-]+/, email);
  const introPage = await expectStatus(await runtime.request(intro), 200);
  assert.match(introPage, /Vraag een kennismaking aan/i);
  assert.equal(await runtime.db.prepare('SELECT introduction_requested_at FROM applications WHERE id = ?').bind(stored.id).first('introduction_requested_at'), null);
  const introForm = hiddenFields(introPage);
  await expectStatus(await runtime.request(intro, { method: 'POST', body: introForm }), [200, 302, 303]);
  const admin = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  assert.match(admin, /Kennismaking gevraagd/);
  assert.match(admin, /betaalde opdrachtflow is uitgeschakeld/i);
  assert.doesNotMatch(admin, /Mail de opdrachtbevestiging/);
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM agreements').first('count'), 0);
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
  assert.equal(confirmation.to, 'student@example.test');
  assert.equal(confirmation.name, 'InternScout');
  assert.match(confirmation.body, /€50/);
  assert.equal(confirmation.attachments, undefined);
});

test('email-only intake forwards optional questions and the CV to the public contact inbox', async (context) => {
  const runtime = await setup(context, {
    INTAKE_EMAIL_ONLY: 'true',
    GMAIL_WEB_APP_URL: gmailUrl,
    GMAIL_WEB_APP_SECRET: gmailSecret,
  }, { migrate: false });
  const home = await expectStatus(await runtime.request('/'), 200);
  assert.ok(home.includes('href="/contact">Contact</a>'));
  assert.ok(!home.includes(cvInbox));
  assert.match(home, /Een van onze medewerkers neemt contact met je op[\s\S]*Wij gaan voor je zoeken/);
  assert.doesNotMatch(home, /We mailen je|Je krijgt een bevestiging|Na jouw akkoord|solliciteren we namens jou/);
  const signupPage = await expectStatus(await runtime.request('/aanmelden'), 200);
  assert.match(signupPage, /Deel je cv en vertel wat je zoekt\.<\/p>/);
  assert.match(signupPage, /Waar heb je al gesolliciteerd\?/);
  assert.match(signupPage, /Heb je nog vragen\?/);
  assert.match(signupPage, /Hoe meer informatie je geeft, hoe beter we kunnen zoeken\./);
  assert.match(signupPage, /Welke ervaring heb je hier al mee\?/);
  assert.match(signupPage, /<input type="tel"[^>]*name="phone"[^>]*required/);
  assert.match(signupPage, /<input type="text"[^>]*name="placement_type"/);
  const hidden = hiddenFields(signupPage);
  const question = 'Kan ik eerst even kennismaken via de chat?';
  const submit = (questions = question) => runtime.request('/aanmelden', {
    method: 'POST',
    body: intakeBody(hidden, { questions, placement_type: 'Stage bij een gemeente' }),
  });
  await expectStatus(await submit('x'.repeat(2001)), 422);
  assert.equal(runtime.mailAttempts.length, 0);
  runtime.failedRecipients.add(cvInbox);
  await expectStatus(await submit(), 503);
  assert.match(await expectStatus(await submit(), 200), /Een van onze medewerkers neemt contact met je op/);
  assert.equal(runtime.emails.length, 1);
  assert.equal(runtime.emails[0].to, cvInbox);
  assert.ok(runtime.emails[0].body.includes(`Heb je nog vragen?\n${question}`));
  assert.ok(runtime.emails[0].body.includes('Telefoonnummer\n06 12345678'));
  assert.ok(runtime.emails[0].body.includes('Wat voor plek zoek je?\nStage bij een gemeente'));
  assert.ok(runtime.emails[0].body.includes('Welke ervaring heb je hier al mee?\nEen datavisualisatieproject'));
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

test('authenticated intake-to-agreement workflow, safe follow-up, and capped billing', async (context) => {
  const runtime = await setup(context, { GOOGLE_REVIEW_URL: 'https://g.page.invalid/review' });
  assert.doesNotMatch(await expectStatus(await runtime.request('/ervaringen'), 200), /Schrijf een review/);
  const { stored, submit } = await application(runtime, { level: 'Mbo 4' });
  assert.equal(stored.education_level, 'Mbo 4');
  assert.equal(stored.phone, '06 12345678');
  assert.equal(stored.placement_type, 'masterthesis');
  assert.match(stored.experience, /datavisualisatieproject/);
  const email = stored.email;
  const applicationId = stored.id;
  const confirmationMail = runtime.emails.find(mail => mail.recipients.includes(email));
  assert.match(confirmationMail.text, /InternScout/);
  assert.match(confirmationMail.text, /één keer €10 per bedrijf, na je eerste sollicitatiegesprek/i);
  assert.match(confirmationMail.text, /Neem je vervolgens via ons een stage aan, dan komt daar €30 bij/);
  await expectStatus(await submit(), [200, 201, 202]);
  assert.equal(runtime.emails.length, 2, 'A duplicate registration cannot resend the CV or confirmation');
  assert.equal(await runtime.db.prepare('SELECT COUNT(*) AS count FROM applications').first('count'), 1);

  const rejected = [401, 403, 404];
  await expectStatus(await runtime.request('/beheer'), rejected);
  await expectStatus(await runtime.request('/beheer', { headers: { 'Cf-Access-Authenticated-User-Email': adminEmail } }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ email: 'outsider@example.test' }) }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ aud: ['another-application'] }) }), rejected);
  await expectStatus(await runtime.request('/beheer', { token: accessToken({ exp: Math.floor(Date.now() / 1000) - 30 }) }), rejected);
  const admin = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  assert.match(admin, /Data en toegankelijkheid/);
  assert.match(admin, /06 12345678/);
  assert.match(admin, /Het cv is per mail verstuurd/);
  assert.doesNotMatch(admin, /Download cv/);

  const cvPath = `/beheer/cv/${applicationId}`;
  await expectStatus(await runtime.request(cvPath), rejected);
  await expectStatus(await runtime.request(cvPath, { admin: true }), 404);
  const home = await expectStatus(await runtime.request('/'), 200);
  assert.ok(!home.includes(email) && !home.includes(stored.name) && !home.includes(stored.cv_key));
  assert.deepEqual([...home.matchAll(/<dt>(€\d+)<\/dt>/g)].map(([, price]) => price), ['€0', '€10', '€50']);
  assert.match(home, /<dt>€10<\/dt><dd>Vóór je eerste gesprek bij een bedrijf<\/dd>/);
  assert.match(home, /betaal je vooraf €10 per bedrijf/);
  assert.match(home, /betaal je vooraf €10 voor je eerste gesprek bij dat bedrijf/);
  const headline = home.match(/<h1[^>]*>(.*?)<\/h1>/s)[1];
  assert.deepEqual([...headline.matchAll(/>([a-z]+)\.<\/span>/g)].map(([, word]) => word), ['stage', 'internship', 'afstudeeronderzoek']);
  assert.match(home, /class="hero-rotation" aria-controls="hoofdkop"/);
  assert.match(home, /src="\/roeterseiland\.webp"/);
  assert.doesNotMatch(home, /komt daar €35 bij|Persoonlijke stagezoekdienst/);
  const asset = await runtime.request('/site.css');
  assert.match(asset.headers.get('content-type') ?? '', /text\/css/);
  await expectStatus(asset, 200);

  const agreementForm = await adminForm(runtime, applicationId, 'agreement');
  const agreementFields = { startDate: dateAfter(-2), endDate: dateAfter(60), profile: 'WO-thesis, data-ethiek en toegankelijkheid in Amsterdam.' };
  await adminPost(runtime, agreementForm, agreementFields);
  await adminPost(runtime, agreementForm, agreementFields);
  const offerPattern = /https:\/\/internscout\.example\/opdracht\/[A-Za-z0-9_-]+/;
  const firstOffer = linkedPath(runtime.emails, offerPattern, email);
  const original = await runtime.db.prepare('SELECT * FROM agreements WHERE application_id = ?').bind(applicationId).first();
  assert.equal(original.consented_at, null);
  assert.equal(runtime.emails.filter((mail) => offerPattern.test(mail.text)).length, 1);
  await expectStatus(await runtime.request(`/opdracht/${'x'.repeat(43)}`), [404, 410]);
  await runtime.db.prepare('UPDATE agreements SET token_expires_at = ? WHERE id = ?').bind('2020-01-01T00:00:00.000Z', original.id).run();
  await expectStatus(await runtime.request(firstOffer), [404, 410]);
  await runtime.db.prepare('UPDATE agreements SET token_expires_at = ? WHERE id = ?').bind(original.token_expires_at, original.id).run();

  const firstAgreementPage = await expectStatus(await runtime.request(firstOffer), 200);
  const changeForm = matchingForm(firstAgreementPage, { intent: 'change' });
  const changeNote = 'Graag ook onderzoeksteams in Utrecht meenemen.';
  await expectStatus(await runtime.request(firstOffer, { method: 'POST', body: { ...changeForm, changeNote } }), [200, 302, 303]);
  const review = await expectStatus(await runtime.request('/beheer', { admin: true }), 200);
  assert.ok(review.includes(changeNote));

  const replacement = await adminForm(runtime, applicationId, 'agreement');
  const profile = 'WO-thesis rond datatoegankelijkheid, in Amsterdam of Utrecht.';
  await adminPost(runtime, replacement, { ...agreementFields, profile });
  const agreementPath = linkedPath(runtime.emails, offerPattern, email);
  assert.notEqual(agreementPath, firstOffer);
  await expectStatus(await runtime.request(firstOffer), [404, 410]);
  const response = await runtime.request(agreementPath);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const agreementPage = await expectStatus(response, 200);
  assert.ok(agreementPage.includes(profile));
  assert.match(agreementPage, /Opdracht geven met betalingsverplichting/);
  assert.match(agreementPage, /€50/);
  assert.doesNotMatch(agreementPage, /<input[^>]*name="earlyStart"[^>]*\bchecked\b/);
  const consent = { ...matchingForm(agreementPage, { intent: 'accept' }), earlyStart: 'on' };
  const agreementId = replacement.mutationId;

  await expectStatus(await runtime.request(agreementPath, { method: 'POST', origin: 'https://extern.example', body: consent }), [400, 403]);
  assert.equal(await runtime.db.prepare('SELECT consented_at FROM agreements WHERE id = ?').bind(agreementId).first('consented_at'), null);
  await Promise.all([1, 2].map(async () => {
    await expectStatus(await runtime.request(agreementPath, { method: 'POST', body: consent }), [200, 302, 303]);
  }));
  const accepted = await runtime.db.prepare('SELECT * FROM agreements WHERE id = ?').bind(agreementId).first();
  assert.ok(accepted.consented_at);
  assert.equal(accepted.start_during_cooling_off, 1);
  await assert.rejects(() => runtime.db.prepare('UPDATE agreements SET snapshot = ? WHERE id = ?').bind('{}', agreementId).run(), /immutable/i);
  const confirmation = runtime.emails.filter((mail) => mail.subject.includes('Kopie van je zoekopdracht'));
  assert.equal(confirmation.length, 1);
  assert.ok(confirmation[0].text.includes(profile));
  assert.match(confirmation[0].text, /test-1/);
  assert.match(confirmation[0].text, /Akkoord gegeven op/);
  assert.match(confirmation[0].text, /€50/);
  assert.match(confirmation[0].text, /Bedenktijdtekst/);
  await totals(runtime, agreementId, { due_cents: 0, invoiced_cents: 0, paid_cents: 0 });

  const addPlace = async (label, source = 'internscout', company = `Bedrijf ${label}`) => {
    const form = await adminForm(runtime, applicationId, 'place');
    await adminPost(runtime, form, { company, team: `Team ${label}`, title: `Stage ${label}`, source });
    return form.mutationId;
  };
  const addInterview = async (placeId, day = -1) => {
    const form = await adminForm(runtime, applicationId, 'conversation', { placeId });
    await adminPost(runtime, form, { scheduledAt: `${dateAfter(day)}T13:00` });
    return form.mutationId;
  };
  const correct = async (conversationId, status, day = -1) => {
    const form = await adminForm(runtime, applicationId, 'correct-conversation', { conversationId });
    await adminPost(runtime, form, { status, ...(status === 'scheduled' ? { scheduledAt: `${dateAfter(day)}T14:00` } : {}) });
  };
  const interviewStatus = (id) => runtime.db.prepare('SELECT status FROM interviews WHERE id = ?').bind(id).first('status');
  const interviewPattern = /https:\/\/internscout\.example\/gesprek\/[A-Za-z0-9_-]+/;
  const firstPlace = await addPlace('A');
  const interview = await addInterview(firstPlace);
  await runtime.cron();
  const initialFollowup = linkedPath(runtime.emails, interviewPattern, email);
  const sentCount = runtime.emails.length;
  await runtime.cron();
  assert.equal(runtime.emails.length, sentCount, 'One scheduled conversation must have just one initial follow-up');
  const initialPage = await expectStatus(await runtime.request(`${initialFollowup}?status=held`), 200);
  assert.match(initialPage, /Team A/);
  assert.equal(await interviewStatus(interview), 'scheduled', 'A scanner visiting GET cannot confirm anything');
  await totals(runtime, agreementId, { due_cents: 0 });

  const followup = hiddenFields(initialPage);
  await expectStatus(await runtime.request(initialFollowup, { method: 'POST', body: { ...followup, status: 'rescheduled' } }), [200, 302, 303]);
  await expectStatus(await runtime.request(initialFollowup, { method: 'POST', body: { ...followup, status: 'held' } }), [200, 302, 303, 400, 404, 409]);
  assert.equal(await interviewStatus(interview), 'rescheduled');
  await totals(runtime, agreementId, { due_cents: 0 });

  await correct(interview, 'scheduled');
  await runtime.cron();
  const rescheduledFollowup = linkedPath(runtime.emails, interviewPattern, email);
  assert.notEqual(rescheduledFollowup, initialFollowup);
  const rescheduledPage = await expectStatus(await runtime.request(rescheduledFollowup), 200);
  const held = { ...hiddenFields(rescheduledPage), status: 'held' };
  await Promise.all([1, 2].map(async () => {
    await expectStatus(await runtime.request(rescheduledFollowup, { method: 'POST', body: held }), [200, 302, 303]);
  }));
  assert.equal(await interviewStatus(interview), 'held');
  await totals(runtime, agreementId, { due_cents: 1000 });

  const secondRound = await addInterview(firstPlace);
  await correct(secondRound, 'held');
  await totals(runtime, agreementId, { due_cents: 1000 });
  const otherTeam = await addPlace('A tweede team', 'internscout', '  BEDRIJF  a  ');
  await correct(await addInterview(otherTeam), 'held');
  await totals(runtime, agreementId, { due_cents: 1000 });
  await correct(interview, 'cancelled');
  await totals(runtime, agreementId, { due_cents: 1000 });

  await correct(await addInterview(await addPlace('Zelf', 'self')), 'held');
  await correct(await addInterview(await addPlace('Gemeld', 'disclosed')), 'held');
  await totals(runtime, agreementId, { due_cents: 1000 });

  const secondPlace = await addPlace('B');
  await correct(await addInterview(secondPlace), 'held');
  await correct(await addInterview(await addPlace('C')), 'held');
  await totals(runtime, agreementId, { due_cents: 3000 });
  const payment = await adminForm(runtime, applicationId, 'payment');
  await adminPost(runtime, payment, { invoiced: '30', paid: '10' });
  await totals(runtime, agreementId, {
    due_cents: 3000, invoiced_cents: 3000, paid_cents: 1000, outstanding_cents: 2000, to_invoice_cents: 0,
  });

  const placement = await adminForm(runtime, applicationId, 'placement', { placeId: secondPlace });
  await adminPost(runtime, placement, {}, [400, 422]);
  await totals(runtime, agreementId, { due_cents: 3000 });
  await adminPost(runtime, placement, { schoolApproved: 'on' });
  await adminPost(runtime, placement, { schoolApproved: 'on' });
  await totals(runtime, agreementId, {
    due_cents: 5000, invoiced_cents: 3000, paid_cents: 1000, outstanding_cents: 4000, to_invoice_cents: 2000,
  });

  await adminPost(runtime, await adminForm(runtime, applicationId, 'placement', { placeId: secondPlace }), {});
  await totals(runtime, agreementId, { due_cents: 3000 });
  for (let index = 4; index <= 11; index++) {
    await correct(await addInterview(await addPlace(String(index))), 'held');
  }
  await totals(runtime, agreementId, { due_cents: 5000 });
  await adminPost(runtime, await adminForm(runtime, applicationId, 'payment'), { invoiced: '51', paid: '10' }, [400, 422]);
  await totals(runtime, agreementId, { due_cents: 5000, invoiced_cents: 3000, paid_cents: 1000 });
  await adminPost(runtime, await adminForm(runtime, applicationId, 'placement', { placeId: secondPlace }), { schoolApproved: 'on' });
  await totals(runtime, agreementId, { due_cents: 5000 });
});
