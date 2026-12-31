-- READ-ONLY preflight and verification for
-- migrations/2026-12-25-no-garage-no-basement-match.sql (No garage and No
-- basement in the co-buyer Compare scorer). docs/no-garage-no-basement-match.md.
--
-- One SELECT. It writes nothing and returns schema facts and COUNTS only (no
-- ids, emails, addresses or preferences). Run it in the Supabase SQL Editor of
-- the project:
--   * before applying: every phase = 'preflight' row must show ok = true, and
--     the 'scorer body' verification row shows ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- The 'info' rows count documents that already hold either criterion (expected
-- 0 until Home Discovery VNext offers them).
-- test/no-garage-no-basement-match-db.test.js runs it before and after.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig, md5(replace(p.prosrc, chr(13), '')) as body_md5_lf
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives'
    and pg_get_function_identity_arguments(p.oid) = 'p_search_id uuid, p_home_ids uuid[]'
),
versions(body_md5, label) as (values
  ('abee645ea1373afe974e5a52458e9458', '2026-12-10-garage-capacity-match.sql'),
  ('4b7a48f4d10d8cf6194c0f43fb9b48e0', '2026-12-25-no-garage-no-basement-match.sql'),
  ('b43bbedd04365f9ea18880feb8080d5e', '2026-12-31-home-to-buy-commute.sql (keeps both readings)')
),
needed(column_name) as (values ('garage_spaces'), ('garage_type'), ('basement_condition'), ('basement_style')),
missing as (
  select n.column_name as name from needed n
  where not exists (select 1 from information_schema.columns c
                    where c.table_schema = 'public' and c.table_name = 'homes' and c.column_name = n.column_name)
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
  union all select 'preflight', 'scorer is 2026-12-10 (or this migration, or a later one)',
    coalesce((select body_md5_lf from fn) in (select body_md5 from versions), false),
    coalesce((select v.label from fn join versions v on v.body_md5 = fn.body_md5_lf), 'UNRECOGNIZED body: stop and compare with the repository')
  union all select 'preflight', 'homes columns the two readings use exist',
    not exists (select 1 from missing), coalesce((select string_agg(name, ', ') from missing), 'all present')
  union all select 'preflight', 'scorer is SECURITY DEFINER with an empty search_path',
    coalesce((select prosecdef and proconfig @> array['search_path=""'] from fn), false), 'unchanged by the migration'
  union all select 'verification', 'scorer body is 2026-12-25-no-garage-no-basement-match.sql, or a later one',
    coalesce((select body_md5_lf from fn) in ('4b7a48f4d10d8cf6194c0f43fb9b48e0', 'b43bbedd04365f9ea18880feb8080d5e'), false), 'applied'
  union all select 'verification', 'callable by signed-in users only',
    coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') and not has_function_privilege('anon', oid, 'EXECUTE') from fn), false),
    'grants unchanged'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'documents that want no garage', null,
  (select count(*) from documents where coalesce(priorities #>> '{exterior,tiers,No Garage}', 'dontcare') <> 'dontcare')::text
union all
select 'info', 'documents that want no basement', null,
  (select count(*) from documents where coalesce(priorities #>> '{features,tiers,No Basement}', 'dontcare') <> 'dontcare')::text
order by 1 desc, 2;
