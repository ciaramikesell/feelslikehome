-- The Touring Experience: participant tour reflections
-- (docs/touring-experience/technical-spec-d0.md §2, §3, §6, §10, §10.1;
--  docs/touring-experience/d1-implementation.md).
--
-- The one planned touring migration. It is written in D1 and holds everything
-- D1 and D2 need, so Production takes a single touring migration, applied
-- manually only after explicit founder approval.
--
-- Purely additive. One new table, two trigger functions and three callable
-- functions. No existing table, column, policy, grant, function or row is
-- changed, nothing is backfilled, no Favorite is touched, no tour history is
-- invented and no historical note is migrated. Safe to apply before or after
-- the application deploy: with FLH_TOURING_EXPERIENCE off nothing in the app
-- calls these functions or reads the table.
--
--   home_tour_reflections   One row per (property, participant): the
--                           explicit tour start, the private reflection
--                           (feeling, notes) and item-level sharing with the
--                           one other current decision-maker.
--
-- Privacy (D-2, D-8). A row is readable ONLY by its author, and only while
-- they are a decision-maker (owner or co-buyer) of the search. There is no
-- Realtor branch anywhere. The other decision-maker reads only the items the
-- author explicitly shared with them, through resolve_shared_tour_reflections
-- (a narrow projection, never the raw row). Nothing here writes
-- home_member_state.reaction / ratings or homes.notes, which Realtors read.
--
-- Write surface. Clients get SELECT (every column but the ledger) and a column-level
--   update (share_feeling, share_notes, shared_with_user_id, revision)
-- and nothing else: no INSERT, no DELETE, no update of identity, feeling,
-- notes, tour or reflection timestamps, or the operation ledger. The tour
-- start, the reflection and its Favorite / Toured consequences are written only
-- by start_home_tour and complete_home_reflection.
--
-- Concurrency (§10.1). Every update must set revision = old.revision + 1; the
-- guard trigger enforces it for client writes and raises
-- FLH_REFLECTION_CONFLICT (40001) otherwise, so two sharing updates read at
-- the same revision cannot both apply. Internal writes (the two functions,
-- the cleanup trigger, the ON DELETE SET NULL foreign-key action) have the
-- revision advanced by the guard itself. The functions keep a bounded ledger
-- (applied_ops, at most 16 {op, rev} entries): a retried operation that
-- already applied returns 'already_applied' and writes nothing, even after
-- later writes; any other stale call returns 'conflict' and writes nothing.
--
-- Rollback (before D2 ships anything that depends on it): drop the trigger on
-- search_members, the three functions, the table (which drops its own
-- triggers) and the two trigger functions — see the D1 doc. No other object
-- depends on them; home_member_state keeps whatever Toured / Favorite values
-- reflections set, exactly as if the buyer had set them.
begin;

-- ------------------------------------------------------------------ table ----
create table if not exists public.home_tour_reflections (
  id uuid primary key default gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  home_id uuid not null references public.homes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  tour_started_at timestamptz,
  feeling text,
  notes text not null default '',
  reflected_at timestamptz,
  reflection_updated_at timestamptz,
  shared_with_user_id uuid references auth.users(id) on delete set null,
  share_feeling boolean not null default false,
  share_notes boolean not null default false,
  revision integer not null default 1,
  applied_ops jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint home_tour_reflections_one_per_participant unique (home_id, user_id),
  constraint home_tour_reflections_feeling check (feeling is null or feeling in ('home', 'unsure', 'not_home')),
  constraint home_tour_reflections_notes_length check (char_length(notes) <= 4000),
  constraint home_tour_reflections_reflected check (feeling is not null or reflected_at is null),
  constraint home_tour_reflections_reflected_feeling check (feeling is null or reflected_at is not null),
  constraint home_tour_reflections_share_target check ((share_feeling or share_notes) = (shared_with_user_id is not null)),
  constraint home_tour_reflections_share_not_self check (shared_with_user_id is null or shared_with_user_id <> user_id),
  constraint home_tour_reflections_revision check (revision >= 1),
  constraint home_tour_reflections_applied_ops check (jsonb_typeof(applied_ops) = 'array' and jsonb_array_length(applied_ops) <= 16)
);

create index if not exists home_tour_reflections_search_user_idx
  on public.home_tour_reflections(search_id, user_id);
create index if not exists home_tour_reflections_shared_idx
  on public.home_tour_reflections(search_id, shared_with_user_id) where shared_with_user_id is not null;
create index if not exists home_tour_reflections_user_idx
  on public.home_tour_reflections(user_id);
create index if not exists home_tour_reflections_shared_user_idx
  on public.home_tour_reflections(shared_with_user_id) where shared_with_user_id is not null;

comment on table public.home_tour_reflections is
  'Touring Experience: one private record per participant per property (tour start, reflection, item-level sharing). Never readable by Realtors.';
comment on column public.home_tour_reflections.applied_ops is
  'Bounded idempotency ledger (<= 16 {op, rev}) of the most recent function writes. Never granted to clients.';

alter table public.home_tour_reflections enable row level security;

drop policy if exists "htr_own_select" on public.home_tour_reflections;
create policy "htr_own_select" on public.home_tour_reflections
  for select using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

drop policy if exists "htr_own_update" on public.home_tour_reflections;
create policy "htr_own_update" on public.home_tour_reflections
  for update using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()))
  with check (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

-- Supabase's default privileges grant ALL on new public tables to anon,
-- authenticated and service_role; take every one of them back first.
revoke all on public.home_tour_reflections from public, anon, authenticated, service_role;
-- Every column except the internal ledger (select lists name their columns).
grant select (id, search_id, home_id, user_id, tour_started_at, feeling, notes, reflected_at, reflection_updated_at,
              shared_with_user_id, share_feeling, share_notes, revision, created_at, updated_at)
  on public.home_tour_reflections to authenticated;
grant update (share_feeling, share_notes, shared_with_user_id, revision) on public.home_tour_reflections to authenticated;

-- ------------------------------------------------------- guard trigger ----
-- Before insert or update. Not callable (revoked from every client role).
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
      if new.revision is distinct from old.revision + 1 then
        raise exception 'FLH_REFLECTION_CONFLICT' using errcode = '40001',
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
revoke all on function public.home_tour_reflections_guard() from public, anon, authenticated, service_role;

drop trigger if exists home_tour_reflections_guard on public.home_tour_reflections;
create trigger home_tour_reflections_guard
  before insert or update on public.home_tour_reflections
  for each row execute function public.home_tour_reflections_guard();

drop trigger if exists home_tour_reflections_set_updated_at on public.home_tour_reflections;
create trigger home_tour_reflections_set_updated_at
  before update on public.home_tour_reflections
  for each row execute function public.set_updated_at();

-- ---------------------------------------------- departed-share cleanup ----
-- After a co-buyer leaves or is removed (or, defensively, stops being a
-- co-buyer of that search): clears every share in that search that targets
-- them, and every share they authored there, so nothing transfers to a
-- replacement and a returning co-buyer starts with nothing shared. Coexists
-- with search_members_withdraw_realtor_suggestions (independent rows, both
-- AFTER triggers, neither reads the other's table).
create or replace function public.revoke_departed_reflection_shares()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'co_buyer'
     and (tg_op = 'DELETE' or new.role is distinct from 'co_buyer'
          or new.search_id is distinct from old.search_id or new.user_id is distinct from old.user_id) then
    update public.home_tour_reflections r
      set share_feeling = false, share_notes = false, shared_with_user_id = null
      where r.search_id = old.search_id
        and r.shared_with_user_id is not null
        and (r.shared_with_user_id = old.user_id or r.user_id = old.user_id);
  end if;
  return null;
end;
$$;
revoke all on function public.revoke_departed_reflection_shares() from public, anon, authenticated, service_role;

drop trigger if exists search_members_revoke_reflection_shares on public.search_members;
create trigger search_members_revoke_reflection_shares
  after update or delete on public.search_members
  for each row execute function public.revoke_departed_reflection_shares();

-- ------------------------------------------------------ start_home_tour ----
-- p_active true = "I'm starting my tour" (tour_started_at = now(); repeating
-- it simply restarts the clock). false = "Cancel tour" (tour_started_at =
-- null). Never touches Toured, Favorite, Match or anything in
-- home_member_state, and never deletes a reflection.
-- p_expected_revision is the revision the caller last read (0 = no row).
-- Returns ('applied' | 'already_applied' | 'conflict', the row without its ledger).
create or replace function public.start_home_tour(
  p_home_id uuid,
  p_expected_revision integer,
  p_op_id uuid,
  p_active boolean
)
returns table (result text, reflection jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_search uuid;
  v_staged boolean;
  v_status text;
  v_exists boolean;
  v_row public.home_tour_reflections%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select h.search_id, h.suggestion_staged into v_search, v_staged from public.homes h where h.id = p_home_id;
  if v_search is null or v_staged or not public.is_search_decision_maker(v_search, v_uid) then
    raise exception 'not allowed to tour this home' using errcode = '42501';
  end if;
  if p_op_id is null or p_expected_revision is null or p_expected_revision < 0 or p_active is null then
    raise exception 'op id, expected revision and action are required' using errcode = '22023';
  end if;

  select * into v_row from public.home_tour_reflections r
    where r.home_id = p_home_id and r.user_id = v_uid for update;
  v_exists := found;

  if v_exists and v_row.applied_ops @> jsonb_build_array(jsonb_build_object('op', p_op_id)) then
    return query select 'already_applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
    return;
  end if;

  if p_active then
    select s.status into v_status from public.home_member_state s where s.home_id = p_home_id and s.user_id = v_uid;
    if v_status in ('Archived', 'Passed') then
      raise exception 'FLH_TOUR_HOME_ARCHIVED' using errcode = '55000';
    end if;
  end if;

  if not v_exists then
    if p_expected_revision <> 0 then
      return query select 'conflict'::text, null::jsonb;
      return;
    end if;
    insert into public.home_tour_reflections (search_id, home_id, user_id, tour_started_at, applied_ops)
      values (v_search, p_home_id, v_uid, case when p_active then now() end,
              jsonb_build_array(jsonb_build_object('op', p_op_id, 'rev', 1)))
      on conflict (home_id, user_id) do nothing
      returning * into v_row;
    if found then
      return query select 'applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
      return;
    end if;
    -- Another request created the row first (it may be this same operation,
    -- sent twice): decide against the committed row.
    select * into v_row from public.home_tour_reflections r
      where r.home_id = p_home_id and r.user_id = v_uid for update;
    if v_row.applied_ops @> jsonb_build_array(jsonb_build_object('op', p_op_id)) then
      return query select 'already_applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
    else
      return query select 'conflict'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
    end if;
    return;
  end if;

  if v_row.revision <> p_expected_revision then
    return query select 'conflict'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
    return;
  end if;

  update public.home_tour_reflections r
    set tour_started_at = case when p_active then now() end,
        applied_ops = (
          select coalesce(jsonb_agg(e.entry order by e.ord), '[]'::jsonb) from (
            select x.entry, x.ord from jsonb_array_elements(
              r.applied_ops || jsonb_build_array(jsonb_build_object('op', p_op_id, 'rev', r.revision + 1))
            ) with ordinality as x(entry, ord)
            order by x.ord desc limit 16
          ) e)
    where r.id = v_row.id
    returning * into v_row;
  return query select 'applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end);
end;
$$;
revoke all on function public.start_home_tour(uuid, integer, uuid, boolean) from public, anon, service_role;
grant execute on function public.start_home_tour(uuid, integer, uuid, boolean) to authenticated;

-- --------------------------------------------- complete_home_reflection ----
-- The §3.2 atomic boundary (consumed by D2; implemented and tested in D1).
-- One transaction: lock the caller's home_member_state row (creating it as
-- 'Saved' if absent), lock the reflection row, apply §10.1, write the
-- reflection and its Toured / Favorite consequences. Any error rolls back
-- both tables. Never archives, never touches another participant's rows,
-- never writes reaction / ratings / homes.notes.
--
-- Favorite (prev = stored feeling before this save, null if none):
--   none -> home, unsure/not_home -> home       is_favorite = true
--   home -> unsure / not_home                   is_favorite = false
--   none -> unsure / not_home                   is_favorite = false (a legacy
--                                               Favorite lasts only until the
--                                               first reflection)
--   unsure <-> not_home, same -> same           unchanged
-- Toured: toured_at = coalesce(toured_at, now()) — the real completion time,
-- never back-dated and never overwritten.
create or replace function public.complete_home_reflection(
  p_home_id uuid,
  p_expected_revision integer,
  p_op_id uuid,
  p_feeling text,
  p_notes text
)
returns table (result text, reflection jsonb, lifecycle jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_search uuid;
  v_staged boolean;
  v_notes text := coalesce(p_notes, '');
  v_hms public.home_member_state%rowtype;
  v_row public.home_tour_reflections%rowtype;
  v_exists boolean;
  v_prev text;
  v_was_favorite boolean;
  v_favorite boolean;
  v_now timestamptz := now();
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select h.search_id, h.suggestion_staged into v_search, v_staged from public.homes h where h.id = p_home_id;
  if v_search is null or v_staged or not public.is_search_decision_maker(v_search, v_uid) then
    raise exception 'not allowed to reflect on this home' using errcode = '42501';
  end if;
  if p_op_id is null or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'op id and expected revision are required' using errcode = '22023';
  end if;
  if p_feeling is null or p_feeling not in ('home', 'unsure', 'not_home') then
    raise exception 'feeling must be home, unsure or not_home' using errcode = '22023';
  end if;
  if char_length(v_notes) > 4000 then
    raise exception 'notes are limited to 4000 characters' using errcode = '22001';
  end if;

  -- 1. The caller's lifecycle row, created as Saved if absent (as the app's
  --    own personal save would), then locked.
  insert into public.home_member_state (home_id, user_id, status)
    values (p_home_id, v_uid, 'Saved')
    on conflict (home_id, user_id) do nothing;
  select * into v_hms from public.home_member_state s
    where s.home_id = p_home_id and s.user_id = v_uid for update;

  -- 2. The reflection row, locked.
  select * into v_row from public.home_tour_reflections r
    where r.home_id = p_home_id and r.user_id = v_uid for update;
  v_exists := found;

  -- 3. §10.1.
  if v_exists and v_row.applied_ops @> jsonb_build_array(jsonb_build_object('op', p_op_id)) then
    return query select 'already_applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end),
      jsonb_build_object('is_favorite', v_hms.is_favorite, 'toured_at', v_hms.toured_at, 'status', v_hms.status);
    return;
  end if;
  if (not v_exists and p_expected_revision <> 0) or (v_exists and v_row.revision <> p_expected_revision) then
    return query select 'conflict'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end),
      jsonb_build_object('is_favorite', v_hms.is_favorite, 'toured_at', v_hms.toured_at, 'status', v_hms.status);
    return;
  end if;

  v_prev := v_row.feeling;  -- null when there is no row or no reflection yet
  v_was_favorite := v_hms.is_favorite;
  v_favorite := case
    when p_feeling = 'home' and v_prev is distinct from 'home' then true
    when p_feeling <> 'home' and (v_prev is null or v_prev = 'home') then false
    else v_hms.is_favorite
  end;

  -- 4. The reflection.
  if not v_exists then
    insert into public.home_tour_reflections (search_id, home_id, user_id, feeling, notes, reflected_at, reflection_updated_at, applied_ops)
      values (v_search, p_home_id, v_uid, p_feeling, v_notes, v_now, v_now,
              jsonb_build_array(jsonb_build_object('op', p_op_id, 'rev', 1)))
      on conflict (home_id, user_id) do nothing
      returning * into v_row;
    if not found then
      -- A concurrent first write won; nothing has been written here yet.
      select * into v_row from public.home_tour_reflections r
        where r.home_id = p_home_id and r.user_id = v_uid for update;
      return query select
        case when v_row.applied_ops @> jsonb_build_array(jsonb_build_object('op', p_op_id)) then 'already_applied' else 'conflict' end::text,
        (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end),
        jsonb_build_object('is_favorite', v_hms.is_favorite, 'toured_at', v_hms.toured_at, 'status', v_hms.status);
      return;
    end if;
  else
    update public.home_tour_reflections r
      set feeling = p_feeling,
          notes = v_notes,
          reflected_at = coalesce(r.reflected_at, v_now),
          reflection_updated_at = v_now,
          applied_ops = (
            select coalesce(jsonb_agg(e.entry order by e.ord), '[]'::jsonb) from (
              select x.entry, x.ord from jsonb_array_elements(
                r.applied_ops || jsonb_build_array(jsonb_build_object('op', p_op_id, 'rev', r.revision + 1))
              ) with ordinality as x(entry, ord)
              order by x.ord desc limit 16
            ) e)
      where r.id = v_row.id
      returning * into v_row;
  end if;

  -- 5. Lifecycle consequences, same transaction.
  update public.home_member_state s
    set toured_at = coalesce(s.toured_at, v_now),
        is_favorite = v_favorite
    where s.id = v_hms.id
    returning * into v_hms;

  return query select 'applied'::text, (case when v_row.id is null then null else to_jsonb(v_row) - 'applied_ops' end),
    jsonb_build_object('is_favorite', v_hms.is_favorite, 'toured_at', v_hms.toured_at, 'status', v_hms.status,
                       'previous_feeling', v_prev, 'favorite_removed', v_was_favorite and not v_hms.is_favorite,
                       'favorite_added', not v_was_favorite and v_hms.is_favorite);
end;
$$;
revoke all on function public.complete_home_reflection(uuid, integer, uuid, text, text) from public, anon, service_role;
grant execute on function public.complete_home_reflection(uuid, integer, uuid, text, text) to authenticated;

-- ------------------------------------- resolve_shared_tour_reflections ----
-- §6.2: per home, the items the other current decision-maker explicitly
-- shared with the caller. Realtors, removed participants and outsiders get
-- 42501. Live: a revocation takes effect on the next call.
create or replace function public.resolve_shared_tour_reflections(p_search_id uuid, p_home_ids uuid[])
returns table (home_id uuid, author_user_id uuid, display_name text, reflected_at timestamptz, feeling text, notes text)
language plpgsql security definer stable set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_home_ids uuid[] := coalesce(p_home_ids, '{}'::uuid[]);
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_search_id is null or not public.is_search_decision_maker(p_search_id, v_uid) then
    raise exception 'Search access denied' using errcode = '42501';
  end if;
  if cardinality(v_home_ids) > 200 then
    raise exception 'Home batch exceeds 200 items' using errcode = '22023';
  end if;
  if array_position(v_home_ids, null) is not null then
    raise exception 'Home ids must not be null' using errcode = '22023';
  end if;

  return query
    select r.home_id, r.user_id, public.resolve_display_name(r.user_id, 'Co-Buyer'), r.reflected_at,
           case when r.share_feeling then r.feeling end,
           case when r.share_notes then r.notes end
    from public.home_tour_reflections r
    where r.search_id = p_search_id
      and r.home_id = any(v_home_ids)
      and r.shared_with_user_id = v_uid
      and r.user_id <> v_uid
      and r.reflected_at is not null
      and (r.share_feeling or r.share_notes)
      and public.is_search_decision_maker(p_search_id, r.user_id);
end;
$$;
revoke all on function public.resolve_shared_tour_reflections(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.resolve_shared_tour_reflections(uuid, uuid[]) to authenticated;

commit;
