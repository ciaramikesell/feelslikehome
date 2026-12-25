-- READ-ONLY preflight and verification for
-- migrations/2026-12-26-home-discovery-vision.sql (private Your Life answers,
-- path and Home Personality). docs/home-discovery-vnext/foundations.md.
--
-- One SELECT. It writes nothing and returns schema facts and one row COUNT only
-- (no ids, emails, answers or places). Run it in the Supabase SQL Editor:
--   * before applying: every 'preflight' row must show ok = true; the
--     'verification' rows show ok = false (not applied yet);
--   * after applying: every preflight and verification row must show ok = true.
-- test/home-vision-db.test.js runs it before and after.
with
ctx as (select to_regclass('public.home_discovery_private_context') as oid),
fn as (
  select p.oid, p.proowner, p.proname::text as name, p.prosecdef, p.proconfig, md5(replace(p.prosrc, chr(13), '')) as body,
    pg_get_function_identity_arguments(p.oid) as args,
    -- Who may EXECUTE, besides the owner. PUBLIC is grantee 0.
    (select coalesce(string_agg(case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end, ',' order by a.grantee), '')
      from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner) as callers
  from pg_proc p where p.pronamespace = 'public'::regnamespace
),
expected(name, args, body, definer, callers) as (values
  ('home_to_buy_document', 'p_priorities jsonb', '77905bfa2eaf7214394d3e2f5a63d535', false, ''),
  ('require_home_to_buy', 'p_search_id uuid, p_user_id uuid, p_confirming jsonb', '0c0d455b2bf32c5179cce7e8d2165a2e', true, ''),
  ('lock_home_vision', 'p_search_id uuid, p_user_id uuid, p_expected_revision bigint', '19546963cde326616bed1ed1dab9e794', true, ''),
  ('apply_home_vision', 'p_search_id uuid, p_user_id uuid, p_changes jsonb', '8862152b8a02100b893254214395bdd2', true, ''),
  ('save_home_vision', 'p_search_id uuid, p_expected_revision bigint, p_changes jsonb', '745dae0b35df98d67fbeb53dc841ae96', true, 'authenticated'),
  ('confirm_home_discovery_vnext', 'p_search_id uuid, p_draft_revision integer, p_confirmation_id uuid, p_expected_priorities jsonb, p_priorities jsonb, p_private_context jsonb, p_vision_revision bigint, p_vision jsonb', '7901f56cb41a9a072755203bfeace72d', true, 'authenticated')
),
columns(name, type, nullable) as (values
  ('lifestyle_answers', 'jsonb', 'YES'), ('discovery_path', 'text', 'YES'), ('home_personality', 'jsonb', 'YES'),
  ('personality_calculated_at', 'timestamp with time zone', 'YES'), ('vision_revision', 'bigint', 'NO')
),
-- The exact rule of each CHECK constraint, as Postgres prints it.
rules(phase, name, definition) as (values
  ('preflight', 'home_discovery_private_context_destinations', $c$CHECK (((jsonb_typeof(important_destinations) = 'array'::text) AND (jsonb_array_length(important_destinations) <= 10) AND (pg_column_size(important_destinations) <= 32768)))$c$),
  ('verification', 'home_discovery_private_context_lifestyle', $c$CHECK (((lifestyle_answers IS NULL) OR ((jsonb_typeof(lifestyle_answers) = 'array'::text) AND (pg_column_size(lifestyle_answers) <= 4096))))$c$),
  ('verification', 'home_discovery_private_context_path', $c$CHECK (((discovery_path IS NULL) OR (discovery_path = ANY (ARRAY['quick'::text, 'full'::text, 'explore_first'::text]))))$c$),
  ('verification', 'home_discovery_private_context_personality', $c$CHECK ((((home_personality IS NULL) = (personality_calculated_at IS NULL)) AND ((home_personality IS NULL) OR ((jsonb_typeof(home_personality) = 'object'::text) AND (pg_column_size(home_personality) <= 4096)))))$c$),
  ('verification', 'home_discovery_private_context_vision_revision', 'CHECK ((vision_revision > 0))')
),
found_rules as (
  select conname::text as name, pg_get_constraintdef(oid) as definition, convalidated from pg_constraint where conrelid = (select oid from ctx) and contype = 'c'
),
checks(phase, check_name, ok, detail) as (
  select 'preflight', 'private context table exists with RLS on',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = (select oid from ctx)), false), '2026-12-09-home-discovery-drafts.sql'
  union all select 'preflight', 'people can read and delete only their own row',
    coalesce((select array_agg(policyname || '|' || permissive || '|' || roles::text || '|' || cmd || '|' || qual order by policyname) from pg_policies where schemaname = 'public' and tablename = 'home_discovery_private_context')
      = array['home_discovery_private_context_own_delete|PERMISSIVE|{public}|DELETE|((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))',
              'home_discovery_private_context_own_select|PERMISSIVE|{public}|SELECT|((auth.uid() = user_id) AND is_search_decision_maker(search_id, auth.uid()))'], false), 'two policies, nothing else'
  union all select 'preflight', 'clients cannot write the table directly',
    (select oid from ctx) is not null
      and not coalesce(has_table_privilege('authenticated', (select oid from ctx), 'INSERT') or has_table_privilege('authenticated', (select oid from ctx), 'UPDATE')
        or has_table_privilege('anon', (select oid from ctx), 'SELECT') or has_any_column_privilege('authenticated', (select oid from ctx), 'INSERT, UPDATE')
        or has_any_column_privilege('anon', (select oid from ctx), 'SELECT, INSERT, UPDATE'), true), 'functions only'
  union all select 'preflight', 'live confirmation function is the 2026-12-14 version',
    exists (select 1 from fn where name = 'confirm_home_discovery_draft' and body = '71d769599157a3482bfb3f8a32080835' and prosecdef), 'called, never changed'
  union all select 'preflight', 'the live private-context rule is exactly the 2026-12-09 one',
    not exists (select 1 from rules r where r.phase = 'preflight' and not exists (select 1 from found_rules f where f.name = r.name and f.definition = r.definition and f.convalidated)), 'places: a list of at most 10'
  union all select 'preflight', 'a person has one private row per search',
    exists (select 1 from pg_constraint where conrelid = (select oid from ctx) and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (search_id, user_id)'), 'unique (search_id, user_id)'
  union all select 'preflight', 'owner and decision-maker tests exist',
    to_regprocedure('public.is_search_owner(uuid,uuid)') is not null and to_regprocedure('public.is_search_decision_maker(uuid,uuid)') is not null, 'used by the new functions'
  union all select 'preflight', 'the draft version guard is on',
    (select count(*) from fn where name = 'guard_home_discovery_draft_version' and body = '8aaee0668a7b12f0d2dd1dff086a974d') = 1
      and coalesce((select array_agg(t.tgname::text || '|' || t.tgtype || '|' || t.tgenabled::text) = array['home_discovery_drafts_version_guard|27|O']
        from pg_trigger t join fn on fn.oid = t.tgfoid where fn.name = 'guard_home_discovery_draft_version' and t.tgrelid = to_regclass('public.home_discovery_drafts')), false), '2026-12-27-home-discovery-draft-version-guard.sql goes first'
  union all select 'verification', 'the five columns exist, with the right types',
    not exists (select 1 from columns e where not exists (select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'home_discovery_private_context' and c.column_name = e.name and c.data_type = e.type and c.is_nullable = e.nullable)), 'applied'
  union all select 'verification', 'every row''s revision comes from one never-repeating sequence',
    coalesce((select replace(c.column_default, 'public.', '') = 'nextval(''home_vision_revision_seq''::regclass)' from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'home_discovery_private_context' and c.column_name = 'vision_revision'), false)
      and coalesce((select q.data_type = 'bigint'::regtype and q.increment_by = 1 and not q.cycle from pg_sequences q where q.schemaname = 'public' and q.sequencename = 'home_vision_revision_seq'), false),
    'a deleted record''s number can never match its replacement'
  union all select 'verification', 'no API role can use the sequence',
    to_regclass('public.home_vision_revision_seq') is not null and not exists (
      select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a where c.oid = to_regclass('public.home_vision_revision_seq') and a.grantee <> c.relowner), 'owner only'
  union all select 'verification', 'the CHECK constraints are exactly the expected ones, and no others',
    (select oid from ctx) is not null
      and not exists (select 1 from rules r where not exists (select 1 from found_rules f where f.name = r.name and f.definition = r.definition and f.convalidated))
      and not exists (select 1 from found_rules f where not exists (select 1 from rules r where r.name = f.name)), 'exact rules, all validated'
  union all select 'verification', 'the six functions are exactly this migration''s',
    not exists (select 1 from expected e where (select count(*) from fn where fn.name = e.name) <> 1
      or not exists (select 1 from fn where fn.name = e.name and fn.args = e.args and fn.body = e.body and fn.prosecdef = e.definer and fn.proconfig = array['search_path=""']
        and fn.proowner = (select c.relowner from pg_class c where c.oid = (select oid from ctx)))), 'bodies, arguments, owner, security, empty search_path; one version each'
  union all select 'verification', 'only signed-in people can call the two public functions; nobody can call the other four',
    (select count(*) from fn join expected e using (name)) = 6
      and not exists (select 1 from fn join expected e using (name) where fn.callers <> e.callers), 'exact EXECUTE grants: not PUBLIC, anon or service_role'
)
select phase, check_name, ok, detail from checks
union all
select 'info', 'private context rows', null,
  case when (select oid from ctx) is null then 'table not present'
  else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.home_discovery_private_context', false, true, '')))[1]::text end
order by 1 desc, 2;
