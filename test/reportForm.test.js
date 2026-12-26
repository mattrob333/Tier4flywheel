import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { existsSync, readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import handler from '../api/report.js';

// The audited website is fictional and served from here: https.get is replaced, so no
// request leaves this machine. test/lead.test.js covers what happens to the lead itself.
const SITE = 'fernhollow-dental.example';
const PAGE = '<html><head><title>Fernhollow Dental</title></head><body><h1>Fernhollow Dental</h1><p>A made-up practice.</p></body></html>';
const realGet = https.get;
test.before(() => {
  https.get = (url, _options, done) => {
    const { hostname, pathname } = new URL(url);
    assert.equal(hostname, SITE);
    done(Object.assign(Readable.from([pathname === '/' ? PAGE : 'not found']), { statusCode: pathname === '/' ? 200 : 404, headers: {} }));
    return new EventEmitter();
  };
});
test.after(() => { https.get = realGet; });

async function report(query) {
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
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the report asks for consent, names the privacy notice and promises no email', async () => {
  const { status, body } = await report({ domain: SITE });
  assert.equal(status, 200);
  assert.match(body, /<form id="report-lead" data-domain="fernhollow-dental\.example" data-score="\d+">/);
  assert.match(body, /<input name="consent" type="checkbox" required>/);
  assert.match(body, /href="\/privacy\/"/);
  assert.doesNotMatch(body, /one email with your roadmap|no spam/i);
  for (const id of ['reportName', 'reportEmail', 'reportCompany']) assert.ok(body.includes(`<label for="${id}">`) && body.includes(`id="${id}"`), id);
});

test('the roadmap opens even when the form cannot work: no scripts, or its script is missing', async () => {
  const { body } = await report({ domain: SITE });
  assert.match(body, /<noscript><style>#remediation-gate\{display:none\}#remediation-content\{display:block\}<\/style><\/noscript>/);
  assert.match(body, /<script src="\/site\/report\.js" defer onerror="[^"]*remediation-content'\)\.hidden=false"><\/script>/);
  assert.match(body, /<button type="submit" disabled>/, 'without the script a click must not put the details in the address');
  assert.ok(existsSync(new URL('../public/site/report.js', import.meta.url)));
});

test('the button in the roadmap leads to the contact form, with its source', async () => {
  const { body } = await report({ domain: SITE });
  assert.match(body, /href="https:\/\/www\.tier4intelligence\.com\/\?utm_source=report&utm_medium=audit&utm_campaign=fernhollow-dental\.example#contact"/);
  assert.match(read('index.html'), /id="contact"/);
});

test('both forms let a retry through when the browser filled in the hidden spam field', () => {
  for (const file of ['public/site/report.js', 'public/site/site.js']) assert.match(read(file), /if \(answer\.code === "rejected"\) form\.elements\.website\.value = "";/, file);
});

test('an advisor report has no form and shows the roadmap at once', async () => {
  const { body } = await report({ domain: SITE, source: 'outbound' });
  assert.doesNotMatch(body, /report-lead|site\/report\.js|id="remediation-content"/);
  assert.match(body, /Get Your Full Remediation Plan/);
});

test('the old route is gone: it said "success" while its Google Form refused the lead', () => {
  assert.equal(existsSync(new URL('../api/capture.js', import.meta.url)), false);
  for (const file of ['api/report.js', 'public/site/report.js']) assert.doesNotMatch(read(file), /api\/capture|docs\.google/);
  assert.match(read('public/site/report.js'), /fetch\("\/api\/lead"/);
});
