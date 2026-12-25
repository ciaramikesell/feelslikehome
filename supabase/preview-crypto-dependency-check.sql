-- READ ONLY. Where cryptographic functions live, and what FLH needs from them.
-- For the flh-preview project. Every row must say ok = true.
--
-- FLH needs one such function, gen_random_uuid(), for the ids and invitation
-- tokens its tables fill in. PostgreSQL has it built in (pg_catalog, version 13
-- on), so nothing here depends on the pgcrypto extension or on its schema.
with pgcrypto as (
  select e.oid, e.extversion, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto'
),
members as (
  select p.oid, p.pronamespace::regnamespace::text as schema from pg_proc p
  join pg_depend d on d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.refclassid = 'pg_extension'::regclass and d.deptype = 'e'
  join pgcrypto e on e.oid = d.refobjid
),
-- Function bodies are plain text to Postgres, so they are searched by name.
callers as (
  select f.oid::regprocedure::text as name from pg_proc f
  where f.pronamespace = 'public'::regnamespace and not exists (select 1 from members m where m.oid = f.oid)
    and f.prosrc ~* '\m(armor|dearmor|crypt|encrypt|encrypt_iv|decrypt|decrypt_iv|digest|hmac|gen_salt|gen_random_bytes|gen_random_uuid|pgp_\w+)\s*\('
),
-- Everything else (defaults, policies, constraints, indexes, views, triggers) is recorded by Postgres.
dependents as (
  select distinct pg_describe_object(d.classid, d.objid, d.objsubid) as name from pg_depend d
  join members m on d.refclassid = 'pg_proc'::regclass and d.refobjid = m.oid
  where not (d.classid = 'pg_proc'::regclass and d.objid in (select oid from members))
),
uuid_defaults as (
  select c.relname || '.' || a.attname as name from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
  where c.relnamespace = 'public'::regnamespace and pg_get_expr(d.adbin, d.adrelid) ~ '\mgen_random_uuid\('
),
builtin as (select to_regprocedure('pg_catalog.gen_random_uuid()') as fn)
select 1 as step, 'pgcrypto is installed in the extensions schema' as check, coalesce((select nspname = 'extensions' from pgcrypto), false) as ok,
  coalesce((select 'schema ' || nspname || ', version ' || extversion || ', ' || (select count(*) from members) || ' functions' from pgcrypto), 'not installed') as detail
union all select 2, 'none of its functions is in public', not exists (select 1 from members where schema = 'public'), (select count(*) from members where schema = 'public') || ' in public'
union all select 3, 'gen_random_uuid() is built in, and every API role can run it',
  (select fn is not null and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) role where not has_function_privilege(role, fn, 'EXECUTE')) from builtin),
  'PostgreSQL ' || current_setting('server_version')
union all select 4, 'table defaults that make ids use the built-in one', (select count(*) from uuid_defaults) > 0 and not exists (select 1 from dependents),
  (select count(*) from uuid_defaults) || ' defaults, for example ' || coalesce((select string_agg(name, ', ') from (select name from uuid_defaults order by name limit 3) x), 'none')
union all select 5, 'no default, policy, constraint, index, view or trigger uses pgcrypto', not exists (select 1 from dependents), coalesce((select string_agg(name, '; ' order by name) from dependents), 'none')
union all select 6, 'no FLH function calls a cryptographic function', not exists (select 1 from callers), coalesce((select string_agg(name, '; ' order by name) from callers), 'none')
order by step;
