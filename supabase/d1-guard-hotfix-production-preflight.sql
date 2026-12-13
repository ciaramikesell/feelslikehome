-- RECONCILED (2026-12-13) from the documentation branch at caee4d4, which is
-- preserved unchanged. Changes: every body fingerprint is normalised
-- (CRLF -> LF only: md5(replace(prosrc, E'\r\n', E'\n'))), because Production
-- stores the functions with CRLF line endings and raw md5(prosrc) cannot match
-- repository values. Section C now expects the corrected drafts bodies
-- (docs/home-discovery-v9/drafts-conflict-hotfix.md).
--
-- READ-ONLY Production preflight for the D1 guard hotfix (PR #221,
-- supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql)
-- and the Home Discovery drafts retry follow-up.
--
-- One SELECT. Reads only catalog metadata (function settings, privileges,
-- trigger bindings, md5 of function source text, object existence) and the
-- application_name of PostgREST's own connections. It reads no table rows,
-- writes nothing, takes no locks beyond catalog reads, and calls no function.
-- Run it in the Supabase SQL Editor. Expected values come from the repository
-- (normalised md5 of pg_proc.prosrc on a database built from the migrations).
with
guard as (select to_regprocedure('public.home_tour_reflections_guard()') as oid),
gfn as (select p.* from pg_proc p where p.oid = (select oid from guard)),
save_fn as (select to_regprocedure('public.save_home_discovery_draft(uuid,integer,jsonb)') as oid),
confirm_fn as (select to_regprocedure('public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)') as oid),
d1_fns(name, sig, expected_md5) as (values
  ('start_home_tour', 'public.start_home_tour(uuid,integer,uuid,boolean)', '24d1410732c317e35eee9bc419589735'),
  ('complete_home_reflection', 'public.complete_home_reflection(uuid,integer,uuid,text,text)', '7ded233ced298221da18c4febf9a8d37'),
  ('resolve_shared_tour_reflections', 'public.resolve_shared_tour_reflections(uuid,uuid[])', '219c8e981c2013935bee56be46783470'),
  ('revoke_departed_reflection_shares', 'public.revoke_departed_reflection_shares()', 'ad053a228a4e20403a6c0172bfa53ce8')
),
results(section, item, value, expected) as (
  -- A. The guard the hotfix replaces.
  select 'A guard', 'present', ((select oid from guard) is not null)::text, 'true'
  union all select 'A guard', 'body md5',
    coalesce((select md5(replace(prosrc, E'\r\n', E'\n')) from gfn), 'missing'),
    'ba3138495d81efba468d94050c1f7657 = D1 as released (apply hotfix) | a801f023cd9a27182fe85718e9fd85ff = hotfix already applied | anything else = STOP'
  union all select 'A guard', 'conflict SQLSTATE',
    coalesce((select case when position('''40001''' in prosrc) > 0 then '40001'
                          when position('errcode = ''PT409''' in prosrc) > 0 then 'PT409' else 'unrecognised' end from gfn), 'missing'),
    '40001 before the hotfix'
  union all select 'A guard', 'SECURITY INVOKER', coalesce((select (not prosecdef)::text from gfn), 'missing'), 'true'
  union all select 'A guard', 'search_path', coalesce((select array_to_string(proconfig, ',') from gfn), 'none'), 'search_path=""'
  union all select 'A guard', 'language', coalesce((select l.lanname from gfn join pg_language l on l.oid = gfn.prolang), 'missing'), 'plpgsql'
  union all select 'A guard', 'EXECUTE for anon / authenticated / service_role',
    coalesce((select string_agg(r || '=' || has_function_privilege(r, (select oid from guard), 'EXECUTE'), ', ' order by r)
      from unnest(array['anon', 'authenticated', 'service_role']) r), 'missing'),
    'anon=false, authenticated=false, service_role=false'
  union all select 'A guard', 'trigger binding',
    coalesce((select string_agg(t.tgname || ' type=' || t.tgtype || ' enabled=' || t.tgenabled::text, '; ')
      from pg_trigger t where t.tgrelid = to_regclass('public.home_tour_reflections') and not t.tgisinternal
        and t.tgfoid = (select oid from guard)), 'none'),
    'home_tour_reflections_guard type=23 enabled=O (BEFORE INSERT OR UPDATE, FOR EACH ROW, enabled)'
  union all select 'A guard', 'other user triggers on home_tour_reflections',
    coalesce((select string_agg(t.tgname, ', ' order by t.tgname) from pg_trigger t
      where t.tgrelid = to_regclass('public.home_tour_reflections') and not t.tgisinternal
        and t.tgfoid is distinct from (select oid from guard)), 'none'),
    'home_tour_reflections_set_updated_at'
  union all select 'A guard', 'functions named home_tour_reflections_guard (overloads)',
    (select count(*)::text from pg_proc where pronamespace = 'public'::regnamespace and proname = 'home_tour_reflections_guard'), '1'
  -- B. The other D1 functions (untouched by the hotfix): bodies as released.
  union all select 'B D1 functions', f.name || ' body md5',
    coalesce((select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(f.sig)), 'missing'), f.expected_md5
    from d1_fns f
  -- C. Home Discovery drafts (corrected by 2026-12-13/2026-12-14; NOT changed by the D1 hotfix).
  union all select 'C drafts', 'table home_discovery_drafts present', (to_regclass('public.home_discovery_drafts') is not null)::text, 'true = 2026-12-09 migration applied'
  union all select 'C drafts', 'table home_discovery_private_context present', (to_regclass('public.home_discovery_private_context') is not null)::text, 'true = applied'
  union all select 'C drafts', 'save_home_discovery_draft body md5',
    coalesce((select md5(replace(prosrc, E'\r\n', E'\n')) from pg_proc where oid = (select oid from save_fn)), 'missing'),
    '80c6f91a26e23eb1320c3ab8bd9d1d61 = corrected | 1d5b278c62778c37c99805cb88871a09 = original (40001) | anything else = STOP'
  union all select 'C drafts', 'confirm_home_discovery_draft body md5',
    coalesce((select md5(replace(prosrc, E'\r\n', E'\n')) from pg_proc where oid = (select oid from confirm_fn)), 'missing'),
    '71d769599157a3482bfb3f8a32080835 = corrected | 7f5ee3c23be300bf4f238aee8b672003 = original (40001) | anything else = STOP'
  union all select 'C drafts', 'raises of SQLSTATE 40001 (save / confirm)',
    coalesce((select (length(prosrc) - length(replace(prosrc, 'errcode = ''40001''', ''))) / length('errcode = ''40001''') from pg_proc where oid = (select oid from save_fn))::text, 'missing')
      || ' / ' ||
    coalesce((select (length(prosrc) - length(replace(prosrc, 'errcode = ''40001''', ''))) / length('errcode = ''40001''') from pg_proc where oid = (select oid from confirm_fn))::text, 'missing'),
    '0 / 0 = corrected (3 / 4 = original, retried without limit by PostgREST)'
  union all select 'C drafts', 'raises of SQLSTATE PT409 (save / confirm)',
    coalesce((select (length(prosrc) - length(replace(prosrc, 'errcode = ''PT409''', ''))) / length('errcode = ''PT409''') from pg_proc where oid = (select oid from save_fn))::text, 'missing')
      || ' / ' ||
    coalesce((select (length(prosrc) - length(replace(prosrc, 'errcode = ''PT409''', ''))) / length('errcode = ''PT409''') from pg_proc where oid = (select oid from confirm_fn))::text, 'missing'),
    '3 / 4 = corrected'
  union all select 'C drafts', 'EXECUTE save (anon / authenticated / service_role)',
    coalesce((select string_agg(r || '=' || has_function_privilege(r, (select oid from save_fn), 'EXECUTE'), ', ' order by r)
      from unnest(array['anon', 'authenticated', 'service_role']) r), 'missing'),
    'anon=false, authenticated=true, service_role=true (PUBLIC has none)'
  union all select 'C drafts', 'EXECUTE confirm (anon / authenticated / service_role)',
    coalesce((select string_agg(r || '=' || has_function_privilege(r, (select oid from confirm_fn), 'EXECUTE'), ', ' order by r)
      from unnest(array['anon', 'authenticated', 'service_role']) r), 'missing'),
    'anon=false, authenticated=true, service_role=true (PUBLIC has none)'
  -- D. Other 40001 raises anywhere in public functions (scope of the class).
  union all select 'D 40001 inventory', 'public functions raising 40001',
    coalesce((select string_agg(proname, ', ' order by proname) from pg_proc
      where pronamespace = 'public'::regnamespace and prosrc like '%errcode = ''40001''%'), 'none'),
    'none once both fixes are applied (drafts: verified in Production 2026-12-13); home_tour_reflections_guard until the D1 hotfix is applied'
  -- E. Environment.
  union all select 'E environment', 'PostgREST version (from its connections)',
    coalesce((select string_agg(distinct application_name, ', ') from pg_stat_activity where application_name ilike 'postgrest%'),
             'not visible to this role'),
    'e.g. "PostgREST 14.5"; PT409 → HTTP 409 needs the PTxyz convention (current releases)'
  union all select 'E environment', 'Postgres version', current_setting('server_version'), 'informational'
  union all select 'E environment', 'supabase_migrations.schema_migrations present',
    (to_regclass('supabase_migrations.schema_migrations') is not null)::text, 'informational (only if the CLI applied migrations)'
)
select section, item, value, expected from results order by section, item;
