# Tier 4 Website Leads — Privacy, Retention, Retry & DSAR Runbook

> **Status:** Operational draft prepared alongside `local/tier4-v6-privacy`. This document is **not legal advice and not legal approval**. It defines no hardcoded or legally mandated retention period; all policy numbers remain unset until Matt and/or counsel approve them.

## 1. Policy Decisions Required Before Enabling Optional Controls

| Setting / Decision | Current Default | Policy Choice Needed | Where Applied |
| --- | --- | --- | --- |
| `LEAD_RETENTION_DAYS` | Unset (disabled; rows kept until manually deleted) | Approve retention period (`1–3650` days) for `public.website_leads` | Vercel `tier4flywheel2` Production env |
| `LEAD_RETENTION_INCLUDE_UNALERTED` | `false` | Decide whether expired leads whose email alert never succeeded may be auto-deleted or kept for manual triage | Vercel `tier4flywheel2` Production env |
| `LEAD_ALERT_MAX_ATTEMPTS` | Unset (unlimited hourly retries after first hour) | Approve max attempts (`1–10000`) before pausing stale alerts in `alert_stopped_at` (e.g., 12 attempts ≈ 1h, 36 attempts ≈ 25h) | Vercel `tier4flywheel2` Production env |
| Future GTM / analytics | Removed from code and CSP | Require privacy notice update + counsel check + CSP update before re-adding any tag manager or analytics script | Code + Vercel CSP |
| Legacy Airtable leads | Read/untouched | Confirm retention, export, or deletion handling for pre-cutover Airtable leads collected without a consent checkbox | Airtable (manual) |
| Mailbox / DPA confirmation | Unverified live | Confirm Google Workspace hosts `LEAD_NOTIFY_TO` and `info@tier4intelligence.com`; confirm DPAs with Vercel, Supabase, Resend, Google, Airtable | Vendor admin accounts |

## 2. Migration & Read-Only Verification Order

Apply **in this exact order** in the Supabase project named by `tier4flywheel2`'s Production `SUPABASE_URL`:

1. `supabase/migrations/20261224210000_website_leads.sql` (base table + 3 RPCs; idempotent).
2. `supabase/migrations/20261226160000_website_leads_privacy_controls.sql` (adds `alert_stopped_at`, `lower(email)` index, includes `source` + `consent_version` in the 24h dedupe hash, skips paused rows in `claim_website_lead_alert`, adds 4 `service_role`-only RPCs; idempotent).
3. Run read-only checks (neither reads lead rows nor modifies data):
   - `tier4-lead-database-check.sql` — expect 1 row, 6/6 columns `true`.
   - `supabase/checks/website_leads_privacy_check.sql` — expect 1 row, 10/10 columns `true`.

Never drop `public.website_leads` on application rollback; preserve stored leads and inspect pending/paused queues separately.

## 3. Retry Monitoring & Resume Queries

Read-only queue counts (no PII):

```sql
select
  count(*) filter (where alerted_at is not null)                                     as alerted,
  count(*) filter (where alerted_at is null and alert_stopped_at is null)            as retrying,
  count(*) filter (where alerted_at is null and alert_stopped_at is not null)        as paused_for_review,
  min(created_at) filter (where alerted_at is null and alert_stopped_at is null)     as oldest_retrying,
  min(created_at) filter (where alerted_at is null and alert_stopped_at is not null) as oldest_paused
from public.website_leads;
```

Inspect paused or retrying metadata (no message bodies or emails):

```sql
select id, created_at, alert_attempts, alert_next_at, alert_stopped_at, alert_error
from public.website_leads
where alerted_at is null
order by created_at asc
limit 50;
```

Resume one paused lead **only after** fixing the underlying Resend/config issue and confirming it was not already delivered in Resend:

```sql
update public.website_leads
set alert_stopped_at = null, alert_next_at = now()
where id = '<lead-uuid>' and alerted_at is null;
```

## 4. Retention Dry-Run Before Setting `LEAD_RETENTION_DAYS`

Replace `<DAYS>` with the approved retention period before enabling `LEAD_RETENTION_DAYS`:

```sql
select
  count(*) filter (where alerted_at is not null or alert_stopped_at is not null) as would_delete_default,
  count(*)                                                                        as would_delete_including_unalerted
from public.website_leads
where last_submitted_at < now() - make_interval(days => <DAYS>);
```

`purge_expired_website_leads` runs in bounded batches (default `200`, max `1000` per cron run) and never prints PII.

## 5. Access, Correction & Deletion (DSAR) Runbook

For requests emailed to `info@tier4intelligence.com`:

1. **Verify identity** before disclosing, editing, or deleting records (do not send lead data solely because an email claims an address without confirming requester ownership per counsel-approved verification steps).
2. **Supabase (`public.website_leads`):**
   - Export: `select * from public.export_website_leads_by_email('<requester@example.com>');`
   - Correction: update the specific approved row `id` explicitly after review.
   - Delete: `select * from public.delete_website_leads_by_email('<requester@example.com>');` (returns non-PII `deleted_id` and `created_at` receipt only).
3. **Team mailboxes (`LEAD_NOTIFY_TO`):** Search each configured inbox (and Archive/Sent/Trash if applicable) for the requester address and/or lead UUID, then remove or redact matching threads according to approved policy.
4. **Resend logs:** Resend retains delivery logs and payloads per account/plan schedule; review Resend dashboard for retention/deletion options if required.
5. **Supabase backups:** Point-in-time recovery and scheduled backups age out on Supabase's backup retention schedule; document that limit in the response if applicable.
6. **Vercel access/runtime logs:** Technical metadata (IP, path, status) ages out on Vercel's plan log retention schedule; lead API application logs omit visitor PII and secrets.
7. **Legacy Airtable:** For pre-cutover submissions, search Airtable for the requester address and apply the approved export/deletion process.
8. **Record non-PII fulfillment log:** Date, requester verification status, stores checked, deleted row UUIDs / counts, and completion date (do not copy full deleted message bodies into the ticket).

## 6. Consent-Version Registry

Change the version label in `api/_leads.js` whenever the corresponding checkbox wording changes. Because `submit_website_lead` includes `source` and `consent_version` in the 24-hour dedupe hash, a bumped version always records a new row instead of folding into an older consent version.

| Version | Form Source | File & Checkbox Wording |
| --- | --- | --- |
| `tier4-contact-v1` | `Website - Tier4flywheel` | `index.html`: *"I agree that Tier 4 Intelligence may contact me about this message, as described in the privacy notice. This does not subscribe me to a newsletter."* |
| `tier4-report-v1` | `Website - Audit report` | `api/report.js`: *"I agree that Tier 4 Intelligence may contact me about this report, as described in the privacy notice. This does not subscribe me to a newsletter."* |
