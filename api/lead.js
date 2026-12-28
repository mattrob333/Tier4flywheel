import { alertSettings, cleanLead, emailUnsaved, isEmail, sendAlert, storeLead } from './_leads.js';

const ALLOWED_ORIGINS = [
    'https://tier4intelligence.com',
    'https://www.tier4intelligence.com',
];

function isAllowedOrigin(origin) {
    if (!origin) return false;
    // Allow localhost during development
    if (origin.startsWith('http://localhost:')) return true;
    return ALLOWED_ORIGINS.includes(origin);
}

// Takes the contact form and, with form: 'report', the form in an audit report.
//
// What the answer means:
//   200 success, alerted: true    the team has been emailed. `saved` says whether the lead is
//                                 also stored; if not, the email says it is the only copy
//   202 success, alerted: false   the lead is stored, but the email has not gone out yet
//                                 (api/lead-alerts.js and the next lead try again); the form
//                                 says so
//   anything else                 neither stored nor emailed, so the form keeps the message and
//                                 offers another way to reach us. `code` is "invalid" when the
//                                 visitor can fix something, else "rejected" or "undelivered".
function fail(res, status, code, error) {
    return res.status(status).json({ success: false, code, error });
}

export default async function handler(req, res) {
    const origin = req.headers.origin || '';
    const corsOrigin = isAllowedOrigin(origin) ? origin : ALLOWED_ORIGINS[0];

    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

    const body = req.body;
    if (!body || typeof body !== 'object') {
        return fail(res, 400, 'invalid', 'First name and email are required');
    }

    // Bot detection: honeypot field filled or form submitted too fast (< 3s).
    // Autofill or a quick resend can trip these too, so say the message was not taken.
    if (body._hp) {
        console.log('[lead.js] Honeypot triggered, not delivered');
        return fail(res, 400, 'rejected', 'This message was not accepted');
    }
    const elapsed = body._t ? Date.now() - Number(body._t) : NaN; // negative when the visitor's clock runs fast
    if (elapsed >= 0 && elapsed < 3000) {
        console.log('[lead.js] Timing check failed (too fast), not delivered');
        return fail(res, 429, 'rejected', 'This message was sent too quickly. Please try again');
    }

    const lead = cleanLead(body);
    if (!lead.first_name || !lead.email) {
        return fail(res, 400, 'invalid', 'First name and email are required');
    }
    if (!isEmail(lead.email)) {
        return fail(res, 400, 'invalid', 'Invalid email address');
    }
    if (body.consent !== true) {
        return fail(res, 400, 'invalid', 'Please tick the box so we may contact you about this message');
    }

    const started = Date.now();
    const settings = alertSettings();
    let stored;
    try {
        stored = await storeLead(lead);
    } catch (err) {
        // Not stored. An email the team receives still captures the lead.
        console.error('[lead.js] Lead not stored:', err.message);
        try {
            if (!settings) throw new Error('LEAD_NOTIFY_TO, LEAD_NOTIFY_FROM or LEAD_NOTIFY_RESEND_KEY/RESEND_API_KEY is missing or invalid');
            await emailUnsaved(lead, settings, 3500);
            return res.status(200).json({ success: true, alerted: true, saved: false, message: 'Lead emailed.' });
        } catch (mailErr) {
            console.error('[lead.js] Lead not emailed either:', mailErr.message);
            return fail(res, 502, 'undelivered', 'We could not deliver your message');
        }
    }

    // Stored. Email the team now; whatever goes wrong here is tried again later.
    let alerted = stored.alerted;
    if (!alerted) {
        if (!settings) console.error(`[lead.js] Lead ${stored.id} is stored but nobody was emailed: LEAD_NOTIFY_TO, LEAD_NOTIFY_FROM or LEAD_NOTIFY_RESEND_KEY/RESEND_API_KEY is missing or invalid`);
        try {
            alerted = settings ? (await sendAlert(settings, { leadId: stored.id, timeoutMs: 3000 }))?.sent === true : false;
        } catch (err) {
            console.error(`[lead.js] Alert for lead ${stored.id} will be retried:`, err.message);
        }
        // Email works right now, so also send one earlier lead that is still waiting, if any.
        if (alerted && Date.now() - started < 4000) {
            await sendAlert(settings, { timeoutMs: 2000 }).catch((err) => console.error('[lead.js] No earlier lead retried:', err.message));
        }
    }
    return alerted
        ? res.status(200).json({ success: true, alerted: true, saved: true, message: 'Lead captured successfully.' })
        : res.status(202).json({ success: true, alerted: false, saved: true, message: 'Lead saved. The email alert will be retried.' });
}
