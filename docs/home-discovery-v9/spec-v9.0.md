# Home Discovery — Product Specification, Version 9.0

**Status:** Founder-approved. The design is frozen.
**Applies to:** Home to Buy only. Renter onboarding (Home to Rent, Apartment to Rent) is unchanged.
**Release flag:** `FLH_HOME_DISCOVERY_V9`. It is off by default and dormant: nothing reads it yet (`src/lib/featureFlags.js`).
**Canonical catalog:** `src/lib/homeDiscoveryCatalog.js`. The matrix, identities and follow-up support are in [`catalog.md`](./catalog.md).
**Engineering audit:** Phase 0, held outside the repository. Its recommended first PR is this one.

Changes to this document need a new version number and founder approval.

## 1. Purpose

Home Discovery is the guided way a buyer tells FLH what makes a home feel like home. It ends in a **Home Profile**: one personalized, permanently editable place for everything that shapes that buyer's Match.

## 2. The nine steps

1. Search participation and Realtor involvement.
2. Search essentials.
3. Neighborhood settings, nearby amenities and important destinations.
4. Kitchen and lifestyle spaces.
5. Additional property features and functionality.
6. Outdoor features.
7. Architectural details.
8. Consolidated must-have selection.
9. Personalized, permanently editable Home Profile.

## 3. Importance rules

- Every newly selected feature defaults to **Important**.
- A feature the buyer explicitly designates a must-have becomes **Must Have**. That overrides the default.
- Firm numerical search requirements (Step 2) are **Must Have**.
- **Nice to Have** is available only through later manual editing.
- Priorities a buyer has already assigned by hand are preserved. Discovery never lowers, raises or removes them on its own.

## 4. Approved presets (33)

### Step 4 — Kitchen
- Countertop seating
- Peninsula / island
- Walk-in pantry
- Windows overlooking the yard
- Eat-in kitchen or nook
- Designated dining room

### Step 4 — Lifestyle spaces
- Guest bedroom
- Home office
- Playroom
- Mudroom
- Private primary bathroom
- Walk-in closet

### Step 5 — Additional features
- Full basement
- Finished basement
- Walkout basement
- Attached garage
- Detached garage
- Workshop

### Step 5 — Functionality
- Single-floor living
- Main floor bedroom
- ADA accessibility

### Step 6 — Outdoor features
- A spacious open lawn
- Fenced yard
- A waterfront setting
- Space for gardening
- Patio or deck
- Swimming pool

### Step 7 — Architectural features
- Original architectural details
- High ceilings
- Large windows
- Hardwood floors
- Fireplace
- Exposed brick or beams

**Total:** 33 buyer-facing presets. Twelve are on Step 4, nine on Step 5, six on Step 6 and six on Step 7.

## 5. Product decisions

1. V9.0 initially applies to Home to Buy only.
2. All newly selected features default to Important.
3. Must Haves the buyer selects explicitly override that default.
4. Firm numerical search requirements are Must Haves.
5. Nice to Have is available through later manual editing.
6. Existing manually assigned priorities must be preserved.
7. The unified Home Profile replaces the standalone User Criteria experience (today's My Search).
8. Buyers may save properties before completing Discovery.
9. Incomplete Discovery drafts must not influence Match.
10. Co-buyers keep independent criteria and independent Match results.
11. General nearby amenities are not scored automatically without reliable evidence.
12. Driving-time requirements must eventually work the same way in a buyer's own Match and in co-buyer Match.
13. Initial profile sharing uses native sharing and downloadable cards. There are no public profile links.
14. Existing renter onboarding remains unchanged.

## 6. Invariants every later V9 PR keeps

- Unknown property information stays Unknown. It is never treated as No and never inferred.
- No automatic preference inference. A choice is only ever the buyer's own.
- Profile presentation never influences Match. Wording, order, grouping and images are presentation only.
- Removed onboarding questions are not reintroduced: preferred property type, home layout and home condition (`REMOVED_FROM_QUESTIONNAIRE`).
- Stored scoring identities are never renamed. Identities that Match retired are never reused.
- Co-buyer and Realtor permissions are unchanged. Realtors read buyer criteria and never write them.
