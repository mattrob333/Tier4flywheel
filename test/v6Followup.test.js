import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import handler from '../api/report.js';

const SITE = 'briarwood-clinic.example';
const PAGE = '<html><head><title>Briarwood Clinic</title></head><body><h1>Briarwood Clinic</h1><p>A fictional clinic.</p></body></html>';
const realGet = https.get;

test.before(() => {
  https.get = (url, _options, done) => {
    const { hostname, pathname } = new URL(url);
    assert.equal(hostname, SITE);
    done(Object.assign(
      Readable.from([pathname === '/' ? PAGE : 'not found']),
      { statusCode: pathname === '/' ? 200 : 404, headers: {} },
    ));
    return new EventEmitter();
  };
});

test.after(() => {
  https.get = realGet;
});

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

async function renderReport(query) {
  const out = { headers: {} };
  const res = {
    setHeader(k, v) { out.headers[k] = v; return res; },
    status(c) { out.status = c; return res; },
    send(b) { out.body = b; return res; },
    json(b) { out.body = b; return res; },
  };
  await handler({ query }, res);
  return out;
}

function makeStorage() {
  const data = new Map();
  return {
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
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
  return {
    tagName,
    href: '',
    textContent: '',
    className: '',
    addEventListener() {},
  };
}

function createSiteHarness(fetchImpl) {
  const sessionStorage = makeStorage();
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
    referrer: '',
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
    location: { hostname: 'localhost', pathname: '/', search: '', origin: 'http://localhost' },
    navigator: { globalPrivacyControl: false, doNotTrack: '0' },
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
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(read('public/site/site.js'), ctx, { filename: 'public/site/site.js' });

  return {
    form,
    elements,
    btn,
    sendLabel,
    status,
    sessionStorage,
    cleanup() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
    async submit() {
      const handlerFn = listeners.get('submit');
      assert.equal(typeof handlerFn, 'function');
      await handlerFn({ preventDefault() {} });
    },
  };
}

function createReportHarness(fetchImpl) {
  const sessionStorage = makeStorage();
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
    dataset: { domain: SITE, score: '54' },
    elements,
    reportValidity: () => true,
    querySelector(sel) { return sel === 'button' ? btn : null; },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const doc = {
    referrer: '',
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
    location: { hostname: 'localhost', pathname: '/api/report', search: '?domain=' + SITE, origin: 'http://localhost' },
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
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
  };
  vm.runInNewContext(read('public/site/report.js'), ctx, { filename: 'public/site/report.js' });

  return {
    form,
    elements,
    btn,
    status,
    roadmap,
    cleanup() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
    async submit() {
      const handlerFn = listeners.get('submit');
      assert.equal(typeof handlerFn, 'function');
      await handlerFn({ preventDefault() {} });
    },
  };
}

const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

// ---- 1. Audit report copy regression ----

test('public and outbound audit reports omit the unsupported 75+ / under two weeks promise', async () => {
  for (const query of [{ domain: SITE }, { domain: SITE, source: 'outbound' }]) {
    const { status, body } = await renderReport(query);
    assert.equal(status, 200);
    assert.doesNotMatch(body, /75\+|under two weeks/i);
    assert.match(body, /Get Your Full Remediation Plan/);
    assert.ok(body.includes(SITE));
    assert.match(body, /30-minute call/);
    assert.match(body, /no commitment required/i);
    assert.match(body, /href="https:\/\/www\.tier4intelligence\.com\/\?utm_source=report&utm_medium=audit&utm_campaign=briarwood-clinic\.example#contact"/);
  }
  const source = read('api/report.js');
  assert.doesNotMatch(source, /75\+|under two weeks/i);
  assert.doesNotMatch(source, /remediationContent\b/);
});

// ---- 2. Normal paths on site.js and report.js ----

test('site.js handles saved+alerted, saved-only, and alerted-only responses accurately', async () => {
  for (const tc of [
    { name: 'saved+alerted', status: 200, body: { success: true, saved: true, alerted: true }, cls: 'status ok', text: /Thank you/ },
    { name: 'saved-only', status: 202, body: { success: true, saved: true, alerted: false }, cls: 'status late', text: /is saved/ },
    { name: 'alerted-only', status: 200, body: { success: true, saved: false, alerted: true }, cls: 'status ok', text: /Thank you/ },
  ]) {
    const h = createSiteHarness(async () => jsonRes(tc.body, tc.status));
    try {
      await h.submit();
      assert.equal(h.status.className, tc.cls, tc.name);
      assert.match(h.status.textContent, tc.text, tc.name);
      assert.equal(h.sessionStorage.getItem('t4-contact-draft'), null, tc.name);
      assert.equal(h.elements.email.value, '', tc.name);
      assert.equal(h.sendLabel.data, 'Send ', tc.name);
      assert.equal(h.btn.disabled, false, tc.name);
    } finally {
      h.cleanup();
    }
  }
});

test('report.js handles saved+alerted, saved-only, and alerted-only responses accurately', async () => {
  for (const tc of [
    { name: 'saved+alerted', status: 200, body: { success: true, saved: true, alerted: true }, cls: 'capture-status ok', text: /Thank you/ },
    { name: 'saved-only', status: 202, body: { success: true, saved: true, alerted: false }, cls: 'capture-status late', text: /are saved/ },
    { name: 'alerted-only', status: 200, body: { success: true, saved: false, alerted: true }, cls: 'capture-status ok', text: /Thank you/ },
  ]) {
    const h = createReportHarness(async () => jsonRes(tc.body, tc.status));
    try {
      await h.submit();
      assert.equal(h.status.className, tc.cls, tc.name);
      assert.match(h.status.textContent, tc.text, tc.name);
      assert.equal(h.roadmap.hidden, false, tc.name);
      assert.equal(h.form.hidden, true, tc.name);
      assert.equal(h.status.focused, true, tc.name);
    } finally {
      h.cleanup();
    }
  }
});

// ---- 3. Old false-success API, malformed, and failure paths ----

const REJECTED_RESPONSES = [
  ['old master missing-Airtable false success', () => jsonRes({ success: true, message: 'Thank you! We will be in touch shortly.' }, 200)],
  ['old master Airtable response without saved/alerted', () => jsonRes({ success: true, message: 'Lead captured successfully.' }, 200)],
  ['success with saved:false and alerted:false', () => jsonRes({ success: true, saved: false, alerted: false }, 200)],
  ['non-boolean truthy saved/alerted', () => jsonRes({ success: true, saved: 'true', alerted: 1 }, 200)],
  ['JSON null body', () => new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } })],
  ['non-JSON HTML body', () => new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
  ['non-OK status with saved and alerted flags', () => jsonRes({ success: false, saved: true, alerted: true }, 502)],
  ['network error', () => Promise.reject(new TypeError('Failed to fetch'))],
];

for (const [label, makeRes] of REJECTED_RESPONSES) {
  test(`site.js treats ${label} as unconfirmed and keeps the draft`, async () => {
    const h = createSiteHarness(async () => makeRes());
    try {
      await h.submit();
      assert.equal(h.status.className, 'status err', label);
      assert.doesNotMatch(h.status.textContent, /Thank you|saved/i, label);
      assert.equal(h.btn.disabled, false, label);
      assert.equal(h.sendLabel.data, 'Try again ', label);
      assert.equal(h.elements.email.value, 'morgan@example.com', label);
      assert.ok(h.sessionStorage.getItem('t4-contact-draft'), label);
    } finally {
      h.cleanup();
    }
  });

  test(`report.js treats ${label} as unconfirmed and keeps the form visible`, async () => {
    const h = createReportHarness(async () => makeRes());
    try {
      await h.submit();
      assert.equal(h.status.className, 'capture-status err', label);
      assert.doesNotMatch(h.status.textContent, /Thank you|saved/i, label);
      assert.equal(h.btn.disabled, false, label);
      assert.equal(h.btn.textContent, 'Try again', label);
      assert.equal(h.form.hidden, false, label);
      assert.equal(h.roadmap.hidden, false, label);
    } finally {
      h.cleanup();
    }
  });
}

test('site.js and report.js handle invalid and rejected codes accurately', async () => {
  const invalidRes = () => jsonRes({ success: false, code: 'invalid', error: 'Invalid email address' }, 400);
  const rejectedRes = () => jsonRes({ success: false, code: 'rejected', error: 'This message was not accepted' }, 400);

  const siteInvalid = createSiteHarness(async () => invalidRes());
  try {
    await siteInvalid.submit();
    assert.equal(siteInvalid.status.className, 'status err');
    assert.match(siteInvalid.status.textContent, /Not sent: invalid email address\./);
    assert.equal(siteInvalid.btn.disabled, false);
  } finally {
    siteInvalid.cleanup();
  }

  const reportInvalid = createReportHarness(async () => invalidRes());
  try {
    await reportInvalid.submit();
    assert.equal(reportInvalid.status.className, 'capture-status err');
    assert.match(reportInvalid.status.textContent, /Not sent: invalid email address\./);
    assert.equal(reportInvalid.roadmap.hidden, true);
    assert.equal(reportInvalid.btn.disabled, false);
  } finally {
    reportInvalid.cleanup();
  }

  const siteRejected = createSiteHarness(async () => rejectedRes());
  try {
    siteRejected.elements.website.value = 'autofilled';
    await siteRejected.submit();
    assert.equal(siteRejected.status.className, 'status err');
    assert.equal(siteRejected.elements.website.value, '');
  } finally {
    siteRejected.cleanup();
  }

  const reportRejected = createReportHarness(async () => rejectedRes());
  try {
    reportRejected.elements.website.value = 'autofilled';
    await reportRejected.submit();
    assert.equal(reportRejected.status.className, 'capture-status err');
    assert.equal(reportRejected.elements.website.value, '');
  } finally {
    reportRejected.cleanup();
  }
});

// ---- 4. /audit #contact link regression ----

test('AIReadinessAudit links to /#contact because /audit has no #contact anchor', () => {
  const auditComp = read('src/components/AIReadinessAudit.jsx');
  const auditPage = read('src/pages/AuditPage.jsx');
  const home = read('index.html');
  assert.match(auditComp, /href="\/#contact"/);
  assert.doesNotMatch(auditComp, /href="#contact"/);
  assert.match(auditPage, /<AIReadinessAudit\s*\/>/);
  assert.doesNotMatch(auditPage, /id="contact"/);
  assert.match(home, /id="contact"/);
});
