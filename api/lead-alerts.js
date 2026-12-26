// Retry job for lead alerts (both forms), called by Vercel every 5 minutes (vercel.json). That
// needs a paid Vercel plan: on Hobby the deployment is refused, and "7 13 * * *" (once a day) is
// the way out. Each new lead also retries an earlier one (api/lead.js).
// It emails every stored lead whose alert has not been accepted yet. It answers 5xx when
// something needs a person, so a problem shows up as a failing run in Vercel.
import { timingSafeEqual } from 'node:crypto';
import { alertSettings, pauseStaleAlerts, purgeExpiredLeads, retentionPolicy, retryPolicy, sendAlert } from './_leads.js';

// Vercel stops this function at 60 seconds (vercel.json); start nothing new after 40.
const BUDGET_MS = 40000;

function fromVercel(req, secret) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(req.headers.authorization || '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[lead-alerts] CRON_SECRET is not set: no lead alert is retried');
    return res.status(503).json({ error: 'Lead alerts are not configured' });
  }
  if (!fromVercel(req, secret)) return res.status(401).json({ error: 'Unauthorized' });

  const settings = alertSettings();
  if (!settings) {
    console.error('[lead-alerts] LEAD_NOTIFY_TO, LEAD_NOTIFY_FROM or LEAD_NOTIFY_RESEND_KEY/RESEND_API_KEY is missing or invalid: no lead is emailed');
    return res.status(503).json({ error: 'Lead alerts are not configured' });
  }

  const retry = retryPolicy();
  const retention = retentionPolicy();
  let sent = 0;
  let failed = 0;
  let paused = 0;
  let purged = 0;
  try {
    const started = Date.now();
    if (retry) {
      paused = await pauseStaleAlerts(retry.maxAttempts);
      if (paused > 0) console.error(`[lead-alerts] Paused ${paused} stale lead alert(s) for operator review`);
    }
    while (Date.now() - started < BUDGET_MS) {
      const result = await sendAlert(settings);
      if (!result) break;
      if (result.sent) sent += 1;
      else failed += 1;
    }
    if (retention && Date.now() - started < BUDGET_MS) {
      purged = await purgeExpiredLeads(retention);
      if (purged > 0) console.log(`[lead-alerts] Purged ${purged} expired lead row(s)`);
    }
  } catch (err) {
    console.error('[lead-alerts] Storage failed:', err.message);
    return res.status(502).json({ error: 'Lead storage failed', sent, failed });
  }
  const body = { sent, failed };
  if (retry) body.paused = paused;
  if (retention) body.purged = purged;
  return res.status(failed || paused ? 502 : 200).json(body);
}
