-- Additive privacy, retention, retry, deduplication, and DSAR controls for public.website_leads.
-- Apply AFTER 20261224210000_website_leads.sql. Safe to run more than once.
-- Does not delete any existing lead rows and sets no hardcoded retention period.

alter table public.website_leads
  add column if not exists alert_stopped_at timestamptz;

create index if not exists website_leads_email_lower_idx
  on public.website_leads (lower(email));

-- Include source and consent_version in the 24-hour dedupe hash so a consent-wording bump
-- or a cross-form submission records a distinct row with accurate consent provenance.
create or replace function public.submit_website_lead(p_lead jsonb)
returns table (lead_id uuid, alerted boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(jsonb_build_array(
    p_lead->>'first_name', p_lead->>'last_name', lower(p_lead->>'email'),
    p_lead->>'phone', p_lead->>'company_url', p_lead->>'message',
    coalesce(p_lead->>'source', ''), coalesce(p_lead->>'consent_version', ''))::text, 'UTF8')), 'hex');
begin
  perform pg_advisory_xact_lock(hashtextextended(v_hash, 0));

  update public.website_leads l
  set submission_count = l.submission_count + 1, last_submitted_at = now()
  where l.id = (
    select s.id from public.website_leads s
    where s.content_hash = v_hash and s.created_at > now() - interval '24 hours'
    order by s.created_at desc limit 1)
  returning l.id, l.alerted_at is not null into lead_id, alerted;

  if not found then
    insert into public.website_leads
      (first_name, last_name, email, phone, company_url, message, source, attribution, consent_version, content_hash)
    values
      (p_lead->>'first_name', coalesce(p_lead->>'last_name', ''), p_lead->>'email', coalesce(p_lead->>'phone', ''),
       coalesce(p_lead->>'company_url', ''), coalesce(p_lead->>'message', ''), p_lead->>'source',
       coalesce(p_lead->'attribution', '{}'::jsonb), p_lead->>'consent_version', v_hash)
    returning id, false into lead_id, alerted;
  end if;

  return next;
end
$$;

-- Skip paused rows so an operator-configured retry ceiling stops indefinite retries without dropping rows.
create or replace function public.claim_website_lead_alert(p_lead_id uuid default null)
returns setof public.website_leads
language sql
set search_path = ''
as $$
  update public.website_leads l
  set alert_attempts = l.alert_attempts + 1,
      alert_next_at = now() + case when l.alert_attempts < 12 then interval '5 minutes' else interval '1 hour' end
  where l.id = (
    select d.id from public.website_leads d
    where d.alerted_at is null
      and d.alert_stopped_at is null
      and d.alert_next_at <= now()
      and (p_lead_id is null or d.id = p_lead_id)
    order by d.alert_next_at
    limit 1
    for update skip locked)
  returning l.*;
$$;

-- Marks unalerted leads whose attempt count reached p_max_attempts as paused for human review.
create or replace function public.pause_stale_website_lead_alerts(p_max_attempts integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_max_attempts is null or p_max_attempts < 1 then
    raise exception 'p_max_attempts must be >= 1';
  end if;

  update public.website_leads
  set alert_stopped_at = now()
  where alerted_at is null
    and alert_stopped_at is null
    and alert_attempts >= p_max_attempts;

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- Deletes expired rows in bounded batches once an explicit retention period is approved and configured.
-- Active unalerted rows are skipped unless p_include_unalerted is explicitly true.
create or replace function public.purge_expired_website_leads(
  p_retention_days integer,
  p_limit integer default 200,
  p_include_unalerted boolean default false
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_retention_days is null or p_retention_days < 1 or p_retention_days > 3650 then
    raise exception 'p_retention_days must be between 1 and 3650';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'p_limit must be between 1 and 1000';
  end if;

  with doomed as (
    select id
    from public.website_leads
    where last_submitted_at < now() - make_interval(days => p_retention_days)
      and (coalesce(p_include_unalerted, false) or alerted_at is not null or alert_stopped_at is not null)
    order by last_submitted_at asc
    limit p_limit
    for update skip locked
  )
  delete from public.website_leads l
  using doomed d
  where l.id = d.id;

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- Operator-only DSAR lookup by email (case-insensitive).
create or replace function public.export_website_leads_by_email(p_email text)
returns setof public.website_leads
language plpgsql
set search_path = ''
as $$
begin
  if p_email is null or trim(p_email) = '' then
    raise exception 'p_email is required';
  end if;

  return query
  select *
  from public.website_leads
  where lower(email) = lower(trim(p_email))
  order by created_at desc;
end
$$;

-- Operator-only DSAR deletion by email (case-insensitive). Returns non-PII deletion receipt.
create or replace function public.delete_website_leads_by_email(p_email text)
returns table (deleted_id uuid, created_at timestamptz)
language plpgsql
set search_path = ''
as $$
begin
  if p_email is null or trim(p_email) = '' then
    raise exception 'p_email is required';
  end if;

  return query
  delete from public.website_leads l
  where lower(l.email) = lower(trim(p_email))
  returning l.id, l.created_at;
end
$$;

revoke all on function public.submit_website_lead(jsonb) from public, anon, authenticated;
revoke all on function public.claim_website_lead_alert(uuid) from public, anon, authenticated;
revoke all on function public.pause_stale_website_lead_alerts(integer) from public, anon, authenticated;
revoke all on function public.purge_expired_website_leads(integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.export_website_leads_by_email(text) from public, anon, authenticated;
revoke all on function public.delete_website_leads_by_email(text) from public, anon, authenticated;

grant execute on function public.submit_website_lead(jsonb) to service_role;
grant execute on function public.claim_website_lead_alert(uuid) to service_role;
grant execute on function public.pause_stale_website_lead_alerts(integer) to service_role;
grant execute on function public.purge_expired_website_leads(integer, integer, boolean) to service_role;
grant execute on function public.export_website_leads_by_email(text) to service_role;
grant execute on function public.delete_website_leads_by_email(text) to service_role;
