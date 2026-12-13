-- Home Discovery V9 drafts: non-retryable conflict SQLSTATE — single-statement
-- (atomic) form. Supersedes 2026-12-13-home-discovery-drafts-conflict-errcode.sql
-- for any future execution (docs/home-discovery-v9/drafts-conflict-hotfix.md).
--
-- NOT REQUIRED for the current Production database: the corrected bodies
-- there were confirmed by read-only catalog checks after the 2026-12-13
-- execution (see the doc, "Production execution incident"). Do not re-run
-- 2026-12-13-home-discovery-drafts-conflict-errcode.sql anywhere: it keeps
-- its snapshot in an ON COMMIT DROP temporary table read by a separate verify
-- statement, so a client that does not hold the script in one transaction
-- commits both replacements and then fails verification
-- (42P01 relation "hd_conflict_fix_before" does not exist).
--
-- Change (identical to 2026-12-13). In save_home_discovery_draft (3) and
-- confirm_home_discovery_draft (4), the seven application-level conflict
-- raises use SQLSTATE PT409 (PostgREST: HTTP 409, never retried) instead of
-- 40001 (retried by PostgREST without limit):
--   save     home_discovery_draft_conflict      no draft but expected revision <> 0
--            home_discovery_draft_conflict      concurrent first save (unique_violation)
--            home_discovery_draft_conflict      expected revision <> stored revision
--   confirm  home_discovery_draft_conflict      draft already confirmed by another confirmation
--            home_discovery_draft_conflict      draft revision <> reviewed revision
--            home_discovery_priorities_changed  confirmed document changed since the merge
--            home_discovery_priorities_changed  first confirmed row saved concurrently
-- Everything else in both bodies is the 2026-12-09 text, byte for byte.
--
-- Fingerprint = md5(replace(prosrc, E'\r\n', E'\n')): CRLF normalised to LF,
-- nothing else (no whitespace, comment or case normalisation).
--              2026-12-09 (before)                corrected (after)
--   save       1d5b278c62778c37c99805cb88871a09   80c6f91a26e23eb1320c3ab8bd9d1d61
--   confirm    7f5ee3c23be300bf4f238aee8b672003   71d769599157a3482bfb3f8a32080835
--
-- Atomicity. The whole migration is ONE statement (a DO block): preflight,
-- identity snapshot (held in a variable), both replacements (EXECUTE) and
-- verification commit together or not at all, however the client sends it
-- (one session or several, with or without an effective BEGIN, statement by
-- statement or as one message). begin / commit are kept but not relied on.
--
-- Preflight (refuses; nothing changes), for each function: present with its
-- exact signature; the only overload of its name; plpgsql; SECURITY DEFINER
-- with proconfig exactly {search_path=""}; its original result type;
-- authenticated has EXECUTE, while anon and PUBLIC do not (any other grants,
-- such as service_role's EXECUTE, are neither required nor changed); and a
-- normalised fingerprint equal to the before or the after value. A state with
-- one function before and the other after is completed (founder-approved).
--
-- Verify (any failure aborts the statement, so neither replacement remains):
-- each normalised fingerprint is the after value, no '40001' remains, exactly
-- 3 / 4 errcode = 'PT409'; and OID, owner, full ACL (service_role included),
-- SECURITY DEFINER, settings, volatility, arguments and result equal the
-- snapshot taken in the same statement. No grant is issued or revoked; no
-- table, policy, trigger, other function or row is touched.
--
-- Forward-only: neither 2026-12-09 nor 2026-12-13 is edited or replayed.
-- Re-running this file on a corrected database replaces each body with
-- itself (same fingerprint, OID, owner and ACL); the stored body keeps the
-- line endings it was sent with.

begin;

do $migration$
declare
  v_expected constant jsonb := jsonb_build_object(
    'save_home_discovery_draft', jsonb_build_object(
      'signature', 'public.save_home_discovery_draft(uuid,integer,jsonb)',
      'result', 'TABLE(revision integer, status text, updated_at timestamp with time zone)',
      'before', '1d5b278c62778c37c99805cb88871a09', 'after', '80c6f91a26e23eb1320c3ab8bd9d1d61'),
    'confirm_home_discovery_draft', jsonb_build_object(
      'signature', 'public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)',
      'result', 'TABLE(outcome text, revision integer, confirmed_at timestamp with time zone)',
      'before', '7f5ee3c23be300bf4f238aee8b672003', 'after', '71d769599157a3482bfb3f8a32080835'));
  v_name text;
  v_spec jsonb;
  v_fn regprocedure;
  v_p pg_proc%rowtype;
  v_md5 text;
  v_after constant jsonb := jsonb_build_object(
    'save_home_discovery_draft', jsonb_build_array('80c6f91a26e23eb1320c3ab8bd9d1d61', 3),
    'confirm_home_discovery_draft', jsonb_build_array('71d769599157a3482bfb3f8a32080835', 4));
  v_identity jsonb;
  v_ok boolean;
begin
  -- 1. Preflight (refuses; nothing has changed yet).
  for v_name, v_spec in select key, value from jsonb_each(v_expected) loop
    v_fn := to_regprocedure(v_spec ->> 'signature');
    if v_fn is null then
      raise exception 'drafts conflict fix preflight: % is missing', v_spec ->> 'signature';
    end if;
    if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_name) <> 1 then
      raise exception 'drafts conflict fix preflight: public.% has more than one overload', v_name;
    end if;
    select * into v_p from pg_proc p where p.oid = v_fn;
    if v_p.prokind <> 'f' or v_p.prolang <> (select l.oid from pg_language l where l.lanname = 'plpgsql') then
      raise exception 'drafts conflict fix preflight: % is not a plpgsql function', v_fn;
    end if;
    if not v_p.prosecdef or v_p.proconfig is distinct from array['search_path=""'] then
      raise exception 'drafts conflict fix preflight: % is not SECURITY DEFINER with only search_path = ''''', v_fn;
    end if;
    if pg_get_function_result(v_fn) is distinct from v_spec ->> 'result' then
      raise exception 'drafts conflict fix preflight: % returns %, expected %', v_fn, pg_get_function_result(v_fn), v_spec ->> 'result';
    end if;
    if not has_function_privilege('authenticated', v_fn, 'EXECUTE')
       or has_function_privilege('anon', v_fn, 'EXECUTE')
       or exists (select 1 from aclexplode(coalesce(v_p.proacl, acldefault('f', v_p.proowner))) a where a.grantee = 0) then
      raise exception 'drafts conflict fix preflight: % privileges are not authenticated-only', v_fn;
    end if;
    -- Only CRLF is normalised (a body pasted from a Windows clipboard is the same code).
    v_md5 := md5(replace(v_p.prosrc, E'\r\n', E'\n'));
    if v_md5 not in (v_spec ->> 'before', v_spec ->> 'after') then
      raise exception 'drafts conflict fix preflight: % has an unrecognised body (normalised md5 %); refusing to replace it', v_fn, v_md5;
    end if;
  end loop;

  -- 2. Identity snapshot: OID, owner, ACL, settings, volatility, arguments,
  --    result. Held in a variable for the life of this one statement.
  v_identity := (select jsonb_object_agg(p.proname, jsonb_build_object(
        'oid', p.oid::bigint, 'owner', p.proowner::bigint, 'acl', p.proacl::text, 'secdef', p.prosecdef,
        'config', p.proconfig::text, 'volatile', p.provolatile,
        'args', pg_get_function_arguments(p.oid), 'result', pg_get_function_result(p.oid)))
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft'));

  -- 3. Replace both functions: the 2026-12-09 bodies, verbatim, with the
  --    seven conflict raises at PT409.
  execute $save_fn$
create or replace function public.save_home_discovery_draft(
  p_search_id uuid,
  p_expected_revision integer,
  p_draft jsonb
)
returns table (revision integer, status text, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_row public.home_discovery_drafts%rowtype;
begin
  if v_uid is null or not public.is_search_decision_maker(p_search_id, v_uid) then
    raise exception 'not allowed to edit Home Discovery for this search' using errcode = '42501';
  end if;
  if p_draft is null or jsonb_typeof(p_draft) <> 'object' then
    raise exception 'draft must be a JSON object' using errcode = '22023';
  end if;

  select * into v_row from public.home_discovery_drafts d
    where d.search_id = p_search_id and d.user_id = v_uid for update;

  if not found then
    if coalesce(p_expected_revision, -1) <> 0 then
      raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
    end if;
    begin
      insert into public.home_discovery_drafts (search_id, user_id, draft)
        values (p_search_id, v_uid, p_draft)
        returning * into v_row;
    exception when unique_violation then
      -- Another request created the draft first.
      raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
    end;
  else
    if v_row.revision <> coalesce(p_expected_revision, -1) then
      raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
    end if;
    update public.home_discovery_drafts d
      set draft = p_draft,
          revision = d.revision + 1,
          status = 'in_progress',
          confirmed_revision = null,
          confirmation_id = null,
          confirmed_at = null
      where d.id = v_row.id
      returning * into v_row;
  end if;

  return query select v_row.revision, v_row.status, v_row.updated_at;
end;
$$
$save_fn$;

  execute $confirm_fn$
create or replace function public.confirm_home_discovery_draft(
  p_search_id uuid,
  p_draft_revision integer,
  p_confirmation_id uuid,
  p_expected_priorities jsonb,
  p_priorities jsonb,
  p_private_context jsonb default null
)
returns table (outcome text, revision integer, confirmed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_draft public.home_discovery_drafts%rowtype;
  v_current jsonb;
  v_has_row boolean;
  v_destinations jsonb;
begin
  if v_uid is null or not public.is_search_decision_maker(p_search_id, v_uid) then
    raise exception 'not allowed to edit Home Discovery for this search' using errcode = '42501';
  end if;
  if p_confirmation_id is null then
    raise exception 'a confirmation id is required' using errcode = '22023';
  end if;
  if p_priorities is null or jsonb_typeof(p_priorities) <> 'object' then
    raise exception 'priorities must be a JSON object' using errcode = '22023';
  end if;
  if p_private_context is not null then
    v_destinations := p_private_context -> 'importantDestinations';
    if jsonb_typeof(p_private_context) <> 'object' or v_destinations is null
       or jsonb_typeof(v_destinations) <> 'array' or jsonb_array_length(v_destinations) > 10
       or exists (select 1 from jsonb_array_elements(v_destinations) e where jsonb_typeof(e) <> 'object') then
      raise exception 'private context must be {"importantDestinations": [up to 10 objects]}' using errcode = '22023';
    end if;
  end if;

  select * into v_draft from public.home_discovery_drafts d
    where d.search_id = p_search_id and d.user_id = v_uid for update;
  if not found then
    raise exception 'no Home Discovery draft to confirm' using errcode = 'P0002';
  end if;

  if v_draft.status = 'confirmed' then
    if v_draft.confirmation_id = p_confirmation_id or v_draft.confirmed_revision = p_draft_revision then
      return query select 'already_confirmed'::text, v_draft.revision, v_draft.confirmed_at;
      return;
    end if;
    raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
  end if;
  if v_draft.revision <> coalesce(p_draft_revision, -1) then
    raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
  end if;

  select smp.priorities, true into v_current, v_has_row
    from public.search_member_priorities smp
    where smp.search_id = p_search_id and smp.user_id = v_uid for update;
  v_has_row := coalesce(v_has_row, false);
  if (v_has_row and (p_expected_priorities is null or v_current is distinct from p_expected_priorities))
     or (not v_has_row and p_expected_priorities is not null) then
    raise exception 'home_discovery_priorities_changed' using errcode = 'PT409';
  end if;

  if v_has_row then
    update public.search_member_priorities smp set priorities = p_priorities
      where smp.search_id = p_search_id and smp.user_id = v_uid;
  else
    begin
      insert into public.search_member_priorities (search_id, user_id, priorities)
        values (p_search_id, v_uid, p_priorities);
    exception when unique_violation then
      -- The participant's first confirmed document was saved concurrently.
      raise exception 'home_discovery_priorities_changed' using errcode = 'PT409';
    end;
  end if;

  if v_destinations is not null then
    insert into public.home_discovery_private_context (search_id, user_id, important_destinations)
      values (p_search_id, v_uid, v_destinations)
      on conflict (search_id, user_id) do update set important_destinations = excluded.important_destinations;
  end if;

  update public.home_discovery_drafts d
    set status = 'confirmed',
        revision = d.revision + 1,
        confirmed_revision = v_draft.revision,
        confirmation_id = p_confirmation_id,
        confirmed_at = now()
    where d.id = v_draft.id
    returning * into v_draft;

  return query select 'confirmed'::text, v_draft.revision, v_draft.confirmed_at;
end;
$$
$confirm_fn$;

  -- 4. Verify; any failure aborts this statement, so neither replacement
  --    survives.
  for v_name, v_spec in select key, value from jsonb_each(v_after) loop
    select md5(replace(p.prosrc, E'\r\n', E'\n')) = v_spec ->> 0
           and position('''40001''' in p.prosrc) = 0
           and (length(p.prosrc) - length(replace(p.prosrc, 'errcode = ''PT409''', ''))) / length('errcode = ''PT409''') = (v_spec ->> 1)::int
      into v_ok
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = v_name;
    if not coalesce(v_ok, false) then
      raise exception 'drafts conflict fix verify: public.% is not the corrected definition; rolled back', v_name;
    end if;
  end loop;
  if (select jsonb_object_agg(p.proname, jsonb_build_object(
        'oid', p.oid::bigint, 'owner', p.proowner::bigint, 'acl', p.proacl::text, 'secdef', p.prosecdef,
        'config', p.proconfig::text, 'volatile', p.provolatile,
        'args', pg_get_function_arguments(p.oid), 'result', pg_get_function_result(p.oid)))
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft')) is distinct from v_identity then
    raise exception 'drafts conflict fix verify: function identity, owner, privileges or settings changed; rolled back';
  end if;
end
$migration$;

commit;
