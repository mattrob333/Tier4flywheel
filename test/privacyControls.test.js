import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { parsePositiveInt, retryPolicy, retentionPolicy } from '../api/_leads.js';
import retryJob from '../api/lead-alerts.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function makeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
    dump() { return Object.fromEntries(data.entries()); },
  };
}

function makeStatusNode() {
  return {
    className: '',
    children: [],
    focused: false,
    replaceChildren(...parts) { this.children = parts; },
    focus() { this.focused = true; },
    get textContent() {
      return this.children.map((part) => (typeof part === 'string' ? part : (part?.textContent ?? ''))).join('');
    },
  };
}

function makeElement(tagName) {
  return { tagName, href: '', textContent: '', className: '', addEventListener() {} };
}

function createSiteHarness({ navigator = {}, windowDoNotTrack, initialSession = {}, search = '', referrer = '', fetchImpl }) {
  const sessionStorage = makeStorage(initialSession);
  const localStorage = makeStorage();
  const timers = new Set();
  const status = makeStatusNode();
  const sendLabel = { data: 'Send ' };
  const btn = { disabled: true, firstChild: sendLabel };
  const fields = [
    { name: 'firstName', value: 'Morgan' },
    { name: 'lastName', value: 'Example' },
    { name: 'email', value: 'morgan@example.com' },
    { name: 'companyUrl', value: 'briarwood-clinic.example' },
    { name: 'phone', value: '555-0199' },
    { name: 'message', value: 'Looking for help prioritizing workflows.' },
  ];
  const consent = { name: 'consent', type: 'checkbox', checked: true };
  const website = { name: 'website', value: '' };
  const elements = Object.fromEntries([...fields, consent, website].map((el) => [el.name, el]));
  const listeners = new Map();
  const form = {
    elements,
    reportValidity: () => true,
    addEventListener(type, fn) { listeners.set(type, fn); },
    reset() {
      for (const f of fields) f.value = '';
      consent.checked = false;
      website.value = '';
    },
    querySelector(sel) {
      if (sel === '.status') return status;
      if (sel === 'button[type=submit]') return btn;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'input:not([name=website]):not([type=checkbox]), textarea') return fields;
      return [];
    },
  };
  const doc = {
    referrer,
    hidden: false,
    head: { appendChild() {} },
    documentElement: { classList: { toggle() {} } },
    activeElement: null,
    createElement: makeElement,
    createTextNode: (text) => ({ textContent: text }),
    addEventListener() {},
    querySelector(sel) { return sel === '#lead' ? form : null; },
    querySelectorAll() { return []; },
  };
  const ctx = {
    document: doc,
    location: { hostname: 'localhost', pathname: '/', search, origin: 'http://localhost' },
    navigator,
    doNotTrack: windowDoNotTrack,
    sessionStorage,
    localStorage,
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    requestAnimationFrame() { return 0; },
    scrollY: 0,
    innerHeight: 900,
    innerWidth: 1280,
    URL,
    URLSearchParams,
    AbortController,
    Date,
    Object,
    JSON,
    String,
    Array,
    Math,
    Promise,
    TypeError,
    fetch: fetchImpl,
    setTimeout(fn, ms) {
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) { timers.delete(id); clearTimeout(id); },
  };
  ctx.window = ctx;
  vm.runInNewContext(read('public/site/site.js'), ctx, { filename: 'public/site/site.js' });
  return {
    status,
    sessionStorage,
    cleanup() { for (const id of timers) clearTimeout(id); timers.clear(); },
    async submit() { await listeners.get('submit')({ preventDefault() {} }); },
  };
}

function createReportHarness({ navigator = {}, windowDoNotTrack, initialSession = {}, search = '?domain=briarwood-clinic.example&utm_source=google&gclid=fake123', referrer = 'https://search.example/results', fetchImpl }) {
  const sessionStorage = makeStorage(initialSession);
  const timers = new Set();
  const status = makeStatusNode();
  const roadmap = { hidden: true };
  const btn = { disabled: true, textContent: 'Open my roadmap' };
  const elements = {
    name: { value: 'Morgan Example' },
    email: { value: 'morgan@example.com' },
    company: { value: 'Briarwood Clinic' },
    consent: { checked: true },
    website: { value: '' },
  };
  const listeners = new Map();
  const form = {
    hidden: false,
    dataset: { domain: 'briarwood-clinic.example', score: '54' },
    elements,
    reportValidity: () => true,
    querySelector(sel) { return sel === 'button' ? btn : null; },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const doc = {
    referrer,
    createElement: makeElement,
    getElementById(id) {
      if (id === 'report-lead') return form;
      if (id === 'report-status') return status;
      if (id === 'remediation-content') return roadmap;
      return null;
    },
  };
  const ctx = {
    document: doc,
    location: { hostname: 'localhost', pathname: '/api/report', search, origin: 'http://localhost' },
    navigator,
    doNotTrack: windowDoNotTrack,
    sessionStorage,
    URL,
    URLSearchParams,
    AbortController,
    Date,
    Object,
    JSON,
    String,
    Array,
    Promise,
    TypeError,
    fetch: fetchImpl,
    setTimeout(fn, ms) {
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) { timers.delete(id); clearTimeout(id); },
  };
  ctx.window = ctx;
  vm.runInNewContext(read('public/site/report.js'), ctx, { filename: 'public/site/report.js' });
  return {
    status,
    roadmap,
    sessionStorage,
    cleanup() { for (const id of timers) clearTimeout(id); timers.clear(); },
    async submit() { await listeners.get('submit')({ preventDefault() {} }); },
  };
}

const okLeadResponse = () => new Response(JSON.stringify({ success: true, saved: true, alerted: true }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
});

const STALE_ATTRIBUTION = JSON.stringify({
  first: { landing_page: '/old/', utm_source: 'stale-source' },
  last: { landing_page: '/old/', utm_source: 'stale-source' },
});

const PRIVACY_SIGNALS = [
  ['navigator.globalPrivacyControl=true', { navigator: { globalPrivacyControl: true } }],
  ['navigator.doNotTrack="1"', { navigator: { doNotTrack: '1' } }],
  ['navigator.doNotTrack="yes"', { navigator: { doNotTrack: 'yes' } }],
  ['window.doNotTrack="1"', { navigator: {}, windowDoNotTrack: '1' }],
];

for (const [label, opts] of PRIVACY_SIGNALS) {
  test(`site.js suppresses attribution storage and transmission under ${label}`, async () => {
    const sentBodies = [];
    const h = createSiteHarness({
      ...opts,
      initialSession: { 't4-attribution-v1': STALE_ATTRIBUTION },
      search: '?utm_source=google&gclid=fake123',
      referrer: 'https://search.example/results',
      fetchImpl: async (_url, init) => { sentBodies.push(JSON.parse(init.body)); return okLeadResponse(); },
    });
    try {
      assert.equal(h.sessionStorage.getItem('t4-attribution-v1'), null);
      await h.submit();
      assert.equal(sentBodies.length, 1);
      assert.deepEqual(sentBodies[0].attribution, {});
      assert.equal(h.sessionStorage.getItem('t4-attribution-v1'), null);
      assert.equal(h.status.className, 'status ok');
    } finally {
      h.cleanup();
    }
  });

  test(`report.js suppresses attribution storage and transmission under ${label}`, async () => {
    const sentBodies = [];
    const h = createReportHarness({
      ...opts,
      initialSession: { 't4-attribution-v1': STALE_ATTRIBUTION },
      fetchImpl: async (_url, init) => { sentBodies.push(JSON.parse(init.body)); return okLeadResponse(); },
    });
    try {
      await h.submit();
      assert.equal(sentBodies.length, 1);
      assert.deepEqual(sentBodies[0].attribution, {});
      assert.equal(h.sessionStorage.getItem('t4-attribution-v1'), null);
      assert.equal(h.status.className, 'capture-status ok');
      assert.equal(h.roadmap.hidden, false);
    } finally {
      h.cleanup();
    }
  });
}

test('site.js and report.js still capture and send attribution when GPC and DNT are off', async () => {
  const siteBodies = [];
  const s = createSiteHarness({
    navigator: { globalPrivacyControl: false, doNotTrack: '0' },
    search: '?utm_source=google&gclid=fake123',
    referrer: 'https://search.example/results',
    fetchImpl: async (_url, init) => { siteBodies.push(JSON.parse(init.body)); return okLeadResponse(); },
  });
  try {
    await s.submit();
    assert.equal(siteBodies[0].attribution.first_utm_source, 'google');
    assert.equal(siteBodies[0].attribution.last_gclid, 'fake123');
    assert.equal(siteBodies[0].attribution.first_referrer_host, 'search.example');
    assert.ok(s.sessionStorage.getItem('t4-attribution-v1'));
  } finally {
    s.cleanup();
  }

  const reportBodies = [];
  const r = createReportHarness({
    navigator: { globalPrivacyControl: false, doNotTrack: '0' },
    fetchImpl: async (_url, init) => { reportBodies.push(JSON.parse(init.body)); return okLeadResponse(); },
  });
  try {
    await r.submit();
    assert.equal(reportBodies[0].attribution.first_utm_source, 'google');
    assert.equal(reportBodies[0].attribution.last_gclid, 'fake123');
    assert.equal(reportBodies[0].attribution.first_referrer_host, 'search.example');
  } finally {
    r.cleanup();
  }
});

test('GTM and unguarded sessionStorage UTM scripts are removed from public surfaces and CSP', () => {
  for (const file of ['app.html', 'public/site/site.js', 'index.html', 'public/privacy/index.html', 'public/404.html', 'vercel.json']) {
    const content = read(file);
    assert.doesNotMatch(content, /GTM-TGHWR379|googletagmanager/i, file);
  }
  assert.doesNotMatch(read('app.html'), /sessionStorage/i);
});

test('ClerkProvider is scoped strictly to lazy /admin routes, not /audit', () => {
  const main = read('src/main.jsx');
  const layout = read('src/components/AdminClerkLayout.jsx');
  assert.doesNotMatch(main, /@clerk\/react|ClerkProvider/);
  assert.match(main, /<Route path="\/audit" element=\{<AuditPage \/>\} \/>/);
  assert.match(main, /<Route path="\/admin" element=\{<AdminClerkLayout \/>\}>/);
  assert.match(layout, /<ClerkProvider\b[\s\S]*<Outlet \/>[\s\S]*<\/ClerkProvider>/);
});

test('privacy notice preserves release-check requirements and matches hardened controls', () => {
  const html = read('public/privacy/index.html');
  assert.ok(html.includes('Supabase'));
  assert.ok(html.includes('Resend'));
  assert.equal(html.split(/airtable/i).length, 2);
  assert.ok(html.includes('Messages sent through our earlier contact form may be stored with Airtable instead.'));
  assert.ok(html.includes('the roadmap in one of our website audit reports'));
  assert.match(html, /What we collect/);
  assert.ok(html.includes('+1 (888) 544-4500'));
  assert.match(html, /Last updated [^<]+/);
  assert.match(html, /do not load Google Tag Manager/);
  assert.match(html, /neither stored nor sent/);
  assert.match(html, /loads only on \/admin pages/);
  assert.ok(html.includes('/orca/privacy.html'));
});

test('retryPolicy and retentionPolicy fail closed when unset or invalid', () => {
  assert.equal(parsePositiveInt('42', 1, 100), 42);
  for (const bad of [undefined, '', '0', '-5', 'abc', '4000', '12.5']) {
    assert.equal(parsePositiveInt(bad, 1, 3650), null);
  }
  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal(retryPolicy({}), null);
    assert.equal(retentionPolicy({}), null);
    for (const bad of ['0', '-5', 'abc', '10001']) assert.equal(retryPolicy({ LEAD_ALERT_MAX_ATTEMPTS: bad }), null);
    for (const bad of ['0', '-5', 'abc', '4000']) assert.equal(retentionPolicy({ LEAD_RETENTION_DAYS: bad }), null);
  } finally {
    console.error = origError;
  }
  assert.deepEqual(retryPolicy({ LEAD_ALERT_MAX_ATTEMPTS: '36' }), { maxAttempts: 36 });
  assert.deepEqual(retentionPolicy({ LEAD_RETENTION_DAYS: '90' }), { retentionDays: 90, includeUnalerted: false });
  assert.deepEqual(retentionPolicy({ LEAD_RETENTION_DAYS: '90', LEAD_RETENTION_INCLUDE_UNALERTED: 'true' }), { retentionDays: 90, includeUnalerted: true });
});

test('lead-alerts invokes optional pause and purge RPCs only when policy env vars are valid', async () => {
  const realFetch = globalThis.fetch;
  const realError = console.error;
  const realLog = console.log;
  const savedEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    LEAD_NOTIFY_TO: process.env.LEAD_NOTIFY_TO,
    LEAD_NOTIFY_FROM: process.env.LEAD_NOTIFY_FROM,
    LEAD_NOTIFY_RESEND_KEY: process.env.LEAD_NOTIFY_RESEND_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    LEAD_ALERT_MAX_ATTEMPTS: process.env.LEAD_ALERT_MAX_ATTEMPTS,
    LEAD_RETENTION_DAYS: process.env.LEAD_RETENTION_DAYS,
    LEAD_RETENTION_INCLUDE_UNALERTED: process.env.LEAD_RETENTION_INCLUDE_UNALERTED,
  };
  const baseEnv = {
    SUPABASE_URL: 'https://db.test',
    SUPABASE_SERVICE_ROLE_KEY: 'fake-key',
    LEAD_NOTIFY_TO: 'team@example.com',
    LEAD_NOTIFY_FROM: 'Tier 4 <leads@example.com>',
    LEAD_NOTIFY_RESEND_KEY: 'fake-resend',
    CRON_SECRET: 'fake-cron-secret-0123456789',
  };
  const runCron = async (extraEnv) => {
    const rpcCalls = [];
    Object.assign(process.env, baseEnv);
    delete process.env.LEAD_ALERT_MAX_ATTEMPTS;
    delete process.env.LEAD_RETENTION_DAYS;
    delete process.env.LEAD_RETENTION_INCLUDE_UNALERTED;
    Object.assign(process.env, extraEnv);
    globalThis.fetch = async (url, init) => {
      const fn = String(url).split('/').pop();
      rpcCalls.push({ fn, body: JSON.parse(init.body) });
      if (fn === 'claim_website_lead_alert') return new Response('[]', { status: 200 });
      if (fn === 'pause_stale_website_lead_alerts') return new Response('2', { status: 200 });
      if (fn === 'purge_expired_website_leads') return new Response('3', { status: 200 });
      throw new Error(`unexpected rpc ${fn}`);
    };
    const out = {};
    const res = { setHeader: () => res, status: (c) => { out.status = c; return res; }, json: (b) => { out.body = b; return res; } };
    await retryJob({ method: 'GET', headers: { authorization: `Bearer ${baseEnv.CRON_SECRET}` } }, res);
    return { out, rpcCalls };
  };
  console.error = () => {};
  console.log = () => {};
  try {
    const invalid = await runCron({ LEAD_ALERT_MAX_ATTEMPTS: 'abc', LEAD_RETENTION_DAYS: '4000' });
    assert.equal(invalid.out.status, 200);
    assert.deepEqual(invalid.out.body, { sent: 0, failed: 0 });
    assert.deepEqual(invalid.rpcCalls.map((c) => c.fn), ['claim_website_lead_alert']);

    const paused = await runCron({ LEAD_ALERT_MAX_ATTEMPTS: '36' });
    assert.equal(paused.out.status, 502);
    assert.deepEqual(paused.out.body, { sent: 0, failed: 0, paused: 2 });
    assert.deepEqual(paused.rpcCalls[0], { fn: 'pause_stale_website_lead_alerts', body: { p_max_attempts: 36 } });

    const purged = await runCron({ LEAD_RETENTION_DAYS: '90' });
    assert.equal(purged.out.status, 200);
    assert.deepEqual(purged.out.body, { sent: 0, failed: 0, purged: 3 });
    assert.deepEqual(purged.rpcCalls[1], {
      fn: 'purge_expired_website_leads',
      body: { p_retention_days: 90, p_limit: 200, p_include_unalerted: false },
    });
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    console.log = realLog;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
