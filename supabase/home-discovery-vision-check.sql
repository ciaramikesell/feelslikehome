-- READ-ONLY preflight and verification for
-- migrations/2026-12-26-home-discovery-vision.sql (private Your Life answers,
-- path and Home Personality). docs/home-discovery-vnext/foundations.md.
--
-- One SELECT. It writes nothing and returns schema facts and one row COUNT only
-- (no ids, emails, answers or places). Run it in the Supabase SQL Editor:
--   * before applying: every 'preflight' row must show ok = true; the
--     'verification' rows show ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- test/home-vision-db.test.js runs it before and after.
with
ctx as (select to_regclass('public.home_discovery_private_context') as oid),
fn as (
  select p.oid, p.proname::text as name, p.prosecdef, p.proconfig, md5(replace(p.prosrc, chr(13), '')) as body,
    pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p where p.pronamespace = 'public'::regnamespace
),
expected(name, args, body, api) as (values
  ('apply_home_vision', 'p_search_id uuid, p_user_id uuid, p_expected_revision integer, p_changes jsonb', 'f4c669f636565b9bd50fba5f53c5648b', false),
  ('save_home_vision', 'p_search_id uuid, p_expected_revision integer, p_changes jsonb', '3f6c4431afa4866c21fa659ff546e528', true),
  ('confirm_home_discovery_vnext', 'p_search_id uuid, p_draft_revision integer, p_confirmation_id uuid, p_expected_priorities jsonb, p_priorities jsonb, p_private_context jsonb, p_vision_revision integer, p_vision jsonb', 'c9e512b6b25d895edd70500a8e0521a3', true)
),
columns(name, type) as (values
  ('lifestyle_answers', 'jsonb'), ('discovery_path', 'text'), ('home_personality', 'jsonb'),
  ('personality_calculated_at', 'timestamp with time zone'), ('vision_revision', 'integer')
),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'private context table exists with RLS on',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = (select oid from ctx)), false), '2026-12-09-home-discovery-drafts.sql'
  union all select 'preflight', 'people can read and delete only their own row',
    coalesce((select array_agg(policyname || '|' || cmd || '|' || qual order by policyname) from pg_policies where schemaname = 'public' and tablename = 'home_discovery_private_context')
      = array['home_discovery_private_context_own_delete|DELETE|((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))',
              'home_discovery_private_context_own_select|SELECT|((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))'], false), 'two policies, nothing else'
  union all select 'preflight', 'clients cannot write the table directly',
    (select oid from ctx) is not null
      and not coalesce(has_table_privilege('authenticated', (select oid from ctx), 'INSERT') or has_table_privilege('authenticated', (select oid from ctx), 'UPDATE')
        or has_table_privilege('anon', (select oid from ctx), 'SELECT') or has_any_column_privilege('authenticated', (select oid from ctx), 'INSERT, UPDATE')
        or has_any_column_privilege('anon', (select oid from ctx), 'SELECT, INSERT, UPDATE'), true), 'functions only'
  union all select 'preflight', 'live confirmation function is the 2026-12-14 version',
    exists (select 1 from fn where name = 'confirm_home_discovery_draft' and body = '71d769599157a3482bfb3f8a32080835' and prosecdef), 'called, never changed'
  union all select 'preflight', 'owner and decision-maker tests exist',
    to_regprocedure('public.is_search_owner(uuid,uuid)') is not null and to_regprocedure('public.is_search_decision_maker(uuid,uuid)') is not null, 'used by the new functions'
  union all select 'verification', 'the five columns exist',
    not exists (select 1 from columns e where not exists (select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'home_discovery_private_context' and c.column_name = e.name and c.data_type = e.type)), 'applied'
  union all select 'verification', 'the four constraints exist',
    (select count(*) from pg_constraint where conrelid = (select oid from ctx) and convalidated and conname in (
      'home_discovery_private_context_lifestyle', 'home_discovery_private_context_path', 'home_discovery_private_context_personality', 'home_discovery_private_context_vision_revision')) = 4, 'shape and size'
  union all select 'verification', 'the three functions are exactly this migration''s',
    not exists (select 1 from expected e where (select count(*) from fn where fn.name = e.name) <> 1
      or not exists (select 1 from fn where fn.name = e.name and fn.args = e.args and fn.body = e.body and fn.prosecdef and fn.proconfig = array['search_path=""'])), 'SECURITY DEFINER, empty search_path'
  union all select 'verification', 'signed-in people can call two of them; nobody else can call any',
    (select count(*) from fn join expected e using (name)) = 3
      and not exists (select 1 from fn join expected e using (name) where has_function_privilege('anon', fn.oid, 'EXECUTE')
        or has_function_privilege('authenticated', fn.oid, 'EXECUTE') <> e.api), 'signed out: none'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'private context rows', null,
  case when (select oid from ctx) is null then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_private_context', false, true, '')))[1]::text end
order by 1 desc, 2;
