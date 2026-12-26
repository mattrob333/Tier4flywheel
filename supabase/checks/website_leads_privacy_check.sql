-- Run read-only in Supabase SQL Editor after 20261226160000_website_leads_privacy_controls.sql.
-- Changes nothing and reads no lead rows. One row; every column must say true.
select
  c.relrowsecurity                                                                   as rls_is_on,
  not has_table_privilege('anon', c.oid, 'select,insert,update,delete')              as public_key_has_no_access,
  not has_table_privilege('authenticated', c.oid, 'select,insert,update,delete')     as signed_in_users_have_no_access,
  not has_function_privilege('anon', 'public.submit_website_lead(jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.submit_website_lead(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.claim_website_lead_alert(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_website_lead_alert(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.record_website_lead_alert(uuid,text,text)', 'execute')
    and not has_function_privilege('authenticated', 'public.record_website_lead_alert(uuid,text,text)', 'execute')
                                                                                     as base_functions_are_closed,
  has_function_privilege('service_role', 'public.submit_website_lead(jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.claim_website_lead_alert(uuid)', 'execute')
    and has_function_privilege('service_role', 'public.record_website_lead_alert(uuid,text,text)', 'execute')
    and has_table_privilege('service_role', c.oid, 'select')                         as server_key_can_save_and_send,
  not exists (select 1 from public.claim_website_lead_alert(gen_random_uuid()))      as function_answers,
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'website_leads' and column_name = 'alert_stopped_at'
  )                                                                                  as alert_stopped_at_exists,
  exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'website_leads' and indexname = 'website_leads_email_lower_idx'
  )                                                                                  as email_lower_index_exists,
  not has_function_privilege('anon', 'public.pause_stale_website_lead_alerts(integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.pause_stale_website_lead_alerts(integer)', 'execute')
    and not has_function_privilege('anon', 'public.purge_expired_website_leads(integer,integer,boolean)', 'execute')
    and not has_function_privilege('authenticated', 'public.purge_expired_website_leads(integer,integer,boolean)', 'execute')
    and not has_function_privilege('anon', 'public.export_website_leads_by_email(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.export_website_leads_by_email(text)', 'execute')
    and not has_function_privilege('anon', 'public.delete_website_leads_by_email(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.delete_website_leads_by_email(text)', 'execute')
                                                                                     as privacy_functions_are_closed,
  has_function_privilege('service_role', 'public.pause_stale_website_lead_alerts(integer)', 'execute')
    and has_function_privilege('service_role', 'public.purge_expired_website_leads(integer,integer,boolean)', 'execute')
    and has_function_privilege('service_role', 'public.export_website_leads_by_email(text)', 'execute')
    and has_function_privilege('service_role', 'public.delete_website_leads_by_email(text)', 'execute')
                                                                                     as server_key_has_privacy_functions
from pg_class c
where c.oid = 'public.website_leads'::regclass;
