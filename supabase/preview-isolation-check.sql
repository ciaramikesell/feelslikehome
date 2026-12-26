-- FLH Preview: do test saves work, and does everyone see only what they should?
--
-- Run in the isolated Preview database after preview-sample-data.sql. It acts as
-- the four invented people, under the same access rules as the app, makes real
-- test saves, and then UNDOES every one of them. It stops, changing nothing, if
-- any account's address does not end in @flh-preview.test, so it cannot run in
-- Production. Every row should say PASS.
create temporary table if not exists flh_preview_results (n integer, result text, what text);
truncate flh_preview_results;
do $check$
declare
  organizer uuid; cobuyer uuid; realtor uuid; outsider uuid; search uuid; person record;
  outcome text; many integer; state text; results text[] := '{}';
  basics constant jsonb := '{"searchType": "purchase", "onboardingSearchType": "home_buy", "budget": {"value": "600000", "tier": "important"}}';
begin
  if exists (select 1 from auth.users where email is null or email !~ '@flh-preview\.test$') then
    raise exception 'STOP: this database has real accounts. Nothing was changed.';
  end if;
  select id into organizer from auth.users where email = 'organizer@flh-preview.test';
  select id into cobuyer from auth.users where email = 'cobuyer@flh-preview.test';
  select id into realtor from auth.users where email = 'realtor@flh-preview.test';
  select id into outsider from auth.users where email = 'outsider@flh-preview.test';
  select id into search from public.searches where user_id = organizer;
  if organizer is null or cobuyer is null or realtor is null or outsider is null or search is null then
    raise exception 'STOP: run preview-sample-data.sql first. Nothing was changed.';
  end if;

  begin
    -- Start clean, whatever has been tried in the app, and join the household.
    delete from public.home_discovery_drafts where search_id = search;
    delete from public.home_discovery_private_context where search_id = search;
    delete from public.search_member_priorities where search_id = search;
    insert into public.search_members (search_id, user_id, role) values (search, cobuyer, 'co_buyer'), (search, realtor, 'realtor') on conflict do nothing;

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', organizer, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', organizer::text, true);
    perform public.save_home_discovery_draft(search, 0, '{"version": 4, "path": "full"}');
    select count(*) into many from public.home_discovery_drafts where search_id = search;
    results := results || format('%s|The organizer can save a private Discovery draft', many = 1);
    select c.outcome into outcome from public.confirm_home_discovery_vnext(search, 1, gen_random_uuid(), null, basics,
      '{"importantDestinations": [{"label": "Work", "address": "1 Test Street", "maxDriveMinutes": 10}]}', 0, '{"path": "full", "lifestyle": ["gardening"]}') c;
    select count(*) into many from public.home_discovery_private_context where search_id = search and lifestyle_answers = '["gardening"]' and jsonb_array_length(important_destinations) = 1;
    results := results || format('%s|The organizer can confirm: preferences, places and answers save together', outcome = 'confirmed' and many = 1);
    select count(*) into many from public.search_member_priorities where search_id = search and (priorities::text ilike '%test street%' or priorities::text ilike '%gardening%');
    results := results || format('%s|Places and lifestyle answers stay out of the shared preferences', many = 0);

    for person in select * from (values ('co-buyer', cobuyer), ('Realtor', realtor), ('outsider', outsider)) p(name, id) loop
      perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', person.id::text, true);
      select (select count(*) from public.home_discovery_drafts) + (select count(*) from public.home_discovery_private_context) into many;
      results := results || format('%s|The %s sees no one’s draft, places, answers or personality', many = 0, person.name);
      select count(*) into many from public.homes where search_id = search;
      results := results || format('%s|The %s %s', case when person.name = 'outsider' then many = 0 else many >= 6 end, person.name, case when person.name = 'outsider' then 'sees none of the homes' else 'sees the shared homes' end);
      begin
        perform public.save_home_vision(search, 0, '{"path": "explore_first"}');
        state := 'saved';
      exception when others then state := 'refused'; end;
      results := results || format('%s|Explore First: the %s %s', state = case when person.name = 'co-buyer' then 'saved' else 'refused' end, person.name, case when person.name = 'co-buyer' then 'can choose it' else 'is refused' end);
      if person.name <> 'co-buyer' then
        begin
          perform public.save_home_discovery_draft(search, 0, '{"version": 4, "path": "quick"}');
          state := 'saved';
        exception when others then state := 'refused'; end;
        results := results || format('%s|Home Discovery in this search: the %s is refused', state = 'refused', person.name);
      end if;
    end loop;
    raise exception 'undo' using errcode = 'FL001';
  exception when sqlstate 'FL001' then null; -- every test save is undone here
  end;

  insert into flh_preview_results
    select n, case when split_part(line, '|', 1) = 't' then 'PASS' else 'FAIL' end, split_part(line, '|', 2) from unnest(results) with ordinality as r(line, n);
  insert into flh_preview_results
    select 99, case when count(*) = 0 then 'PASS' else 'FAIL' end, 'Every test save was undone' from public.home_discovery_private_context where important_destinations::text like '%1 Test Street%';
end $check$;
select result, what from flh_preview_results order by n;
