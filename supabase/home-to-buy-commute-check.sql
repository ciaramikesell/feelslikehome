-- READ-ONLY preflight and verification for
-- migrations/2026-12-31-home-to-buy-commute.sql (the older Commute priority
-- leaves Home to Buy Match in the co-buyer Compare scorer).
-- docs/home-to-buy-commute.md.
--
-- One SELECT. It writes nothing and returns schema facts and COUNTS only (no
-- ids, emails, addresses or preferences). Run it in the Supabase SQL Editor of
-- the project:
--   * before applying: every phase = 'preflight' row must show ok = true, and
--     the 'scorer body' verification row shows ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- The 'info' rows count people, not documents. Neither has to be 0: their saved
-- choices and ratings are kept.
-- test/home-to-buy-commute-db.test.js runs it before and after.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig, md5(replace(p.prosrc, chr(13), '')) as body_md5_lf
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives'
    and pg_get_function_identity_arguments(p.oid) = 'p_search_id uuid, p_home_ids uuid[]'
),
versions(body_md5, label) as (values
  ('4b7a48f4d10d8cf6194c0f43fb9b48e0', '2026-12-25-no-garage-no-basement-match.sql'),
  ('b43bbedd04365f9ea18880feb8080d5e', '2026-12-31-home-to-buy-commute.sql')
),
documents as (
  select user_id, priorities from public.search_member_priorities
  union all
  select user_id, priorities from public.searches
),
chose as (
  select user_id, coalesce(priorities ->> 'searchType', '') in ('purchase', 'buy') as home_to_buy
  from documents where coalesce(priorities #>> '{location,tiers,Commute}', 'dontcare') <> 'dontcare'
),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'exactly one resolve_cobuyer_compare_perspectives(uuid, uuid[])',
    (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives') = 1
      and (select count(*) from fn) = 1, 'the scorer this migration replaces'
  union all select 'preflight', 'scorer is 2026-12-25 (or this migration already)',
    coalesce((select body_md5_lf from fn) in (select body_md5 from versions), false),
    coalesce((select v.label from fn join versions v on v.body_md5 = fn.body_md5_lf), 'Not 2026-12-25: apply that first, or stop if it is already applied')
  union all select 'preflight', 'scorer is SECURITY DEFINER with an empty search_path',
    coalesce((select prosecdef and proconfig @> array['search_path=""'] from fn), false), 'unchanged by the migration'
  union all select 'verification', 'scorer body is 2026-12-31-home-to-buy-commute.sql',
    coalesce((select body_md5_lf from fn) = 'b43bbedd04365f9ea18880feb8080d5e', false), 'applied'
  union all select 'verification', 'callable by signed-in users only',
    coalesce((select has_function_privilege('authenticated', oid, 'EXECUTE') and not has_function_privilege('anon', oid, 'EXECUTE') from fn), false),
    'grants unchanged'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'people buying a home who chose Commute (no longer counted)', null, (select count(distinct user_id) from chose where home_to_buy)::text
union all
select 'info', 'people renting or investing who chose Commute (still counted)', null, (select count(distinct user_id) from chose where not home_to_buy)::text
order by 1 desc, 2;
