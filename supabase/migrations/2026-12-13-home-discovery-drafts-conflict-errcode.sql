-- Home Discovery V9 drafts: non-retryable conflict SQLSTATE
-- (docs/home-discovery-v9/drafts-conflict-hotfix.md).
--
-- Problem. save_home_discovery_draft and confirm_home_discovery_draft raise
-- their application-level conflicts (home_discovery_draft_conflict,
-- home_discovery_priorities_changed) with SQLSTATE 40001
-- (serialization_failure). PostgREST treats 40001 as transient and retries
-- the whole request without limit, so a deterministic conflict (for example a
-- stale expected revision) never answers and keeps a pooled connection busy.
-- Both functions are callable by every signed-in user, whatever the Home
-- Discovery V9 application flag says.
--
-- Change. Exactly seven raises change, from errcode '40001' to 'PT409'
-- (PostgREST maps PTxyz to HTTP xyz: an immediate 409 Conflict):
--   save_home_discovery_draft      3 x home_discovery_draft_conflict
--   confirm_home_discovery_draft   2 x home_discovery_draft_conflict
--                                  2 x home_discovery_priorities_changed
-- Messages, signatures, return types, defaults, SECURITY DEFINER,
-- search_path = '', authorization, revision checks, atomic confirmation,
-- replay and private-context handling are byte-for-byte the 2026-12-09
-- bodies otherwise. CREATE OR REPLACE keeps each function's OID, owner and
-- privileges; no grant is re-stated, and no table, policy, grant, other
-- function or row is touched. A genuine serialization failure raised by
-- Postgres itself is unaffected (none is raised by these bodies).
--
-- Fingerprints are md5 of the function source with CRLF normalised to LF
-- (and nothing else normalised):
--                       2026-12-09 (before)                corrected (after)
--   save               1d5b278c62778c37c99805cb88871a09   80c6f91a26e23eb1320c3ab8bd9d1d61
--   confirm            7f5ee3c23be300bf4f238aee8b672003   71d769599157a3482bfb3f8a32080835
--
-- Safety. One transaction. The preflight refuses (and nothing changes) unless
-- each function is present with exactly its expected signature, result,
-- SECURITY DEFINER, search_path = '', plpgsql, one overload, EXECUTE for
-- authenticated and not for anon or PUBLIC, and a body whose normalised
-- fingerprint is the 2026-12-09 or the corrected one. Re-running on the
-- corrected state is a no-op. The verify block rolls everything back unless
-- both functions end corrected with the same OID, owner, ACL and settings.
--
-- Forward-only: 2026-12-09-home-discovery-drafts.sql is not edited or replayed.

begin;

create temporary table hd_conflict_fix_before on commit drop as
  select p.oid, p.proname::text, p.proowner, p.proacl::text as acl, p.prosecdef, p.proconfig, p.provolatile,
         pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft');

do $preflight$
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
begin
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
end
$preflight$;

-- ------------------------------------------------------------------ save ----
-- As 2026-12-09, with PT409 (HTTP 409, not retried) for the conflict.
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
$$;

-- --------------------------------------------------------------- confirm ----
-- As 2026-12-09, with PT409 (HTTP 409, not retried) for both conflicts.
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
$$;

do $verify$
declare
  v_after constant jsonb := jsonb_build_object(
    'save_home_discovery_draft', jsonb_build_array('80c6f91a26e23eb1320c3ab8bd9d1d61', 3),
    'confirm_home_discovery_draft', jsonb_build_array('71d769599157a3482bfb3f8a32080835', 4));
  v_name text;
  v_spec jsonb;
  v_ok boolean;
begin
  for v_name, v_spec in select key, value from jsonb_each(v_after) loop
    select md5(replace(p.prosrc, E'\r\n', E'\n')) = v_spec ->> 0
           and position('''40001''' in p.prosrc) = 0
           and (length(p.prosrc) - length(replace(p.prosrc, 'errcode = ''PT409''', ''))) / length('errcode = ''PT409''') = (v_spec ->> 1)::int
           and p.oid = b.oid and p.proowner = b.proowner and p.proacl::text is not distinct from b.acl
           and p.prosecdef = b.prosecdef and p.proconfig is not distinct from b.proconfig and p.provolatile = b.provolatile
           and pg_get_function_arguments(p.oid) = b.args and pg_get_function_result(p.oid) = b.result
      into v_ok
      from pg_proc p join hd_conflict_fix_before b on b.oid = p.oid
     where p.pronamespace = 'public'::regnamespace and p.proname = v_name;
    if not coalesce(v_ok, false) then
      raise exception 'drafts conflict fix verify: public.% is not the corrected definition with unchanged identity and privileges; rolled back', v_name;
    end if;
  end loop;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft')) <> 2 then
    raise exception 'drafts conflict fix verify: unexpected overloads; rolled back';
  end if;
end
$verify$;

commit;
