# PI-0 source-to-criterion coverage matrix

● = the source can supply evidence for the criterion (existing or hypothetical; see the code legend). Generated from `criterion-inventory.json`.

## Legend and reach

| Source | Code | Criteria it can inform (all rows) | Offered to Buy |
|---|---|---:|---:|
| RentCast field used | RC | 12 | 10 |
| RentCast field stored, unused | RCs | 17 | 13 |
| RentCast endpoint not called | RCn | 1 | 0 |
| Pasted text → field | TX | 7 | 7 |
| Pasted text → shared fact (auto) | TXa | 3 | 0 |
| Pasted text → personal suggestion | TXp | 29 | 18 |
| Pasted text → Home Fact suggestion | TXh | 8 | 7 |
| Pasted text: new concept needed | TXn | 36 | 27 |
| Home Fact wired to Match | HF | 12 | 12 |
| Google Geocoding / Routes (existing) | GR | 21 | 12 |
| Google Places Nearby (new) | GP | 19 | 11 |
| Open geodata (new) | GEO | 16 | 14 |
| Parcel / public records (new) | PAR | 8 | 7 |
| School data (new) | SCH | 3 | 1 |
| Floor-plan analysis (PR #166, unmerged) | FP | 31 | 25 |
| Photo analysis (new) | PH | 38 | 32 |
| Buyer Yes/No answer | BA | 108 | 62 |
| After-tour response | TR | 17 | 0 |

## Matrix

| PI | Criterion | Class | RC | RCs | RCn | TX | TXa | TXp | TXh | TXn | HF | GR | GP | GEO | PAR | SCH | FP | PH | BA | TR |
|---|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| PI-001 | Budget (V9) | A | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| PI-002 | Bedrooms (V9) | A | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| PI-003 | Bathrooms (V9) | A | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| PI-004 | Square feet (V9) | A | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| PI-005 | Lot size (V9) | A | ● |  |  | ● |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |
| PI-006 | Garage spaces (V9 Step 1) | A | ● |  |  | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |
| PI-007 | Home type: Single Family / Condominium / Multi-Family (Buy) | A | ● |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
| PI-008 | Home Layout: Ranch / Two-Story / Split Level / Other | B |  | ● |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |  |  |
| PI-009 | Home Condition: New Construction / Move-in Ready / Renovation Potential | D |  | ● |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  |  |
| PI-010 | Primary bedroom: Main Floor / Upstairs | D |  | ● |  |  |  |  | ● |  | ● |  |  |  |  |  | ● |  |  |  |
| PI-011 | Secondary bedrooms: Same Floor / Split Between Floors | D |  | ● |  |  |  |  |  |  | ● |  |  |  |  |  | ● |  |  |  |
| PI-012 | Cul-de-Sac | C |  |  |  |  |  |  |  | ● |  |  |  | ● |  |  |  |  | ● |  |
| PI-013 | Sidewalks | D |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  | ● | ● |  |
| PI-014 | Low-Traffic Street | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  | ● |  |
| PI-015 | Walkable Neighborhood | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-016 | Near Water | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  | ● |  |
| PI-017 | Wooded Setting | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  | ● | ● |  |
| PI-018 | Mature Trees | D |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  | ● | ● |  |
| PI-019 | Walkable Schools | C |  |  |  |  |  |  |  |  |  | ● |  |  |  | ● |  |  | ● |  |
| PI-020 | No HOA | A | ● |  |  |  |  |  |  | ● | ● |  |  |  | ● |  |  |  | ● |  |
| PI-021 | Tree-Lined Street | D |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  | ● | ● |  |
| PI-022 | A waterfront setting | C |  | ● |  |  |  |  |  | ● |  |  |  | ● | ● |  |  |  | ● |  |
| PI-023 | Great schools (Rent onboarding chip) | C |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |  | ● |  |
| PI-024 | Walkable to town | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-025 | Parks Nearby | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-026 | Quiet Street | D |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  | ● |  |
| PI-027 | Bustling Street | D |  |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  | ● |  |
| PI-028 | Groceries Nearby | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-029 | Dog Parks Nearby | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-030 | Restaurants / Coffee / Shopping Nearby | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-031 | Walkability | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-032 | Immediate Street / Surroundings | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-033 | Surrounding neighborhood | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-034 | Charming Neighborhood | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-035 | Overall Location | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-036 | Near downtown area | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  | ● |  |
| PI-037 | Schools | D |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  |  | ● |  |
| PI-038 | Commute (Places with a maximum drive time) | A |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |
| PI-039 | Important destinations (V9 Step 2: name, address, "Within N minutes") | B |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |
| PI-040 | Proximity to Family / Friends | C |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  |
| PI-041 | Tenant Appeal | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-042 | Kitchen Island | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● | ● | ● |  |
| PI-043 | Countertop seating (V9) | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-044 | Stainless Steel Appliances | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-045 | Walk-in pantry (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-046 | Windows overlooking the yard | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-047 | Eat-in kitchen or nook (V9) | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-048 | Designated dining room (V9) | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-049 | Pantry | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-050 | Guest bedroom (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-051 | Guest / In-Law Suite | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-052 | Home office (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-053 | Playroom | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-054 | Mudroom | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-055 | Private primary bathroom (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-056 | Walk-in closet (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-057 | Extra Bedroom | B | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-058 | Additional Living Space | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-059 | Double Vanity | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● | ● | ● |  |
| PI-060 | Soaking Tub | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-061 | Separate Shower / Tub | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● | ● | ● |  |
| PI-062 | Linen Closet | D |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-063 | Private Toilet | D |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● | ● | ● |  |
| PI-064 | Full basement | D |  | ● |  |  |  |  |  | ● |  |  |  |  | ● |  |  |  | ● |  |
| PI-065 | Finished basement (V9) | D |  | ● |  |  |  | ● | ● |  | ● |  |  |  | ● |  |  |  | ● |  |
| PI-066 | Walkout basement (V9) | D |  | ● |  |  |  | ● | ● |  | ● |  |  |  |  |  | ● |  | ● |  |
| PI-067 | Basement | D |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-068 | Basement Storage | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-069 | Basement Bedroom | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-070 | Single-floor living | B |  | ● |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-071 | Main floor bedroom (V9) | D |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-072 | First-Floor Primary | D |  | ● |  |  |  | ● | ● |  | ● |  |  |  |  |  | ● |  | ● |  |
| PI-073 | Main Floor Laundry | D |  |  |  |  |  | ● | ● |  | ● |  |  |  |  |  | ● |  | ● |  |
| PI-074 | Second-Floor Laundry | D |  |  |  |  |  | ● |  |  | ● |  |  |  |  |  | ● |  | ● |  |
| PI-075 | ADA accessibility | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-076 | Central Air | A | ● |  |  |  |  | ● |  |  | ● |  |  |  |  |  |  |  | ● |  |
| PI-077 | Fireplace | D |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  | ● | ● | ● |  |
| PI-078 | High ceilings (V9) | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-079 | Hardwood floors (V9) | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-080 | Dishwasher | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-081 | In-Unit Laundry | A |  |  |  |  | ● |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-082 | Pet-Friendly | A |  |  |  |  | ● |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-083 | Utilities included | A |  |  |  |  | ● |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-084 | Updated kitchen | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-085 | Updated bathrooms | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-086 | Updated interior | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-087 | Original architectural details | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-088 | Exposed brick or beams | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-089 | Large windows (V9) | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-090 | Built-in Shelving | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-091 | Garage | A | ● |  |  |  |  |  | ● |  | ● |  |  |  |  |  |  |  | ● |  |
| PI-092 | Attached Garage | B |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-093 | Workshop | E |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-094 | Workbench | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-095 | Garage Extension | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-096 | Door to Backyard | D |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● | ● | ● |  |
| PI-097 | Parking | B |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-098 | Off-street parking | B |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-099 | Private Garage | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-100 | Patio or deck (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-101 | Front Porch | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-102 | Swimming pool (V9) | D |  | ● |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-103 | Room for Entertaining | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-104 | Fire Pit | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  | ● | ● |  |
| PI-105 | Space for gardening (V9) | E |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |  | ● | ● |  |
| PI-106 | Screened-in Porch | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  | ● |  | ● |  |
| PI-107 | Fenced yard (V9) | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-108 | Privacy Fence | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-109 | Unfenced Yard | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  | ● | ● |  |
| PI-110 | A spacious open lawn | D |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |  | ● | ● |  |
| PI-111 | Big backyard (Rent chip) | D |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |  | ● | ● |  |
| PI-112 | Landscaping | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-113 | Elevator | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-114 | Fitness center | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-115 | Secure entry | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-116 | Building Amenities | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-117 | Outdoor space | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-118 | Yard | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-119 | Yard Privacy | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-120 | Privacy from Neighbors | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-121 | Quiet community (Apartment chip) | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-122 | Curb Appeal | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-123 | Exterior Condition | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-124 | Overall Condition | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-125 | Layout / Flow | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-126 | Natural Light | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-127 | Character / Charm | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-128 | Room Sizes | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-129 | Openness / Ceiling Height | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-130 | Storage | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-131 | Social community | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-132 | On-site management | D |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |  | ● |  |
| PI-133 | Separate Utilities | D |  |  |  |  |  | ● |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-134 | Unit Configuration | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-135 | Rental Income Potential | C |  |  | ● |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  |
| PI-136 | Property Condition | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-137 | Owner-Occupancy Suitability | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| PI-138 | Add your own (any typed Yes/No feature) | E |  |  |  |  |  |  |  |  |  |  |  |  |  |  | ● |  | ● |  |
| PI-139 | Small town | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-140 | Suburban | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-141 | Urban | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-142 | Rural | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-143 | Lakeside / waterfront | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-144 | Restaurants and nightlife (Dining & nightlife) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-145 | Farmers markets and community events (Markets & events) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-146 | Parks and walking trails (Parks & trails) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-147 | Lakes, rivers and beaches (Lakes, rivers & beaches) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-148 | Groceries and everyday errands (Groceries & errands) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-149 | Libraries and cultural spaces (Libraries & culture) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-150 | Public transportation (Public transit) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-151 | Playgrounds and family activities (Playgrounds & family) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-152 | Dog parks and pet-friendly spaces (Dog parks & pet spaces) | C |  |  |  |  |  |  |  |  |  | ● | ● |  |  |  |  |  |  |  |
| PI-153 | A buyer's own amenity (typed) | D |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |  |
| PI-154 | Where are you looking? (cities, neighborhoods, ZIP codes, school districts) | C |  |  |  |  |  |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| PI-155 | Investment property types | B | ● |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |  |
