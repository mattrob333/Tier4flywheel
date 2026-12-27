# Tier 4 Intelligence Website and Advisor Tools

This repo powers the Tier 4 Intelligence website plus the internal advisor console used by Tier 4 advisors and salespeople.

The public company site at `/` is plain HTML (no React): `index.html`, `public/site/`, `public/privacy/` and `public/404.html`. The internal tools live under `/admin` and are protected by a shared advisor gate plus Clerk authentication.

## What Is Included

- Public company site (static pages) and the public AI Search/GEO audit launcher.
- Advisor console at `/admin`.
- Four-step AI advisor audit pipeline at `/admin/audit`.
- Existing/saved audit table on the advisor dashboard.
- Internal AI Search/GEO technical crawl launcher at `/admin/seo-audit`.
- Server-side OpenAI Responses API calls for research, report generation, and follow-up email drafting.
- Supabase-backed audit persistence with advisor-owned records and superuser visibility.

## Main Routes

### Public

- `/` - the Tier 4 Intelligence company site: a static page that links off to products (DutyGraph). Its contact form posts to `/api/lead`.
- `/privacy/` - the site's privacy notice.
- `/tools/<name>/` - free tools, one self-contained HTML page each in `public/tools/<name>/index.html` (Task Triage, Backup Plan, Price Check, Payout Tie-Out, Meter to Invoice, Seat Sweep, Agent Roster, Problem Radar). They run entirely in the browser: no network calls, data kept in `localStorage` only. The same pages run as claude.ai artifacts, where they can also call Claude and save to the visitor's own Claude account; on this site those features stay hidden. To add a tool, add its folder and one card in the "Free tools" grid of `index.html`, then list it in `public/llms.txt` and `public/sitemap.xml`.
- `/audit` - public AI readiness/GEO audit entry point (React). Kept out of search (`noindex`), like `/admin`.
- `/about`, `/contact`, `/services` and `/services/*` - the old marketing pages; they redirect (307) to sections of `/`. Their source is still in the repo but is no longer built.
- `/llms-full.txt` - redirects (307) to `/llms.txt`.
- `/api/report?domain=example.com` - public technical crawl report with a short cache.

### Internal Advisor Console

- `/admin` - advisor dashboard with new audit, GEO audit, and audit history.
- `/admin/audit` - four-step AI advisor audit pipeline.
- `/admin/audit?auditId=<id>` - reopen a saved advisor audit.
- `/admin/audits` - dedicated saved-audits view.
- `/admin/seo-audit` - internal launcher for the AI Search/GEO technical crawl.

### Internal APIs

- `POST /api/advisor-gate` - verifies the shared advisor access password and sets the signed HttpOnly gate cookie.
- `GET /api/advisor-gate/status` - checks whether the advisor gate cookie is valid.
- `POST /api/advisor-gate/logout` - clears the advisor gate cookie.
- `POST /api/audit-research` - researches the company and returns a brief plus 10-15 call questions (including a few business-impact questions).
- `POST /api/audit-report-start` / `POST /api/audit-report-status` - run report generation as a background job and poll for the result.
- `POST /api/audit-economic-extract` - quantifies the economic cost of the problem from the discovery transcript and stores it.
- `GET /api/audit-economic-impact?audit_id=<id>` - returns the latest economic estimate for an audit.
- `PATCH /api/audit-economic-impact?id=<id>` - lets the advisor edit assumptions and recalculated values.
- `POST /api/audit-readout-guide` - generates the compact readout assistant JSON for the second call.
- `POST /api/audit-readout-transcript` - saves the readout transcript and outcome flags.
- `POST /api/audit-proposal` - generates an editable proposal; `PATCH` updates its status.
- `POST /api/audit-followup` - drafts the post-call follow-up email.
- `GET /api/advisor-audits` - lists saved audits for the signed-in advisor, or all audits for configured superusers.
- `GET /api/advisor-audits?id=<id>` - loads one saved audit with owner-or-superuser enforcement.
- `POST /api/advisor-audits` - creates or updates an advisor audit milestone.

## Company Site

The home page and `/privacy/` are a static site. The source lives in the DutyGraph repository (`sites/tier4intelligence/` in `mattrob333/DutyGraphV2`); to update it, copy `index.html` to the root of this repo and the other site files in that folder (`site/`, `privacy/`, `404.html`, `robots.txt`, `sitemap.xml`, `llms.txt`, `favicon.*`) into `public/`. That folder's README also has the release steps and the rollback plan.

- `index.html` is the home page. Vite builds it unchanged, because it loads only files from `public/site/` (CSS, one plain script, images).
- `app.html` is the React app's page (it was `index.html` before December 2026). `vercel.json` rewrites `/admin`, `/admin/*`, `/audit` and `/audit/` to it, so the advisor console and the audit page work as before. It carries `noindex` and no company description or structured data: those belong to `index.html`.
- Any other unknown address gets `public/404.html` with a real 404 status (it used to get the old home page).
- The contact form posts to `/api/lead` (see Contact Form Leads). It only sends on tier4intelligence.com and on localhost; on a Vercel preview address it shows a note instead.
- Google Tag Manager (`GTM-TGHWR379`, the same container as before) loads on tier4intelligence.com only.
- Files in `public/site/` are not hashed: they are outside `/assets/`, so they don't get the one-year immutable cache.

## Leads: the Contact Form and the Audit Report

A lead is saved, then emailed. **Either one is enough to capture it**, so one service that is down or not set up yet doesn't lose a lead. Airtable is not used.

1. `POST /api/lead` checks the message (honeypot, 3-second rule, name, email, consent) and saves it in the Supabase table `website_leads`, with its source, first and latest campaign values, and the consent version. The same message sent again within 24 hours is counted, not saved twice.
2. It then emails `LEAD_NOTIFY_TO` through Resend, with one second try. The reply address is the visitor's. If the message couldn't be saved it is emailed all the same, and the email says it is the only copy.
3. A saved lead whose email isn't accepted is tried again until Resend accepts it: every 5 minutes for the first hour and then hourly by `GET /api/lead-alerts`, which Vercel calls with `CRON_SECRET` (`crons` in `vercel.json`, production only), and with the next lead that comes in. That schedule needs a paid Vercel plan. If a deployment is ever refused with "Hobby accounts are limited to daily cron jobs", use `7 13 * * *`.

| `/api/lead` answers | It means | The form says |
| --- | --- | --- |
| 200, `alerted: true` | Resend accepted the email. `saved` says whether the lead is also in the database | "Thank you. We have your message…" |
| 202, `alerted: false` | Saved, but the email has not gone out yet | "Your message is saved, but the alert to our team hasn't gone out yet…", with the email address and phone number |
| 502, `undelivered` | Not saved | "We couldn't confirm that your message reached us", keeps the text, offers a retry, email and phone |
| 400 or 429, `rejected` | A spam check stopped it. A person's second try gets through | The same |
| 400, `invalid` | Name, email or consent missing | What to fix |

**The form in an audit report** (`/api/report?domain=…`, `public/site/report.js`) sends to the same endpoint with `form: "report"`, so it is saved, emailed and retried the same way. It has its own label ("Website - Audit report") and consent version (`tier4-report-v1`); the message names the audited website, its score and the company. The roadmap opens once the form is sent, and also when sending fails, in which case the visitor is told. Advisor reports (`source=outbound`) have no form. It replaces `/api/capture`, which always answered "success" while its Google Form asked for a sign-in.

`/api/lead-alerts` answers 5xx when settings are missing, storage fails or an email fails, so a problem shows as a failing run on Vercel's Cron Jobs page. To see leads still waiting, run this in the Supabase SQL editor:

```sql
select id, created_at, alert_attempts, alert_error from website_leads where alerted_at is null order by created_at;
```

"Accepted by Resend" is not "arrived": a bounce shows in Resend, not here. The lead stays in `website_leads` either way, until someone deletes it.

The code is in `api/_leads.js`, `api/lead.js` and `api/lead-alerts.js`. When the consent wording on the form changes, change `CONSENT_VERSION` too.

## Advisor Audit Flow

The advisor audit pipeline has six steps:

1. **Client** - enter company name, optional website, context, advisor name, and audit type.
2. **Questions** - generate a research brief and tailored discovery questions (including business-impact questions) using server-side web search through the OpenAI Responses API.
3. **Discovery** - paste the full discovery call transcript.
4. **Report** - generate the client-facing report, then optionally click **Extract economic opportunity** to quantify the cost of the problem.
5. **Readout** - run the second call using the compact readout assistant (report on the left, assistant cards on the right), validate the economics, and capture the transcript and buying signals.
6. **Proposal** - turn the validated readout into an editable proposal.

The three audit types are:

- **AI Discovery** - broad first conversation with an AI-curious prospect.
- **AI Solution Scoping** - specific AI build or workflow problem.
- **Agent Governance** - AI agents and non-human identity governance.

The browser never receives `OPENAI_API_KEY`. All OpenAI calls are made from Vercel serverless API functions.

## Report Layers

The report is generated in three separated layers so the client-facing output stays product-neutral:

- `client_report` - the honest audit the advisor can show or send to the client. Executive summary, scorecard, findings, recommendations, recommended pilot, roadmap, next-step options, and (when quantified) the Economic Opportunity Assessment. It never contains Pedigree, internal SKU names, or demo recommendations.
- `advisor_intelligence` - internal only. Governance signal, next-step signals, proposal-type suggestion, PRD readiness, objections to explore, and internal solution mapping. Shown in a collapsible internal panel and excluded from client exports.
- `system_metadata` - quality flags and economic capture status for the learning loop.

## Report Quality Guardrails

The report endpoint uses structured JSON schema output plus a validation and repair pass.

The validator checks for:

- non-ASCII/corrupted characters
- unfinished or truncated sentences
- missing business risk and incomplete domain findings
- internal product language (Pedigree/SKU) leaking into the client-facing report
- roadmap title/date mismatch
- overall score math (one-decimal mean of scorecard scores)

If validation fails, the server runs one repair request and only returns the report if the repaired JSON passes validation.

## Saved Audit History

Audit milestones are saved to Supabase after major steps:

- questions ready
- report ready
- follow-up ready

Advisors see their own audits. Emails listed in `AUDIT_SUPERUSER_EMAILS` can see all advisor audits from the dashboard table and dedicated saved-audits view.

Before using persistence, run the checked-in schema:

```bash
supabase/advisor_audit_schema.sql
```

or the migrations in order:

```bash
supabase/migrations/20260618230500_advisor_audit_schema.sql
supabase/migrations/20260619093000_readout_proposal_mvp.sql
supabase/migrations/20260619140000_economic_impact.sql
```

(`20261224210000_website_leads.sql` is for the contact form, not the audits. It stands alone: run just that file in the SQL Editor. Not `supabase db push`, which also runs every older migration the project hasn't recorded.)

The latest audit migration adds the `audit_economic_impacts` table (one row per economic estimate, with client-stated vs advisor-calculated vs assumed inputs) plus denormalized economic fields on `advisor_audits`, `audit_readouts`, and `audit_proposals`.

The server uses `SUPABASE_SERVICE_ROLE_KEY`, so row-level security is enabled in the database but app-level owner/superuser enforcement happens in the API.

## AI Search/GEO Audit

`/api/report` is a deterministic technical crawler, not an OpenAI-generated report.

It checks:

- homepage HTML
- `robots.txt`
- `llms.txt`
- `llms-full.txt`
- `sitemap.xml`
- basic metadata, schema, security headers, word count, and crawler signals

Advisor launches from `/admin/seo-audit` append `source=outbound&fresh=<timestamp>`, which bypasses cache and returns:

- `X-Cache: BYPASS`
- `Cache-Control: no-store, max-age=0`
- `X-Audit-Workflow: technical-crawl`

Public `/api/report` calls can use a short 10-minute cache. The report page shows crawl evidence so users can see whether the result was fresh or cached.

## Access Control

The advisor area has two layers:

1. **Advisor gate** - shared password stored in `ADVISOR_GATE_PASSWORD`; sets a signed HttpOnly cookie using `ADVISOR_GATE_COOKIE_SECRET`.
2. **Clerk** - user authentication and server-side API bearer-token verification.

Additional restrictions are enforced server-side with one or more of:

- `AUDIT_ALLOWED_EMAIL_DOMAINS`
- `AUDIT_ALLOWED_EMAILS`
- `CLERK_ALLOWED_ORG_ID`
- Clerk Restricted Mode / invite-only production configuration

Do not rely on the shared password as the only security boundary.

## Environment Variables

Copy `.env.example` for local development.

Required for the advisor AI audit:

```bash
OPENAI_API_KEY=
OPENAI_AUDIT_MODEL=gpt-5.5
OPENAI_AUDIT_REPORT_MODEL=gpt-5.5
# Optional. Parses long transcripts in chunks; defaults to OPENAI_AUDIT_MODEL.
# Only set to a different model if your account has access to it.
OPENAI_AUDIT_PARSE_MODEL=gpt-5.5
```

Required for Clerk:

```bash
VITE_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
CLERK_AUTHORIZED_PARTIES=https://tier4intelligence.com,https://www.tier4intelligence.com
```

Required for the advisor password gate:

```bash
ADVISOR_GATE_PASSWORD=tier4 2026
ADVISOR_GATE_COOKIE_SECRET=<long random secret, at least 32 chars>
```

Recommended production restrictions:

```bash
AUDIT_ALLOWED_EMAIL_DOMAINS=tier4intelligence.com,tier4advisors.com
AUDIT_ALLOWED_EMAILS=
AUDIT_SUPERUSER_EMAILS=<Matt email and any other superusers>
CLERK_ALLOWED_ORG_ID=
```

Required for saved audit history:

```bash
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
```

Local-only bypass flags:

```bash
VITE_AUDIT_AUTH_BYPASS=false
AUDIT_AUTH_BYPASS=false
```

Never enable bypass flags in production.

Required for the contact form, together with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`:

```bash
LEAD_NOTIFY_TO=<who gets the leads, comma-separated>
LEAD_NOTIFY_FROM=Tier 4 Intelligence <name@a-domain-verified-in-resend>
LEAD_NOTIFY_RESEND_KEY=
CRON_SECRET=<random, at least 16 characters>
```

Without Supabase (its settings, or the `website_leads` table) leads are only emailed. Without the `LEAD_NOTIFY_*` settings they are only saved, and the form says the alert hasn't gone out. Without both, the form says the message couldn't be confirmed. Without `CRON_SECRET` a failed email is retried only when the next lead comes in. Failures are logged as `[lead.js] …`, `[leads] …` or `[lead-alerts] …`, without the visitor's details.

The contact form works with the old `service_role` key and with a new Supabase secret key (`sb_secret_…`) in `SUPABASE_SERVICE_ROLE_KEY`. Supabase is phasing out the old one in early 2027. The audit functions still send the key the old way (`Authorization: Bearer`), so test them before switching.

## Local Development

Install dependencies:

```bash
npm install
```

Run the Vite app:

```bash
npm run dev
```

Open:

```text
http://localhost:5173/admin
```

For local serverless API parity, use Vercel dev tooling so `/api/*` functions execute like production.

## Deployment

The app is configured for Vercel in `vercel.json`:

- framework: Vite
- build command: `npm run build`
- output directory: `dist`
- `/api/*` routes handled by Vercel serverless functions
- `/admin`, `/admin/*`, `/audit` and `/audit/` rewrite to `app.html` (the React app); other unknown paths get `404.html`
- the old marketing pages redirect to sections of the home page (see Main Routes)

Deploy by pushing `master` to GitHub. Vercel builds from the repository and uses the Vercel environment variables.

Production is the Vercel project `tier4flywheel2`, which holds the tier4intelligence.com and www.tier4intelligence.com domains. A second project, `tier4flywheel`, also builds `master` and serves only its vercel.app address. `tier4flywheel2` builds previews of pushed branches (the advisor sign-in bypass in `src/lib/advisorAuthBypass.js` works on one, `tier4flywheel2-git-test-advisor…`); `tier4flywheel` may too.

## Testing and Quality Checks

This project uses three automated gates. Run all three before shipping changes:

```bash
npm run lint    # ESLint: catches unused vars, bad imports, React mistakes
npm test        # Unit tests (Node's built-in runner) for the pure logic
npm run build   # Production build: fails on broken imports or syntax
```

Unit tests live in `test/` and cover the pure, framework-free logic that is
easy to break and important to get right:

- `test/reportShape.test.js` - the report normalizer (new nested shape, legacy
  flat shape, GEO passthrough).
- `test/validation.test.js` - the report validator (clean report passes,
  Pedigree/product language in the client report is rejected, score math).
- `test/economicImpact.test.js` - economic extraction mapping and summaries.
- `test/lead.test.js` - contact form leads: saved before emailed, "success" only
  when that is true, retries, consent, source (Supabase and Resend are stand-ins).

These are fast (no network, no database) because they test plain functions.
`test/leadStorage.test.js` also runs the lead endpoints against the real
migrations in a throwaway local PostgreSQL database. It is skipped unless you set
`TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres` (a server on this
machine; needs the `psql` command). The LLM calls and the audits' Supabase writes
are not unit-tested here; verify those on a
preview deploy with a real audit.

Manual checks:

- `/` and `/audit` still render public pages.
- `/admin`, `/admin/audit`, `/admin/audits`, and `/admin/seo-audit` show advisor gate before Clerk when bypass is disabled.
- Wrong advisor password does not reveal Clerk.
- Correct advisor password shows Clerk sign-in.
- Non-allowed Clerk users cannot call advisor APIs.
- Research returns a brief plus 10-15 questions.
- Copy buttons work for question list, client-ready email, report markdown, and follow-up email.
- Transcript report generation returns a complete scored report with no truncation or corrupted characters.
- Follow-up generation returns a short email draft.
- Audit history saves and reopens records.
- Superuser email can see all audits; normal advisors see only their own.
- Browser bundles do not contain secret values for `OPENAI_API_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
- Internal GEO report from `/admin/seo-audit` returns a fresh technical crawl and includes the advisor dashboard back button.

## Current Implementation Notes

The original handoff spec referenced a standalone Next.js + Anthropic build. The current production implementation intentionally uses the existing Tier 4 Intelligence Vite/Vercel site and the OpenAI Responses API so the tool can live inside the existing website and admin console.

The product behavior remains the same: authenticated advisors can run research, questions, transcript scoring, reports, follow-up emails, and saved audit history without exposing AI provider keys to the browser.
