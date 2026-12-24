// Retry job for contact form alerts, called by Vercel once a day (vercel.json): a more frequent
// schedule stops the deployment on Vercel's Hobby plan. Each new lead also retries an earlier one
// (api/lead.js). On Pro, "*/5 * * * *" in vercel.json makes the retry faster.
// It emails every stored lead whose alert has not been accepted yet. It answers 5xx when
// something needs a person, so a problem shows up as a failing run in Vercel.
import { timingSafeEqual } from 'node:crypto';
import { alertSettings, sendAlert } from './_leads.js';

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
    console.error('[lead-alerts] LEAD_NOTIFY_TO, LEAD_NOTIFY_FROM or LEAD_NOTIFY_RESEND_KEY is missing or invalid: no lead is emailed');
    return res.status(503).json({ error: 'Lead alerts are not configured' });
  }

  let sent = 0;
  let failed = 0;
  try {
    const started = Date.now();
    while (Date.now() - started < BUDGET_MS) {
      const result = await sendAlert(settings);
      if (!result) break;
      if (result.sent) sent += 1;
      else failed += 1;
    }
  } catch (err) {
    console.error('[lead-alerts] Storage failed:', err.message);
    return res.status(502).json({ error: 'Lead storage failed', sent, failed });
  }
  return res.status(failed ? 502 : 200).json({ sent, failed });
}
