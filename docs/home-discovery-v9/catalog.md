# Home Discovery V9.0 — canonical catalog

The approved 33 presets ([spec](./spec-v9.0.md) §4), on Steps 3–5 of the six-step sequence (spec revision 2: Outdoor and Architectural share Step 5) and the scoring identity each one maps to. The source of truth is `src/lib/homeDiscoveryCatalog.js`, and `test/home-discovery-v9-catalog.test.js` keeps that file, this document and the live app consistent.

This PR is a catalog and a dormant flag only:

- nothing in the app reads the catalog or `FLH_HOME_DISCOVERY_V9` yet;
- onboarding, My Search and Match behave exactly as before;
- no stored preference is migrated, renamed or rewritten.

## 1. How a preset maps to Match

- **Identity.** A preset's **identity** is the `category:label` key Match already reads, for example `features:Kitchen Island`.
  - The V9 wording ("Peninsula / island") is presentation only.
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

| Step | Section | Preset | Identity | Status | Evidence | Image | Relationships |
|---|---|---|---|---|---|---|---|
| 3 | Kitchen | Countertop seating | `features:Countertop Seating` | existing_custom | Buyer | photo `countertop-seating` | overlaps Peninsula / island |
| 3 | Kitchen | Peninsula / island | `features:Kitchen Island` | catalog | Buyer | photo `kitchen-island` | overlaps Countertop seating |
| 3 | Kitchen | Walk-in pantry | `features:Walk-in Pantry` | catalog | Buyer · Listing text | photo `walk-in-pantry` | not retired `features:Pantry` |
| 3 | Kitchen | Windows overlooking the yard | `features:Windows Overlooking the Yard` | new | Buyer | needed (icon AppWindow) | overlaps Large windows |
| 3 | Kitchen | Eat-in kitchen or nook | `features:Eat-in Kitchen` | catalog | Buyer | photo `eat-in-kitchen` | overlaps Designated dining room |
| 3 | Kitchen | Designated dining room | `features:Formal Dining Room` | catalog | Buyer | photo `formal-dining` | overlaps Eat-in kitchen or nook |
| 3 | Lifestyle spaces | Guest bedroom | `features:Guest Bedroom` | active_unoffered | Buyer · Listing text | photo `extra-bedroom` | not `features:Guest / In-Law Suite` |
| 3 | Lifestyle spaces | Home office | `features:Home office` | catalog | Buyer · Listing text | photo `home-office` | — |
| 3 | Lifestyle spaces | Playroom | `features:Playroom` | new | Buyer | needed (icon Sofa) | — |
| 3 | Lifestyle spaces | Mudroom | `features:Mudroom` | active_unoffered | Buyer · Listing text | needed (icon Shirt) | **gated** until its Production scoring migration is verified |
| 3 | Lifestyle spaces | Private primary bathroom | `features:Primary ensuite` | catalog | Buyer · Listing text | photo `primary-ensuite` | — |
| 3 | Lifestyle spaces | Walk-in closet | `features:Walk-in Closets` | new | Buyer | needed (icon Shirt) | not retired `features:Walk-In Closet` |
| 4 | Additional features | Full basement | `features:Full Basement` | new | Buyer | needed (icon Layers) | not retired `features:Basement`; overlaps Finished / Walkout |
| 4 | Additional features | Finished basement | `features:Finished basement` | catalog | Buyer · Home Fact · Listing text | photo `finished-basement` | overlaps Walkout basement |
| 4 | Additional features | Walkout basement | `features:Walkout basement` | catalog | Buyer · Home Fact · Listing text | photo `walkout-basement` | overlaps Finished basement |
| 4 | Additional features | Attached garage | `exterior:Garage` + qualifier `attached` | catalog | Buyer · Home Fact | photo `garage-attached` | alternative Detached garage; not `exterior:Attached garage` |
| 4 | Additional features | Detached garage | `exterior:Garage` + qualifier `detached` | catalog | Buyer · Home Fact | photo `garage-detached` | alternative Attached garage; not `exterior:Detached garage` |
| 4 | Additional features | Workshop | `exterior:Workshop Space` | catalog | Buyer | photo `workbench` | not the V3 custom `exterior:Workbench` |
| 4 | Functionality | Single-floor living | `features:Single-Floor Living` | new | Buyer | needed (icon Footprints) | overlaps Main floor bedroom; never written to Home Layout |
| 4 | Functionality | Main floor bedroom | `features:First-Floor Bedroom` | catalog | Buyer · Listing text | photo `first-floor-bedroom` | not `features:First-Floor Primary` |
| 4 | Functionality | ADA accessibility | `features:ADA Accessibility` | new | Buyer | needed (icon DoorOpen) | — |
| 5 | Outdoor | A spacious open lawn | `exterior:Open Lawn` | new | Buyer | needed (icon TreeDeciduous) | not `exterior:Large backyard`, not retired `exterior:Yard`, not lot size |
| 5 | Outdoor | Fenced yard | `exterior:Fenced yard` | catalog | Buyer · Listing text | photo `fenced-yard` | not `exterior:Privacy Fencing` |
| 5 | Outdoor | A waterfront setting | `location:Waterfront` | new | Buyer | needed (icon Waves) | not `location:Near waterfront` ("Near Water") |
| 5 | Outdoor | Space for gardening | `exterior:Garden Space` | catalog | Buyer | photo `garden` | — |
| 5 | Outdoor | Patio or deck | `exterior:Patio / deck` | catalog | Buyer · Listing text | photo `deck-patio` | — |
| 5 | Outdoor | Swimming pool | `exterior:Pool` | catalog | Buyer · Listing text | photo `pool` | — |
| 5 | Architectural | Original architectural details | `features:Original Architectural Details` | new | Buyer | needed (icon Library) | not retired `homeFeel:Character / Charm` |
| 5 | Architectural | High ceilings | `features:High Ceilings` | catalog | Buyer | photo `high-ceilings` | not retired `homeFeel:Openness / Ceiling Height` |
| 5 | Architectural | Large windows | `features:Large Windows` | existing_custom | Buyer | photo `large-windows` | not retired `homeFeel:Natural Light` |
| 5 | Architectural | Hardwood floors | `features:Hardwood Flooring` | new | Buyer | needed (icon Layers) | not retired `features:Hardwood Floors` |
| 5 | Architectural | Fireplace | `features:Fireplace` | catalog | Buyer · Listing text | photo `fireplace` | — |
| 5 | Architectural | Exposed brick or beams | `features:Exposed Brick or Beams` | new | Buyer | needed (icon Warehouse) | — |

**Totals:**

- Status: 16 catalog, 2 active_unoffered, 2 existing_custom, 11 new.
- Evidence: 4 presets can be answered by a Home Fact today (Finished basement, Walkout basement, Attached garage, Detached garage). 13 can get a listing-text suggestion. Every preset can be answered by the buyer.
- Images: 21 have founder photos. 12 need new photography and use an existing card icon until then.

## 3. Follow-up work this catalog documents (none is built here)

### 3.1 New canonical identities (11)

`features:Windows Overlooking the Yard`, `features:Playroom`, `features:Walk-in Closets`, `features:Full Basement`, `features:Single-Floor Living`, `features:ADA Accessibility`, `exterior:Open Lawn`, `location:Waterfront`, `features:Original Architectural Details`, `features:Hardwood Flooring`, `features:Exposed Brick or Beams`.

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
| ADA accessibility | No reliable listing or Home Facts source; buyer-answered only | Buyer only |
| Attached / Detached garage | Already answered from Garage type and spaces (Home Facts) | Home Fact |

A Home Fact that answers Match is a scoring change. It needs a preflight and a JS = SQL parity migration, as for `2026-11-16-home-facts-match-fulfillment.sql`.

### 3.5 Images

12 presets need founder photography: Windows overlooking the yard, Playroom, Mudroom, Walk-in closet, Full basement, Single-floor living, ADA accessibility, A spacious open lawn, A waterfront setting, Original architectural details, Hardwood floors and Exposed brick or beams.

- Add each through `ONBOARDING_PHOTOS` and `scripts/visual/onboarding-card-images.mjs`.
- **Guest bedroom** uses the existing `extra-bedroom` photo and **Workshop** uses the `workbench` photo. A dedicated photo can replace either later.

## 4. Home Collection

`HOME_COLLECTION_BUCKETS` and `HOME_COLLECTION_POLICY` record the approved behaviour. The dormant Discovery foundations read them: private drafts, the collection operations and confirmation ([drafts-and-collection.md](./drafts-and-collection.md)). Only the flag-gated Discovery route reaches them ([work-package-a.md](./work-package-a.md)).

- **Buckets:** Fresh Picks (no tier yet), Must Have, Important and Nice to Have. These are the existing Match tiers `must`, `important` and `nice`.
- **Storage:** a private draft, visible to the buyer only.
- **Match:** the collection never affects Match before confirmation.
- **Confirmation:** anything left in Fresh Picks becomes Important. Firm numbers are Must Have. Existing manual priorities are preserved. The final review does not require re-ranking.
- **Interaction:** desktop drag-and-drop with an accessible alternative; mobile tap-to-move.

## 5. Release flag

`FLH_HOME_DISCOVERY_V9` uses the same off-by-default rules as the other server flags: only `on`, `true` or `1` turn it on.

- Work package A wires it: on, `/discovery` opens and Home to Buy onboarding starts there; off, `/discovery` is a 404 and nothing changes ([work-package-a.md](./work-package-a.md)).
- Keep it off in Production.
