-- READ-ONLY check for migrations/2026-12-24-personal-places-privacy.sql.
--
-- Run in the Supabase SQL Editor before AND after applying it. It is one
-- SELECT: it writes nothing and returns schema facts and row COUNTS only (no
-- ids, emails, labels, addresses, coordinates or limits).
--
-- The FIRST row is the verdict:
--   READY TO APPLY           before the migration; nothing unexpected found
--   APPLIED AND VERIFIED     after it; every rule and function is exactly right
--   STOP: ...                do not continue; read the rows with ok = false
--
-- It confirms what IS there, not what is missing: each read and write policy by
-- its exact predicate, command, roles and mode; each function by the md5 of its
-- exact body (line endings ignored), signature, security settings, owner and
-- grants. Anything it does not recognise is a STOP, never a pass.
--
-- Other rows:
--   required  must be ok = true both before and after
--   state     ok = false before the migration, true after it
--   review    ok = false stops the release until a person has reviewed it
--   info      describes existing data; the migration changes none of it
--
-- A nonzero AMBIGUOUS OWNERSHIP count stops the release for review. It is never
-- a reason to reassign or share a place automatically: until it is resolved
-- each place stays private to the person its row names.
with
-- ------------------------------------------------------------------ policies ----
pol as (
  select tablename::text, policyname::text, cmd, permissive, roles::text as roles, coalesce(qual, '') as qual, coalesce(with_check, '') as with_check
  from pg_policies
  where schemaname = 'public' and tablename in ('commute_destinations', 'search_member_priorities')
),
expected_pol(phase, tablename, policyname, cmd, permissive, roles, qual, with_check) as (values
  ('before', 'commute_destinations', 'commute_destinations_participant_or_realtor_select', 'SELECT', 'PERMISSIVE', '{public}', '((auth.uid() = user_id) OR (is_search_realtor(search_id, auth.uid()) AND is_search_decision_maker(search_id, user_id)))', ''),
  ('before', 'search_member_priorities', 'smp_participant_or_realtor_select', 'SELECT', 'PERMISSIVE', '{public}', '((auth.uid() = user_id) OR (is_search_realtor(search_id, auth.uid()) AND is_search_decision_maker(search_id, user_id)))', ''),
  ('after', 'commute_destinations', 'commute_destinations_select_own', 'SELECT', 'PERMISSIVE', '{public}', '(auth.uid() = user_id)', ''),
  ('after', 'search_member_priorities', 'smp_own_select', 'SELECT', 'PERMISSIVE', '{public}', '(auth.uid() = user_id)', ''),
  ('always', 'commute_destinations', 'commute_destinations_decision_maker_insert', 'INSERT', 'PERMISSIVE', '{public}', '', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))'),
  ('always', 'commute_destinations', 'commute_destinations_decision_maker_update', 'UPDATE', 'PERMISSIVE', '{public}', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))'),
  ('always', 'commute_destinations', 'commute_destinations_decision_maker_delete', 'DELETE', 'PERMISSIVE', '{public}', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))', ''),
  ('always', 'search_member_priorities', 'smp_decision_maker_insert', 'INSERT', 'PERMISSIVE', '{public}', '', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))'),
  ('always', 'search_member_priorities', 'smp_decision_maker_update', 'UPDATE', 'PERMISSIVE', '{public}', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))', '((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))')
),
matched as (
  select e.phase, e.tablename, e.policyname, exists (
    select 1 from pol p where (p.tablename, p.policyname, p.cmd, p.permissive, p.roles, p.qual, p.with_check)
      = (e.tablename, e.policyname, e.cmd, e.permissive, e.roles, e.qual, e.with_check)) as ok
  from expected_pol e
),
unrecognised_pol as (
  select p.tablename || '.' || p.policyname || ' (' || p.cmd || ')' as name from pol p
  where not exists (
    select 1 from expected_pol e where (p.tablename, p.policyname, p.cmd, p.permissive, p.roles, p.qual, p.with_check)
      = (e.tablename, e.policyname, e.cmd, e.permissive, e.roles, e.qual, e.with_check))
),
-- ----------------------------------------------------------------- functions ----
fn as (
  select p.proname::text as name, md5(replace(p.prosrc, chr(13), '')) as body, p.prosecdef as definer, p.provolatile as volatility,
         l.lanname::text as language, coalesce(p.proconfig::text, '') as config,
         pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result,
         p.proowner = (select c.relowner from pg_class c where c.oid = to_regclass('public.search_member_priorities')) as owned_by_table_owner,
         -- Everyone except the owner who may run it; '-' is PUBLIC.
         coalesce((select string_agg(distinct case when a.grantee = 0 then '-' else pg_get_userbyid(a.grantee)::text end, ',')
           from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner), '') as grantees
  from pg_proc p join pg_language l on l.oid = p.prolang
  where p.pronamespace = 'public'::regnamespace
),
-- The access rules every one of these functions relies on, and every other
-- function that can read a priorities document. Not changed by the migration.
unchanged_fn(name, body) as (values
  ('can_access_search', 'bebf418867b4f1b9f0a6fbe6a37f5251'),
  ('is_search_owner', '7a2f93583c932442a5349c54c9fb957f'),
  ('is_search_member', '0b891babc0a4288820ac83e62358c5d8'),
  ('is_search_realtor', '8ad843838f775d2f7c8effa38c9d0e48'),
  ('is_search_decision_maker', '3ba5b530d210a2a636ff9607234308f7'),
  ('resolve_display_name', '9d27205dea220530d1a160c83deece6f'),
  ('resolve_cobuyer_compare_perspectives', 'abee645ea1373afe974e5a52458e9458'), -- 2026-12-10
  ('resolve_cobuyer_compare_perspectives', '4b7a48f4d10d8cf6194c0f43fb9b48e0'), -- 2026-12-25
  ('resolve_cobuyer_compare_perspectives', 'b43bbedd04365f9ea18880feb8080d5e'), -- 2026-12-31
  ('resolve_shared_fact_priority_awareness', '882f2a5c25107da4596b0062197c3871'),
  ('claim_prospective_search', '083c55fe6a5338d3e2d9ebe2505a6839'),
  ('confirm_home_discovery_draft', '71d769599157a3482bfb3f8a32080835')
),
unchanged as (
  select u.name, (select count(*) from fn f where f.name = u.name) = 1
    and exists (select 1 from fn f where f.name = u.name and f.body in (select k.body from unchanged_fn k where k.name = u.name) and f.definer and f.config in ('{search_path=public}', '{"search_path=\"\""}')
      and f.owned_by_table_owner
      -- The four that read priorities documents: never PUBLIC or signed out.
      -- (service_role, the server's own role, was never revoked from two.)
      and (f.grantees in ('authenticated', 'authenticated,service_role') or f.name in ('can_access_search', 'is_search_owner', 'is_search_member', 'is_search_realtor', 'is_search_decision_maker', 'resolve_display_name'))) as ok
  from (select name from unchanged_fn group by name) u
),
target as (
  select
    (select count(*) from fn where name = 'resolve_collaborator_search_context') = 1
      and exists (select 1 from fn where name = 'resolve_collaborator_search_context' and args = 'p_search_id uuid'
        and result = 'TABLE(priorities jsonb, commute_destinations jsonb, home_states jsonb, display_name text)'
        and definer and volatility = 's' and language = 'plpgsql' and config = '{"search_path=\"\""}' and owned_by_table_owner
        and grantees = 'authenticated') as context_shape,
    (select body from fn where name = 'resolve_collaborator_search_context' and args = 'p_search_id uuid') as context_body,
    exists (select 1 from fn where name = 'resolve_realtor_buyer_priorities') as realtor_present,
    (select count(*) from fn where name = 'resolve_realtor_buyer_priorities') = 1
      and exists (select 1 from fn where name = 'resolve_realtor_buyer_priorities' and args = 'p_search_ids uuid[]'
        and result = 'TABLE(search_id uuid, user_id uuid, priorities jsonb)' and body = '495818f412afda80e369ffc61d12df69'
        and definer and volatility = 's' and language = 'plpgsql' and config = '{"search_path=\"\""}' and owned_by_table_owner
        and grantees = 'authenticated') as realtor_ok,
    exists (select 1 from fn where name = 'priorities_without_personal_places') as strip_present,
    (select count(*) from fn where name = 'priorities_without_personal_places') = 1
      and exists (select 1 from fn where name = 'priorities_without_personal_places' and args = 'p_priorities jsonb'
        and result = 'jsonb' and body = '7e4bd1030a5764683e35e00b22cdd8fc'
        and not definer and volatility = 'i' and language = 'sql' and config = '{"search_path=\"\""}' and owned_by_table_owner
        and grantees = '') as strip_ok
),
-- Anything else that could hand these tables to another person: a function in
-- any API-reachable schema that names them, or a view over them.
other_readers as (
  select n.nspname || '.' || p.proname as name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_'
    and (p.prosrc ~* 'commute_destinations|search_member_priorities' or coalesce(pg_get_function_sqlbody(p.oid), '') ~* 'commute_destinations|search_member_priorities')
    and not (n.nspname = 'public' and (p.proname in (select name from unchanged_fn)
      or p.proname in ('resolve_collaborator_search_context', 'resolve_realtor_buyer_priorities')))
    -- 2026-12-26: two internal rules that read only the search type, or whether a
    -- person has priorities, and return nothing. By exact body, callable by nobody.
    and not (n.nspname = 'public' and (p.proname::text, md5(replace(p.prosrc, chr(13), ''))) in (
        ('require_home_to_buy', '0c0d455b2bf32c5179cce7e8d2165a2e'), ('apply_home_vision', '8862152b8a02100b893254214395bdd2'))
      and not exists (select 1 from fn f where f.name = p.proname and f.grantees <> ''))
  union all
  select distinct vn.nspname || '.' || v.relname || ' (view)'
  from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class v on v.oid = r.ev_class join pg_namespace vn on vn.oid = v.relnamespace
  where d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass and v.relkind in ('v', 'm')
    and d.refobjid in (to_regclass('public.commute_destinations'), to_regclass('public.search_member_priorities'))
),
-- --------------------------------------------------------------------- data ----
participants as (
  select s.id as search_id, s.user_id from public.searches s
  union
  select sm.search_id, sm.user_id from public.search_members sm where sm.role = 'co_buyer'
),
-- The retained pre-2026-09-08 copies, one row per place.
copies as (
  select 'search_member_priorities' as source, p.search_id, p.user_id, d.item
  from public.search_member_priorities p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.priorities #> '{location,commuteDestinations}') = 'array'
    then p.priorities #> '{location,commuteDestinations}' else '[]'::jsonb end) d(item)
  union all
  select 'searches', s.id, s.user_id, d.item
  from public.searches s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.priorities #> '{location,commuteDestinations}') = 'array'
    then s.priorities #> '{location,commuteDestinations}' else '[]'::jsonb end) d(item)
),
ambiguous as (
  select count(*) as n from copies c
  where exists (select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id <> c.user_id
      and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500)))
    and not exists (select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id = c.user_id
      and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500)))
),
-- ------------------------------------------------------------------- results ----
results(position, kind, item, ok, detail) as (
  select 10, 'required', 'row level security is on for both tables',
         (select count(*) = 2 from pg_class where relrowsecurity and relnamespace = 'public'::regnamespace
           and relname in ('commute_destinations', 'search_member_priorities')), null::text
  union all select 11, 'required', 'write policies: only the row''s own person, exactly as expected',
         (select bool_and(ok) from matched where phase = 'always'), (select string_agg(policyname, ', ') from matched where phase = 'always' and not ok)
  union all select 12, 'required', 'no unrecognised or altered policy on the two tables',
         not exists (select 1 from unrecognised_pol), (select string_agg(name, ', ' order by name) from unrecognised_pol)
  union all select 13, 'required', 'access rules and other priorities readers have their exact expected definitions',
         (select bool_and(ok) from unchanged), (select string_agg(name, ', ' order by name) from unchanged where not ok)
  union all select 14, 'required', 'collaborator context: one function, expected signature, security settings, owner and grants',
         (select context_shape from target), null
  union all select 15, 'required', 'collaborator context body is the known old or the known new version',
         coalesce((select context_body in ('847645588e11b51766f0bb404c06e88a', 'c1697afc9c720855ab6e0c866fc06b0b') from target), false), null
  union all select 16, 'required', 'nothing else (function or view) reads the two tables',
         not exists (select 1 from other_readers), (select string_agg(name, ', ' order by name) from other_readers)
  union all select 17, 'required', 'searches.priorities is not selectable by a signed-in caller',
         not has_column_privilege('authenticated', 'public.searches', 'priorities', 'select'), null
  union all select 20, 'state', 'places: the owner-only read policy exists with its exact predicate',
         (select bool_and(ok) from matched where phase = 'after' and tablename = 'commute_destinations'), null
  union all select 21, 'state', 'priorities documents: the owner-only read policy exists with its exact predicate',
         (select bool_and(ok) from matched where phase = 'after' and tablename = 'search_member_priorities'), null
  union all select 22, 'state', 'the older shared read policies are gone',
         not exists (select 1 from pol p join expected_pol e using (tablename, policyname) where e.phase = 'before'), null
  union all select 23, 'state', 'collaborator context is the version without places',
         coalesce((select context_body = 'c1697afc9c720855ab6e0c866fc06b0b' from target), false), null
  union all select 24, 'state', 'Realtor priorities function: exact definition, signature, security settings and grants',
         (select realtor_ok from target), null
  union all select 25, 'state', 'place-removal helper: exact definition, and no API role can call it',
         (select strip_ok from target), null
  union all select 30, 'review', 'AMBIGUOUS OWNERSHIP: older copies held by one person that match only another person''s place',
         (select n = 0 from ambiguous), (select n::text from ambiguous)
  union all select 40, 'info', 'places stored (each row has exactly one owner: user_id is not null)', null,
         (select count(*)::text from public.commute_destinations)
  union all select 41, 'info', 'places whose owner is no longer a buyer on that search (kept, visible to that person only)', null,
         (select count(*)::text from public.commute_destinations d where not exists (
           select 1 from participants p where p.search_id = d.search_id and p.user_id = d.user_id))
  union all select 42, 'info', 'same address entered by two people on one search (kept as two private places)', null,
         (select count(*)::text from (select 1 from public.commute_destinations group by search_id, lower(btrim(address)) having count(distinct user_id) > 1) shared)
  union all select 43, 'info', 'older place copies inside saved priorities documents', null,
         (select count(*)::text from copies where source = 'search_member_priorities')
  union all select 44, 'info', 'older place copies inside searches.priorities', null,
         (select count(*)::text from copies where source = 'searches')
  union all select 45, 'info', 'older copies with no matching place row for the same person (deleted, edited or incomplete)', null,
         (select count(*)::text from copies c where not exists (
           select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id = c.user_id
             and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500))))
),
phase as (
  select case
    when (select bool_and(ok) from results where kind = 'state') then 'after'
    when (select bool_and(ok) from matched where phase = 'before')
      and not exists (select 1 from pol p join expected_pol e using (tablename, policyname) where e.phase = 'after')
      and (select context_body = '847645588e11b51766f0bb404c06e88a' and not realtor_present and not strip_present from target) then 'before'
    else 'neither' end as phase
),
verdict as (
  select case
    when exists (select 1 from results where kind = 'required' and ok is not true) then 'STOP: a required row is not ok'
    when phase = 'neither' then 'STOP: neither the expected state before the migration nor the expected state after it'
    when exists (select 1 from results where kind = 'review' and ok is not true) then 'STOP: ownership needs a person''s review before release; reassign and expose nothing'
    when phase = 'before' then 'READY TO APPLY'
    else 'APPLIED AND VERIFIED' end as detail
  from phase
)
select kind, item, ok, detail from (
  select 0 as position, 'verdict' as kind, 'overall result' as item, detail not like 'STOP%' as ok, detail from verdict
  union all select position, kind, item, ok, detail from results
) report order by position;
