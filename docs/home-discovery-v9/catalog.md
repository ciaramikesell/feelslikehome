# Home Discovery V9.0 — canonical catalog

The 47 presets the catalog knows and the scoring identity each one maps to: the 24 standard features of Step 2's gallery, the 10 garage, basement and yard choices of Step 1, and 13 from earlier revisions, kept so existing choices and typed text keep their name and meaning. The source of truth is `src/lib/homeDiscoveryCatalog.js`, and `test/home-discovery-v9-catalog.test.js` pins it.

This PR is a catalog and a dormant flag only:

- nothing in the app reads the catalog or `FLH_HOME_DISCOVERY_V9` yet;
- onboarding, My Search and Match behave exactly as before;
- no stored preference is migrated, renamed or rewritten.

## 1. How a preset maps to Match

- **Identity.** A preset's **identity** is the `category:label` key Match already reads, for example `features:Kitchen Island`.
  - The V9 wording ("Island/Peninsula") is presentation only.
  - Existing identities are reused exactly as stored.
- **Selection.** Selecting a preset will write a tier under that identity, exactly as My Search does today (`addCriterion`). For every preset, the tests check three things in the JS scorer: once selected it is a Match criterion; with no answer it stays Unknown; Yes and No score as met and missed. It is also stored under a tier the SQL co-buyer scorer reads, with no retired skip and no alias fold.
- **Retired identities are never reused.** `RETIRED_PURCHASE_BUILT_IN_KEYS` are silently ignored by both scorers. Neither they, nor case or spacing variants of them, nor legacy aliases that fold onto another key, appear in the catalog.
- **Garage.** Attached garage and Detached garage are one existing criterion, `exterior:Garage`, plus its existing qualifier `garagePreference`. Choosing both means either type is fine (qualifier `any`). The garage is counted once, never twice.

**Identity status:**

| Status | Meaning |
|---|---|
| catalog | Offered in today's Home to Buy catalog |
| active_unoffered | Scored by both scorers today but not offered to buyers. Re-offering it is a later, separate change |
| existing_custom | Created today as a buyer's own Yes / No priority by Mobile Priority Onboarding V3 (`source: 'custom'`) |
| new | A new canonical identity V9 introduces. Selecting it is already scored like any buyer-answered Yes / No priority. It is not offered anywhere yet |

**Evidence:**

- **Buyer** — every preset can be answered Yes / No / Unknown by the buyer on each home.
- **Home Fact** — a shared Home Fact answers it exactly today (`homeFactCriteria.js`). The buyer's own answer still wins.
- **Listing text** — pasted listing text can *suggest* an answer that the buyer confirms (`listingTextAnswers.js`).

Nothing else answers a preset. It stays Unknown until someone answers it.

## 2. Matrix

| Group | Preset | Identity | Status | Evidence | Image | Relationships |
|---|---|---|---|---|---|---|
| Functionality | Single-floor living | `features:Single-Floor Living` | new | Buyer | photo `single-floor-living` | overlaps Main-floor bedroom; never written to Home Layout |
| Functionality | Main-floor bedroom | `features:First-Floor Bedroom` | catalog | Buyer · Listing text | photo `first-floor-bedroom` | not `features:First-Floor Primary` |
| Functionality | Accessibility features | `features:ADA Accessibility` | new | Buyer | photo `accessibility-features` | — |
| The Basics | No garage | `exterior:No Garage` | new | Buyer · Home Fact | none (not a card) | never with a garage or a capacity |
| The Basics | No basement | `features:No Basement` | new | Buyer · Home Fact | none (not a card) | never with Full, Finished or Walkout; not retired `features:Basement` |
| The Basics | Full basement | `features:Full Basement` | new | Buyer | none (not a card) | not retired `features:Basement`; overlaps Finished / Walkout |
| The Basics | Finished basement | `features:Finished basement` | catalog | Buyer · Home Fact · Listing text | photo `finished-basement` | overlaps Walkout basement |
| The Basics | Walkout basement | `features:Walkout basement` | catalog | Buyer · Home Fact · Listing text | photo `walkout-basement` | overlaps Finished basement |
| Living Spaces | Home office | `features:Home office` | catalog | Buyer · Listing text | photo `home-office` | — |
| Living Spaces | Guest bedroom | `features:Guest Bedroom` | active_unoffered | Buyer · Listing text | photo `extra-bedroom` | not `features:Guest / In-Law Suite` |
| Living Spaces | Private primary bathroom | `features:Primary ensuite` | catalog | Buyer · Listing text | photo `primary-ensuite` | — |
| Living Spaces | Walk-in closet | `features:Walk-in Closets` | new | Buyer | photo `walk-in-closet` | not retired `features:Walk-In Closet` |
| Living Spaces | Laundry room | `features:Laundry Room` | new | Buyer | photo `first-floor-laundry` | not `features:Main Floor Laundry` |
| Living Spaces | Dedicated dining room | `features:Formal Dining Room` | catalog | Buyer | photo `formal-dining` | overlaps Eat-in kitchen |
| Kitchen | Walk-in pantry | `features:Walk-in Pantry` | catalog | Buyer · Listing text | photo `walk-in-pantry` | not retired `features:Pantry` |
| Kitchen | Island/Peninsula | `features:Kitchen Island` | catalog | Buyer | photo `kitchen-island` | overlaps Countertop seating |
| Kitchen | Eat-in kitchen | `features:Eat-in Kitchen` | catalog | Buyer | photo `eat-in-kitchen` | overlaps Dedicated dining room |
| Architectural Details | High ceilings | `features:High Ceilings` | catalog | Buyer | photo `high-ceilings` | not retired `homeFeel:Openness / Ceiling Height` |
| Architectural Details | Fireplace | `features:Fireplace` | catalog | Buyer · Listing text | photo `fireplace` | — |
| Architectural Details | Architectural character | `features:Architectural Character` | new | Buyer | photo `built-in-shelving` | not `features:Original Architectural Details`, not retired `homeFeel:Character / Charm` |
| The Basics | Fenced yard | `exterior:Fenced yard` | catalog | Buyer · Listing text | photo `fenced-yard` | not `exterior:Privacy Fencing` |
| The Basics | Privacy fence | `exterior:Privacy Fencing` | catalog | Buyer · Listing text | none (not a card) | not `location:Privacy`; may be wanted with Fenced yard |
| The Basics | Unfenced yard | `exterior:Unfenced Yard` | catalog | Buyer · Listing text | none (not a card) | excludes Fenced yard and Privacy fence |
| Outdoor Living | Patio/Deck | `exterior:Patio / deck` | catalog | Buyer · Listing text | photo `deck-patio` | — |
| Outdoor Living | Swimming pool | `exterior:Pool` | catalog | Buyer · Listing text | photo `pool` | — |
| Outdoor Living | Front porch | `exterior:Front porch` | catalog | Buyer | photo `front-porch` | — |
| The Basics | Attached garage | `exterior:Garage` + qualifier `attached` | catalog | Buyer · Home Fact | photo `garage-attached` | alternative Detached garage; not `exterior:Attached garage` |
| The Basics | Detached garage | `exterior:Garage` + qualifier `detached` | catalog | Buyer · Home Fact | photo `garage-detached` | alternative Attached garage; not `exterior:Detached garage` |
| Location & Neighborhood | Cul-de-sac | `location:Cul-de-Sac` | catalog | Buyer | photo `cul-de-sac` | — |
| Location & Neighborhood | Walkable neighborhood | `location:Walkable Neighborhood` | catalog | Buyer | photo `sidewalks` | never inferred from an address |
| Location & Neighborhood | Low-traffic street | `location:Low-Traffic Street` | catalog | Buyer | photo `low-traffic-street` | — |
| Location & Neighborhood | No HOA | `location:No HOA` | catalog | Buyer · Home Fact | photo `no-hoa` | missing HOA information stays Unknown |
| Location & Neighborhood | Public transportation access | `location:Public Transportation Access` | new | Buyer | photo `public-transportation-access` | not the unscored amenity `public_transit` |
| Location & Neighborhood | Nearby Parks & Trails | `location:Parks nearby` | active_unoffered | Buyer | photo `parks-nearby` (stand-in; `nearby-parks-and-trails.jpg` awaited) | not the unscored amenity `parks_trails` |
| Kept, not standard | Privacy | `location:Privacy` | new | Buyer | none (not a card) | not retired `homeFeel:Privacy`, not `exterior:Privacy`, not `exterior:Privacy Fencing` |
| Kept, not standard | Countertop seating | `features:Countertop Seating` | existing_custom | Buyer | photo `countertop-seating` | overlaps Island/Peninsula |
| Kept, not standard | Windows overlooking the yard | `features:Windows Overlooking the Yard` | new | Buyer | none (icon AppWindow) | overlaps Large windows |
| Kept, not standard | Playroom | `features:Playroom` | new | Buyer | none (icon Sofa) | — |
| Kept, not standard | Mudroom | `features:Mudroom` | active_unoffered | Buyer · Listing text | none (icon Shirt) | **gated** until its Production scoring migration is verified |
| Kept, not standard | Workshop | `exterior:Workshop Space` | catalog | Buyer | photo `workbench` | not the V3 custom `exterior:Workbench` |
| Kept, not standard | A spacious open lawn | `exterior:Open Lawn` | new | Buyer | none (icon TreeDeciduous) | not `exterior:Large backyard`, not retired `exterior:Yard`, not lot size |
| Kept, not standard | A waterfront setting | `location:Waterfront` | new | Buyer | none (icon Waves) | not `location:Near waterfront` ("Near Water") |
| Kept, not standard | Space for gardening | `exterior:Garden Space` | catalog | Buyer | photo `garden` | — |
| Kept, not standard | Original architectural details | `features:Original Architectural Details` | new | Buyer | none (icon Library) | not retired `homeFeel:Character / Charm` |
| Kept, not standard | Large windows | `features:Large Windows` | existing_custom | Buyer | photo `large-windows` | not retired `homeFeel:Natural Light` |
| Kept, not standard | Hardwood floors | `features:Hardwood Flooring` | new | Buyer | none (icon Layers) | not retired `features:Hardwood Floors` |
| Kept, not standard | Exposed brick or beams | `features:Exposed Brick or Beams` | new | Buyer | none (icon Warehouse) | — |

**Totals:**

- Status: 25 catalog, 3 active_unoffered, 2 existing_custom, 17 new.
- Evidence: 7 presets can be answered by a Home Fact today (No garage, No basement, Finished basement, Walkout basement, Attached garage, Detached garage, No HOA). 14 can get a listing-text suggestion. Every preset can be answered by the buyer.
- Images: 34 have photographs, including all 24 cards. 13 have none and are not cards.

## 3. Follow-up work this catalog documents (none is built here)

### 3.1 New canonical identities (17)

`features:Windows Overlooking the Yard`, `features:Playroom`, `features:Walk-in Closets`, `features:Laundry Room`, `exterior:No Garage`, `features:No Basement`, `features:Full Basement`, `features:Single-Floor Living`, `features:ADA Accessibility`, `exterior:Open Lawn`, `location:Waterfront`, `features:Architectural Character`, `features:Original Architectural Details`, `features:Hardwood Flooring`, `features:Exposed Brick or Beams`, `location:Public Transportation Access`, `location:Privacy`.

- Each is a plain Yes / No priority, so both scorers already count it once selected. No Match change is needed to score them.
- Adding them to the offered catalog (`getItemlistCategories`) and to My Search's choices is a later, flag-gated change.
- **Walk-in closet** and **Hardwood floors** use new labels on purpose. The existing `features:Walk-In Closet` and `features:Hardwood Floors` are retired purchase identities that both scorers ignore. Reusing them (or a case variant of them) would make the choice silently not count. Un-retiring them instead would need a Match parity migration and would revive earlier buyers' retired selections; that is not done here.
- **A waterfront setting** is new rather than the existing `location:Near waterfront`, shown as "Near Water". Being near water and being on the water are different requirements, and buyers who chose Near Water keep it unchanged.

### 3.2 Re-offering existing identities (2)

**Guest bedroom** (`features:Guest Bedroom`, listed in `BUY_CATALOG_RETIRED_OFFERINGS`) and **Mudroom** (`features:Mudroom`, restored to both scorers by `2026-10-15-cobuyer-compare-mudroom-parity.sql`) are scored today but not offered to buyers. V9 offering them is a later catalog change. **Mudroom is gated** in the catalog (`availability: gated`, `gatedPresets()`): it is not offered until the Mudroom parity migration is verified in Production.

### 3.3 V3 custom identities (2)

**Countertop seating** and **Large windows** are stored today as a buyer's own priority (`source: 'custom'`). V9 keeps those exact identities, so anyone who already chose them keeps their choice and answers.

### 3.4 Home Facts or listing support that would let FLH verify more

| Preset | What it would take | Today |
|---|---|---|
| Full basement | A Home Facts basement-extent field (full / partial / none) and its Match reading in both scorers | Buyer only |
| Single-floor living | A Home Facts reading from stories / Ranch layout (RentCast already records `floorCount` as a listing fact for review), without bringing back the removed Home Layout question | Buyer only |
| Walk-in closet | A listing-text concept for the new identity (the existing `walkInCloset` reading maps only the retired label) | Buyer only |
| Hardwood floors | A listing-text concept for the new identity (the import already keeps "hardwood floors" description evidence for review only) | Buyer only |
| Accessibility features | No reliable listing or Home Facts source; buyer-answered only | Buyer only |
| Attached / Detached garage | Already answered from Garage type and spaces (Home Facts) | Home Fact |

A Home Fact that answers Match is a scoring change. It needs a preflight and a JS = SQL parity migration, as for `2026-11-16-home-facts-match-fulfillment.sql`.

### 3.5 Images

Every standard card shows a founder photograph. One is a stand-in: Nearby Parks & Trails, until `nearby-parks-and-trails.jpg` is uploaded.

- Add each through `ONBOARDING_PHOTOS` and `scripts/visual/onboarding-card-images.mjs`.
- **Guest bedroom** uses the existing `extra-bedroom` photo and **Workshop** uses the `workbench` photo. A dedicated photo can replace either later.

## 4. Home Collection

`HOME_COLLECTION_BUCKETS` and `HOME_COLLECTION_POLICY` record the approved behaviour. The dormant Discovery foundations read them: private drafts, the collection operations and confirmation ([drafts-and-collection.md](./drafts-and-collection.md)). Only the flag-gated Discovery route reaches them ([work-package-a.md](./work-package-a.md)).

- **Buckets:** Fresh Picks (no tier yet), Must Have, Important and Nice to Have. These are the existing Match tiers `must`, `important` and `nice`.
- **Storage:** a private draft, visible to the buyer only.
- **Match:** the collection never affects Match before confirmation.
- **Confirmation:** anything unclassified becomes Important. Numbers marked as dealbreakers are Must Have. Existing manual priorities are preserved. The final review does not require re-ranking.
- **Interaction:** desktop drag-and-drop with an accessible alternative; mobile tap-to-move.

## 5. Release flag

`FLH_HOME_DISCOVERY_V9` uses the same off-by-default rules as the other server flags: only `on`, `true` or `1` turn it on.

- Work package A wires it: on, `/discovery` opens and Home to Buy onboarding starts there; off, `/discovery` is a 404 and nothing changes ([work-package-a.md](./work-package-a.md)).
- Keep it off in Production.
