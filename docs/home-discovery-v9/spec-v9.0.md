# Home Discovery — Product Specification, Version 9.0

**Status:** Founder-approved. The design is frozen.
**Applies to:** Home to Buy only. Renter onboarding (Home to Rent, Apartment to Rent) is unchanged.
**Release flag:** `FLH_HOME_DISCOVERY_V9`. It is off by default (`src/lib/featureFlags.js`); with it off, `/discovery` is a 404 and onboarding is unchanged. Work package A: [work-package-a.md](./work-package-a.md); design system: [design-system.md](./design-system.md).
**Canonical catalog:** `src/lib/homeDiscoveryCatalog.js`. The matrix, identities and follow-up support are in [`catalog.md`](./catalog.md).
**Engineering audit:** Phase 0, held outside the repository. Its recommended first PR is this one.

Changes to this document need a new version number and founder approval.

**Revision 2 (six steps).** The founder revised the seven-step sequence to six numbered steps, with a Welcome before them, for the approved *Neighborhood Desk* designs. The former Outdoor features and Architectural details screens are combined as Step 5, *Character & outdoor living*. The 33 presets, their identities, the scoring rules, the data model and every safeguard are unchanged. Drafts saved under the seven-screen numbering resume on the same screen (`LEGACY_STEP_NUMBERS`, `src/lib/homeDiscoveryDraft.js`). The data model keeps `HOME_DISCOVERY_SPEC_VERSION` `9.0`.

**Revision note (revision 1).** Before first merge (PR #212), the founder reconciled V9.0 with the latest Home Discovery design direction. The changes are: one unified onboarding of seven question screens; participation, Realtor involvement and essentials combined on one screen; the Home Collection with Fresh Picks; optional prioritizing throughout; and a final review that confirms rather than re-ranks. The 33 presets, the scoring identities and every safeguard are unchanged.

## 1. Purpose

Home Discovery is the guided way a buyer tells FLH what makes a home feel like home. It ends in a **Home Profile**: one personalized, permanently editable place for everything that shapes that buyer's Match.

## 2. One unified onboarding: six question screens, then the Home Profile

Home Discovery is the single Home to Buy onboarding. When it is released it replaces the current Home to Buy flows; it does not run alongside them.

**Welcome** (outside the numbered progress). What the buyer is looking for — *Buy a home*, *Rent a home* or *Rent an apartment* — then *Discover my preferences* or *Save a home first*. Renters continue in the existing renter onboarding, unchanged. *Save a home first* lets a buyer save a property before Discovery (§5.8) and come back to Discovery at any time. An invited co-buyer joins the owner's Home to Buy search, so the kind of search is not asked again.

1. **Search essentials.** Maximum budget, minimum bedrooms, bathrooms, square footage, lot size and garage capacity, each optionally Firm or Flexible; then co-buyer participation and Realtor involvement.
2. **Neighborhood.** Neighborhood settings, nearby amenities and important destinations.
3. **Kitchen & lifestyle.** Kitchen and lifestyle spaces, custom feature entry, the Home Collection.
4. **Extra features & functionality.** Additional property features and functionality, custom feature entry, the Home Collection.
5. **Character & outdoor living.** Outdoor spaces and architectural details (combined in revision 2), custom feature entry, the Home Collection.
6. **Final review.** Confirm the choices already made and organize anything still unsorted. Nothing has to be ranked again.

After confirmation the buyer arrives at the **Home Profile**: personalized and permanently editable. It is the destination, not a seventh question screen.

## 3. The Home Collection and importance rules

- **Home Collection.** A persistent collection sits beneath every question screen and shows everything the buyer has picked so far.
- **Fresh Picks.** A newly selected feature lands in **Fresh Picks**, a catchall for features not yet sorted.
- **Optional prioritizing.** At any point during onboarding, the buyer may move a feature to **Must Have**, **Important** or **Nice to Have**. Sorting is never required.
- **Interaction.**
  - Desktop supports drag-and-drop, with an accessible alternative that needs no dragging: a keyboard-operable move action.
  - Mobile supports tap-to-move.
- **At final confirmation**, anything still in Fresh Picks becomes **Important**. Features the buyer sorted keep the level they chose.
- **Firm numerical requirements** (Step 1) are **Must Have**.
- **Existing priorities are preserved.** Priorities a buyer already assigned by hand appear already sorted. Discovery never lowers, raises or removes them on its own.
- **Private draft.** The Home Collection is a private draft. It is visible only to the buyer, not to a co-buyer or Realtor. It **never affects Match before confirmation**: Match reads only confirmed priorities.

## 4. Approved presets (33)

### Step 3 — Kitchen
- Countertop seating
- Peninsula / island
- Walk-in pantry
- Windows overlooking the yard
- Eat-in kitchen or nook
- Designated dining room

### Step 3 — Lifestyle spaces
- Guest bedroom
- Home office
- Playroom
- Mudroom
- Private primary bathroom
- Walk-in closet

### Step 4 — Additional features
- Full basement
- Finished basement
- Walkout basement
- Attached garage
- Detached garage
- Workshop

### Step 4 — Functionality
- Single-floor living
- Main floor bedroom
- ADA accessibility

### Step 5 — Outdoor features
- A spacious open lawn
- Fenced yard
- A waterfront setting
- Space for gardening
- Patio or deck
- Swimming pool

### Step 5 — Architectural features
- Original architectural details
- High ceilings
- Large windows
- Hardwood floors
- Fireplace
- Exposed brick or beams

**Total:** 33 buyer-facing presets. Twelve are on Step 3, nine on Step 4 and twelve on Step 5 (six outdoor, six architectural).

**Mudroom** stays gated: it is not offered until the 2026-10-15 Mudroom scoring parity migration is verified in Production.

## 5. Product decisions

1. V9.0 initially applies to Home to Buy only.
2. Newly selected features enter Fresh Picks and become Important at final confirmation if still unsorted.
3. Buyers may optionally prioritize features as Must Have, Important or Nice to Have throughout onboarding; their choice overrides the default.
4. Firm numerical search requirements are Must Haves.
5. The final review confirms existing choices and organizes what remains; it does not require ranking everything again.
6. Existing manually assigned priorities must be preserved.
7. The unified Home Profile replaces the standalone User Criteria experience (today's My Search).
8. Buyers may save properties before completing Discovery.
9. The Home Collection persists as a private draft, and incomplete Discovery drafts must not influence Match.
10. Co-buyers keep independent criteria and independent Match results.
11. General nearby amenities are not scored automatically without reliable evidence.
12. Driving-time requirements must eventually work the same way in a buyer's own Match and in co-buyer Match.
13. Initial profile sharing uses native sharing and downloadable cards. There are no public profile links.
14. Existing renter onboarding remains unchanged.
15. Home Discovery is one unified onboarding, not competing flows.

## 6. Invariants every later V9 PR keeps

- Unknown property information stays Unknown. It is never treated as No and never inferred.
- No automatic preference inference. A choice is only ever the buyer's own.
- Profile presentation never influences Match. Wording, order, grouping and images are presentation only.
- Removed onboarding questions are not reintroduced: preferred property type, home layout and home condition (`REMOVED_FROM_QUESTIONNAIRE`).
- Stored scoring identities are never renamed. Identities that Match retired are never reused.
- Co-buyer and Realtor permissions are unchanged. Realtors read buyer criteria and never write them.
