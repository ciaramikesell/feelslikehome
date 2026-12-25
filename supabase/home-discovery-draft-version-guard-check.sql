-- READ-ONLY preflight and verification for
-- migrations/2026-12-27-home-discovery-draft-version-guard.sql
-- (docs/home-discovery-vnext/draft-version-guard.md).
--
-- One SELECT. It writes nothing and returns schema facts and row COUNTS only.
--   * before applying: every 'preflight' row must show ok = true; the
--     'verification' rows show ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
--
-- Stored drafts. The live app writes versions 1 and 2. The one other writer was
-- the PR 233 Preview, which used the Production database and wrote version 3
-- from 24 December 2026, 02:13 UTC. One such draft was reviewed: it is confirmed,
-- so the guard never applies to it, and its preferences are saved elsewhere. It
-- stays as it is. The preflight accepts none or one of those, and stops on an
-- unfinished newer draft, a second one, a higher version, a malformed version,
-- or a version 3 draft that is not what PR 233 wrote and Match already uses.
-- Never change a draft to make this pass.
--
-- For this release only: once VNext saves version 4, 'no draft is above
-- version 3' is false by design.
with
drafts as (select c.oid, c.relowner from pg_class c where c.oid = to_regclass('public.home_discovery_drafts')),
fn as (
  select p.*, md5(replace(p.prosrc, chr(13), '')) as body from pg_proc p where p.pronamespace = 'public'::regnamespace
),
guard as (select * from fn where proname = 'guard_home_discovery_draft_version'),
-- Counts only. Read through query_to_xml so a missing table is a failed row, not an error.
stored as (
  select query_to_xml($q$
    with v as (
      select d.*, case when jsonb_typeof(d.draft -> 'version') = 'number' then (d.draft ->> 'version')::numeric end as version from public.home_discovery_drafts d
    ),
    newer as (
      select v.status, v.version, v.version = 3 and v.status = 'confirmed'
        and v.confirmed_at >= timestamptz '2026-12-24 02:13:00+00'
        and v.draft ->> 'specVersion' = '9.0' and v.draft ->> 'experience' = 'home_buy'
        and coalesce(v.draft #>> '{progress,step}', '') in ('1', '2', '3')
        and not exists (select 1 from jsonb_object_keys(v.draft) k where k not in ('version', 'specVersion', 'experience', 'seq', 'progress', 'answers',
          'collection', 'removed', 'retiredReplacements', 'essentials', 'location', 'basis', 'profileEdit'))
        and coalesce(jsonb_typeof(v.draft -> 'collection'), '') = 'object'
        and exists (select 1 from public.search_member_priorities o where o.search_id = v.search_id and o.user_id = v.user_id
          and coalesce(o.priorities ->> 'searchType', '') in ('purchase', 'buy')
          and coalesce(nullif(o.priorities ->> 'onboardingSearchType', ''), 'home_buy') = 'home_buy'
          and not exists (select 1 from jsonb_each(case when jsonb_typeof(v.draft -> 'collection') = 'object' then v.draft -> 'collection' else '{}'::jsonb end) pick
            where coalesce(o.priorities -> (pick.value ->> 'categoryKey') -> 'tiers' ->> (pick.value ->> 'label'), '') not in ('must', 'important', 'nice'))) as compatible
      from v where v.version > 2
    )
    select (select count(*) from v where status = 'in_progress') as in_progress,
      (select count(*) from v where version is null or version < 1 or version <> trunc(version)) as malformed,
      (select count(*) from newer where status = 'in_progress') as unfinished,
      (select count(*) from newer where version > 3) as higher,
      (select count(*) from newer where version = 3 and status = 'confirmed') as confirmed3,
      (select count(*) from newer where version = 3 and status = 'confirmed' and compatible is not true) as incompatible
  $q$, false, true, '') as x
  where exists (select 1 from drafts) and to_regclass('public.search_member_priorities') is not null
),
counts as (
  select (xpath('/row/in_progress/text()', x))[1]::text::int as in_progress, (xpath('/row/malformed/text()', x))[1]::text::int as malformed,
    (xpath('/row/unfinished/text()', x))[1]::text::int as unfinished, (xpath('/row/higher/text()', x))[1]::text::int as higher,
    (xpath('/row/confirmed3/text()', x))[1]::text::int as confirmed3, (xpath('/row/incompatible/text()', x))[1]::text::int as incompatible
  from stored
),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'the live save and confirm functions are the 2026-12-14 versions',
    (select count(*) from fn where (proname::text, body) in (('save_home_discovery_draft', '80c6f91a26e23eb1320c3ab8bd9d1d61'), ('confirm_home_discovery_draft', '71d769599157a3482bfb3f8a32080835'))) = 2
      and (select count(*) from fn where proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft')) = 2, 'never changed by this migration'
  union all select 'preflight', 'clients cannot insert or update drafts directly',
    exists (select 1 from drafts) and not coalesce((select has_any_column_privilege('authenticated', oid, 'INSERT, UPDATE') or has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE')
      or has_table_privilege('anon', oid, 'DELETE') or has_table_privilege('authenticated', oid, 'TRUNCATE') from drafts), true), 'functions only'
  union all select 'preflight', 'a person has one draft per search',
    exists (select 1 from pg_constraint where conrelid = (select oid from drafts) and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (search_id, user_id)'), 'unique (search_id, user_id)'
  union all select 'preflight', 'every draft has a whole version number', coalesce((select malformed = 0 from counts), false), coalesce((select malformed || ' malformed' from counts), 'could not read')
  union all select 'preflight', 'no unfinished draft is above version 2', coalesce((select unfinished = 0 from counts), false), coalesce((select unfinished || ' unfinished' from counts), 'could not read')
  union all select 'preflight', 'no draft is above version 3', coalesce((select higher = 0 from counts), false), coalesce((select higher || ' above version 3' from counts), 'could not read')
  union all select 'preflight', 'none or one confirmed version 3 draft', coalesce((select confirmed3 <= 1 from counts), false), coalesce((select confirmed3 || ' confirmed version 3' from counts), 'could not read')
  union all select 'preflight', 'a confirmed version 3 draft is PR 233''s, and its preferences are all saved', coalesce((select incompatible = 0 from counts), false),
    coalesce((select incompatible || ' incompatible of ' || confirmed3 from counts), 'could not read')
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
select 'info', 'drafts in progress', null, coalesce((select in_progress::text from counts), 'could not read')
order by 1 desc, 2;
