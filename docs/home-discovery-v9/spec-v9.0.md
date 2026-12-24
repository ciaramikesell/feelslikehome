# Home Discovery — Product Specification, Version 9.0

**Status:** Founder-approved. The design is frozen.
**Applies to:** Home to Buy only. Renter onboarding (Home to Rent, Apartment to Rent) is unchanged.
**Release flag:** `FLH_HOME_DISCOVERY_V9`. It is off by default (`src/lib/featureFlags.js`); with it off, `/discovery` is a 404 and onboarding is unchanged. Work package A: [work-package-a.md](./work-package-a.md); design system: [design-system.md](./design-system.md).
**Canonical catalog:** `src/lib/homeDiscoveryCatalog.js`. The matrix, identities and follow-up support are in [`catalog.md`](./catalog.md).
**Engineering audit:** Phase 0, held outside the repository. Its recommended first PR is this one.

Changes to this document need a new version number and founder approval.

**Revision 2 (six steps).** The founder revised the seven-step sequence to six numbered steps, with a Welcome before them, for the approved *Neighborhood Desk* designs. The former Outdoor features and Architectural details screens are combined as Step 5, *Character & outdoor living*. The 33 presets, their identities, the scoring rules, the data model and every safeguard are unchanged. Drafts saved under the seven-screen numbering resume on the same screen (`LEGACY_STEP_NUMBERS`, `src/lib/homeDiscoveryDraft.js`). The data model keeps `HOME_DISCOVERY_SPEC_VERSION` `9.0`.

**Revision note (revision 1).** Before first merge (PR #212), the founder reconciled V9.0 with the latest Home Discovery design direction. The changes are: one unified onboarding of seven question screens; participation, Realtor involvement and essentials combined on one screen; the Home Collection with Fresh Picks; optional prioritizing throughout; and a final review that confirms rather than re-ranks. The 33 presets, the scoring identities and every safeguard are unchanged.

**Revision 3 (three steps).** After testing the six-step version the founder approved a simplification: three steps, with every question about importance on the last one. Firm / Flexible, the neighborhood and amenity questions and the Home Collection beside each question are gone from onboarding. Identities, scoring, the draft and confirmation are unchanged; the compatibility findings are in [three-step-onboarding.md](./three-step-onboarding.md). Drafts saved under either earlier numbering resume at the same question.

## 1. Purpose

Home Discovery is the guided way a buyer tells FLH what makes a home feel like home. It ends in a **Home Profile**: one personalized, permanently editable place for everything that shapes that buyer's Match.

## 2. One unified onboarding: three steps, then the Home Profile

Home Discovery is the single Home to Buy onboarding. When it is released it replaces the current Home to Buy flows; it does not run alongside them.

**Welcome** (outside the numbered progress). What the buyer is looking for — *Buy a home*, *Rent a home* or *Rent an apartment* — then *Discover my preferences* or *Save a home first*. Renters continue in the existing renter onboarding, unchanged. *Save a home first* lets a buyer save a property before Discovery (§5.8) and come back to Discovery at any time. An invited co-buyer joins the owner's Home to Buy search, so the kind of search is not asked again.

1. **The Basics.** Buy or rent; maximum budget; minimum bedrooms, bathrooms, home square footage and lot size; garage, basement and yard; all optional; whether the buyer is searching with someone or working with a Realtor; the places that matter to them.
2. **What Matters.** One gallery of 24 standard features, Location & Neighborhood included, and the buyer's own.
3. **Rank Priorities.** Which are dealbreakers (**Must Have**), which would simply be nice to have (**Nice to Have**), then the final review. Everything unmarked is **Important**. Nothing has to be ranked again.

After confirmation the buyer arrives at the **Home Profile**: personalized and permanently editable. It is the destination, not a seventh question screen.

## 3. The Home Collection and importance rules

- **Home Collection.** Everything the buyer has picked so far, kept in the draft. It is shown, grouped by level, in the final review and in the Home Profile (revision 3).
- **Fresh Picks.** A newly selected feature lands in **Fresh Picks**, a catchall for features not yet sorted.
- **Optional prioritizing.** On Step 3, or anytime in the Home Profile, the buyer may move a feature to **Must Have**, **Important** or **Nice to Have**. Sorting is never required.
- **Interaction.**
  - Desktop supports drag-and-drop, with an accessible alternative that needs no dragging: a keyboard-operable move action.
  - Mobile supports tap-to-move.
- **At final confirmation**, anything still in Fresh Picks becomes **Important**. Features the buyer sorted keep the level they chose.
- **Numbers** are classified on Step 3 like everything else: a dealbreaker is **Must Have**, nice to have is **Nice to Have**, otherwise **Important**.
- **Existing priorities are preserved.** Priorities a buyer already assigned by hand appear already sorted. Discovery never lowers, raises or removes them on its own.
- **Private draft.** The Home Collection is a private draft. It is visible only to the buyer, not to a co-buyer or Realtor. It **never affects Match before confirmation**: Match reads only confirmed priorities.

## 4. Approved standard features (24)

### Functionality

- Single-floor living
- Main-floor bedroom
- Accessibility features

### Kitchen

- Walk-in pantry
- Island/Peninsula
- Eat-in kitchen

### Living Spaces

- Home office
- Guest bedroom
- Private primary bathroom
- Walk-in closet
- Laundry room
- Dedicated dining room

### Outdoor Living

- Patio/Deck
- Swimming pool
- Front porch

### Architectural Details

- High ceilings
- Fireplace
- Architectural character

### Location & Neighborhood

- Cul-de-sac
- Walkable neighborhood
- Low-traffic street
- No HOA
- Public transportation access
- Nearby Parks & Trails

Ordinary buyer preferences: selected, ranked and stored like every other feature. FLH never works them out from an address; they stay Unknown until confirmed.

### Asked in The Basics

- No garage
- Attached garage
- Detached garage
- No basement
- Full basement
- Finished basement
- Walkout basement
- Unfenced yard
- Fenced yard
- Privacy fence

### Kept from earlier revisions, no longer standard

Still recognised (typed text, existing choices, the Home Profile) with the same identity:

- Privacy
- Countertop seating
- Windows overlooking the yard
- Playroom
- Mudroom
- Workshop
- A spacious open lawn
- A waterfront setting
- Space for gardening
- Original architectural details
- Large windows
- Hardwood floors
- Exposed brick or beams

**Mudroom** stays gated: it is not offered until the 2026-10-15 Mudroom scoring parity migration is verified in Production.

## 5. Product decisions

1. V9.0 initially applies to Home to Buy only.
2. Newly selected features enter Fresh Picks and become Important at final confirmation if still unsorted.
3. Buyers may optionally prioritize features as Must Have, Important or Nice to Have on Step 3 (revision 3); their choice overrides the default.
4. Numbers marked as dealbreakers are Must Haves; unmarked numbers are Important (revision 3).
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
