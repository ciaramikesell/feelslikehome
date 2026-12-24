-- Personal places are private to the person who entered them.
--
-- "Places that matter" were described in the app as private, but the database
-- shared them in three ways:
--   1. commute_destinations: a connected Realtor could select every current
--      buyer's rows (label, address, coordinates, limit).
--   2. resolve_collaborator_search_context: returned the other buyer's label,
--      address and limit to a co-buyer (or connected Realtor).
--   3. search_member_priorities.priorities still carries the pre-2026-09-08
--      copy of the same places at location.commuteDestinations (retained by
--      2026-09-08-participant-owned-commute-v1.sql). A Realtor could select
--      the whole document, and the function in 2 returned it to a co-buyer.
--
-- After this migration:
--   * commute_destinations and search_member_priorities rows are selectable
--     only by their own user_id.
--   * resolve_collaborator_search_context keeps its exact signature, so the
--     app version already deployed keeps working, but commute_destinations is
--     always [] and priorities has the personal places removed.
--   * A connected Realtor reads current buyers' priorities through the new
--     resolve_realtor_buyer_priorities, which applies the same membership rule
--     as the policy it replaces and removes the personal places.
--
-- It rewrites and deletes no row: every place, and the retained JSON copy,
-- stays where it is for its owner. Match, Compare and priority sharing are
-- unchanged apart from the places themselves.
--
-- RELEASE ORDER: deploy the app code first, then apply this file. The new code
-- works against the old database (it falls back to the direct read and strips
-- the places on the server). The OLD code against this migration would show a
-- Realtor empty buyer priorities, so do not roll the app back past that deploy
-- while this is applied.
--
-- Requires 2026-09-19-account-name-capture-and-realtor-home.sql
-- (resolve_display_name, 4-column context) and
-- 2026-10-12-realtor-access-and-home-ownership.sql. Run
-- supabase/personal-places-privacy-check.sql (read-only) before and after.
-- Re-runnable. Aborts as a whole if any other permissive read policy on these
-- tables would keep the old access.
begin;

-- ------------------------------------------------------- personal places out ----

-- A priorities document as another person may see it. Only used inside the
-- SECURITY DEFINER functions below; nobody needs to call it directly. A
-- malformed `location` (not an object) cannot be cleaned reliably, so it is
-- dropped from the copy.
create or replace function public.priorities_without_personal_places(p_priorities jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when p_priorities is null or jsonb_typeof(p_priorities) <> 'object' then '{}'::jsonb
    when jsonb_typeof(p_priorities -> 'location') = 'object' then
      (p_priorities #- '{location,commuteDestinations}' #- '{location,importantDestinations}')
        - 'commuteDestinations' - 'importantDestinations'
    else p_priorities - 'location' - 'commuteDestinations' - 'importantDestinations'
  end;
$$;
revoke all on function public.priorities_without_personal_places(jsonb) from public;
revoke execute on function public.priorities_without_personal_places(jsonb) from anon, authenticated, service_role;

-- --------------------------------------------------------- co-buyer context ----

create or replace function public.resolve_collaborator_search_context(p_search_id uuid)
returns table (priorities jsonb, commute_destinations jsonb, home_states jsonb, display_name text)
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_caller uuid := auth.uid();
  v_collaborator uuid;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not coalesce(public.can_access_search(p_search_id, v_caller), false) then
    raise exception 'Search access denied' using errcode = '42501';
  end if;

  select participant.user_id into v_collaborator
  from (
    select s.user_id from public.searches s where s.id = p_search_id
    union
    select sm.user_id from public.search_members sm where sm.search_id = p_search_id and sm.role = 'co_buyer'
  ) participant
  where participant.user_id <> v_caller
  limit 1;

  if v_collaborator is null then return; end if;

  return query
  select
    coalesce((select public.priorities_without_personal_places(smp.priorities) from public.search_member_priorities smp
      where smp.search_id = p_search_id and smp.user_id = v_collaborator), '{}'::jsonb),
    -- Kept only so the function's shape does not change. Places are private.
    '[]'::jsonb,
    coalesce((select jsonb_agg(jsonb_build_object(
      'homeId', hms.home_id, 'status', hms.status, 'touredAt', hms.toured_at,
      'isFavorite', hms.is_favorite, 'reaction', hms.reaction
    )) from public.home_member_state hms
      join public.homes h on h.id = hms.home_id
      where h.search_id = p_search_id and hms.user_id = v_collaborator), '[]'::jsonb),
    public.resolve_display_name(v_collaborator, 'Your collaborator');
end;
$$;
revoke all on function public.resolve_collaborator_search_context(uuid) from public;
revoke execute on function public.resolve_collaborator_search_context(uuid) from anon, service_role;
grant execute on function public.resolve_collaborator_search_context(uuid) to authenticated;

-- ---------------------------------------------------------- Realtor context ----

-- The rows smp_participant_or_realtor_select used to give a Realtor, minus
-- personal places. A search the caller is not the Realtor of contributes no
-- rows, exactly as the policy filtered it.
create or replace function public.resolve_realtor_buyer_priorities(p_search_ids uuid[])
returns table (search_id uuid, user_id uuid, priorities jsonb)
language plpgsql
security definer
set search_path = ''
stable
as $$
#variable_conflict use_column
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return query
  select smp.search_id, smp.user_id, public.priorities_without_personal_places(smp.priorities)
  from public.search_member_priorities smp
  where smp.search_id = any(coalesce(p_search_ids, '{}'::uuid[]))
    and public.is_search_realtor(smp.search_id, v_caller)
    and public.is_search_decision_maker(smp.search_id, smp.user_id);
end;
$$;
revoke all on function public.resolve_realtor_buyer_priorities(uuid[]) from public;
revoke execute on function public.resolve_realtor_buyer_priorities(uuid[]) from anon, service_role;
grant execute on function public.resolve_realtor_buyer_priorities(uuid[]) to authenticated;

-- ------------------------------------------------------------ own rows only ----

drop policy if exists "commute_destinations_participant_or_realtor_select" on public.commute_destinations;
drop policy if exists "commute_destinations_select_own" on public.commute_destinations;
create policy "commute_destinations_select_own" on public.commute_destinations
  for select using (auth.uid() = user_id);

drop policy if exists "smp_participant_or_realtor_select" on public.search_member_priorities;
drop policy if exists "smp_own_select" on public.search_member_priorities;
create policy "smp_own_select" on public.search_member_priorities
  for select using (auth.uid() = user_id);

-- -------------------------------------------------------------- drift check ----
-- Permissive policies are OR'ed, so one leftover read policy would silently
-- keep the old access.
do $$
declare unexpected text;
begin
  select string_agg(format('%s.%s (%s)', tablename, policyname, cmd), ', ' order by tablename, policyname) into unexpected
  from pg_policies
  where schemaname = 'public' and permissive = 'PERMISSIVE' and cmd in ('SELECT', 'ALL')
    and tablename in ('commute_destinations', 'search_member_priorities')
    and (tablename, policyname) not in (
      ('commute_destinations', 'commute_destinations_select_own'),
      ('search_member_priorities', 'smp_own_select')
    );
  if unexpected is not null then
    raise exception 'Unexpected policies would keep personal places readable: %. Reconcile them (docs/production-schema-drift-repair.md) before applying this migration.', unexpected;
  end if;
  if exists (
    select 1 from pg_class c where c.oid in ('public.commute_destinations'::regclass, 'public.search_member_priorities'::regclass)
      and not c.relrowsecurity
  ) then
    raise exception 'Row level security is off on a personal table; stop and review.';
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
