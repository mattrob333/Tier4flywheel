import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { readFileSync } from 'node:fs';
import handler from '../api/lead.js';
import retryJob from '../api/lead-alerts.js';
import { alertSettings, cleanAttribution, leadEmail } from '../api/_leads.js';

// No request leaves this machine: fetch is replaced in every test. Supabase and Resend are
// stand-ins and every setting is fake. test/leadStorage.test.js runs the real database
// functions behind the same endpoints.
const realFetch = globalThis.fetch;
const realLog = { log: console.log, error: console.error };
const realTimeout = globalThis.setTimeout;
const ENV = {
  SUPABASE_URL: 'https://db.test/',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-service-key',
  LEAD_NOTIFY_TO: 'team@example.com',
  LEAD_NOTIFY_FROM: 'Tier 4 Intelligence <leads@example.com>',
  LEAD_NOTIFY_RESEND_KEY: 'fake-resend-key',
  CRON_SECRET: 'fake-cron-secret-0123456789',
};
let rows; // stand-in storage
let emails; // what Resend accepted
let calls; // every request, in order
let logs;
let storage; // override: (fn, args) => Response
let resend; // override: (email, init) => Response

const json = (data, status = 200) => new Response(data === null ? null : JSON.stringify(data), { status });

function database(fn, args) {
  if (fn === 'submit_website_lead') {
    const same = rows.find((r) => r.email === args.p_lead.email && r.message === args.p_lead.message);
    const row = same || { id: `lead-${rows.length + 1}`, created_at: '2026-12-24T12:00:00+00:00', alerted_at: null, due: true, ...args.p_lead };
    if (!same) rows.push(row);
    return json([{ lead_id: row.id, alerted: row.alerted_at !== null }]);
  }
  if (fn === 'claim_website_lead_alert') {
    const row = rows.find((r) => !r.alerted_at && r.due && (!args.p_lead_id || r.id === args.p_lead_id));
    if (row) row.due = false;
    return json(row ? [row] : []);
  }
  if (fn === 'record_website_lead_alert') {
    const row = rows.find((r) => r.id === args.p_lead_id);
    Object.assign(row, { alerted_at: args.p_provider_id ? 'now' : null, provider: args.p_provider_id, error: args.p_error });
    return json(null, 204);
  }
  throw new Error(`unknown function ${fn}`);
}

test.beforeEach(() => {
  rows = []; emails = []; calls = []; logs = [];
  storage = database;
  resend = () => json({ id: `email-${emails.length + 1}` });
  Object.assign(process.env, ENV);
  delete process.env.RESEND_API_KEY;
  globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms === 500 ? 0 : ms, ...a); // the pause before a second try
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), init, body });
    if (String(url).startsWith('https://db.test/rest/v1/rpc/')) return storage(String(url).split('/').pop(), body, init);
    if (String(url) === 'https://api.resend.com/emails') {
      const res = await resend(body, init);
      if ((await res.clone().json().catch(() => ({}))).id) emails.push({ ...body, key: init.headers['Idempotency-Key'] });
      return res;
    }
    throw new Error(`unexpected request to ${url}`);
  };
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
  Object.assign(console, realLog);
  Object.keys(ENV).forEach((k) => { delete process.env[k]; });
  delete process.env.RESEND_API_KEY;
});

const lead = (extra = {}) => ({
  firstName: 'Riley', lastName: 'Test', email: 'riley@example.com', phone: '555-0100',
  companyUrl: 'example.com', message: 'A local test, not a lead.', consent: true, _hp: '', _t: Date.now() - 60000, ...extra,
});

async function call(fn, req) {
  const out = { headers: {} };
  const res = {
    setHeader(k, v) { out.headers[k] = v; return res; },
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    end() { return res; },
  };
  await fn(req, res);
  return out;
}
const post = (body, method = 'POST') => call(handler, { method, headers: { origin: 'https://www.tier4intelligence.com' }, body });
const cron = (authorization = `Bearer ${ENV.CRON_SECRET}`) => call(retryJob, { method: 'GET', headers: { authorization } });
const toResend = () => calls.filter((c) => c.url.includes('resend'));

function assertNotDelivered(r, status, code) {
  assert.equal(r.status, status);
  assert.equal(r.body.success, false);
  assert.equal(r.body.code, code);
  assert.doesNotMatch(JSON.stringify(r.body), /thank you|captured|saved|in touch/i);
}
function assertSavedNotAlerted(r) {
  assert.equal(r.status, 202);
  assert.equal(r.body.success, true);
  assert.equal(r.body.alerted, false, 'the form must be able to say the alert is late');
}

// ---- The good path ----

test('a lead is stored first, then emailed to the configured address', async () => {
  const r = await post(lead());
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.success, r.body.alerted, r.body.saved], [true, true, true]);
  // The last call looks for an earlier lead whose alert is still waiting.
  assert.deepEqual(calls.map((c) => c.url.split('/').pop()), ['submit_website_lead', 'claim_website_lead_alert', 'emails', 'record_website_lead_alert', 'claim_website_lead_alert']);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].provider, 'email-1');
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].to, ['team@example.com']);
  assert.equal(emails[0].from, ENV.LEAD_NOTIFY_FROM);
  assert.equal(emails[0].reply_to, 'riley@example.com');
  for (const part of ['Riley Test', 'riley@example.com', '555-0100', 'example.com', 'A local test, not a lead.', 'Website - Tier4flywheel']) {
    assert.ok(emails[0].text.includes(part) && emails[0].html.includes(part), part);
  }
});

test('nothing talks to Airtable, with or without its old settings', async () => {
  Object.assign(process.env, { AIRTABLE_PAT: 'x', AIRTABLE_BASE_ID: 'x', AIRTABLE_TABLE_NAME: 'x' });
  await post(lead());
  assert.ok(calls.every((c) => !/airtable/i.test(c.url)));
  for (const file of ['lead.js', '_leads.js', 'lead-alerts.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../api/${file}`, import.meta.url), 'utf8'), /airtable/i);
  }
  ['AIRTABLE_PAT', 'AIRTABLE_BASE_ID', 'AIRTABLE_TABLE_NAME'].forEach((k) => { delete process.env[k]; });
});

// ---- Storage fails: the email alone captures the lead ----

function assertEmailedOnly(r) {
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.success, r.body.alerted, r.body.saved], [true, true, false]);
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /NOT SAVED in the database: this email is the only copy/);
  assert.match(emails[0].html, /NOT SAVED in the database/);
  assert.doesNotMatch(emails[0].text, /undefined|null|Saved as lead|Received:/);
  for (const part of ['Riley Test', 'riley@example.com', '555-0100', 'example.com', 'A local test, not a lead.', 'tier4-contact-v1', 'Website - Tier4flywheel']) assert.ok(emails[0].text.includes(part), part);
  assert.deepEqual([emails[0].to, emails[0].reply_to], [['team@example.com'], 'riley@example.com']);
}
const resendDown = () => json({ name: 'internal_server_error' }, 500);

for (const status of [400, 401, 404, 409, 429, 500, 503]) {
  test(`storage ${status}: the lead is emailed instead; if that fails too, the visitor is told`, async () => {
    storage = () => json({ code: 'X0000', message: 'nope' }, status);
    assertEmailedOnly(await post(lead()));
    resend = resendDown;
    assertNotDelivered(await post(lead()), 502, 'undelivered');
  });
}

test('storage unreachable, or a web page or empty answer instead of a receipt, never counts as saved', async () => {
  for (const broken of [() => { throw new TypeError('fetch failed'); }, () => new Response('<title>Paused</title>', { status: 200 }), () => json([])]) {
    emails = [];
    resend = () => json({ id: 'email-1' });
    storage = broken;
    assertEmailedOnly(await post(lead()));
    resend = resendDown;
    assertNotDelivered(await post(lead()), 502, 'undelivered');
  }
});

test('a hanging storage is cut off, and the email still goes out before the form gives up', async (t) => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    limits.push(ms);
    return limits.length === 1 ? AbortSignal.abort(new DOMException('timed out', 'TimeoutError')) : new AbortController().signal;
  });
  storage = (_fn, _args, init) => Promise.reject(init.signal.reason);
  assertEmailedOnly(await post(lead()));
  assert.ok(limits[0] + 2 * limits[1] + 500 < 15000, 'the form waits 15 seconds');
});

for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  test(`missing ${key}: the lead is emailed`, async () => {
    delete process.env[key];
    assertEmailedOnly(await post(lead()));
    assert.ok(calls.every((c) => c.url.includes('resend')));
  });
}

test('nothing set up at all is never a success', async () => {
  Object.keys(ENV).forEach((k) => { delete process.env[k]; });
  delete process.env.RESEND_API_KEY;
  assertNotDelivered(await post(lead()), 502, 'undelivered');
  assert.equal(calls.length, 0);
  assert.match(logs.join('\n'), /Lead not emailed either: LEAD_NOTIFY_TO/);
});

test('an unsaved lead sent again is the same email under the same key', async () => {
  storage = () => json({}, 503);
  await post(lead());
  await post(lead());
  assert.equal(new Set(emails.map((e) => e.key)).size, 1);
  await post(lead({ message: 'Something else' }));
  assert.equal(new Set(emails.map((e) => e.key)).size, 2);
});

test('an unsaved lead with an address Resend refuses as reply-to still gets through', async () => {
  storage = () => json({}, 503);
  resend = (email) => (email.reply_to ? json({ name: 'validation_error' }, 422) : json({ id: 'e' }));
  assert.equal((await post(lead())).status, 200);
  assert.match(emails[0].text, /To answer Riley, write to the address above.*NOT SAVED/);
});

// ---- Stored, but the email fails: said openly, then retried ----

for (const [name, answer] of [
  ['401 (bad key)', () => json({ name: 'invalid_api_key' }, 401)],
  ['403 (domain not verified)', () => json({ name: 'validation_error' }, 403)],
  ['429 (limit)', () => json({ name: 'rate_limit_exceeded' }, 429)],
  ['500', () => json({}, 500)],
  ['200 without a receipt', () => json({})],
  ['no answer', () => { throw new TypeError('fetch failed'); }],
]) {
  test(`Resend ${name}: the visitor is told the alert is late, and the retry job delivers it once`, async () => {
    const good = resend;
    resend = answer;
    assertSavedNotAlerted(await post(lead()));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].alerted_at, null);

    rows[0].due = true; // five minutes later, still failing
    assert.equal((await cron()).status, 502, 'a failing run is visible in Vercel');

    resend = good;
    rows[0].due = true;
    assert.deepEqual((await cron()).body, { sent: 1, failed: 0 });
    assert.deepEqual((await cron()).body, { sent: 0, failed: 0 });
    assert.equal(emails.length, 1);
    const keys = new Set(toResend().map((c) => c.init.headers['Idempotency-Key']));
    const bodies = new Set(toResend().map((c) => c.init.body));
    assert.deepEqual([keys.size, bodies.size], [1, 1], 'every try is the same email under the same key');
  });
}

for (const key of ['LEAD_NOTIFY_TO', 'LEAD_NOTIFY_FROM', 'LEAD_NOTIFY_RESEND_KEY']) {
  test(`missing ${key}: the lead is kept, the visitor is not told the team was emailed`, async () => {
    delete process.env[key];
    assertSavedNotAlerted(await post(lead()));
    assert.equal(rows.length, 1);
    assert.equal(toResend().length, 0);
    assert.match(logs.join('\n'), /nobody was emailed/);
    assert.equal((await cron()).status, 503);
    process.env[key] = ENV[key];
    assert.deepEqual((await cron()).body, { sent: 1, failed: 0 });
  });
}

test('a short Resend failure is tried again at once, under the same key', async () => {
  for (const bad of [() => json({}, 500), () => json({}, 429), () => { throw new TypeError('fetch failed'); }]) {
    calls = [];
    let n = 0;
    resend = () => { n += 1; return n === 1 ? bad() : json({ id: 'e' }); };
    assert.equal((await post(lead({ message: String(bad) }))).body.alerted, true);
    assert.equal(new Set(toResend().map((c) => c.init.headers['Idempotency-Key'])).size, 1);
    assert.equal(toResend().length, 2);
  }
});

test('a wrong key is not tried twice', async () => {
  resend = () => json({ name: 'invalid_api_key' }, 401);
  assertSavedNotAlerted(await post(lead()));
  assert.equal(toResend().length, 1);
});

test('the next lead also sends one that was still waiting', async () => {
  const good = resend;
  resend = resendDown;
  assertSavedNotAlerted(await post(lead({ message: 'first' })));
  resend = good;
  rows[0].due = true;
  assert.equal((await post(lead({ message: 'second' }))).body.alerted, true);
  assert.deepEqual(rows.map((r) => Boolean(r.alerted_at)), [true, true]);
  assert.equal(emails.length, 2);
});

test('trouble with an earlier lead does not change what this visitor is told', async () => {
  storage = (fn, args) => (fn === 'claim_website_lead_alert' && args.p_lead_id === null ? json({}, 500) : database(fn, args));
  assert.deepEqual((await post(lead())).body.alerted, true);
});

test('changing the recipient sends under a new key, so Resend does not refuse it', async () => {
  resend = () => json({}, 500);
  await post(lead());
  process.env.LEAD_NOTIFY_TO = 'other@example.com';
  resend = () => json({ id: 'e' });
  rows[0].due = true;
  await cron();
  assert.deepEqual(emails[0].to, ['other@example.com']);
  assert.equal(new Set(toResend().map((c) => c.init.headers['Idempotency-Key'])).size, 2);
});

for (const status of [400, 422]) {
  test(`an address Resend refuses as reply-to (${status}) still gets through, and the email says how to answer`, async () => {
    resend = (email) => (email.reply_to ? json({ name: 'validation_error' }, status) : json({ id: 'e' }));
    assert.equal((await post(lead())).status, 200);
    assert.ok(emails[0].text.includes('Email: riley@example.com'));
    assert.match(emails[0].text, /To answer Riley, write to the address above/);
    assert.doesNotMatch(emails[0].text, /Reply to this email/);
  });
}

test('one lead that keeps failing does not block the others', async () => {
  resend = () => json({}, 500);
  await post(lead({ message: 'stuck lead' }));
  await post(lead({ message: 'healthy lead' }));
  rows.forEach((r) => { r.due = true; });
  resend = (email) => (email.text.includes('stuck') ? json({}, 500) : json({ id: 'e' }));
  const r = await cron();
  assert.equal(r.status, 502);
  assert.deepEqual(r.body, { sent: 1, failed: 1 });
  assert.equal(emails.length, 1);
});

test('a receipt that could not be recorded still counts, and the repeat uses the same key', async () => {
  storage = (fn, args) => (fn === 'record_website_lead_alert' ? json({}, 500) : database(fn, args));
  assert.equal((await post(lead())).status, 200);
  storage = database;
  rows[0].due = true;
  await cron();
  assert.equal(new Set(emails.map((e) => e.key)).size, 1);
});

test('sending the same message again does not store or email it twice', async () => {
  await post(lead());
  const again = await post(lead());
  assert.equal(again.status, 200);
  assert.deepEqual([rows.length, emails.length], [1, 1]);
});

// ---- The retry job's door ----

test('the retry job answers only to Vercel\'s secret', async () => {
  for (const header of ['', 'Bearer ', 'Bearer wrong', `Bearer ${ENV.CRON_SECRET}x`, ENV.CRON_SECRET]) assert.equal((await cron(header)).status, 401);
  assert.equal(calls.length, 0);
});

test('a missing CRON_SECRET opens nothing and is reported as a missing setting', async () => {
  delete process.env.CRON_SECRET;
  for (const header of ['', 'Bearer ', 'Bearer undefined']) assert.equal((await cron(header)).status, 503);
  assert.equal(calls.length, 0);
  assert.match(logs.join('\n'), /CRON_SECRET is not set/);
});

test('the retry job is scheduled every 5 minutes, with time to finish', () => {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(vercel.crons, [{ path: '/api/lead-alerts', schedule: '*/5 * * * *' }]);
  assert.ok(vercel.functions['api/lead-alerts.js'].maxDuration >= 60);
  assert.ok(vercel.functions['api/lead.js'].maxDuration >= 16);
});

test('the retry job reports a storage failure', async () => {
  storage = () => json({}, 500);
  assert.equal((await cron()).status, 502);
});

// ---- Consent, source, spam and input ----

test('no consent, no lead', async () => {
  for (const consent of [undefined, false, 'true', 1, null]) assertNotDelivered(await post(lead({ consent })), 400, 'invalid');
  assert.equal(calls.length, 0);
  await post(lead());
  assert.equal(rows[0].consent_version, 'tier4-contact-v1');
  assert.match(emails[0].text, /Consent: Agreed to be contacted about this message \(tier4-contact-v1\)/);
});

// ---- The form in an audit report ----

const reportLead = (extra = {}) => lead({ form: 'report', phone: undefined, companyUrl: undefined, message: 'Asked for the roadmap in an audit report.\nWebsite in the report: fernhollow-dental.example\nScore: 41/100\nCompany: Fernhollow Dental', ...extra });

test('a report lead takes the same route, with its own label and consent version', async () => {
  const r = await post(reportLead());
  assert.deepEqual([r.status, r.body.alerted, r.body.saved], [200, true, true]);
  assert.deepEqual([rows[0].source, rows[0].consent_version], ['Website - Audit report', 'tier4-report-v1']);
  assert.equal(emails[0].subject, 'New audit report request from tier4intelligence.com · Riley Test');
  assert.match(emails[0].text, /Agreed to be contacted about this report \(tier4-report-v1\)/);
  for (const part of ['riley@example.com', 'fernhollow-dental.example', '41/100', 'Company: Fernhollow Dental']) assert.ok(emails[0].text.includes(part), part);
});

test('a report lead is held to the same rules: consent, one working service, no false success', async () => {
  assertNotDelivered(await post(reportLead({ consent: false })), 400, 'invalid');
  assert.equal(calls.length, 0);
  storage = () => json({}, 503);
  const r = await post(reportLead());
  assert.deepEqual([r.status, r.body.saved], [200, false]);
  assert.match(emails[0].text, /NOT SAVED in the database/);
  resend = resendDown;
  assertNotDelivered(await post(reportLead()), 502, 'undelivered');
});

test('a form name nobody defined counts as the contact form', async () => {
  await post(lead({ form: '__proto__' }));
  assert.deepEqual([rows[0].source, rows[0].consent_version], ['Website - Tier4flywheel', 'tier4-contact-v1']);
});

test('source and campaign values are stored and emailed; anything else is dropped', async () => {
  await post(lead({
    source: 'forged',
    attribution: {
      first_utm_source: 'linkedin', first_utm_campaign: 'Q1 launch | ops', last_gclid: 'x'.repeat(400), first_landing_page: '/privacy/', last_referrer_host: 'www.linkedin.com',
      last_utm_source: '<script>', last_landing_page: 'https://evil.example/', first_fbclid: 'y'.repeat(501), first_referrer_host: 5, password: 'secret', __proto__: { x: 1 },
    },
  }));
  assert.equal(rows[0].source, 'Website - Tier4flywheel');
  assert.deepEqual(rows[0].attribution, {
    first_utm_source: 'linkedin', first_utm_campaign: 'Q1 launch | ops', first_landing_page: '/privacy/', last_gclid: 'x'.repeat(400), last_referrer_host: 'www.linkedin.com',
  });
  assert.match(emails[0].text, /first_utm_source: linkedin/);
  assert.doesNotMatch(JSON.stringify(emails[0]), /forged|secret|evil/);
  for (const odd of [undefined, null, 'x', 5, []]) assert.deepEqual(cleanAttribution(odd), {});
});

test('messages the spam checks drop are never confirmed or stored', async () => {
  assertNotDelivered(await post(lead({ _hp: 'https://spam.example' })), 400, 'rejected');
  assertNotDelivered(await post(lead({ _t: Date.now() - 500 })), 429, 'rejected');
  assert.equal(calls.length, 0);
});

test('bad input is refused with a reason the form can show', async () => {
  for (const bad of [{ email: 'riley@example' }, { email: 'a@b.co, c@d.co' }, { email: 'Riley <r@example.com>' }, { email: { a: 1 } }, { firstName: '' }, { firstName: '  ' }]) {
    assertNotDelivered(await post(lead(bad)), 400, 'invalid');
  }
  assertNotDelivered(await post(undefined), 400, 'invalid');
  assertNotDelivered(await post('not json'), 400, 'invalid');
  assert.equal(calls.length, 0);
});

test('the message is kept as typed and cannot inject into the email', async () => {
  const message = 'Costs are <20% and margins >5%.\r\nLine two\u0000 & "quotes" <img src=x onerror=alert(1)>';
  await post(lead({ message, firstName: 'Riley\r\nBcc: x@example.com', companyUrl: 'javascript:alert(1)' }));
  assert.equal(rows[0].message, 'Costs are <20% and margins >5%.\nLine two & "quotes" <img src=x onerror=alert(1)>');
  assert.ok(emails[0].text.includes(rows[0].message));
  assert.doesNotMatch(emails[0].html, /<img|<a |href/);
  assert.match(emails[0].html, /&lt;img src=x/);
  assert.doesNotMatch(emails[0].subject, /[\r\n]/);
});

test('long text is cut at the limit without breaking an emoji', async () => {
  await post(lead({ message: `${'a'.repeat(1999)}😀😀`, lastName: 'é\ud83d' }));
  assert.equal(rows[0].message, `${'a'.repeat(1999)}😀`);
  assert.ok(rows[0].last_name.isWellFormed());
});

test('a visitor whose clock runs fast is not turned away', async () => {
  assert.equal((await post(lead({ _t: Date.now() + 600000 }))).status, 200);
});

test('a key pasted with a line break is refused without being logged or stored', async () => {
  process.env.LEAD_NOTIFY_RESEND_KEY = 'fake-resend\nkey';
  assertSavedNotAlerted(await post(lead()));
  assert.equal(toResend().length, 0);
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service\nkey'; // and no usable email key either
  assertNotDelivered(await post(lead({ message: 'another' })), 502, 'undelivered');
  await cron();
  assert.doesNotMatch(logs.join('\n') + JSON.stringify(rows), /fake-/);
});

test('both kinds of Supabase key are sent the way Supabase expects', async () => {
  const sentWith = async (key) => {
    calls.length = 0;
    process.env.SUPABASE_SERVICE_ROLE_KEY = key;
    assert.equal((await post(lead({ message: key }))).status, 200);
    return calls.filter((c) => c.url.includes('/rpc/')).map((c) => c.init.headers);
  };
  for (const h of await sentWith('eyJ.fake.jwt')) assert.deepEqual([h.apikey, h.Authorization], ['eyJ.fake.jwt', 'Bearer eyJ.fake.jwt']);
  for (const h of await sentWith('sb_secret_fake')) assert.deepEqual([h.apikey, h.Authorization], ['sb_secret_fake', undefined]);
});

test('other methods never create a lead', async () => {
  assert.equal((await post(lead(), 'GET')).status, 405);
  assert.equal((await post(undefined, 'OPTIONS')).status, 200);
  assert.equal(calls.length, 0);
});

test('failures are logged without the visitor\'s details or a key', async () => {
  storage = () => json({ code: '23514', message: 'riley', details: 'Failing row contains (riley@example.com)' }, 400);
  await post(lead());
  assert.match(logs.join('\n'), /storage HTTP 400 \(23514\)/);
  storage = database;
  resend = () => json({ name: 'validation_error', message: 'riley@example.com' }, 403);
  await post(lead());
  assert.match(logs.join('\n'), /Resend HTTP 403 \(validation_error\)/);
  assert.doesNotMatch(logs.join('\n') + rows[0].error, /riley|555-0100|not a lead|fake-/i);
});

// ---- Settings ----

test('several recipients are allowed; anything that is not an address is left out', () => {
  const s = (to, from = 'leads@example.com') => alertSettings({ LEAD_NOTIFY_TO: to, LEAD_NOTIFY_FROM: from, LEAD_NOTIFY_RESEND_KEY: 'k' });
  assert.deepEqual(s('a@example.com; b@example.com, a@example.com, nope').to, ['a@example.com', 'b@example.com']);
  assert.equal(s('nope'), null);
  assert.equal(s('a@example.com', 'Tier 4 <broken>'), null);
  assert.equal(s('a@example.com', 'Tier 4 <leads@example.com>').from, 'Tier 4 <leads@example.com>');
});

test('empty details are left out of the email', () => {
  const email = leadEmail({ id: 'x', first_name: 'Ann', last_name: '', email: 'a@example.com', phone: '', company_url: '', message: '', source: 's', attribution: {}, consent_version: 'v', created_at: '2026-12-24T12:00:00+00:00' }, { from: 'f', to: ['t'] });
  assert.doesNotMatch(email.text, /Phone|Company|Message:/);
  assert.equal(email.subject, 'New message from tier4intelligence.com · Ann');
});

test('alertSettings falls back to RESEND_API_KEY only when LEAD_NOTIFY_RESEND_KEY is absent', () => {
  const base = { LEAD_NOTIFY_TO: 'team@example.com', LEAD_NOTIFY_FROM: 'leads@example.com' };
  assert.equal(alertSettings({ ...base, LEAD_NOTIFY_RESEND_KEY: 'fake-primary-key' }).key, 'fake-primary-key');
  for (const absent of [undefined, '', '   ']) {
    assert.equal(alertSettings({ ...base, LEAD_NOTIFY_RESEND_KEY: absent, RESEND_API_KEY: ' fake-fallback-key ' }).key, 'fake-fallback-key');
  }
  assert.equal(alertSettings({ ...base, LEAD_NOTIFY_RESEND_KEY: 'fake-primary-key', RESEND_API_KEY: 'fake-fallback-key' }).key, 'fake-primary-key');
  for (const badPrimary of ['fake-primary\nkey', 'bad key']) {
    assert.equal(alertSettings({ ...base, LEAD_NOTIFY_RESEND_KEY: badPrimary, RESEND_API_KEY: 'fake-fallback-key' }), null);
  }
  for (const badFallback of [undefined, '', '   ', 'fake-fallback\nkey', 'bad key']) {
    assert.equal(alertSettings({ ...base, RESEND_API_KEY: badFallback }), null);
  }
  assert.equal(alertSettings(base), null);
});

test('storage down: contact and report forms succeed via RESEND_API_KEY fallback when primary is absent', async () => {
  delete process.env.LEAD_NOTIFY_RESEND_KEY;
  process.env.RESEND_API_KEY = 'fake-fallback-key';
  for (const [status, extra] of [[404, {}], [503, { form: 'report' }]]) {
    emails = [];
    calls = [];
    storage = () => json({ code: 'PGRST202' }, status);
    const r = await post(extra.form === 'report' ? reportLead() : lead());
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.success, r.body.alerted, r.body.saved], [true, true, false]);
    assert.equal(toResend().length, 1);
    assert.equal(toResend()[0].init.headers.Authorization, 'Bearer fake-fallback-key');
    assert.match(emails[0].text, /NOT SAVED in the database: this email is the only copy/);
  }
});

test('storage down: RESEND_API_KEY fallback still fails visibly when Resend rejects or fails', async () => {
  delete process.env.LEAD_NOTIFY_RESEND_KEY;
  process.env.RESEND_API_KEY = 'fake-fallback-key';
  storage = () => json({}, 503);
  for (const status of [401, 500]) {
    calls = [];
    resend = () => json({ name: status === 401 ? 'invalid_api_key' : 'internal_server_error' }, status);
    assertNotDelivered(await post(lead()), 502, 'undelivered');
    assert.equal(toResend()[0].init.headers.Authorization, 'Bearer fake-fallback-key');
  }
});

test('storage down: missing or invalid keys fail visibly without sending or logging secrets', async () => {
  storage = () => json({}, 503);

  // Neither key set
  delete process.env.LEAD_NOTIFY_RESEND_KEY;
  delete process.env.RESEND_API_KEY;
  assertNotDelivered(await post(lead()), 502, 'undelivered');
  assert.equal(toResend().length, 0);

  // Absent primary + invalid fallback
  process.env.RESEND_API_KEY = 'fake-fallback\nkey';
  assertNotDelivered(await post(lead()), 502, 'undelivered');
  assert.equal(toResend().length, 0);

  // Invalid primary + valid fallback must NOT silently fall back
  process.env.LEAD_NOTIFY_RESEND_KEY = 'fake-primary\nkey';
  process.env.RESEND_API_KEY = 'fake-fallback-key';
  assertNotDelivered(await post(lead()), 502, 'undelivered');
  assert.equal(toResend().length, 0);
  assert.doesNotMatch(logs.join('\n'), /fake-primary|fake-fallback/);
});

test('storage down: LEAD_NOTIFY_RESEND_KEY takes precedence over RESEND_API_KEY', async () => {
  process.env.LEAD_NOTIFY_RESEND_KEY = 'fake-primary-key';
  process.env.RESEND_API_KEY = 'fake-fallback-key';
  storage = () => json({}, 503);
  const r = await post(lead());
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.success, r.body.alerted, r.body.saved], [true, true, false]);
  assert.equal(toResend().length, 1);
  assert.equal(toResend()[0].init.headers.Authorization, 'Bearer fake-primary-key');
});

test('cron retry job uses RESEND_API_KEY fallback and refuses invalid fallback', async () => {
  delete process.env.LEAD_NOTIFY_RESEND_KEY;
  process.env.RESEND_API_KEY = 'fake-fallback-key';
  resend = () => json({}, 500);
  assertSavedNotAlerted(await post(lead()));
  rows[0].due = true;
  calls = [];
  resend = () => json({ id: 'email-fallback' });
  const ok = await cron();
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { sent: 1, failed: 0 });
  assert.equal(toResend()[0].init.headers.Authorization, 'Bearer fake-fallback-key');

  process.env.RESEND_API_KEY = 'fake-bad\nfallback';
  calls = [];
  const bad = await cron();
  assert.equal(bad.status, 503);
  assert.equal(calls.length, 0);
  assert.doesNotMatch(logs.join('\n'), /fake-bad|fake-fallback/);
});
