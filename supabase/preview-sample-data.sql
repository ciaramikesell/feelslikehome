-- FLH Preview: six sample homes and names for four invented accounts.
--
-- ONLY for the isolated Preview database. It stops, changing nothing, if any
-- account's address does not end in @flh-preview.test, so it cannot run in
-- Production. First create these four in Supabase (Authentication > Users > Add
-- user, with "Auto Confirm User" on):
--   organizer@flh-preview.test   cobuyer@flh-preview.test
--   realtor@flh-preview.test     outsider@flh-preview.test
-- Running it twice adds nothing twice. Nobody's preferences are set and nobody is
-- invited: that is for the people testing. Every address is invented.
do $sample$
declare
  organizer uuid; search uuid;
begin
  if exists (select 1 from auth.users where email is null or email !~ '@flh-preview\.test$') then
    raise exception 'STOP: this database has real accounts. Nothing was changed.';
  end if;
  if (select count(*) from auth.users where email in ('organizer@flh-preview.test', 'cobuyer@flh-preview.test', 'realtor@flh-preview.test', 'outsider@flh-preview.test')) <> 4 then
    raise exception 'STOP: create the four accounts listed at the top of this file first. Nothing was changed.';
  end if;
  select id into organizer from auth.users where email = 'organizer@flh-preview.test';
  select id into search from public.searches where user_id = organizer;
  if search is null then raise exception 'STOP: the organizer has no search. Nothing was changed.'; end if;

  update public.profiles p set first_name = n.name, last_name = 'Sample'
    from auth.users u join (values ('organizer', 'Olive'), ('cobuyer', 'Casey'), ('realtor', 'Robin'), ('outsider', 'Otto')) n(account, name) on u.email = n.account || '@flh-preview.test'
    where p.id = u.id and p.first_name is null;

  -- Each home differs in what Discovery asks about: price, size, lot, garage and
  -- basement. An empty fact is Unknown, which Match never counts against a home.
  insert into public.homes (user_id, search_id, address, photo_url, property_type, price, beds, baths, sqft, lot_size, garage_type, garage_spaces, basement_style, basement_condition, cooling, laundry_location, has_hoa, year_built)
  select organizer, search, h.* from (values
    ('12 Sample Lane, Springfield', '/images/onboarding/cards/front-porch-800.webp', 'house', '$575,000', '4', '2.5', '2,450', '0.5 acres', 'attached', '2', 'walkout', 'finished', 'Central Air', 'first_floor', false, '1998'),
    ('34 Example Court, Springfield', '/images/onboarding/vnext-cards/single-floor-living-800.webp', 'house', '$489,000', '3', '2', '1,720', '9,500 sq ft', 'detached', '1', 'none', 'none', 'Central Air', 'first_floor', false, '1964'),
    ('56 Invented Avenue, Springfield', '/images/onboarding/vnext-cards/generous-distance-between-homes-800.webp', 'house', '$725,000', '5', '3.5', '3,600', '2 acres', 'attached', '3', 'traditional', 'unfinished', 'Central Air', 'second_floor', true, '2015'),
    ('78 Pretend Street, Springfield', '/images/onboarding/vnext-cards/no-hoa-800.webp', 'house', '$415,000', '2', '1', '1,180', '4,000 sq ft', 'none', '0', 'traditional', 'unfinished', 'None', 'basement', false, '1928'),
    ('90 Fictional Road, Springfield', '/images/onboarding/vnext-cards/quiet-secluded-800.webp', 'house', '$640,000', '3', '2.5', '2,100', '5 acres', 'detached', '2', 'none', 'none', null, null, false, '2004'),
    ('11 Placeholder Place, Springfield', '/images/onboarding/cards/cul-de-sac-800.webp', 'house', '$599,000', '4', '3', '2,800', '', null, '', null, null, null, null, null, '')
  ) h(address, photo_url, property_type, price, beds, baths, sqft, lot_size, garage_type, garage_spaces, basement_style, basement_condition, cooling, laundry_location, has_hoa, year_built)
  where not exists (select 1 from public.homes o where o.search_id = search and o.address = h.address);

  -- What the organizer already answered about each home, as on Home Details, so
  -- features count too. The other people start with nothing answered.
  insert into public.home_member_state (home_id, user_id, status, checks)
  select h.id, organizer, 'Saved', a.checks::jsonb from (values
    ('12 Sample Lane, Springfield', '{"features:Fireplace": true, "features:Home office": true, "features:Kitchen Island": true, "features:Sunroom": "no", "exterior:Fenced yard": true, "exterior:Garden Space": true, "exterior:Covered Front Porch": true, "exterior:Pool": "no", "features:Large Windows": true, "location:Low-Traffic Street": true}'),
    ('34 Example Court, Springfield', '{"features:Fireplace": "no", "features:Home office": "no", "features:Kitchen Island": "no", "features:Single-Floor Living": true, "exterior:Fenced yard": true, "exterior:Garden Space": "no", "exterior:Covered Front Porch": "no", "location:Walkable Neighborhood": true}'),
    ('56 Invented Avenue, Springfield', '{"features:Fireplace": true, "features:Home office": true, "features:Kitchen Island": true, "features:Sunroom": true, "features:Walk-in Pantry": true, "exterior:Fenced yard": "no", "exterior:Garden Space": true, "exterior:Pool": true, "location:Generous Distance Between Homes": true, "location:Walkable Neighborhood": "no"}'),
    ('78 Pretend Street, Springfield', '{"features:Fireplace": true, "features:Home office": "no", "features:Kitchen Island": "no", "features:Formal Dining Room": true, "exterior:Fenced yard": "no", "exterior:Garden Space": "no", "location:Walkable Neighborhood": true, "location:Low-Traffic Street": "no"}'),
    ('90 Fictional Road, Springfield', '{"features:Fireplace": true, "features:Home office": true, "exterior:Garden Space": true, "exterior:Covered Front Porch": true, "location:Low-Traffic Street": true, "location:Generous Distance Between Homes": true, "location:Walkable Neighborhood": "no"}')
  ) a(address, checks) join public.homes h on h.address = a.address and h.search_id = search
  on conflict (home_id, user_id) do nothing;
end $sample$;

select h.address, h.price, h.beds, h.baths, h.sqft, h.lot_size, coalesce(h.garage_spaces, '') as garage, coalesce(h.basement_style, 'unknown') as basement
  from public.homes h join auth.users u on u.id = h.user_id where u.email = 'organizer@flh-preview.test' order by h.created_at, h.address;
