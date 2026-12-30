// Who can do what in a FLH database, one fact per row: table, column, sequence
// and function access for the three API roles, row level security, policies,
// triggers, storage buckets and the schema pgcrypto is in. Effective access (has_*_privilege), so a grant
// to PUBLIC or through another role counts. Schema facts only, no user data.
export const ACCESS_SQL = `
  select 'table' as kind, c.relname || ' ' || r.role as object, coalesce((select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege(r.role, c.oid, p)), 'none') as access
    from pg_class c, (values ('anon'), ('authenticated'), ('service_role')) r(role) where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
  union all select 'column', c.relname || '.' || a.attname || ' ' || r.role, string_agg(p, ',' order by p)
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped, (values ('anon'), ('authenticated'), ('service_role')) r(role), unnest(array['SELECT','INSERT','UPDATE']) p
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and has_column_privilege(r.role, c.oid, a.attnum, p) and not has_table_privilege(r.role, c.oid, p) group by 2
  union all select 'sequence', c.relname || ' ' || r.role, coalesce((select string_agg(p, ',' order by p) from unnest(array['USAGE','SELECT','UPDATE']) p where has_sequence_privilege(r.role, c.oid, p)), 'none')
    from pg_class c, (values ('anon'), ('authenticated'), ('service_role')) r(role) where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
  union all select 'function', f.proname || '(' || pg_get_function_identity_arguments(f.oid) || ')', case when f.prosecdef then 'definer' else 'invoker' end || ': ' || coalesce((select string_agg(role, ',' order by role) from unnest(array['anon','authenticated','service_role']) role where has_function_privilege(role, f.oid, 'EXECUTE')), 'nobody')
    from pg_proc f where f.pronamespace = 'public'::regnamespace
  union all select 'row security', c.relname, case when c.relrowsecurity then 'on' else 'OFF' end from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  union all select 'policy', schemaname || '.' || tablename || ' ' || policyname, concat_ws(' | ', permissive, roles::text, cmd, 'using ' || qual, 'check ' || with_check) from pg_policies where schemaname in ('public', 'storage')
  union all select 'trigger', t.tgrelid::regclass::text || ' ' || t.tgname, t.tgenabled::text || ' ' || t.tgfoid::regproc::text from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all select 'bucket', id, concat_ws(' | ', case when public then 'public' else 'private' end, file_size_limit, array_to_string(allowed_mime_types, ',')) from storage.buckets
  union all select 'extension', e.extname, e.extnamespace::regnamespace::text from pg_extension e where e.extname = 'pgcrypto'`;

// Postgres prints some policies over several lines. The line breaks are written
// as \n, never as real ones: pasting the file through a Windows clipboard turns
// real ones into CRLF, and the check would then expect a carriage return that no
// database has. The database's own side is compared exactly as it is.
const literal = (value) => {
  const quoted = String(value).replaceAll("'", "''");
  return /[\\\r\n]/.test(quoted) ? `E'${quoted.replaceAll('\\', '\\\\').replaceAll('\r', '\\r').replaceAll('\n', '\\n')}'` : `'${quoted}'`;
};
// One read-only SELECT that compares a database with `expected` (rows of
// ACCESS_SQL). First row: the verdict. Then one row per difference.
export const accessCheckSql = (expected) => `with expected(kind, object, access) as (values
${expected.map((row) => `  (${literal(row.kind)}, ${literal(row.object)}, ${literal(row.access)})`).join(',\n')}
),
actual as (${ACCESS_SQL}
),
differences as (
  select coalesce(e.kind, a.kind) as kind, coalesce(e.object, a.object) as object, coalesce(e.access, 'not expected') as expected, coalesce(a.access, 'missing') as actual
  from expected e full join actual a on a.kind = e.kind and a.object = e.object where a.access is distinct from e.access
)
select 'verdict' as kind, case when exists (select 1 from differences) then 'STOP: ' || (select count(*) from differences) || ' differences' else 'ACCESS IS EXACTLY AS EXPECTED' end as object,
  (select count(*) from expected)::text as expected, (select count(*) from actual)::text as actual
union all select * from (select * from differences order by 1, 2) d`;
