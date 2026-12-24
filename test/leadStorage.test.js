// The contact form endpoints against the real database functions: every migration in
// supabase/migrations runs in a throwaway local PostgreSQL database. Skipped unless
// TEST_DATABASE_URL points at a server on this machine (needs the psql command):
//
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
//
// Resend is a stand-in and no other address can be reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import handler from '../api/lead.js';
import retryJob from '../api/lead-alerts.js';

const run = promisify(execFile);
const admin = process.env.TEST_DATABASE_URL;
const local = admin && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(admin).hostname);
const name = `website_leads_test_${process.pid}`;
const url = local ? Object.assign(new URL(admin), { pathname: `/${name}` }).href : '';
const migrations = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));

const psql = async (db, ...args) => (await run('psql', [db, '-XqAt', '-v', 'ON_ERROR_STOP=1', ...args])).stdout.trim();
const sql = (query) => psql(url, '-c', query);
const quote = (value) => (value === null || value === undefined ? 'null' : `'${String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''")}'`);

// What Supabase's REST layer does with POST /rest/v1/rpc/<function>, as a given role.
async function rpc(fn, args, role = 'service_role') {
  const named = Object.entries(args).map(([k, v]) => `${k} => ${quote(v)}`).join(', ');
  const query = fn.startsWith('record_') ? `select public.${fn}(${named})` : `select coalesce(json_agg(t), '[]') from public.${fn}(${named}) t`;
  try {
    const out = await psql(url, '-c', `set role ${role}`, '-c', query);
    return fn.startsWith('record_') ? new Response(null, { status: 204 }) : new Response(out);
  } catch (err) {
    return new Response(JSON.stringify({ code: 'SQL', message: err.stderr }), { status: 400 });
  }
}

const opts = { skip: local ? false : 'set TEST_DATABASE_URL to a local PostgreSQL to run this' };
const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', LEAD_NOTIFY_TO: 'team@example.com', LEAD_NOTIFY_FROM: 'leads@example.com', LEAD_NOTIFY_RESEND_KEY: 'k', CRON_SECRET: 'fake-cron-secret-0123456789' };
let emails;
let resend;
const real = { fetch: globalThis.fetch, error: console.error };

const lead = (extra = {}) => ({ firstName: "O'Neil", lastName: 'Test', email: 'Riley@example.com', phone: '', companyUrl: 'example.com', message: 'It\'s "costly"; drop table x; --\n😀 <20%', consent: true, _t: 1, attribution: { first_utm_source: 'linkedin' }, ...extra });
async function call(fn, req) {
  const out = {};
  const res = { setHeader: () => res, status: (c) => { out.status = c; return res; }, json: (b) => { out.body = b; return res; } };
  await fn(req, res);
  return out;
}
const post = (body) => call(handler, { method: 'POST', headers: {}, body });
const cron = () => call(retryJob, { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } });
const due = () => sql('update public.website_leads set alert_next_at = now() where alerted_at is null');

test.describe('leads in PostgreSQL', opts, () => {
  test.before(async () => {
    await psql(admin, '-c', `create database ${name}`);
    // The parts of a Supabase project the migrations rely on, including its open defaults.
    await sql(`do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
      end $$;
      create schema auth;
      create function auth.jwt() returns jsonb language sql as 'select ''{}''::jsonb';
      grant usage on schema public to anon, authenticated, service_role;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`);
    for (const file of readdirSync(migrations).sort()) await psql(url, '-1', '-f', migrations + file);
  });
  test.after(async () => {
    await psql(admin, '-c', `drop database if exists ${name} with (force)`);
  });
  test.beforeEach(async () => {
    await sql('truncate public.website_leads');
    emails = [];
    resend = () => new Response(JSON.stringify({ id: `email-${emails.length}` }));
    Object.assign(process.env, ENV);
    console.error = () => {};
    globalThis.fetch = async (target, init) => {
      const body = JSON.parse(init.body);
      if (String(target).startsWith('https://db.test/rest/v1/rpc/')) return rpc(String(target).split('/').pop(), body);
      if (String(target) !== 'https://api.resend.com/emails') throw new Error(`unexpected request to ${target}`);
      emails.push(body);
      return resend(body);
    };
  });
  test.afterEach(() => {
    globalThis.fetch = real.fetch;
    console.error = real.error;
    Object.keys(ENV).forEach((k) => { delete process.env[k]; });
  });

  test('the migration can run again without losing anything', async () => {
    await post(lead());
    await psql(url, '-1', '-f', `${migrations}20261224210000_website_leads.sql`);
    assert.equal(await sql('select count(*) from public.website_leads'), '1');
  });

  test('a lead is stored exactly as typed, with source, consent and receipt', async () => {
    assert.equal((await post(lead())).status, 200);
    const row = JSON.parse(await sql('select row_to_json(l) from public.website_leads l'));
    assert.equal(row.message, lead().message);
    assert.deepEqual([row.first_name, row.email, row.source, row.consent_version], ["O'Neil", 'Riley@example.com', 'Website - Tier4flywheel', 'tier4-contact-v1']);
    assert.deepEqual(row.attribution, { first_utm_source: 'linkedin' });
    assert.ok(row.alerted_at);
    assert.deepEqual([row.alert_provider_id, row.alert_attempts, row.alert_error], ['email-1', 1, null]);
    assert.equal(emails.length, 1);
  });

  test('ten identical requests at once: one row, one email', async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => post(lead())));
    assert.ok(answers.every((r) => r.body.success));
    assert.equal(await sql('select count(*) || \'/\' || max(submission_count) from public.website_leads'), '1/10');
    assert.equal(emails.length, 1);
  });

  test('a different message, or the same one a day later, is a new lead', async () => {
    await post(lead());
    await post(lead({ message: 'Something else' }));
    await sql("update public.website_leads set created_at = now() - interval '25 hours'");
    await post(lead());
    assert.equal(await sql('select count(*) from public.website_leads'), '3');
    assert.equal(emails.length, 3);
  });

  test('a failed alert waits five minutes, then an hour, and never gives up', async () => {
    resend = () => new Response('{}', { status: 500 });
    assert.equal((await post(lead())).status, 202);
    assert.equal(await sql('select round(extract(epoch from alert_next_at - now()) / 60) from public.website_leads'), '5');
    assert.equal(await sql('select alert_error from public.website_leads'), 'Resend HTTP 500');
    assert.deepEqual((await cron()).body, { sent: 0, failed: 0 }, 'not due yet');
    await sql('update public.website_leads set alert_attempts = 500, alert_next_at = now()');
    assert.equal((await cron()).status, 502);
    assert.equal(await sql('select round(extract(epoch from alert_next_at - now()) / 60) from public.website_leads'), '60');
    resend = () => new Response('{"id":"late"}');
    await due();
    assert.deepEqual((await cron()).body, { sent: 1, failed: 0 });
    assert.equal(await sql('select alert_provider_id || coalesce(alert_error, \'-\') from public.website_leads'), 'late-');
  });

  test('two retry jobs at once never email the same lead twice', async () => {
    delete process.env.LEAD_NOTIFY_TO;
    for (let i = 0; i < 6; i += 1) await post(lead({ message: `lead ${i}` }));
    process.env.LEAD_NOTIFY_TO = ENV.LEAD_NOTIFY_TO;
    const runs = await Promise.all([cron(), cron(), cron()]);
    assert.equal(runs.reduce((n, r) => n + r.body.sent, 0), 6);
    assert.equal(new Set(emails.map((e) => e.text)).size, 6);
    assert.equal(emails.length, 6);
  });

  test('a late failure report cannot undo a receipt', async () => {
    await post(lead());
    const id = await sql('select id from public.website_leads');
    await rpc('record_website_lead_alert', { p_lead_id: id, p_provider_id: null, p_error: 'late' });
    assert.equal(await sql('select (alerted_at is not null) || coalesce(alert_error, \'-\') from public.website_leads'), 'true-');
  });

  test('a report lead is stored next to contact leads, with its own label', async () => {
    const body = lead({ form: 'report', firstName: 'Robin', lastName: 'Sample', companyUrl: undefined, message: 'Asked for the roadmap in an audit report.\nWebsite in the report: fernhollow-dental.example' });
    assert.deepEqual([(await post(body)).status, (await post(body)).status], [200, 200]);
    assert.equal(await sql("select source, consent_version, submission_count, alerted_at is not null from public.website_leads where first_name = 'Robin'"), 'Website - Audit report|tier4-report-v1|2|t');
  });

  test('storage refuses a lead without consent, name, email or source', async () => {
    const row = { first_name: 'A', email: 'a@example.com', source: 's', consent_version: 'v' };
    for (const key of Object.keys(row)) {
      assert.equal((await rpc('submit_website_lead', { p_lead: { ...row, [key]: '' } })).status, 400, `${key} empty`);
      assert.equal((await rpc('submit_website_lead', { p_lead: { ...row, [key]: undefined } })).status, 400, `${key} missing`);
    }
    assert.equal(await sql('select count(*) from public.website_leads'), '0');
  });

  test('the public and signed-in keys can neither read nor write leads', async () => {
    await post(lead());
    for (const role of ['anon', 'authenticated']) {
      for (const query of ['select * from public.website_leads', "insert into public.website_leads (first_name) values ('x')", 'update public.website_leads set message = null', 'delete from public.website_leads']) {
        await assert.rejects(psql(url, '-c', `set role ${role}`, '-c', query), /permission denied/, `${role}: ${query}`);
      }
      for (const [fn, args] of [['submit_website_lead', { p_lead: {} }], ['claim_website_lead_alert', { p_lead_id: null }], ['record_website_lead_alert', { p_lead_id: null, p_provider_id: null, p_error: null }]]) {
        assert.match((await (await rpc(fn, args, role)).json()).message, /permission denied for function/, `${role}: ${fn}`);
      }
    }
  });
});
