-- Home Discovery V9 drafts conflict fix — READ-ONLY operator check
-- (docs/home-discovery-v9/drafts-conflict-hotfix.md). Run in the Supabase SQL
-- Editor before and after applying
-- supabase/migrations/2026-12-13-home-discovery-drafts-conflict-errcode.sql.
--
-- One SELECT. Reads only the catalog (signatures, settings, privileges and the
-- two functions' own source text). Never reads or writes table contents.
--
-- Fingerprint = md5 of the source with CRLF normalised to LF, nothing else.
--   save     before 1d5b278c62778c37c99805cb88871a09  after 80c6f91a26e23eb1320c3ab8bd9d1d61
--   confirm  before 7f5ee3c23be300bf4f238aee8b672003  after 71d769599157a3482bfb3f8a32080835
--
-- Before the fix: every row ok, except the two 'conflicts are non-retryable'
--   rows, whose detail reads 'still 40001 (retried by PostgREST): fix not applied'.
-- After the fix: every row ok.
-- Any detail containing 'unexpected' or 'missing': stop and investigate.
with
spec(fn, signature, result, before_md5, after_md5, raises) as (values
  ('save_home_discovery_draft', 'public.save_home_discovery_draft(uuid,integer,jsonb)',
   'TABLE(revision integer, status text, updated_at timestamp with time zone)',
   '1d5b278c62778c37c99805cb88871a09', '80c6f91a26e23eb1320c3ab8bd9d1d61', 3),
  ('confirm_home_discovery_draft', 'public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)',
   'TABLE(outcome text, revision integer, confirmed_at timestamp with time zone)',
   '7f5ee3c23be300bf4f238aee8b672003', '71d769599157a3482bfb3f8a32080835', 4)),
fn as (
  select s.*, to_regprocedure(s.signature) as oid, p.prosrc, p.prosecdef, p.proconfig, p.proacl, p.proowner,
         md5(replace(p.prosrc, E'\r\n', E'\n')) as norm_md5,
         position(E'\r' in coalesce(p.prosrc, '')) > 0 as has_cr,
         (length(p.prosrc) - length(replace(p.prosrc, '''40001''', ''))) / 7 as n_40001,
         (length(p.prosrc) - length(replace(p.prosrc, 'errcode = ''PT409''', ''))) / 17 as n_pt409,
         (select count(*) from pg_proc q where q.pronamespace = 'public'::regnamespace and q.proname = s.fn) as overloads
    from spec s left join pg_proc p on p.oid = to_regprocedure(s.signature)),
checks(fn, check_name, ok, detail) as (
  select fn, '1 present with its signature, one overload', oid is not null and overloads = 1,
    case when oid is null then 'missing' else signature || ', overloads: ' || overloads end from fn
  union all select fn, '2 returns its original table type', coalesce(pg_get_function_result(oid) = result, false),
    coalesce(pg_get_function_result(oid), 'missing') from fn
  union all select fn, '3 SECURITY DEFINER with only search_path = ''''',
    coalesce(prosecdef and proconfig = array['search_path=""'], false), coalesce(proconfig::text, 'missing') from fn
  union all select fn, '4 EXECUTE for authenticated only (not anon, not PUBLIC)',
    oid is not null and has_function_privilege('authenticated', oid, 'EXECUTE') and not has_function_privilege('anon', oid, 'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(proacl, acldefault('f', proowner))) a where a.grantee = 0),
    coalesce('owner ' || pg_get_userbyid(proowner) || ', acl ' || coalesce(proacl::text, 'default'), 'missing') from fn
  union all select fn, '5 body recognised (2026-12-09 or corrected)',
    coalesce(norm_md5 in (before_md5, after_md5), false),
    coalesce(case when norm_md5 = before_md5 then '2026-12-09 body' when norm_md5 = after_md5 then 'corrected body'
                  else 'unexpected definition: stop and investigate' end
             || ' (normalised md5 ' || norm_md5 || ', raw md5 ' || md5(prosrc) || case when has_cr then ', stored with CRLF' else ', stored with LF' end || ')',
             'missing') from fn
  union all select fn, '6 conflicts are non-retryable (PT409, not 40001)',
    coalesce(norm_md5 = after_md5 and n_40001 = 0 and n_pt409 = raises, false),
    coalesce(case when norm_md5 = before_md5 then 'still 40001 (retried by PostgREST): fix not applied (' || n_40001 || ' raises)'
                  when norm_md5 = after_md5 and n_40001 = 0 and n_pt409 = raises then 'PT409 (HTTP 409), ' || n_pt409 || ' raises'
                  else 'unexpected definition: stop and investigate' end, 'missing') from fn
)
select fn, check_name, ok, detail from checks
union all
select 'info', 'public functions whose source contains the literal ''40001''', null,
  coalesce((select string_agg(p.oid::regprocedure::text, ', ' order by 1) from pg_proc p
             where p.pronamespace = 'public'::regnamespace and position('''40001''' in p.prosrc) > 0), 'none')
order by 1, 2;
