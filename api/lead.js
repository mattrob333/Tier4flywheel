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

function sanitize(str, maxLen = 500) {
    if (typeof str !== 'string') return '';
    return str.slice(0, maxLen).replace(/<[^>]*>/g, '').trim();
}

// Shorter than this function's 10-second limit in vercel.json, so a slow Airtable
// still gets the visitor an answer.
const DELIVERY_TIMEOUT_MS = 8000;

// The one rule here: `success: true` means Airtable confirmed it stored the lead.
// Anything else is a non-2xx answer with `success: false`, so the form can keep the
// message and offer another way to reach us. `code` is "invalid" when the visitor
// can fix something, otherwise "rejected" or "undelivered".
function fail(res, status, code, error) {
    return res.status(status).json({ success: false, code, error });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(req, res) {
    const origin = req.headers.origin || '';
    const corsOrigin = isAllowedOrigin(origin) ? origin : ALLOWED_ORIGINS[0];

    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

    const lead = req.body;
    if (!lead || typeof lead !== 'object') {
        return fail(res, 400, 'invalid', 'First name and email are required');
    }

    // Bot detection: honeypot field filled or form submitted too fast (< 3s).
    // Autofill or a quick resend can trip these too, so say the message was not taken.
    if (lead._hp) {
        console.log('[lead.js] Honeypot triggered, not delivered');
        return fail(res, 400, 'rejected', 'This message was not accepted');
    }
    if (lead._t && Date.now() - Number(lead._t) < 3000) {
        console.log('[lead.js] Timing check failed (too fast), not delivered');
        return fail(res, 429, 'rejected', 'This message was sent too quickly. Please try again');
    }

    if (!lead.email || !lead.firstName) {
        return fail(res, 400, 'invalid', 'First name and email are required');
    }

    if (!EMAIL_RE.test(lead.email)) {
        return fail(res, 400, 'invalid', 'Invalid email address');
    }

    const AIRTABLE_PAT = process.env.AIRTABLE_PAT;
    const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID;
    const AIRTABLE_TABLE_NAME = process.env.AIRTABLE_TABLE_NAME;

    if (!AIRTABLE_PAT || !AIRTABLE_BASE_ID || !AIRTABLE_TABLE_NAME) {
        console.error('[lead.js] MISSING AIRTABLE ENV VARS');
        return fail(res, 503, 'undelivered', 'We could not deliver your message');
    }

    const fields = {
        'First Name': sanitize(lead.firstName, 100),
        'Last Name': sanitize(lead.lastName, 100),
        'Email': sanitize(lead.email, 254),
        'Phone': sanitize(lead.phone, 30),
        'Company URL': sanitize(lead.companyUrl, 500),
        'Message': sanitize(lead.message, 2000),
        'Source': 'Website - Tier4flywheel',
        'Submitted At': new Date().toISOString()
    };

    try {
        const airtableRes = await fetch(
            `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(AIRTABLE_TABLE_NAME)}`,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${AIRTABLE_PAT}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ fields }),
                signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS)
            }
        );

        if (airtableRes.ok) {
            return res.status(200).json({ success: true, message: 'Lead captured successfully.' });
        }

        const errBody = await airtableRes.text();
        console.error('[lead.js] Airtable error:', airtableRes.status, errBody);
    } catch (err) {
        console.error('[lead.js] Airtable request failed:', err.message);
    }

    return fail(res, 502, 'undelivered', 'We could not deliver your message');
}
