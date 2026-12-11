-- READ-ONLY preflight and verification for
-- migrations/2026-12-11-home-tour-reflections.sql (The Touring Experience, D1).
--
-- One SELECT. It writes nothing and returns schema facts only
-- (no rows, ids, emails, notes or feelings). Run it in the Supabase SQL Editor:
--   * before applying: every phase = 'preflight' row must show ok = true;
--     the 'verification' rows show ok = false (not applied yet);
--   * after applying: every row must show ok = true.
-- test/touring-reflections-check-db.test.js runs it before and after the
-- migration and checks the migration changes no existing object.
with
htr as (select to_regclass('public.home_tour_reflections') as oid),
start_fn as (select to_regprocedure('public.start_home_tour(uuid,integer,uuid,boolean)') as oid),
complete_fn as (select to_regprocedure('public.complete_home_reflection(uuid,integer,uuid,text,text)') as oid),
shared_fn as (select to_regprocedure('public.resolve_shared_tour_reflections(uuid,uuid[])') as oid),
guard_fn as (select to_regprocedure('public.home_tour_reflections_guard()') as oid),
revoke_fn as (select to_regprocedure('public.revoke_departed_reflection_shares()') as oid),
client_roles(role) as (values ('anon'), ('authenticated'), ('service_role')),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'is_search_decision_maker(uuid, uuid) exists',
    to_regprocedure('public.is_search_decision_maker(uuid,uuid)') is not null, 'owner / co-buyer test used by every policy and function'
  union all select 'preflight', 'resolve_display_name(uuid, text) exists',
    to_regprocedure('public.resolve_display_name(uuid,text)') is not null, 'names in the shared projection'
  union all select 'preflight', 'set_updated_at() exists',
    to_regprocedure('public.set_updated_at()') is not null, 'updated_at trigger function'
  union all select 'preflight', 'homes.suggestion_staged exists',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'homes' and column_name = 'suggestion_staged'),
    'staged Realtor suggestions are never touring contenders'
  union all select 'preflight', 'home_member_state is one row per (home, participant)',
    exists (
      select 1 from pg_constraint c
      where c.conrelid = 'public.home_member_state'::regclass and c.contype = 'u'
        and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) = array['home_id', 'user_id']
    ), 'complete_home_reflection locks the caller''s single lifecycle row'
  union all select 'preflight', 'home_member_state has toured_at and is_favorite',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'home_member_state'
      and column_name in ('toured_at', 'is_favorite', 'status')) = 3, 'Toured and Favorite stay where they are'
  union all select 'preflight', 'search_members realtor-cleanup trigger present (coexists)',
    exists (select 1 from pg_trigger where tgrelid = 'public.search_members'::regclass and tgname = 'search_members_withdraw_realtor_suggestions' and not tgisinternal),
    'the new share-cleanup trigger is added beside it, not instead of it'
  union all select 'preflight', 'searches, homes, search_members, auth.users and auth.uid() exist',
    to_regclass('public.searches') is not null and to_regclass('public.homes') is not null
      and to_regclass('public.search_members') is not null and to_regclass('auth.users') is not null
      and to_regprocedure('auth.uid()') is not null, 'foreign keys and the caller identity'
  union all select 'preflight', 'search_members has search_id, user_id and role',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'search_members'
      and column_name in ('search_id', 'user_id', 'role')) = 3, 'read by the share-cleanup trigger'
  union all select 'preflight', 'home_member_state.status accepts ''Saved''',
    not exists (
      select 1 from pg_constraint c where c.conrelid = 'public.home_member_state'::regclass and c.contype = 'c'
        and pg_get_constraintdef(c.oid) like '%status%' and pg_get_constraintdef(c.oid) not like '%Saved%'
    ), 'complete_home_reflection creates a missing lifecycle row as Saved, as the app does'
  union all select 'preflight', 'no conflicting touring object (absent, or exactly this migration''s)',
    -- A table of the same name in another shape, an overload or a different
    -- signature would make CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE
    -- keep or collide with something that is not D1's.
    ((select oid from htr) is null
      or exists (select 1 from pg_constraint where conrelid = (select oid from htr) and conname = 'home_tour_reflections_one_per_participant'))
    and not exists (
      select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('start_home_tour', 'complete_home_reflection', 'resolve_shared_tour_reflections', 'home_tour_reflections_guard', 'revoke_departed_reflection_shares')
        and p.oid not in (coalesce((select oid from start_fn), 0), coalesce((select oid from complete_fn), 0), coalesce((select oid from shared_fn), 0),
                          coalesce((select oid from guard_fn), 0), coalesce((select oid from revoke_fn), 0))
    )
    and not exists (
      select 1 from pg_trigger t where t.tgrelid = 'public.search_members'::regclass and not t.tgisinternal
        and t.tgname = 'search_members_revoke_reflection_shares'
        and t.tgfoid is distinct from (select oid from revoke_fn)
    ), case when (select oid from htr) is null then 'fresh install' else 're-run: objects already match' end
  union all select 'verification', 'home_tour_reflections exists with RLS on',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = (select oid from htr)), false), 'applied'
  union all select 'verification', 'only own-row select and update policies (no Realtor, co-buyer, insert or delete policy)',
    coalesce((select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'public' and tablename = 'home_tour_reflections')
      = array['htr_own_select', 'htr_own_update'], false), 'reflections are private to their author'
  union all select 'verification', 'no client role can insert, delete or truncate',
    (select oid from htr) is not null and not exists (
      select 1 from client_roles r
      where has_table_privilege(r.role, (select oid from htr), 'INSERT') or has_table_privilege(r.role, (select oid from htr), 'DELETE')
         or has_table_privilege(r.role, (select oid from htr), 'TRUNCATE') or has_table_privilege(r.role, (select oid from htr), 'UPDATE')
    ), 'writes go through the functions; updates are column-level only'
  union all select 'verification', 'authenticated may update exactly the share columns and revision',
    (select oid from htr) is not null and coalesce((
      select array_agg(a.attname::text order by a.attname) from pg_attribute a
      where a.attrelid = (select oid from htr) and a.attnum > 0 and not a.attisdropped
        and has_column_privilege('authenticated', (select oid from htr), a.attnum, 'UPDATE')
    ) = array['revision', 'share_feeling', 'share_notes', 'shared_with_user_id'], false), 'feeling, notes, tour times, identity and the ledger are not client-writable'
  union all select 'verification', 'anon and service_role have no column privilege at all',
    (select oid from htr) is not null and not exists (
      select 1 from pg_attribute a cross join client_roles r
      where a.attrelid = (select oid from htr) and a.attnum > 0 and not a.attisdropped and r.role <> 'authenticated'
        and (has_column_privilege(r.role, (select oid from htr), a.attnum, 'SELECT') or has_column_privilege(r.role, (select oid from htr), a.attnum, 'UPDATE'))
    ), 'including privileges inherited from Supabase default grants'
  union all select 'verification', 'the operation ledger is not client-readable',
    coalesce((select not has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT') from pg_attribute a
      where a.attrelid = (select oid from htr) and a.attname = 'applied_ops' and not a.attisdropped), false), 'internal idempotency state'
  union all select 'verification', 'ledger bounded to 16 entries; one row per (home, participant)',
    (select oid from htr) is not null
      and exists (select 1 from pg_constraint where conrelid = (select oid from htr) and conname = 'home_tour_reflections_applied_ops' and pg_get_constraintdef(oid) like '%<= 16%')
      and exists (select 1 from pg_constraint where conrelid = (select oid from htr) and conname = 'home_tour_reflections_one_per_participant' and contype = 'u'),
    'bounded ledger and uniqueness'
  union all select 'verification', 'guard and updated_at triggers on the table',
    (select oid from htr) is not null and (select count(*) from pg_trigger where tgrelid = (select oid from htr) and not tgisinternal
      and tgname in ('home_tour_reflections_guard', 'home_tour_reflections_set_updated_at')) = 2, 'compare-and-swap and identity guard'
  union all select 'verification', 'share-cleanup trigger on search_members, beside the realtor one',
    (select count(*) from pg_trigger where tgrelid = 'public.search_members'::regclass and not tgisinternal
      and tgname in ('search_members_revoke_reflection_shares', 'search_members_withdraw_realtor_suggestions')) = 2, 'both fire on leave / removal'
  union all select 'verification', 'the three functions are SECURITY DEFINER with an empty search_path',
    (select count(*) from pg_proc p where p.oid in ((select oid from start_fn), (select oid from complete_fn), (select oid from shared_fn))
      and p.prosecdef and p.proconfig @> array['search_path=""']) = 3, 'present and hardened'
  union all select 'verification', 'the three functions are callable by signed-in users only',
    (select oid from start_fn) is not null and (select oid from complete_fn) is not null and (select oid from shared_fn) is not null
      and not exists (
        select 1 from (values ((select oid from start_fn)), ((select oid from complete_fn)), ((select oid from shared_fn))) f(oid)
        where not has_function_privilege('authenticated', f.oid, 'EXECUTE')
           or has_function_privilege('anon', f.oid, 'EXECUTE') or has_function_privilege('service_role', f.oid, 'EXECUTE')
      ), 'no anon or service_role execute'
  union all select 'verification', 'trigger functions are not callable by any client role',
    (select oid from guard_fn) is not null and (select oid from revoke_fn) is not null
      and not exists (
        select 1 from (values ((select oid from guard_fn)), ((select oid from revoke_fn))) f(oid) cross join client_roles r
        where has_function_privilege(r.role, f.oid, 'EXECUTE')
      ), 'triggers only'
  union all select 'verification', 'trigger functions have an empty search_path',
    (select count(*) from pg_proc p where p.oid in ((select oid from guard_fn), (select oid from revoke_fn))
      and p.proconfig @> array['search_path=""']) = 2, 'hardened'
  union all select 'verification', 'exactly the five touring functions exist (three callable, two trigger)',
    coalesce((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like '%reflection%' or p.proname = 'start_home_tour'))
      = array['complete_home_reflection', 'home_tour_reflections_guard', 'resolve_shared_tour_reflections', 'revoke_departed_reflection_shares', 'start_home_tour'], false),
    'no extra helper, overload or unreleased signature'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'home_tour_reflections present', true,
  case when (select oid from htr) is null then 'table not present (expected before applying)'
       else 'present; no contents are read by this script' end
order by 1 desc, 2;
