-- "None" for garage and basement in the co-buyer Compare scorer, exactly as
-- computeMatch reads it (src/lib/homeFactCriteria.js noGarage / noBasement).
-- docs/no-garage-no-basement-match.md.
--
-- The scorer body of 2026-12-10-garage-capacity-match.sql with two more
-- Home Fact readings, and nothing else changed:
--   exterior:No Garage    met by a confirmed absence (garage type none, or 0
--                         spaces); missed by a confirmed garage of any type;
--   features:No Basement  met when either basement fact says none; missed by a
--                         confirmed basement of any condition or style.
-- A missing fact, or two facts that contradict each other, is Unknown and is
-- never scored. Home to Buy only: rental and investment searches score exactly
-- as before. The participant's own Yes / No still comes first. Weights and
-- every other criterion are as they were. No document gains either criterion
-- from this migration; one that holds neither scores exactly as before.
--
-- Same signature, SECURITY DEFINER, empty search_path, access check and grants.
-- Requires 2026-12-10-garage-capacity-match.sql. No table, column or row
-- changes; nothing is written. Re-runnable.
-- Apply before any screen offers either one (Home Discovery VNext): until then
-- Compare leaves these two Unknown where the buyer's own Match has an answer.
-- Rollback: re-apply 2026-12-10-garage-capacity-match.sql (Compare then reads
-- both as Unknown unless the participant answered; nothing is lost).
begin;

create or replace function public.resolve_cobuyer_compare_perspectives(
  p_search_id uuid,
  p_home_ids uuid[]
)
returns table (
  home_id uuid,
  pct integer,
  evaluated_count integer,
  selected_count integer,
  overall_feeling integer,
  different_takes jsonb
)
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_caller uuid := auth.uid();
  v_participant uuid;
  v_priorities jsonb;
  v_home public.homes%rowtype;
  v_state public.home_member_state%rowtype;
  v_caller_state public.home_member_state%rowtype;
  v_tier text;
  v_target numeric;
  v_actual numeric;
  v_actual_text text;
  v_score numeric;
  v_weight numeric;
  v_total_weight numeric;
  v_weighted_sum numeric;
  v_selected integer;
  v_evaluated integer;
  v_category text;
  v_label text;
  v_key text;
  v_raw jsonb;
  v_caller_raw jsonb;
  v_differences jsonb;
  v_legacy_ratings jsonb;
  v_legacy_checks jsonb;
  v_checks jsonb;
  v_purchase boolean;
  v_alias text;
  v_fact integer;
  v_garage_pref text;
  v_garage_spaces numeric;
  v_garage_absent boolean;
  v_garage_present boolean;
  v_cap_min numeric;
  v_cap_tier text;
  v_cap_spaces numeric;
  v_cap_at_least boolean;
begin
  if v_caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not coalesce(public.can_access_search(p_search_id, v_caller), false) then
    raise exception 'Search access denied' using errcode = '42501';
  end if;

  -- V1 collaboration permits one co-buyer. Selecting only an accepted
  -- participant prevents a caller from choosing an arbitrary user id.
  select p.user_id into v_participant
  from (
    select s.user_id from public.searches s where s.id = p_search_id
    union
    select sm.user_id from public.search_members sm where sm.search_id = p_search_id and sm.role = 'co_buyer'
  ) p
  where p.user_id <> v_caller
  limit 1;
  if v_participant is null then return; end if;

  select coalesce(smp.priorities,
    case when s.user_id = v_participant then s.priorities else '{}'::jsonb end,
    '{}'::jsonb)
  into v_priorities
  from public.searches s
  left join public.search_member_priorities smp
    on smp.search_id = s.id and smp.user_id = v_participant
  where s.id = p_search_id;

  -- Minimum garage spaces (matching.js garageCapacityRequirement): only with a
  -- positive number at a selected level; absent for every existing document.
  v_cap_tier := v_priorities #>> '{garageSpacesMin,tier}';
  v_cap_min := nullif(regexp_replace(coalesce(v_priorities #>> '{garageSpacesMin,value}', ''), '[^0-9.]', '', 'g'), '')::numeric;
  if v_cap_tier is null or v_cap_tier not in ('must', 'important', 'nice') or v_cap_min is null or v_cap_min <= 0 then
    v_cap_min := null;
  end if;

  for v_home in
    select h.* from public.homes h
    where h.search_id = p_search_id and h.id = any(coalesce(p_home_ids, '{}'::uuid[]))
  loop
    select * into v_state from public.home_member_state hms
      where hms.home_id = v_home.id and hms.user_id = v_participant;
    select * into v_caller_state from public.home_member_state hms
      where hms.home_id = v_home.id and hms.user_id = v_caller;

    v_legacy_ratings := case when v_home.user_id = v_participant then v_home.ratings else '{}'::jsonb end;
    v_legacy_checks := case when v_home.user_id = v_participant then v_home.checks else '{}'::jsonb end;
    v_checks := coalesce(v_state.checks, v_legacy_checks);
    v_purchase := coalesce(v_priorities ->> 'searchType', '') in ('purchase', 'buy');
    -- Garage, read once per home for this participant's own qualifier
    -- (homeFactCriteria.js garageReading / garageSpacesCount).
    v_garage_pref := case when v_priorities #>> '{exterior,garagePreference}' in ('attached', 'detached')
      then v_priorities #>> '{exterior,garagePreference}' else 'any' end;
    v_garage_spaces := case
      when btrim(coalesce(v_home.garage_spaces, '')) = '' then null
      when btrim(v_home.garage_spaces) ~* '^(none|no|no garage)$' then 0
      -- Exactly one number and no negation.
      when v_home.garage_spaces !~* '\m(no|none|not|without)\M'
        and (select count(*) from regexp_matches(v_home.garage_spaces, '[0-9]+(\.[0-9]+)?|\.[0-9]+', 'g')) = 1
        then substring(v_home.garage_spaces from '[0-9]+(?:\.[0-9]+)?|\.[0-9]+')::numeric
    end;
    v_garage_absent := coalesce(v_home.garage_type = 'none', false) or coalesce(v_garage_spaces = 0, false);
    v_garage_present := coalesce(v_home.garage_type in ('attached', 'detached'), false) or coalesce(v_garage_spaces > 0, false);
    -- Garage capacity (homeFactCriteria.js garageCapacityReading): a count, or
    -- 0 for type none; contradictions and a type with no count are Unknown;
    -- '3+' / '2 or more' is a lower bound.
    v_cap_spaces := case
      when v_home.garage_type = 'none' then case when v_garage_spaces is null or v_garage_spaces = 0 then 0 end
      when v_garage_spaces is null then null
      when v_garage_spaces = 0 and v_home.garage_type in ('attached', 'detached') then null
      else v_garage_spaces
    end;
    v_cap_at_least := coalesce(v_cap_spaces > 0, false) and (v_home.garage_spaces ~ '\+' or v_home.garage_spaces ~* '\mor more\M');
    v_selected := 0; v_evaluated := 0; v_total_weight := 0; v_weighted_sum := 0;

    -- Minimum garage spaces: met at or above the minimum, partial credit below
    -- (0 confirmed spaces scores 0); Unknown, or a lower bound under the
    -- minimum, is not evaluated.
    if v_cap_min is not null then
      v_selected := v_selected + 1;
      if v_cap_spaces is not null and not (v_cap_at_least and v_cap_spaces < v_cap_min) then
        v_evaluated := v_evaluated + 1;
        v_weight := case v_cap_tier when 'must' then 4 when 'important' then 2 else 1 end;
        v_total_weight := v_total_weight + v_weight;
        v_weighted_sum := v_weighted_sum + least(1, v_cap_spaces / v_cap_min) * v_weight;
      end if;
    end if;

    -- Numeric threshold priorities share computeMatch's partial-credit rules.
    for v_key, v_actual in select * from (values
      ('budget', nullif(regexp_replace(v_home.price, '[^0-9.]', '', 'g'), '')::numeric),
      ('sqftTarget', nullif(regexp_replace(v_home.sqft, '[^0-9.]', '', 'g'), '')::numeric),
      -- Lot size is read with its stored unit (src/lib/lotSize.js lotSizeAcres):
      -- '8850 sq ft' is 0.203 acres, not 8,850. A bare number (no recorded
      -- unit), unrecognized text, a fraction, a decimal comma or zero is NULL
      -- (Unknown), never a guess and never a numeric-cast error.
      ('lotSizeTarget', (
        select nullif(case
            when lot.unit ~* '^(acres?|ac)\.?$' then lot.amount
            when lot.unit ~* '^(sq\.?\s*ft\.?|sqft|sf|ft2|ft²|square\s*f(ee|oo)t)$' then lot.amount / 43560
            when lot.unit ~* '^(sq\.?\s*m\.?|sqm|m2|m²|square\s*met(er|re)s?)$' then lot.amount / 4046.8564224
            when lot.unit ~* '^(hectares?|ha)$' then lot.amount * 2.4710538147
          end, 0)
        from regexp_match(btrim(coalesce(v_home.lot_size, '')), '^([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]*\.?[0-9]+)\s*(.*)$') m,
          lateral (select replace(m[1], ',', '')::numeric as amount, btrim(m[2]) as unit) lot
      )),
      ('bedsMin', nullif(regexp_replace(v_home.beds, '[^0-9.]', '', 'g'), '')::numeric),
      ('bathsMin', nullif(regexp_replace(v_home.baths, '[^0-9.]', '', 'g'), '')::numeric)
    ) n(key, actual)
    loop
      v_tier := coalesce(v_priorities #>> array[v_key, 'tier'], 'dontcare');
      v_target := nullif(regexp_replace(v_priorities #>> array[v_key, 'value'], '[^0-9.]', '', 'g'), '')::numeric;
      if v_tier <> 'dontcare' and v_target is not null and v_target > 0 then
        v_selected := v_selected + 1;
        if v_actual is not null then
          v_evaluated := v_evaluated + 1;
          v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
          v_score := case when v_key = 'budget'
            then greatest(0, 1 - greatest(0, v_actual - v_target) / v_target)
            else least(1, v_actual / v_target) end;
          v_total_weight := v_total_weight + v_weight;
          v_weighted_sum := v_weighted_sum + v_score * v_weight;
        end if;
      end if;
    end loop;

    -- Shared categorical facts.
    for v_key in select unnest(array['homeLayout','homeCondition']) loop
      v_tier := coalesce(v_priorities #>> array[v_key, 'tier'], 'dontcare');
      if v_tier <> 'dontcare' and jsonb_array_length(coalesce(v_priorities #> array[v_key, 'values'], '[]'::jsonb)) > 0 then
        v_selected := v_selected + 1;
        if (case v_key when 'homeLayout' then cardinality(v_home.home_layout) else cardinality(v_home.home_condition) end) > 0 then
          v_evaluated := v_evaluated + 1;
          v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
          v_score := case when v_key = 'homeLayout' then exists (
            select 1 from unnest(v_home.home_layout) x where v_priorities #> array[v_key, 'values'] ? x
          ) else exists (
            select 1 from unnest(v_home.home_condition) x where v_priorities #> array[v_key, 'values'] ? x
          ) end::integer;
          v_total_weight := v_total_weight + v_weight; v_weighted_sum := v_weighted_sum + v_score * v_weight;
        end if;
      end if;
    end loop;

    for v_key, v_actual_text in select * from (values
      ('primaryBedroomLocation', v_home.primary_bedroom_location),
      ('secondaryBedroomLocation', v_home.secondary_bedroom_location)
    ) s(key, actual)
    loop
      v_tier := coalesce(v_priorities #>> array[v_key, 'tier'], 'dontcare');
      if v_tier <> 'dontcare' and coalesce(v_priorities #>> array[v_key, 'value'], '') <> '' then
        v_selected := v_selected + 1;
        if coalesce(v_actual_text, '') <> '' then
          v_evaluated := v_evaluated + 1;
          v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
          v_score := (v_actual_text = v_priorities #>> array[v_key, 'value'])::integer;
          v_total_weight := v_total_weight + v_weight; v_weighted_sum := v_weighted_sum + v_score * v_weight;
        end if;
      end if;
    end loop;

    -- Future first-class property type preference. Values remain private;
    -- only their contribution to the sanitized score leaves this function.
    v_raw := case when jsonb_typeof(v_priorities -> 'preferredPropertyTypes') = 'array'
      then v_priorities -> 'preferredPropertyTypes'
      else coalesce(v_priorities #> '{preferredPropertyTypes,values}', '[]'::jsonb) end;
    v_tier := coalesce(v_priorities #>> '{preferredPropertyTypes,tier}', 'important');
    if v_tier <> 'dontcare' and jsonb_array_length(v_raw) > 0 then
      v_selected := v_selected + 1;
      if v_home.property_type is not null then
        v_evaluated := v_evaluated + 1;
        v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
        v_score := (v_raw ? v_home.property_type)::integer;
        v_total_weight := v_total_weight + v_weight;
        v_weighted_sum := v_weighted_sum + v_score * v_weight;
      end if;
    end if;

    -- Item-list priorities. Their selected tiers are the canonical stored list;
    -- state shape determines rating vs explicit Yes/No without disclosing either.
    foreach v_category in array array['location','features','exterior','homeFeel'] loop
      for v_label, v_tier in select key, value #>> '{}' from jsonb_each(coalesce(v_priorities #> array[v_category, 'tiers'], '{}'::jsonb)) loop
        if v_tier = 'dontcare' or (v_category = 'location' and v_label = 'Schools' and v_priorities #>> '{location,schoolsRelevance}' = 'no') then continue; end if;
        v_key := v_category || ':' || v_label;
        -- Pre-unification purchase labels fold onto today's label, exactly as
        -- normalizePriorities (foldLegacyLabelAliases) does: when the current
        -- label is itself selected it wins and the legacy entry is dropped;
        -- otherwise the legacy selection counts as the current criterion.
        if v_purchase then
          v_alias := case v_key
            when 'location:Parks Nearby' then 'location:Parks nearby'
            when 'features:Home Office' then 'features:Home office'
            when 'features:Central Air' then 'features:Central air'
            when 'features:Primary Ensuite' then 'features:Primary ensuite'
            when 'features:First-Floor Laundry' then 'features:First-floor laundry'
            when 'features:Guest suite' then 'features:Guest / In-Law Suite'
            when 'exterior:Fenced Yard' then 'exterior:Fenced yard'
            when 'exterior:Patio / Deck / Outdoor Living' then 'exterior:Patio / deck'
          end;
          if v_alias is not null then
            if coalesce(v_priorities #>> array[v_category, 'tiers', substr(v_alias, length(v_category) + 2)], 'dontcare') <> 'dontcare' then continue; end if;
            v_key := v_alias;
            v_label := substr(v_alias, length(v_category) + 2);
          end if;
        end if;
        -- Retired purchase built-ins remain in participant JSON for history but
        -- cannot create artificial Unknowns or affect the sanitized co-buyer Match.
        if coalesce(v_priorities ->> 'searchType', '') in ('purchase', 'buy') and v_key = any(array[
          'location:Neighborhood','location:Walkability','location:Immediate Street / Surroundings','location:Dog Parks Nearby','location:Restaurants / Coffee / Shopping Nearby',
          'homeFeel:Overall Condition','homeFeel:Layout / Flow','homeFeel:Natural Light','homeFeel:Character / Charm','homeFeel:Room Sizes','homeFeel:Openness / Ceiling Height','homeFeel:Privacy','homeFeel:Social Community','homeFeel:On-Site Management',
          'exterior:Yard','exterior:Privacy','exterior:Sidewalks','exterior:Exterior Condition','exterior:Curb Appeal','exterior:Outdoor Space','exterior:Noise Level','exterior:Driveway / Off-Street Parking','exterior:Fitness Center','exterior:Secure Entry','exterior:Elevator',
          'features:Basement','features:Pantry','features:Storage','features:Updated Kitchen','features:Updated Bathrooms','features:Walk-In Closet','features:Additional Living Space','features:Hardwood Floors','features:Dishwasher','features:In-Unit Laundry','features:Updated Interior','features:Pets Allowed','features:Utilities Included','features:Basement Bedroom'
        ]) then continue; end if;
        -- Garage presence is counted once (matching.js garageCriterionSubsumed):
        -- an Any Garage no more important than the capacity minimum is implied by it.
        if v_key = 'exterior:Garage' and v_cap_min is not null and v_garage_pref = 'any'
          and (case v_cap_tier when 'must' then 3 when 'important' then 2 else 1 end)
            >= (case v_tier when 'must' then 3 when 'important' then 2 when 'nice' then 1 else 0 end) then continue; end if;
        v_selected := v_selected + 1;
        -- These shared facts are authoritative. NULL is unevaluated and never
        -- falls back to participant-private historical checks.
        if v_key = any(array['features:Pets Allowed','features:Utilities Included','features:In-Unit Laundry']) then
          v_score := case v_key
            when 'features:Pets Allowed' then v_home.pets_allowed::integer
            when 'features:Utilities Included' then v_home.utilities_included::integer
            when 'features:In-Unit Laundry' then v_home.in_unit_laundry::integer end;
          if v_score is null then continue; end if;
          v_evaluated := v_evaluated + 1;
          v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
          v_total_weight := v_total_weight + v_weight;
          v_weighted_sum := v_weighted_sum + v_score * v_weight;
          continue;
        end if;
        v_raw := coalesce(v_state.ratings, v_legacy_ratings) -> v_key;
        if v_raw is not null and jsonb_typeof(v_raw) = 'number' and (v_raw #>> '{}')::numeric > 0 then
          v_score := (v_raw #>> '{}')::numeric / 5; v_evaluated := v_evaluated + 1;
        elsif v_raw = '"positive"'::jsonb then
          v_score := 1; v_evaluated := v_evaluated + 1;
        elsif v_raw = '"negative"'::jsonb then
          v_score := 0; v_evaluated := v_evaluated + 1;
        elsif v_raw = '"neutral"'::jsonb then
          -- Evaluated, but deliberately excluded from the V1 score denominator.
          v_evaluated := v_evaluated + 1; continue;
        else
          -- The participant's own answer, under today's key or (purchase) its
          -- pre-unification alias, as foldLegacyCheckAliases reads it.
          v_raw := v_checks -> v_key;
          if v_raw is null and v_purchase then
            v_raw := v_checks -> (case v_key
              when 'location:Parks nearby' then 'location:Parks Nearby'
              when 'features:Home office' then 'features:Home Office'
              when 'features:Central air' then 'features:Central Air'
              when 'features:Primary ensuite' then 'features:Primary Ensuite'
              when 'features:First-floor laundry' then 'features:First-Floor Laundry'
              when 'features:Guest / In-Law Suite' then 'features:Guest suite'
              when 'exterior:Fenced yard' then 'exterior:Fenced Yard'
              when 'exterior:Patio / deck' then 'exterior:Patio / Deck / Outdoor Living'
            end);
          end if;
          if v_raw = 'true'::jsonb then v_score := 1; v_evaluated := v_evaluated + 1;
          elsif v_raw = '"no"'::jsonb then v_score := 0; v_evaluated := v_evaluated + 1;
          else
            -- No Yes / No of their own: an exact Home Fact answers, or nothing
            -- does (src/lib/homeFactCriteria.js, the same table).
            v_fact := case
              -- One Garage criterion; the qualifier only decides which type fulfils it.
              when v_key = 'exterior:Garage' then case
                when v_garage_absent and v_garage_present then null
                when v_garage_absent then 0
                when not v_garage_present then null
                when v_garage_pref = 'any' then 1
                when v_home.garage_type = v_garage_pref then 1
                when v_home.garage_type in ('attached', 'detached') then 0
              end
              -- A contradiction (one basement field says none, the other describes
              -- a basement) answers nothing, except that unfinished is never finished.
              when v_key in ('features:Finished basement', 'features:Finished Basement') then case
                when v_home.basement_condition = 'unfinished' then 0
                when (v_home.basement_style = 'none' and v_home.basement_condition in ('finished', 'unfinished', 'partially_finished'))
                  or (v_home.basement_condition = 'none' and v_home.basement_style in ('traditional', 'gardenview', 'walkout')) then null
                when v_home.basement_condition = 'finished' then 1
                when v_home.basement_condition = 'none' or v_home.basement_style = 'none' then 0
              end
              -- An affirmative wish for no garage / no basement: the exact opposite of
              -- a confirmed one, for any garage type. A missing fact is Unknown.
              when v_purchase and v_key = 'exterior:No Garage' then case
                when v_garage_absent and v_garage_present then null
                when v_garage_absent then 1
                when v_garage_present then 0
              end
              when v_purchase and v_key = 'features:No Basement' then case
                when (v_home.basement_style = 'none' and v_home.basement_condition in ('finished', 'unfinished', 'partially_finished'))
                  or (v_home.basement_condition = 'none' and v_home.basement_style in ('traditional', 'gardenview', 'walkout')) then null
                when v_home.basement_condition = 'none' or v_home.basement_style = 'none' then 1
                when v_home.basement_condition in ('finished', 'unfinished', 'partially_finished')
                  or v_home.basement_style in ('traditional', 'gardenview', 'walkout') then 0
              end
              when v_key in ('features:Walkout basement', 'features:Walkout Basement') then case
                when (v_home.basement_style = 'none' and v_home.basement_condition in ('finished', 'unfinished', 'partially_finished'))
                  or (v_home.basement_condition = 'none' and v_home.basement_style in ('traditional', 'gardenview', 'walkout')) then null
                when v_home.basement_style = 'walkout' then 1
                when v_home.basement_style = 'none' or v_home.basement_condition = 'none' then 0
              end
              when v_key in ('features:First-floor laundry', 'features:First-Floor Laundry') then case when v_home.laundry_location = 'first_floor' then 1 end
              when v_key = 'features:Second-Floor Laundry' then case when v_home.laundry_location = 'second_floor' then 1 end
              when v_key = 'features:First-Floor Primary' then case v_home.primary_bedroom_location when 'Main Floor' then 1 when 'Upstairs' then 0 end
              -- A confirmed HOA status decides; a $0 fee alone never proves No HOA.
              when v_key = 'location:No HOA' then case
                when v_home.has_hoa then 0
                when not v_home.has_hoa then case when v_home.hoa_fee_monthly > 0 then null else 1 end
                when v_home.hoa_fee_monthly > 0 then 0
              end
              -- Central Air from Cooling: only an explicit reading; anything else is Unknown.
              when v_key in ('features:Central air', 'features:Central Air') then case
                when coalesce(v_home.cooling, '') !~ '\S' then null
                when v_home.cooling ~* '^\s*(none|no|no cooling|no (central )?(air|a/c|ac|air conditioning))\s*$' then 0
                when v_home.cooling ~* '\mcentral\M' and v_home.cooling !~* '\m(no|not|none|without|evaporative|swamp|possibly|possible|maybe|unknown|unclear|unverified|tbd)\M|\?' then 1
              end
            end;
            if v_fact is null then continue; end if;
            v_score := v_fact; v_evaluated := v_evaluated + 1;
          end if;
        end if;
        v_weight := case v_tier when 'must' then 4 when 'important' then 2 else 1 end;
        v_total_weight := v_total_weight + v_weight; v_weighted_sum := v_weighted_sum + v_score * v_weight;
      end loop;
    end loop;

    -- Only opposing, actually-evaluated experiential reactions are projected.
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', r.key, 'label', split_part(r.key, ':', 2),
      'youLiked', (c.value #>> '{}')::numeric >= 3,
      'coBuyerLiked', (r.value #>> '{}')::numeric >= 3
    ) order by r.key), '[]'::jsonb)
    into v_differences
    from jsonb_each(coalesce(v_state.ratings, v_legacy_ratings)) r
    join jsonb_each(coalesce(v_caller_state.ratings,
      case when v_home.user_id = v_caller then v_home.ratings else '{}'::jsonb end)) c on c.key = r.key
    where r.key = any(array[
      'homeFeel:Overall Condition','homeFeel:Layout / Flow','homeFeel:Natural Light','homeFeel:Character / Charm','homeFeel:Room Sizes','homeFeel:Openness / Ceiling Height','homeFeel:Privacy',
      'location:Neighborhood','location:Immediate Street / Surroundings','exterior:Yard','exterior:Privacy','exterior:Exterior Condition','exterior:Landscaping','exterior:Outdoor Space','exterior:Noise Level'
    ]) and jsonb_typeof(r.value) = 'number' and jsonb_typeof(c.value) = 'number'
      and (r.value #>> '{}')::numeric > 0 and (c.value #>> '{}')::numeric > 0
      and ((r.value #>> '{}')::numeric >= 3) <> ((c.value #>> '{}')::numeric >= 3);

    home_id := v_home.id;
    selected_count := v_selected;
    evaluated_count := v_evaluated;
    pct := case when v_evaluated > 0 and v_total_weight > 0 then round(v_weighted_sum / v_total_weight * 100)::integer else null end;
    overall_feeling := nullif(coalesce(v_state.ratings, v_legacy_ratings) ->> 'tour:overall', '')::integer;
    different_takes := v_differences;
    return next;
  end loop;
end;
$$;

revoke all on function public.resolve_cobuyer_compare_perspectives(uuid, uuid[]) from public;
revoke execute on function public.resolve_cobuyer_compare_perspectives(uuid, uuid[]) from anon;
revoke execute on function public.resolve_cobuyer_compare_perspectives(uuid, uuid[]) from service_role;
grant execute on function public.resolve_cobuyer_compare_perspectives(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
