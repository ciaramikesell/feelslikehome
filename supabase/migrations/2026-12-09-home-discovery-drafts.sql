-- Home Discovery V9.0: private Discovery drafts (docs/home-discovery-v9/drafts-and-collection.md).
--
-- Purely additive. Two new tables and two new functions; no existing table,
-- column, policy, grant, function or row is changed, and nothing is backfilled.
-- Safe to apply before or after the application deploy: nothing in the app
-- calls it while FLH_HOME_DISCOVERY_V9 is off, and nothing reads the table
-- except the dormant src/lib/supabase/homeDiscoveryDrafts.js.
--
--   home_discovery_drafts   One row per (search, participant): that buyer's
--                           in-progress Home Discovery (Home Collection, search
--                           essentials, neighborhood and location answers).
--   home_discovery_private_context
--                           One row per (search, participant): confirmed
--                           personal context that must stay private — the
--                           names and addresses of important destinations.
--                           Never part of the confirmed preferences document,
--                           which co-buyers and Realtors can read.
--
-- Privacy. A draft (and a private context row) is visible ONLY to the
-- participant who owns it, and only while they are a decision-maker (owner or
-- co-buyer) on the search. Unlike search_member_priorities, there is
-- deliberately no Realtor read policy and no co-buyer read path: no SECURITY
-- DEFINER function in the schema reads either table except the two below, and
-- both act on the caller's own row only. Every decision-maker — the owner and
-- each co-buyer alike — has their own draft and their own confirmed
-- preferences; nothing here depends on who owns the search or pays for it.
--
-- Match isolation. Match reads search_member_priorities only. A draft never
-- reaches it until confirm_home_discovery_draft writes the participant's own
-- confirmed document, in the same transaction that closes the draft.
--
-- Writes. Clients cannot insert or update the table directly (privileges are
-- revoked); every write goes through:
--   save_home_discovery_draft      compare-and-swap on `revision`, so two
--                                  devices editing the same draft never
--                                  silently overwrite one another.
--   confirm_home_discovery_draft   one transaction: checks the draft revision
--                                  and the confirmed document the merge was
--                                  computed from, writes the participant's own
--                                  search_member_priorities row, and marks the
--                                  draft confirmed (and, when given, the
--                                  participant's private context). Any
--                                  failure rolls back all of it.
--                                  Repeating a confirmation is a no-op.
-- The merged document itself is computed by the dormant application module
-- (src/lib/homeDiscoveryDraft.js). The function grants nothing new: a
-- decision-maker can already write any document to their own row
-- (smp_decision_maker_insert / smp_decision_maker_update).
--
-- Rollback: drop the two functions and the two tables (see the doc). No other
-- object depends on them, and confirmed preferences live in
-- search_member_priorities exactly as before, so a rollback loses only
-- unconfirmed drafts and confirmed private destinations.
begin;

create table if not exists public.home_discovery_drafts (
  id uuid primary key default gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  spec_version text not null default '9.0',
  status text not null default 'in_progress',
  revision integer not null default 1,
  draft jsonb not null default '{}'::jsonb,
  confirmed_revision integer,
  confirmation_id uuid,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (search_id, user_id),
  constraint home_discovery_drafts_status check (status in ('in_progress', 'confirmed')),
  constraint home_discovery_drafts_revision check (revision >= 1),
  constraint home_discovery_drafts_shape check (jsonb_typeof(draft) = 'object' and pg_column_size(draft) <= 262144),
  constraint home_discovery_drafts_confirmation check (
    (status = 'in_progress' and confirmed_at is null and confirmation_id is null and confirmed_revision is null)
    or (status = 'confirmed' and confirmed_at is not null and confirmation_id is not null and confirmed_revision is not null)
  )
);

create index if not exists home_discovery_drafts_user_id_idx on public.home_discovery_drafts(user_id);

comment on table public.home_discovery_drafts is
  'Home Discovery V9 private drafts: one per (search, participant), visible only to that participant. Never read by Match.';

alter table public.home_discovery_drafts enable row level security;

drop policy if exists "home_discovery_drafts_own_select" on public.home_discovery_drafts;
create policy "home_discovery_drafts_own_select" on public.home_discovery_drafts
  for select using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

drop policy if exists "home_discovery_drafts_own_delete" on public.home_discovery_drafts;
create policy "home_discovery_drafts_own_delete" on public.home_discovery_drafts
  for delete using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

revoke all on public.home_discovery_drafts from anon, authenticated;
grant select, delete on public.home_discovery_drafts to authenticated;

drop trigger if exists home_discovery_drafts_set_updated_at on public.home_discovery_drafts;
create trigger home_discovery_drafts_set_updated_at
  before update on public.home_discovery_drafts
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------- private context ----
create table if not exists public.home_discovery_private_context (
  id uuid primary key default gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  important_destinations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (search_id, user_id),
  constraint home_discovery_private_context_destinations check (
    jsonb_typeof(important_destinations) = 'array'
    and jsonb_array_length(important_destinations) <= 10
    and pg_column_size(important_destinations) <= 32768
  )
);

create index if not exists home_discovery_private_context_user_id_idx on public.home_discovery_private_context(user_id);

comment on table public.home_discovery_private_context is
  'Home Discovery V9 private personal context (important destinations): one per (search, participant), visible only to that participant. Never read by Match.';

alter table public.home_discovery_private_context enable row level security;

drop policy if exists "home_discovery_private_context_own_select" on public.home_discovery_private_context;
create policy "home_discovery_private_context_own_select" on public.home_discovery_private_context
  for select using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

drop policy if exists "home_discovery_private_context_own_delete" on public.home_discovery_private_context;
create policy "home_discovery_private_context_own_delete" on public.home_discovery_private_context
  for delete using (auth.uid() = user_id and public.is_search_decision_maker(search_id, auth.uid()));

revoke all on public.home_discovery_private_context from anon, authenticated;
grant select, delete on public.home_discovery_private_context to authenticated;

drop trigger if exists home_discovery_private_context_set_updated_at on public.home_discovery_private_context;
create trigger home_discovery_private_context_set_updated_at
  before update on public.home_discovery_private_context
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------ save ----
-- p_expected_revision is the revision the caller last read (0 when it read no
-- draft). A mismatch raises 40001 'home_discovery_draft_conflict': the caller
-- reloads, re-applies its change and saves again. Saving onto a confirmed
-- draft starts a new Discovery round on the same row.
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
      raise exception 'home_discovery_draft_conflict' using errcode = '40001';
    end if;
    begin
      insert into public.home_discovery_drafts (search_id, user_id, draft)
        values (p_search_id, v_uid, p_draft)
        returning * into v_row;
    exception when unique_violation then
      -- Another request created the draft first.
      raise exception 'home_discovery_draft_conflict' using errcode = '40001';
    end;
  else
    if v_row.revision <> coalesce(p_expected_revision, -1) then
      raise exception 'home_discovery_draft_conflict' using errcode = '40001';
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
-- p_draft_revision     the draft revision the buyer reviewed.
-- p_confirmation_id    a client-generated idempotency key.
-- p_expected_priorities the caller's confirmed document the merge was computed
--                      from (NULL when the caller had no row yet).
-- p_priorities         the merged document to confirm.
-- p_private_context    NULL to leave the participant's private context as it
--                      is, or { "importantDestinations": [...] } to replace it.
-- Outcomes: 'confirmed', or 'already_confirmed' for a repeat of a confirmation
-- that already succeeded (same key, or same reviewed revision): nothing is
-- written again. Conflicts raise 40001 and change nothing:
--   home_discovery_draft_conflict      the draft changed after it was reviewed
--   home_discovery_priorities_changed  the confirmed document changed after the
--                                      merge was computed (recompute and retry)
-- An earlier, unreleased five-argument draft of this function is removed so
-- the six-argument form is the only one.
drop function if exists public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb);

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
    raise exception 'home_discovery_draft_conflict' using errcode = '40001';
  end if;
  if v_draft.revision <> coalesce(p_draft_revision, -1) then
    raise exception 'home_discovery_draft_conflict' using errcode = '40001';
  end if;

  select smp.priorities, true into v_current, v_has_row
    from public.search_member_priorities smp
    where smp.search_id = p_search_id and smp.user_id = v_uid for update;
  v_has_row := coalesce(v_has_row, false);
  if (v_has_row and (p_expected_priorities is null or v_current is distinct from p_expected_priorities))
     or (not v_has_row and p_expected_priorities is not null) then
    raise exception 'home_discovery_priorities_changed' using errcode = '40001';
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
      raise exception 'home_discovery_priorities_changed' using errcode = '40001';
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

revoke all on function public.save_home_discovery_draft(uuid, integer, jsonb) from public, anon;
revoke all on function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_home_discovery_draft(uuid, integer, jsonb) to authenticated;
grant execute on function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
