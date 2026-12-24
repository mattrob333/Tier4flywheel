-- Contact form messages from tier4intelligence.com, and the email alert each one needs.
--
-- Modelled on DutyGraph's pilot_applications + pilot_notifications: the message is saved
-- first, the alert is queued in the same write, and the alert is retried until the mail
-- provider accepts it. api/_leads.js is the only caller.
--
-- Additive: it creates one table and three functions and touches nothing else. Safe to run
-- more than once.

create table if not exists public.website_leads (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (first_name <> ''),
  last_name text not null default '',
  email text not null check (email <> ''),
  phone text not null default '',
  company_url text not null default '',
  message text not null default '',
  -- Where the lead came from: the form, then the visitor's first and latest campaign values.
  source text not null check (source <> ''),
  attribution jsonb not null default '{}'::jsonb check (jsonb_typeof(attribution) = 'object'),
  -- The consent text the visitor ticked. Given at created_at.
  consent_version text not null check (consent_version <> ''),
  -- The same message sent again (a retry after a lost answer) is counted, not stored twice.
  content_hash text not null,
  submission_count integer not null default 1,
  created_at timestamptz not null default now(),
  last_submitted_at timestamptz not null default now(),
  -- The email alert. alerted_at stays null until the mail provider accepts it.
  alerted_at timestamptz,
  alert_attempts integer not null default 0,
  alert_next_at timestamptz not null default now(),
  alert_provider_id text,
  alert_error text
);

comment on table public.website_leads is
  'Contact form messages from tier4intelligence.com. alerted_at is null while the email alert is still being retried.';

create index if not exists website_leads_content_idx on public.website_leads (content_hash, created_at desc);
create index if not exists website_leads_due_idx on public.website_leads (alert_next_at) where alerted_at is null;

-- Saves a message, or finds the identical one from the last 24 hours.
create or replace function public.submit_website_lead(p_lead jsonb)
returns table (lead_id uuid, alerted boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(jsonb_build_array(
    p_lead->>'first_name', p_lead->>'last_name', lower(p_lead->>'email'),
    p_lead->>'phone', p_lead->>'company_url', p_lead->>'message')::text, 'UTF8')), 'hex');
begin
  -- Two identical requests at the same moment: the second waits, then finds the first.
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

-- Hands out one lead whose alert is due (or the given one, if it is due) and books its next
-- try, so a crash after this point is retried and two workers never take the same lead.
-- Every 5 minutes for the first hour, then hourly, with no end: this site has no inbox where
-- a person would see a lead that was given up on.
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
    where d.alerted_at is null and d.alert_next_at <= now() and (p_lead_id is null or d.id = p_lead_id)
    order by d.alert_next_at
    limit 1
    for update skip locked)
  returning l.*;
$$;

-- Records the provider's receipt, or why there is none yet. A receipt is never undone.
create or replace function public.record_website_lead_alert(p_lead_id uuid, p_provider_id text, p_error text)
returns void
language sql
set search_path = ''
as $$
  update public.website_leads
  set alerted_at = case when p_provider_id is null then null else now() end,
      alert_provider_id = p_provider_id,
      alert_error = case when p_provider_id is null then left(p_error, 200) end
  where id = p_lead_id and alerted_at is null;
$$;

-- Server only. Row-level security has no policy, so the public (anon) and signed-in keys see
-- nothing, and the functions are closed to them too (Supabase opens new ones by default).
alter table public.website_leads enable row level security;
revoke all on table public.website_leads from public, anon, authenticated;
grant select, insert, update, delete on table public.website_leads to service_role;

revoke all on function public.submit_website_lead(jsonb) from public, anon, authenticated;
revoke all on function public.claim_website_lead_alert(uuid) from public, anon, authenticated;
revoke all on function public.record_website_lead_alert(uuid, text, text) from public, anon, authenticated;
grant execute on function public.submit_website_lead(jsonb) to service_role;
grant execute on function public.claim_website_lead_alert(uuid) to service_role;
grant execute on function public.record_website_lead_alert(uuid, text, text) to service_role;
