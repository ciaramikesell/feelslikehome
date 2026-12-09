-- READ-ONLY preflight and verification for
-- migrations/2026-12-09-home-discovery-drafts.sql (Home Discovery V9 private drafts).
--
-- One SELECT. It writes nothing and returns schema facts and a row COUNT only
-- (no ids, emails, drafts or preferences). Run it in the Supabase SQL Editor:
--   * before applying: every phase = 'preflight' row must show ok = true;
--     the 'verification' rows show ok = false (not applied yet);
--   * after applying: every row must show ok = true.
-- test/home-discovery-v9-drafts-check-db.test.js runs it before and after the
-- migration and checks the migration changes no existing object.
with
drafts as (select to_regclass('public.home_discovery_drafts') as oid),
private_ctx as (select to_regclass('public.home_discovery_private_context') as oid),
save_fn as (select to_regprocedure('public.save_home_discovery_draft(uuid,integer,jsonb)') as oid),
confirm_fn as (select to_regprocedure('public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)') as oid),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'is_search_decision_maker(uuid, uuid) exists',
    to_regprocedure('public.is_search_decision_maker(uuid,uuid)') is not null, 'owner / co-buyer test used by every draft policy and function'
  union all select 'preflight', 'set_updated_at() exists',
    to_regprocedure('public.set_updated_at()') is not null, 'updated_at trigger function'
  union all select 'preflight', 'search_member_priorities is one row per (search, participant)',
    exists (
      select 1 from pg_constraint c
      where c.conrelid = 'public.search_member_priorities'::regclass and c.contype = 'u'
        and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) = array['search_id', 'user_id']
    ), 'confirmation updates or inserts the participant''s single confirmed row'
  union all select 'preflight', 'search_member_priorities write policies are decision-maker only',
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'search_member_priorities'
      and policyname in ('smp_decision_maker_insert', 'smp_decision_maker_update')) = 2, 'Realtors never write buyer preferences'
  union all select 'verification', 'home_discovery_drafts exists with RLS on',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = (select oid from drafts)), false), 'applied'
  union all select 'verification', 'only own-row select and delete policies (no Realtor or co-buyer read)',
    coalesce((select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'public' and tablename = 'home_discovery_drafts')
      = array['home_discovery_drafts_own_delete', 'home_discovery_drafts_own_select'], false), 'drafts are private to their participant'
  union all select 'verification', 'clients cannot insert or update drafts directly',
    (select oid from drafts) is not null
      and not coalesce(has_table_privilege('authenticated', (select oid from drafts), 'INSERT'), true)
      and not coalesce(has_table_privilege('authenticated', (select oid from drafts), 'UPDATE'), true)
      and not coalesce(has_table_privilege('anon', (select oid from drafts), 'SELECT'), true), 'writes go through the two functions only'
  union all select 'verification', 'home_discovery_private_context exists with RLS on',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = (select oid from private_ctx)), false), 'applied'
  union all select 'verification', 'private context: only own-row select and delete policies (no Realtor or co-buyer read)',
    coalesce((select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'public' and tablename = 'home_discovery_private_context')
      = array['home_discovery_private_context_own_delete', 'home_discovery_private_context_own_select'], false), 'destination names and addresses are private to their participant'
  union all select 'verification', 'clients cannot insert or update private context directly',
    (select oid from private_ctx) is not null
      and not coalesce(has_table_privilege('authenticated', (select oid from private_ctx), 'INSERT'), true)
      and not coalesce(has_table_privilege('authenticated', (select oid from private_ctx), 'UPDATE'), true)
      and not coalesce(has_table_privilege('anon', (select oid from private_ctx), 'SELECT'), true), 'written only by confirm_home_discovery_draft'
  union all select 'verification', 'no unreleased five-argument confirm function remains',
    (select oid from confirm_fn) is not null
      and to_regprocedure('public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb)') is null, 'one confirm signature'
  union all select 'verification', 'save / confirm functions are SECURITY DEFINER with an empty search_path',
    (select count(*) from pg_proc p where p.oid in ((select oid from save_fn), (select oid from confirm_fn))
      and p.prosecdef and p.proconfig @> array['search_path=""']) = 2, 'both present and hardened'
  union all select 'verification', 'functions are callable by signed-in users only',
    (select oid from save_fn) is not null and (select oid from confirm_fn) is not null
      and has_function_privilege('authenticated', (select oid from save_fn), 'EXECUTE')
      and has_function_privilege('authenticated', (select oid from confirm_fn), 'EXECUTE')
      and not has_function_privilege('anon', (select oid from save_fn), 'EXECUTE')
      and not has_function_privilege('anon', (select oid from confirm_fn), 'EXECUTE'), 'anon cannot call them'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'draft rows', null,
  case when (select oid from drafts) is null then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_drafts', false, true, '')))[1]::text end
union all
select 'info', 'private context rows', null,
  case when (select oid from private_ctx) is null then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_private_context', false, true, '')))[1]::text end
order by 1 desc, 2;
