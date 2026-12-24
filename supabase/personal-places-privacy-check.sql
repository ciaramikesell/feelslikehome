-- READ-ONLY check for migrations/2026-12-24-personal-places-privacy.sql.
--
-- Run in the Supabase SQL Editor before AND after applying it. It is one
-- SELECT: it writes nothing and returns schema facts and row COUNTS only (no
-- ids, emails, labels, addresses, coordinates or limits).
--
-- Before: proceed only if every row with kind = 'required' shows ok = true.
-- After:  every 'required' and every 'state' row should show ok = true.
-- 'info' rows describe existing data. The migration changes none of it.
with
pol as (
  select tablename, policyname, cmd, qual from pg_policies
  where schemaname = 'public' and permissive = 'PERMISSIVE' and cmd in ('SELECT', 'ALL')
    and tablename in ('commute_destinations', 'search_member_priorities')
),
unexpected as (
  select tablename || '.' || policyname as name from pol
  where (tablename, policyname) not in (
    ('commute_destinations', 'commute_destinations_participant_or_realtor_select'),
    ('commute_destinations', 'commute_destinations_select_own'),
    ('search_member_priorities', 'smp_participant_or_realtor_select'),
    ('search_member_priorities', 'smp_own_select'))
),
participants as (
  select s.id as search_id, s.user_id from public.searches s
  union
  select sm.search_id, sm.user_id from public.search_members sm where sm.role = 'co_buyer'
),
-- The retained pre-2026-09-08 copies, one row per place.
copies as (
  select 'search_member_priorities' as source, p.search_id, p.user_id, d.item
  from public.search_member_priorities p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.priorities #> '{location,commuteDestinations}') = 'array'
    then p.priorities #> '{location,commuteDestinations}' else '[]'::jsonb end) d(item)
  union all
  select 'searches', s.id, s.user_id, d.item
  from public.searches s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.priorities #> '{location,commuteDestinations}') = 'array'
    then s.priorities #> '{location,commuteDestinations}' else '[]'::jsonb end) d(item)
),
context_fn as (
  select p.oid, p.prosrc, pg_get_function_result(p.oid) as result from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_collaborator_search_context'
)
select 'required' as kind, 'collaborator context returns the 4 expected columns' as item,
       exists (select 1 from context_fn where result = 'TABLE(priorities jsonb, commute_destinations jsonb, home_states jsonb, display_name text)') as ok,
       coalesce((select string_agg(result, ' | ') from context_fn), 'missing') as detail
union all select 'required', 'resolve_display_name, is_search_realtor, is_search_decision_maker, can_access_search exist',
       (select count(distinct proname) = 4 from pg_proc where pronamespace = 'public'::regnamespace
         and proname in ('resolve_display_name', 'is_search_realtor', 'is_search_decision_maker', 'can_access_search')), null
union all select 'required', 'no other read policy on the two tables',
       not exists (select 1 from unexpected), (select string_agg(name, ', ') from unexpected)
union all select 'required', 'row level security is on for both tables',
       (select count(*) = 2 from pg_class where relrowsecurity and relnamespace = 'public'::regnamespace
         and relname in ('commute_destinations', 'search_member_priorities')), null
union all select 'state', 'places are selectable only by their owner',
       not exists (select 1 from pol where tablename = 'commute_destinations' and qual ~ 'is_search_|can_access_'), null
union all select 'state', 'priorities documents are selectable only by their owner',
       not exists (select 1 from pol where tablename = 'search_member_priorities' and qual ~ 'is_search_|can_access_'), null
union all select 'state', 'collaborator context no longer reads places',
       exists (select 1 from context_fn where prosrc not like '%public.commute_destinations%' and prosrc like '%priorities_without_personal_places%'), null
union all select 'state', 'Realtor priorities function is installed',
       exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'resolve_realtor_buyer_priorities'), null
union all select 'info', 'places stored (each row has exactly one owner: user_id is not null)', null,
       (select count(*)::text from public.commute_destinations)
union all select 'info', 'places whose owner is no longer a buyer on that search (kept, visible to that person only)', null,
       (select count(*)::text from public.commute_destinations d where not exists (
         select 1 from participants p where p.search_id = d.search_id and p.user_id = d.user_id))
union all select 'info', 'same address entered by two people on one search (kept as two private places)', null,
       (select count(*)::text from (select 1 from public.commute_destinations group by search_id, lower(btrim(address)) having count(distinct user_id) > 1) shared)
union all select 'info', 'older place copies inside saved priorities documents', null,
       (select count(*)::text from copies where source = 'search_member_priorities')
union all select 'info', 'older place copies inside searches.priorities (no signed-in user can read that column)', null,
       (select count(*)::text from copies where source = 'searches')
union all select 'info', 'older copies with no matching place row for the same person (deleted, edited or incomplete; review only)', null,
       (select count(*)::text from copies c where not exists (
         select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id = c.user_id
           and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500))))
union all select 'info', 'AMBIGUOUS OWNERSHIP: an older copy held by one person that matches only another person''s place row', null,
       (select count(*)::text from copies c
         where exists (select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id <> c.user_id
             and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500)))
           and not exists (select 1 from public.commute_destinations d where d.search_id = c.search_id and d.user_id = c.user_id
             and lower(btrim(d.address)) = lower(left(btrim(c.item ->> 'address'), 500))));
