# PI-0 coverage summary

Generated from `criterion-inventory.json` (155 canonical rows). Each row has exactly one primary class, so counts never double-count. Context rows (collected but never scored) are counted separately and excluded from the scored universes.

## By universe

| Universe | Total | A Automated | B Existing data unused | C New logic / integration | D Assisted | E Human |
|---|---:|---:|---:|---:|---:|---:|
| All-criteria Home to Buy buyer (offered, scored) | 73 | 10 (13.7%) | 2 (2.7%) | 7 (9.6%) | 45 (61.6%) | 9 (12.3%) |
| Home to Rent (offered, scored) | 46 | 11 (23.9%) | 3 (6.5%) | 8 (17.4%) | 23 (50.0%) | 1 (2.2%) |
| Apartment to Rent (offered, scored) | 53 | 10 (18.9%) | 2 (3.8%) | 5 (9.4%) | 21 (39.6%) | 15 (28.3%) |
| Legacy only (still supported, not offered) | 22 | 1 (4.5%) | 1 (4.5%) | 3 (13.6%) | 5 (22.7%) | 12 (54.5%) |
| All unique scored-capable criteria | 137 | 14 (10.2%) | 6 (4.4%) | 17 (12.4%) | 63 (46.0%) | 37 (27.0%) |
| Context collected but never scored | 18 | 0 (0.0%) | 2 (11.1%) | 15 (83.3%) | 1 (5.6%) | 0 (0.0%) |

## By criterion category (all rows)

| Criterion category | Total | A | B | C | D | E | Offered to Buy |
|---|---:|---:|---:|---:|---:|---:|---:|
| Essentials | 6 | 6 | 0 | 0 | 0 | 0 | 6 |
| Garage & parking | 10 | 2 | 3 | 0 | 3 | 2 | 6 |
| Layout & function | 9 | 0 | 2 | 0 | 6 | 1 | 9 |
| Condition | 4 | 0 | 0 | 0 | 1 | 3 | 1 |
| Neighborhood & street | 10 | 0 | 0 | 3 | 4 | 3 | 5 |
| Location & proximity | 13 | 1 | 1 | 11 | 0 | 0 | 4 |
| Outdoor | 14 | 0 | 0 | 0 | 11 | 3 | 12 |
| Schools | 3 | 0 | 0 | 2 | 1 | 0 | 1 |
| Cost & ownership | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| Experiential (after tour) | 17 | 0 | 0 | 0 | 0 | 17 | 0 |
| Investment | 4 | 0 | 0 | 1 | 1 | 2 | 0 |
| Kitchen | 8 | 0 | 0 | 0 | 7 | 1 | 7 |
| Lifestyle spaces | 8 | 0 | 1 | 0 | 6 | 1 | 4 |
| Bath | 6 | 0 | 0 | 0 | 6 | 0 | 6 |
| Basement | 6 | 0 | 0 | 0 | 6 | 0 | 4 |
| Systems | 3 | 1 | 0 | 0 | 2 | 0 | 2 |
| Architectural | 6 | 0 | 0 | 0 | 4 | 2 | 6 |
| Rental terms & building | 9 | 3 | 0 | 0 | 5 | 1 | 0 |
| Custom | 1 | 0 | 0 | 0 | 0 | 1 | 0 |
| Context (unscored) | 17 | 0 | 1 | 15 | 1 | 0 | 16 |

## Criteria that need buyer-provided thresholds or destinations before automation

| PI | Criterion | Buyer input needed | Class |
|---|---|---|---|
| PI-001 | Budget (V9) | Buyer budget value | A |
| PI-002 | Bedrooms (V9) | Buyer minimum | A |
| PI-003 | Bathrooms (V9) | Buyer minimum | A |
| PI-004 | Square feet (V9) | Buyer target | A |
| PI-005 | Lot size (V9) | Buyer target | A |
| PI-006 | Garage spaces (V9 Step 1) | Buyer minimum | A |
| PI-007 | Home type: Single Family / Condominium / Multi-Family (Buy) | Buyer choices | A |
| PI-015 | Walkable Neighborhood | Distance/time threshold (product default or buyer) | C |
| PI-016 | Near Water | Distance threshold | C |
| PI-017 | Wooded Setting | Canopy threshold (product) | C |
| PI-019 | Walkable Schools | Walking-time threshold; which school level | C |
| PI-023 | Great schools (Rent onboarding chip) | Buyer-defined threshold / schools | C |
| PI-024 | Walkable to town | Distance/time threshold (product default or buyer) | C |
| PI-025 | Parks Nearby | Distance/time threshold (product default or buyer) | C |
| PI-028 | Groceries Nearby | Distance/time threshold (product default or buyer) | C |
| PI-029 | Dog Parks Nearby | Distance/time threshold (product default or buyer) | C |
| PI-030 | Restaurants / Coffee / Shopping Nearby | Distance/time threshold (product default or buyer) | C |
| PI-031 | Walkability | Distance/time threshold (product default or buyer) | C |
| PI-036 | Near downtown area | Distance/time threshold (product default or buyer) | C |
| PI-037 | Schools | Buyer must name target schools/district | D |
| PI-038 | Commute (Places with a maximum drive time) | Buyer destination + max minutes | A |
| PI-039 | Important destinations (V9 Step 2: name, address, "Within N minutes") | Buyer destination + limit | B |
| PI-040 | Proximity to Family / Friends | Destination + threshold | C |
| PI-081 | In-Unit Laundry | Pasted listing text | A |
| PI-082 | Pet-Friendly | Pasted listing text | A |
| PI-083 | Utilities included | Pasted listing text | A |
| PI-135 | Rental Income Potential | Buyer yield threshold | C |
| PI-144 | Restaurants and nightlife (Dining & nightlife) | Distance threshold | C |
| PI-145 | Farmers markets and community events (Markets & events) | Distance threshold | C |
| PI-146 | Parks and walking trails (Parks & trails) | Distance threshold | C |
| PI-147 | Lakes, rivers and beaches (Lakes, rivers & beaches) | Distance threshold | C |
| PI-148 | Groceries and everyday errands (Groceries & errands) | Distance threshold | C |
| PI-149 | Libraries and cultural spaces (Libraries & culture) | Distance threshold | C |
| PI-150 | Public transportation (Public transit) | Distance threshold | C |
| PI-151 | Playgrounds and family activities (Playgrounds & family) | Distance threshold | C |
| PI-152 | Dog parks and pet-friendly spaces (Dog parks & pet spaces) | Distance threshold | C |
