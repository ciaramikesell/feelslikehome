-- Home Discovery VNext: private Your Life answers, chosen path and saved Home
-- Personality (docs/home-discovery-vnext/foundations.md).
--
-- Additive. Five columns on home_discovery_private_context and three functions.
-- No existing column, policy, grant, function or row value changes, and nothing
-- is backfilled. The live app (V9) keeps using confirm_home_discovery_draft
-- exactly as it is, and nothing calls the new functions until VNext ships.
--
-- Privacy. The table already lets a person read and delete only their OWN row,
-- and only while they are an owner or co-buyer on the search; clients cannot
-- insert or update it. The new columns inherit all of that. No function returns
-- them, and the only functions that write them act on the caller's own row.
-- Match never reads them.
--
--   lifestyle_answers   chosen Your Life ids. NULL: never answered. []: answered,
--                       nothing chosen.
--   discovery_path      'quick', 'full', or 'explore_first' (co-buyers only).
--   home_personality    the saved result: {key, themes, mentions, ruleVersion}.
--                       It changes only when the person saves a new one, never
--                       because their answers or the rules changed.
--   personality_calculated_at   set by the database when a result is saved.
--   vision_revision     compare-and-swap counter for the four above.
--
-- Functions
--   save_home_vision              changes any of the three; a JSON null clears
--                                 one, an absent key leaves it alone.
--   confirm_home_discovery_vnext  the existing confirmation, plus the same
--                                 changes, in one transaction: priorities,
--                                 places, answers and result save together or
--                                 not at all.
--   apply_home_vision             internal; no API role can call it.
-- A stale revision raises PT409 (HTTP 409) 'home_vision_conflict' and changes
-- nothing. Lifestyle ids are the 20 in src/lib/homeDiscoveryVNextCatalog.js
-- (test/home-vision-db.test.js keeps the two lists equal). Personality and theme
-- names are checked for shape only: the archetypes are not approved yet.
--
-- Requires 2026-12-09-home-discovery-drafts.sql and
-- 2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql.
-- Check: supabase/home-discovery-vision-check.sql, before and after. Re-runnable.
-- Rollback: drop the three functions. Leave the columns in place, unused, so
-- nobody's private answers are destroyed.
begin;
set local lock_timeout = '5s';

alter table public.home_discovery_private_context
  add column if not exists lifestyle_answers jsonb,
  add column if not exists discovery_path text,
  add column if not exists home_personality jsonb,
  add column if not exists personality_calculated_at timestamptz,
  add column if not exists vision_revision integer not null default 0;

alter table public.home_discovery_private_context
  drop constraint if exists home_discovery_private_context_lifestyle,
  drop constraint if exists home_discovery_private_context_path,
  drop constraint if exists home_discovery_private_context_personality,
  drop constraint if exists home_discovery_private_context_vision_revision;
alter table public.home_discovery_private_context
  add constraint home_discovery_private_context_lifestyle check (
    lifestyle_answers is null or (jsonb_typeof(lifestyle_answers) = 'array' and pg_column_size(lifestyle_answers) <= 4096)),
  add constraint home_discovery_private_context_path check (
    discovery_path is null or discovery_path in ('quick', 'full', 'explore_first')),
  add constraint home_discovery_private_context_personality check (
    (home_personality is null) = (personality_calculated_at is null)
    and (home_personality is null or (jsonb_typeof(home_personality) = 'object' and pg_column_size(home_personality) <= 4096))),
  add constraint home_discovery_private_context_vision_revision check (vision_revision >= 0);

comment on table public.home_discovery_private_context is
  'Home Discovery private personal context (important destinations, lifestyle answers, Home Personality): one per (search, participant), visible only to that participant. Never read by Match.';

create or replace function public.apply_home_vision(
  p_search_id uuid,
  p_user_id uuid,
  p_expected_revision integer,
  p_changes jsonb
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.home_discovery_private_context%rowtype;
  v_lifestyle jsonb;
  v_path text;
  v_personality jsonb;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb
     or exists (select 1 from jsonb_object_keys(p_changes) k where k not in ('lifestyle', 'path', 'personality')) then
    raise exception 'changes must hold lifestyle, path or personality' using errcode = '22023';
  end if;

  v_lifestyle := nullif(p_changes -> 'lifestyle', 'null'::jsonb);
  if v_lifestyle is not null then
    if jsonb_typeof(v_lifestyle) <> 'array' then
      raise exception 'lifestyle must be a list of known answers' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_lifestyle) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') <> all (array[
        'working-from-home', 'life-with-pets', 'time-together-at-home', 'enjoying-time-alone',
        'home-improvement', 'crafting-making', 'gardening', 'wildlife-nature',
        'raising-a-family', 'multigenerational-living', 'aging-in-place', 'preparing-for-empty-nest',
        'outdoor-get-togethers', 'weekend-guests', 'holidays-parties', 'peaceful-retreat',
        'connected-community', 'quiet-secluded', 'active-downtown', 'walking-local-businesses']))
       or (select count(*) <> count(distinct e) from jsonb_array_elements(v_lifestyle) e) then
      raise exception 'lifestyle must be a list of known answers' using errcode = '22023';
    end if;
  end if;

  if jsonb_typeof(coalesce(p_changes -> 'path', 'null'::jsonb)) not in ('null', 'string') then
    raise exception 'unknown discovery path' using errcode = '22023';
  end if;
  v_path := p_changes ->> 'path';
  if v_path is not null and v_path not in ('quick', 'full', 'explore_first') then
    raise exception 'unknown discovery path' using errcode = '22023';
  end if;
  if v_path = 'explore_first' and public.is_search_owner(p_search_id, p_user_id) then
    raise exception 'only an invited co-buyer can explore first' using errcode = '22023';
  end if;

  v_personality := nullif(p_changes -> 'personality', 'null'::jsonb);
  if v_personality is not null then
    if jsonb_typeof(v_personality) <> 'object' then
      raise exception 'personality is not a valid result' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(v_personality) k where k not in ('key', 'themes', 'mentions', 'ruleVersion'))
       or jsonb_typeof(v_personality -> 'key') is distinct from 'string' or (v_personality ->> 'key') !~ '^[a-z][a-z0-9-]{1,59}$'
       or jsonb_typeof(v_personality -> 'ruleVersion') is distinct from 'number' or (v_personality ->> 'ruleVersion') !~ '^[1-9][0-9]{0,5}$'
       or jsonb_typeof(v_personality -> 'themes') is distinct from 'array'
       or jsonb_typeof(v_personality -> 'mentions') is distinct from 'array' then
      raise exception 'personality is not a valid result' using errcode = '22023';
    end if;
    if jsonb_array_length(v_personality -> 'themes') > 4 or jsonb_array_length(v_personality -> 'mentions') > 8
       or exists (select 1 from jsonb_array_elements((v_personality -> 'themes') || (v_personality -> 'mentions')) e
         where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[a-z][a-z0-9-]{1,59}$') then
      raise exception 'personality is not a valid result' using errcode = '22023';
    end if;
  end if;

  select * into v_row from public.home_discovery_private_context c
    where c.search_id = p_search_id and c.user_id = p_user_id for update;
  if not found then
    if coalesce(p_expected_revision, -1) <> 0 then
      raise exception 'home_vision_conflict' using errcode = 'PT409';
    end if;
    begin
      insert into public.home_discovery_private_context (search_id, user_id) values (p_search_id, p_user_id) returning * into v_row;
    exception when unique_violation then
      raise exception 'home_vision_conflict' using errcode = 'PT409';
    end;
  elsif v_row.vision_revision <> coalesce(p_expected_revision, -1) then
    raise exception 'home_vision_conflict' using errcode = 'PT409';
  end if;

  update public.home_discovery_private_context c
    set lifestyle_answers = case when p_changes ? 'lifestyle' then v_lifestyle else c.lifestyle_answers end,
        discovery_path = case when p_changes ? 'path' then v_path else c.discovery_path end,
        home_personality = case when p_changes ? 'personality' then v_personality else c.home_personality end,
        personality_calculated_at = case when not p_changes ? 'personality' then c.personality_calculated_at when v_personality is not null then now() end,
        vision_revision = c.vision_revision + 1
    where c.id = v_row.id
    returning * into v_row;
  return v_row.vision_revision;
end;
$$;

create or replace function public.save_home_vision(
  p_search_id uuid,
  p_expected_revision integer,
  p_changes jsonb
)
returns table (revision integer, personality_calculated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.is_search_decision_maker(p_search_id, v_uid) then
    raise exception 'not allowed to edit Home Discovery for this search' using errcode = '42501';
  end if;
  perform public.apply_home_vision(p_search_id, v_uid, p_expected_revision, p_changes);
  return query select c.vision_revision, c.personality_calculated_at from public.home_discovery_private_context c
    where c.search_id = p_search_id and c.user_id = v_uid;
end;
$$;

-- A repeat of a confirmation that already succeeded writes nothing.
create or replace function public.confirm_home_discovery_vnext(
  p_search_id uuid,
  p_draft_revision integer,
  p_confirmation_id uuid,
  p_expected_priorities jsonb,
  p_priorities jsonb,
  p_private_context jsonb,
  p_vision_revision integer,
  p_vision jsonb
)
returns table (outcome text, revision integer, confirmed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_result record;
begin
  if v_uid is null or not public.is_search_decision_maker(p_search_id, v_uid) then
    raise exception 'not allowed to edit Home Discovery for this search' using errcode = '42501';
  end if;
  select * into strict v_result from public.confirm_home_discovery_draft(
    p_search_id, p_draft_revision, p_confirmation_id, p_expected_priorities, p_priorities, p_private_context);
  if v_result.outcome = 'confirmed' and p_vision is not null then
    perform public.apply_home_vision(p_search_id, v_uid, p_vision_revision, p_vision);
  end if;
  return query select v_result.outcome::text, v_result.revision::integer, v_result.confirmed_at::timestamptz;
end;
$$;

revoke all on function public.apply_home_vision(uuid, uuid, integer, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.save_home_vision(uuid, integer, jsonb) from public, anon, service_role;
revoke all on function public.confirm_home_discovery_vnext(uuid, integer, uuid, jsonb, jsonb, jsonb, integer, jsonb) from public, anon, service_role;
grant execute on function public.save_home_vision(uuid, integer, jsonb) to authenticated;
grant execute on function public.confirm_home_discovery_vnext(uuid, integer, uuid, jsonb, jsonb, jsonb, integer, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
