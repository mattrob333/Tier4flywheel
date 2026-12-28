// Leads from the contact form and the audit report's form: cleaning, storage and the email alert.
//
// Save the lead first, then email the team through Resend, and retry the email until Resend
// accepts it, like DutyGraph's demo requests. When it can't be saved it is emailed directly,
// so one working service is enough to capture a lead. Used by api/lead.js (both forms) and
// api/lead-alerts.js (the retry job).
//
// Settings (server only, see README):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   storage, shared with the advisor audits
//   LEAD_NOTIFY_TO                            who gets the alert, comma-separated
//   LEAD_NOTIFY_FROM                          sender on a domain verified in Resend
//   LEAD_NOTIFY_RESEND_KEY                    Resend API key (falls back to RESEND_API_KEY when absent)
import { createHash } from 'node:crypto';

// Each form's label and the version of the wording next to its checkbox: change the version
// when that wording changes. The browser only says which form it is.
const CONTACT = { source: 'Website - Tier4flywheel', consent_version: 'tier4-contact-v1' };
const REPORT = { source: 'Website - Audit report', consent_version: 'tier4-report-v1' }; // api/report.js, public/site/report.js

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const isEmail = (value) => EMAIL_RE.test(value);

// ---- What the visitor typed ----

// Keeps the text as typed. Only what storage can't hold (control characters, broken
// emoji halves) is removed; the email escapes the rest.
function text(value, max) {
  if (typeof value !== 'string') return '';
  const kept = value.toWellFormed().replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (c) => (c === '\n' || c === '\t' ? c : ''));
  return [...kept.trim()].slice(0, max).join('');
}
const line = (value, max) => text(typeof value === 'string' ? value.replace(/\s+/g, ' ') : value, max);

export function cleanLead(body) {
  return {
    first_name: line(body.firstName, 100),
    last_name: line(body.lastName, 100),
    email: line(body.email, 254),
    phone: line(body.phone, 30),
    company_url: line(body.companyUrl, 500),
    message: text(body.message, 2000),
    attribution: cleanAttribution(body.attribution),
    ...(body.form === 'report' ? REPORT : CONTACT),
  };
}

// ---- Where the visitor came from ----

// The same names and limits as DutyGraph (server/lead-attribution.ts). The browser
// is not trusted: unknown names and odd values are dropped.
const CAMPAIGN = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'li_fat_id', 'fbclid', 'oppref'];
const RULES = Object.fromEntries(['first', 'last'].flatMap((touch) => [
  ...CAMPAIGN.map((name) => [`${touch}_${name}`, name.startsWith('utm_') ? /^[\w.~+ |:-]{1,100}$/ : /^[\w.~+-]{1,500}$/]),
  [`${touch}_landing_page`, /^\/[\w./~-]{0,200}$/],
  [`${touch}_referrer_host`, /^[a-z0-9.-]{1,120}$/i],
]));

export function cleanAttribution(value) {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(RULES)
    .map(([name, rule]) => [name, typeof value[name] === 'string' ? value[name].trim() : '', rule])
    .filter(([, item, rule]) => rule.test(item))
    .map(([name, item]) => [name, item]));
}

// A key pasted with a line break in it makes fetch fail with an error that quotes the
// key, which would then be logged. Refuse such a key before it is used.
const isKey = (value) => /^[\x21-\x7e]+$/.test(value);

// ---- Storage (Supabase; supabase/migrations/20261224210000_website_leads.sql) ----

async function rpc(name, args, timeoutMs) {
  const url = process.env.SUPABASE_URL;
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !isKey(key)) throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing or invalid');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: key,
      // Only the old service_role key is a JWT. Supabase is phasing it out in early 2027;
      // the secret keys that replace it (sb_secret_…) belong in the apikey header alone.
      ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  // The code only: a database message can quote the row, which is someone's personal data.
  if (!res.ok) throw new Error(`storage HTTP ${res.status}${data?.code ? ` (${data.code})` : ''}`);
  return data;
}

/** Saves the lead, or finds the identical one just sent. Throws unless storage confirms it. */
export async function storeLead(lead) {
  const row = (await rpc('submit_website_lead', { p_lead: lead }, 5000))?.[0];
  if (!row?.lead_id) throw new Error('storage gave no receipt');
  return { id: row.lead_id, alerted: row.alerted === true };
}

// ---- The email alert (Resend) ----

/** The alert's settings, or null when any is missing: then nothing is sent and leads wait in storage. */
export function alertSettings(env = process.env) {
  const to = [...new Set((env.LEAD_NOTIFY_TO || '').split(/[,;]/).map((s) => s.trim()).filter(isEmail))];
  const from = (env.LEAD_NOTIFY_FROM || '').trim();
  const primaryKey = typeof env.LEAD_NOTIFY_RESEND_KEY === 'string' ? env.LEAD_NOTIFY_RESEND_KEY.trim() : '';
  const fallbackKey = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  const key = primaryKey || fallbackKey;
  return to.length && isEmail(from.replace(/^.*<([^<>]+)>$/, '$1')) && isKey(key) ? { to, from, key } : null;
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Built only from the lead and the settings, so a retry sends exactly the same email. A lead
 * that isn't stored has no id and no time, and the email says it is the only copy.
 * Without a reply address (`canReply: false`) it says so.
 */
export function leadEmail(row, { from, to }, { canReply = true } = {}) {
  const name = `${row.first_name} ${row.last_name}`.trim();
  const [what, about] = row.source === REPORT.source ? ['audit report request', 'this report'] : ['message', 'this message'];
  const facts = [
    ['Name', name], ['Email', row.email], ['Phone', row.phone], ['Company website', row.company_url],
    ['Message', row.message],
    ['Received', row.created_at && new Date(row.created_at).toISOString()],
    ['Consent', `Agreed to be contacted about ${about} (${row.consent_version})`],
    ['Source', row.source],
    ...Object.keys(RULES).filter((k) => row.attribution?.[k]).map((k) => [k, row.attribution[k]]),
  ].filter(([, value]) => value);
  const end = `${canReply ? `Reply to this email to answer ${row.first_name}.` : `To answer ${row.first_name}, write to the address above. A reply to this email won't reach them.`} ${row.id ? `Saved as lead ${row.id}.` : 'NOT SAVED in the database: this email is the only copy, so keep it.'}`;
  return {
    from,
    to,
    ...(canReply ? { reply_to: row.email } : {}),
    subject: `New ${what} from tier4intelligence.com · ${[row.company_url, name].filter(Boolean).join(' · ')}`.slice(0, 200).toWellFormed(),
    text: `${facts.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${end}`,
    html: `<table cellpadding="6">${facts.map(([k, v]) => `<tr><td valign="top"><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table><p>${escapeHtml(end)}</p>`,
  };
}

async function sendEmail(email, key, leadId, timeoutMs) {
  const body = JSON.stringify(email);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      // Resend remembers a key for 24 hours and refuses it with a different body, so the
      // key covers both: the same email is never sent twice, and changed settings still go out.
      'Idempotency-Key': `tier4-lead/${leadId}/${createHash('sha256').update(body).digest('hex').slice(0, 16)}`,
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.id) return data.id;
  throw Object.assign(new Error(`Resend HTTP ${res.status}${data?.name ? ` (${data.name})` : ''}`), { status: res.status });
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Emails a lead, with one second try when that can help. Returns Resend's receipt or throws. */
async function deliver(row, { key, ...settings }, timeoutMs) {
  const id = row.id || 'unsaved';
  try {
    return await sendEmail(leadEmail(row, settings), key, id, timeoutMs);
  } catch (err) {
    // Resend checks addresses more strictly than the form. A lead with an odd one must
    // still get through, so send it without the reply address; it is in the text.
    const refused = err.status === 400 || err.status === 422;
    // Another 4xx (a wrong key, a domain that isn't verified) gives the same answer again.
    if (!refused && err.status >= 401 && err.status < 500 && err.status !== 429) throw err;
    if (!refused) await wait(500);
    return sendEmail(leadEmail(row, settings, { canReply: !refused }), key, id, timeoutMs);
  }
}

/**
 * Emails a lead that could not be saved. Throws unless Resend accepts it. If the database did
 * save it after all (its answer was lost), the retry job emails it again: twice beats never.
 */
export const emailUnsaved = (lead, settings, timeoutMs) => deliver(lead, settings, timeoutMs);

/**
 * Emails one waiting lead: the given one, or the next that is due.
 * Returns null when none is due, otherwise { id, sent }. Throws only when storage fails.
 */
export async function sendAlert(settings, { leadId = null, timeoutMs = 5000 } = {}) {
  const row = (await rpc('claim_website_lead_alert', { p_lead_id: leadId }, timeoutMs))?.[0];
  if (!row) return null;
  let receipt = null;
  let reason = null;
  try {
    receipt = await deliver(row, settings, timeoutMs);
  } catch (err) {
    reason = err.message;
    console.error(`[leads] Alert for lead ${row.id} not sent, will retry: ${reason}`);
  }
  await rpc('record_website_lead_alert', { p_lead_id: row.id, p_provider_id: receipt, p_error: reason }, 2000).catch((err) => {
    // The next try repeats the same email under the same key, which Resend does not send again.
    console.error(`[leads] Result for lead ${row.id} not recorded: ${err.message}`);
  });
  return { id: row.id, sent: Boolean(receipt) };
}

// ---- Optional policy controls (no built-in default; unset means disabled) ----

export function parsePositiveInt(raw, min, max) {
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

export function retryPolicy(env = process.env) {
  const raw = env.LEAD_ALERT_MAX_ATTEMPTS;
  if (raw === undefined || String(raw).trim() === '') return null;
  const maxAttempts = parsePositiveInt(raw, 1, 10000);
  if (!maxAttempts) {
    console.error('[leads] LEAD_ALERT_MAX_ATTEMPTS is invalid; stale alert pausing disabled');
    return null;
  }
  return { maxAttempts };
}

export function retentionPolicy(env = process.env) {
  const raw = env.LEAD_RETENTION_DAYS;
  if (raw === undefined || String(raw).trim() === '') return null;
  const retentionDays = parsePositiveInt(raw, 1, 3650);
  if (!retentionDays) {
    console.error('[leads] LEAD_RETENTION_DAYS is invalid; automatic retention purge disabled');
    return null;
  }
  const includeUnalerted = String(env.LEAD_RETENTION_INCLUDE_UNALERTED || '').trim().toLowerCase() === 'true';
  return { retentionDays, includeUnalerted };
}

export async function pauseStaleAlerts(maxAttempts, timeoutMs = 5000) {
  const count = await rpc('pause_stale_website_lead_alerts', { p_max_attempts: maxAttempts }, timeoutMs);
  return typeof count === 'number' && Number.isFinite(count) ? count : Number(count?.[0]?.pause_stale_website_lead_alerts ?? 0);
}

export async function purgeExpiredLeads({ retentionDays, includeUnalerted = false, limit = 200 }, timeoutMs = 5000) {
  const count = await rpc(
    'purge_expired_website_leads',
    { p_retention_days: retentionDays, p_limit: limit, p_include_unalerted: includeUnalerted === true },
    timeoutMs,
  );
  return typeof count === 'number' && Number.isFinite(count) ? count : Number(count?.[0]?.purge_expired_website_leads ?? 0);
}
