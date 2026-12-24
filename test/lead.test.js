import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import handler from '../api/lead.js';

// No request leaves this machine: fetch is replaced in every test, and the
// Airtable settings are fake.
const realFetch = globalThis.fetch;
const realLog = { log: console.log, error: console.error };
const KEYS = ['AIRTABLE_PAT', 'AIRTABLE_BASE_ID', 'AIRTABLE_TABLE_NAME'];
let calls;
let logs;

test.beforeEach(() => {
  calls = [];
  logs = [];
  KEYS.forEach((k) => { process.env[k] = `test-${k}`; });
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  airtable(() => { throw new Error('unexpected fetch'); });
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realLog);
  KEYS.forEach((k) => { delete process.env[k]; });
});

function airtable(answer) {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return answer(init);
  };
}

const lead = (extra = {}) => ({
  firstName: 'Riley', lastName: 'Test', email: 'riley@example.com', phone: '555-0100',
  companyUrl: 'example.com', message: 'A local test, not a lead.', _hp: '', _t: Date.now() - 60000, ...extra,
});

async function post(body, method = 'POST') {
  const out = { headers: {} };
  const res = {
    setHeader(k, v) { out.headers[k] = v; return res; },
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    end() { return res; },
  };
  await handler({ method, headers: { origin: 'https://www.tier4intelligence.com' }, body }, res);
  return out;
}

function assertNotDelivered(r, status, code) {
  assert.equal(r.status, status);
  assert.equal(r.body.success, false);
  assert.equal(r.body.code, code);
  assert.doesNotMatch(JSON.stringify(r.body), /thank you|captured|in touch/i);
}

test('success only when Airtable confirms the record', async () => {
  airtable(() => new Response('{"id":"rec1"}', { status: 200 }));
  const r = await post(lead());
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.airtable.com/v0/test-AIRTABLE_BASE_ID/test-AIRTABLE_TABLE_NAME');
  const { fields } = JSON.parse(calls[0].init.body);
  assert.equal(fields.Email, 'riley@example.com');
  assert.equal(fields.Phone, '555-0100');
  assert.equal(fields.Message, 'A local test, not a lead.');
});

for (const status of [401, 404, 422, 429, 500, 503]) {
  test(`Airtable ${status} is reported as not delivered`, async () => {
    airtable(() => new Response('{"error":"nope"}', { status }));
    assertNotDelivered(await post(lead()), 502, 'undelivered');
    assert.equal(calls.length, 1);
  });
}

test('a network error is reported as not delivered', async () => {
  airtable(() => { throw new TypeError('fetch failed'); });
  assertNotDelivered(await post(lead()), 502, 'undelivered');
});

test('a hanging Airtable is cut off before the function limit and reported', async (t) => {
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.ok(ms < 10000, 'shorter than maxDuration in vercel.json');
    return AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));
  });
  airtable((init) => new Promise((_, no) => {
    if (init.signal.aborted) no(init.signal.reason);
    else init.signal.addEventListener('abort', () => no(init.signal.reason));
  }));
  assertNotDelivered(await post(lead()), 502, 'undelivered');
});

for (const key of KEYS) {
  test(`missing ${key} is reported as not delivered`, async () => {
    delete process.env[key];
    assertNotDelivered(await post(lead()), 503, 'undelivered');
    assert.equal(calls.length, 0);
  });
}

test('messages the spam checks drop are never confirmed', async () => {
  assertNotDelivered(await post(lead({ _hp: 'https://spam.example' })), 400, 'rejected');
  assertNotDelivered(await post(lead({ _t: Date.now() - 500 })), 429, 'rejected');
  assert.equal(calls.length, 0);
});

test('bad input is refused with a reason the form can show', async () => {
  assertNotDelivered(await post(lead({ email: 'riley@example' })), 400, 'invalid');
  assertNotDelivered(await post(lead({ firstName: '' })), 400, 'invalid');
  assertNotDelivered(await post(undefined), 400, 'invalid');
  assertNotDelivered(await post('not json'), 400, 'invalid');
  assert.equal(calls.length, 0);
});

test('other methods never create a lead', async () => {
  assert.equal((await post(lead(), 'GET')).status, 405);
  assert.equal((await post(undefined, 'OPTIONS')).status, 200);
  assert.equal(calls.length, 0);
});

test('failures are logged without the visitor\'s details or the token', async () => {
  airtable(() => new Response('{"error":"nope"}', { status: 500 }));
  await post(lead());
  assert.match(logs.join('\n'), /Airtable error: 500/);
  assert.doesNotMatch(logs.join('\n'), /riley|555-0100|not a lead|test-AIRTABLE_PAT/i);
});
