-- Touring Experience D1 hotfix: non-retryable reflection conflict
-- (docs/touring-experience/d1-guard-hotfix.md).
--
-- Problem. home_tour_reflections_guard() raised FLH_REFLECTION_CONFLICT with
-- SQLSTATE 40001 (serialization_failure). PostgREST treats 40001 as a
-- transient failure and retries the whole transaction without limit, so a
-- client update that does not advance `revision` by exactly one never
-- answers and keeps a database connection busy, even after the client has
-- gone away.
--
-- Change. Exactly one thing: the conflict is raised with SQLSTATE PT409
-- (PostgREST maps PTxyz to HTTP status xyz, so a 409 Conflict) instead of
-- 40001. The message (FLH_REFLECTION_CONFLICT) and detail are unchanged.
-- Everything else in the function is byte-for-byte the D1 definition:
-- SECURITY INVOKER, search_path '', the insert / identity / column boundaries,
-- the revision compare-and-swap, the internal-write revision step, share
-- revocation and the decision-maker rule. CREATE OR REPLACE keeps the
-- function's OID, owner and privileges, so the existing trigger keeps using
-- it; no trigger, table, policy, grant, other function or row is touched.
--
-- Forward-only: it does not edit or replay 2026-12-11-home-tour-reflections.sql.
-- Safe to re-run. Refuses to run (and changes nothing) unless the guard is
-- present with the D1 settings and its conflict uses 40001 or already PT409.
-- Rollback: docs/touring-experience/d1-guard-hotfix.md ("Rollback").

begin;

do $preflight$
declare
  v_fn regprocedure := to_regprocedure('public.home_tour_reflections_guard()');
  v_src text;
  v_secdef boolean;
  v_config text[];
begin
  if v_fn is null then
    raise exception 'hotfix preflight: public.home_tour_reflections_guard() is missing (apply the D1 migration first)';
  end if;
  select p.prosrc, p.prosecdef, p.proconfig into v_src, v_secdef, v_config from pg_proc p where p.oid = v_fn;
  if v_secdef or not coalesce(v_config @> array['search_path=""'], false) then
    raise exception 'hotfix preflight: the guard is not SECURITY INVOKER with an empty search_path; refusing to replace it';
  end if;
  if position('FLH_REFLECTION_CONFLICT'' using errcode = ''40001''' in v_src) = 0
     and position('FLH_REFLECTION_CONFLICT'' using errcode = ''PT409''' in v_src) = 0 then
    raise exception 'hotfix preflight: the guard does not raise FLH_REFLECTION_CONFLICT as D1 defined it; refusing to replace it';
  end if;
  if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.home_tour_reflections'::regclass
                   and t.tgname = 'home_tour_reflections_guard' and t.tgfoid = v_fn and not t.tgisinternal) then
    raise exception 'hotfix preflight: trigger home_tour_reflections_guard does not use this function';
  end if;
end
$preflight$;

create or replace function public.home_tour_reflections_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_client boolean := current_user in ('anon', 'authenticated', 'service_role');
  v_search uuid;
  v_staged boolean;
begin
  if tg_op = 'INSERT' then
    if v_client then
      raise exception 'tour reflections are written only by their functions' using errcode = '42501';
    end if;
    select h.search_id, h.suggestion_staged into v_search, v_staged
      from public.homes h where h.id = new.home_id;
    if v_search is null or v_staged then
      raise exception 'Home is not an eligible contender' using errcode = '42501';
    end if;
    new.search_id := v_search;
    new.revision := 1;
  else
    if new.id is distinct from old.id or new.search_id is distinct from old.search_id
       or new.home_id is distinct from old.home_id or new.user_id is distinct from old.user_id
       or new.created_at is distinct from old.created_at then
      raise exception 'tour reflection identity is immutable' using errcode = '42501';
    end if;

    if v_client then
      -- Database-enforced compare-and-swap for direct (sharing) updates. Under
      -- READ COMMITTED a concurrent update re-reads the row after the first
      -- commits, so OLD here is always the latest committed version.
      -- PT409, not 40001: PostgREST retries 40001 without limit (HTTP 409 here).
      if new.revision is distinct from old.revision + 1 then
        raise exception 'FLH_REFLECTION_CONFLICT' using errcode = 'PT409',
          detail = format('expected revision %s, row is at %s', coalesce(new.revision - 1, -1), old.revision);
      end if;
      -- Column grants already forbid these; keep the boundary explicit.
      if new.tour_started_at is distinct from old.tour_started_at or new.feeling is distinct from old.feeling
         or new.notes is distinct from old.notes or new.reflected_at is distinct from old.reflected_at
         or new.reflection_updated_at is distinct from old.reflection_updated_at
         or new.applied_ops is distinct from old.applied_ops then
        raise exception 'tour reflections are written only by their functions' using errcode = '42501';
      end if;
    else
      -- Internal write (the touring functions, the departed-share cleanup, or
      -- the ON DELETE SET NULL action on shared_with_user_id): always one step.
      new.revision := old.revision + 1;
      if new.shared_with_user_id is null and old.shared_with_user_id is not null then
        new.share_feeling := false;
        new.share_notes := false;
      end if;
    end if;
  end if;

  -- Revoking both items revokes the share.
  if not new.share_feeling and not new.share_notes then
    new.shared_with_user_id := null;
  end if;

  -- A share names the other current decision-maker, never the author, never a Realtor.
  if new.shared_with_user_id is not null
     and (tg_op = 'INSERT' or new.shared_with_user_id is distinct from old.shared_with_user_id
          or (new.share_feeling and not old.share_feeling) or (new.share_notes and not old.share_notes)) then
    if new.shared_with_user_id = new.user_id
       or not public.is_search_decision_maker(new.search_id, new.shared_with_user_id) then
      raise exception 'reflections can be shared only with the other current decision-maker' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;
-- Unchanged from D1 (CREATE OR REPLACE keeps privileges); restated so a re-run
-- can never leave the trigger function callable.
revoke all on function public.home_tour_reflections_guard() from public, anon, authenticated, service_role;

do $verify$
declare
  v_fn regprocedure := to_regprocedure('public.home_tour_reflections_guard()');
  v_src text;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_fn;
  if position('''40001''' in v_src) > 0 or position('FLH_REFLECTION_CONFLICT'' using errcode = ''PT409''' in v_src) = 0 then
    raise exception 'hotfix verify: the guard conflict is not PT409';
  end if;
end
$verify$;

commit;
