-- Touring Experience D1 guard hotfix — read-only operator check
-- (docs/touring-experience/d1-guard-hotfix.md). Run in the Supabase SQL
-- Editor before and after applying
-- supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql.
--
-- Reads only the catalog (function settings, privileges, trigger binding and
-- the function's own source text). Never reads or writes table contents.
--
-- Before the hotfix: every row is ok except 'conflict is non-retryable',
--   whose detail says 'still 40001 (retried by PostgREST)'.
-- After the hotfix: every row is ok.
with
guard as (select to_regprocedure('public.home_tour_reflections_guard()') as oid),
fn as (select p.* from pg_proc p where p.oid = (select oid from guard)),
client_roles(role) as (values ('anon'), ('authenticated'), ('service_role')),
checks(check_name, ok, detail) as (
  select 'guard function present', (select oid from guard) is not null,
    coalesce((select oid from guard)::text, 'missing: the D1 migration is not applied')
  union all select 'SECURITY INVOKER with an empty search_path',
    coalesce((select not prosecdef and proconfig @> array['search_path=""'] from fn), false), 'unchanged from D1'
  union all select 'not callable by any client role',
    (select oid from guard) is not null and not exists (
      select 1 from client_roles r where has_function_privilege(r.role, (select oid from guard), 'EXECUTE')), 'trigger only'
  union all select 'trigger home_tour_reflections_guard uses it (before insert or update, row)',
    exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.home_tour_reflections')
      and t.tgname = 'home_tour_reflections_guard' and not t.tgisinternal and t.tgfoid = (select oid from guard)
      and t.tgtype = 23), 'bound'
  union all select 'compare-and-swap still raises FLH_REFLECTION_CONFLICT',
    coalesce((select position('FLH_REFLECTION_CONFLICT' in prosrc) > 0 and position('new.revision is distinct from old.revision + 1' in prosrc) > 0 from fn), false), 'revision rule present'
  union all select 'conflict is non-retryable (PT409, not 40001)',
    coalesce((select position('errcode = ''PT409''' in prosrc) > 0 and position('''40001''' in prosrc) = 0 from fn), false),
    coalesce((select case when position('''40001''' in prosrc) > 0 then 'still 40001 (retried by PostgREST): hotfix not applied'
                          when position('errcode = ''PT409''' in prosrc) > 0 then 'PT409 (HTTP 409)'
                          else 'unexpected definition: stop and investigate' end from fn), 'missing')
)
select check_name, ok, detail from checks;
