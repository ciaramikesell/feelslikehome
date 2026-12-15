-- READ-ONLY preflight and verification for
-- migrations/2026-12-10-garage-capacity-match.sql (minimum garage spaces in
-- the co-buyer Compare scorer). docs/garage-capacity-match.md.
--
-- One SELECT. It writes nothing and returns schema facts and COUNTS only (no
-- ids, emails, addresses or preferences). Run it in the Supabase SQL Editor of
-- the PRODUCTION project:
--   * before applying: every phase = 'preflight' row must show ok = true, and
--     the 'verification' rows show ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- The 'info' rows count documents that already hold a garage capacity minimum
-- (expected 0 until the Home Discovery UI ships) and Garage criteria that
-- would be counted once with it.
-- test/garage-capacity-match-db.test.js runs it before and after the migration.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig, md5(replace(p.prosrc, chr(13), '')) as body_md5_lf
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives'
    and pg_get_function_identity_arguments(p.oid) = 'p_search_id uuid, p_home_ids uuid[]'
),
versions(body_md5, label) as (values
  ('a574987d00d0a16e919c5e3af42715ba', '2026-11-16-home-facts-match-fulfillment.sql'),
  ('abee645ea1373afe974e5a52458e9458', '2026-12-10-garage-capacity-match.sql')
),
needed(table_name, column_name) as (values
  ('homes', 'garage_spaces'), ('homes', 'garage_type'), ('homes', 'has_hoa'),
  ('search_member_priorities', 'priorities'), ('searches', 'priorities')
),
missing as (
  select n.table_name || '.' || n.column_name as name from needed n
  where not exists (select 1 from information_schema.columns c
                    where c.table_schema = 'public' and c.table_name = n.table_name and c.column_name = n.column_name)
),
documents as (
  select priorities from public.search_member_priorities
  union all
  select priorities from public.searches
),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'exactly one resolve_cobuyer_compare_perspectives(uuid, uuid[])',
    (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives') = 1
      and (select count(*) from fn) = 1, 'the scorer this migration replaces'
  union all select 'preflight', 'scorer is 2026-11-16 (or this migration already)',
    (select body_md5_lf from fn) in (select body_md5 from versions),
    coalesce((select v.label from fn join versions v on v.body_md5 = fn.body_md5_lf), 'UNRECOGNIZED body: stop and compare with the repository')
  union all select 'preflight', 'columns the scorer reads exist',
    not exists (select 1 from missing), coalesce((select string_agg(name, ', ') from missing), 'all present')
  union all select 'preflight', 'scorer is SECURITY DEFINER with an empty search_path',
    coalesce((select prosecdef and proconfig @> array['search_path=""'] from fn), false), 'unchanged by the migration'
  union all select 'verification', 'scorer body is 2026-12-10-garage-capacity-match.sql',
    (select body_md5_lf from fn) = 'abee645ea1373afe974e5a52458e9458', 'applied'
  union all select 'verification', 'callable by signed-in users only',
    coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') and not has_function_privilege('anon', oid, 'EXECUTE') from fn), false),
    'grants unchanged'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'documents with a garage capacity minimum', null,
  (select count(*) from documents where jsonb_typeof(priorities -> 'garageSpacesMin') = 'object')::text
union all
select 'info', 'Garage (Any) criteria counted once with a capacity minimum', null,
  (select count(*) from documents
    where jsonb_typeof(priorities -> 'garageSpacesMin') = 'object'
      and coalesce(priorities #>> '{exterior,tiers,Garage}', 'dontcare') <> 'dontcare')::text
order by 1 desc, 2;
