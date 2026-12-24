-- READ-ONLY preflight and verification for
-- migrations/2026-12-27-home-discovery-draft-version-guard.sql
-- (docs/home-discovery-vnext/draft-version-guard.md).
--
-- One SELECT. It writes nothing and returns schema facts and row COUNTS only.
--   * before applying: every 'preflight' row must show ok = true; the
--     'verification' rows show ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- The last row counts drafts above version 2. It must be 0 before applying.
with
drafts as (select c.oid, c.relowner from pg_class c where c.oid = to_regclass('public.home_discovery_drafts')),
fn as (
  select p.*, md5(replace(p.prosrc, chr(13), '')) as body from pg_proc p where p.pronamespace = 'public'::regnamespace
),
guard as (select * from fn where proname = 'guard_home_discovery_draft_version'),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'the live save and confirm functions are the 2026-12-14 versions',
    (select count(*) from fn where (proname::text, body) in (('save_home_discovery_draft', '80c6f91a26e23eb1320c3ab8bd9d1d61'), ('confirm_home_discovery_draft', '71d769599157a3482bfb3f8a32080835'))) = 2
      and (select count(*) from fn where proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft')) = 2, 'never changed by this migration'
  union all select 'preflight', 'clients cannot insert or update drafts directly',
    exists (select 1 from drafts) and not coalesce((select has_any_column_privilege('authenticated', oid, 'INSERT, UPDATE') or has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE')
      or has_table_privilege('anon', oid, 'DELETE') or has_table_privilege('authenticated', oid, 'TRUNCATE') from drafts), true), 'functions only'
  union all select 'preflight', 'a person has one draft per search',
    exists (select 1 from pg_constraint where conrelid = (select oid from drafts) and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (search_id, user_id)'), 'unique (search_id, user_id)'
  union all select 'verification', 'the guard function is exactly this migration''s',
    (select count(*) from guard) = 1 and coalesce((select body = '8aaee0668a7b12f0d2dd1dff086a974d' and not prosecdef and proconfig = array['search_path=""'] and proowner = (select relowner from drafts) from guard), false), 'body, owner, runs as the caller, empty search_path'
  union all select 'verification', 'nobody can call the guard directly',
    exists (select 1 from guard) and not exists (select 1 from guard g, aclexplode(coalesce(g.proacl, acldefault('f', g.proowner))) a where a.grantee <> g.proowner), 'owner only'
  union all select 'verification', 'the trigger covers every row changed or deleted, and is on',
    coalesce((select array_agg(tgname::text || '|' || tgtype || '|' || tgenabled::text || '|' || coalesce(tgqual::text, '') || '|' || tgattr::text) = array['home_discovery_drafts_version_guard|27|O||']
      from pg_trigger where tgrelid = (select oid from drafts) and tgfoid = (select oid from guard) and not tgisinternal), false), 'before update or delete, for each row, no condition'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'drafts in progress', null, case when not exists (select 1 from drafts) then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_drafts where status = ''in_progress''', false, true, '')))[1]::text end
union all
select 'info', 'drafts above version 2', null, case when not exists (select 1 from drafts) then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_drafts where jsonb_typeof(draft -> ''version'') = ''number'' and (draft ->> ''version'')::numeric > 2', false, true, '')))[1]::text end
order by 1 desc, 2;
