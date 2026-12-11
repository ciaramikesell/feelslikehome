# Home Discovery V9 — Work package B: the six-step journey

Scope: Steps 2–6 as working screens, the interactive Home Collection, the Final review with conflict resolution and atomic confirmation, the post-confirmation hand-off, and co-buyer entry. It builds on Work package A ([work-package-a.md](./work-package-a.md)) and keeps everything from it: the save-before-navigating guard, the `beforeunload` warning, accurate save status, draft restoration and step URLs.

Everything stays behind `FLH_HOME_DISCOVERY_V9`, which remains **off**. No migration, no Production change, no change to Match scoring.

## 1. What each step does

| Step | Screen | Draft operations (unchanged unless noted) |
|---|---|---|
| 1 Search essentials | Unchanged from WPA | `setSearchEssential`, `relaxFirmRequirement`, `setDiscoveryAnswers` |
| 2 Neighborhood | `NeighborhoodScreen`: six setting cards (three columns at every width), amenity chips (approved long wording; the short wording below 600px), a custom amenity, exclusive "No preference" in each group, private destinations (add, edit, remove; name, address or place, maximum driving time) | **New:** `setNeighborhoodSettings`, `setNeighborhoodSettingsNoPreference`, `discoveryLocationView`. Existing: `setNearbyAmenities`, `setAmenitiesNoPreference`, `setImportantDestinations` |
| 3 Kitchen & lifestyle | `FeatureStepScreen`: two groups of square photo cards, three across from 360px (two at 320), "Add something that's missing" | `selectPreset`, `deselectPreset`, `addCustomFeature` |
| 4 Extra features & functionality | Same screen. The garage note and the single-floor / ADA note; Functionality as wide cards on desktop | same |
| 5 Character & outdoor living | Same screen. Outdoor spaces and Architectural details side by side on desktop | same |
| 6 Final review | `FinalReviewScreen`: Search essentials (value, Firm / Flexible, Edit), Location preferences (three columns, Edit), the Home Collection with "Add something that's missing", the unsorted-Fresh-Picks note, **Reveal my Home Profile** (no Skip) | `planHomeDiscoveryConfirmation` (review), `resolveConfirmationConflict`, `confirm_home_discovery_draft` |

Card selections go into Fresh Picks at once, and the cards always reflect the collection: a feature moved, removed or restored in the collection shows the same on its card.

### Neighborhood settings are context, not Match criteria (founder-approved)

The approved Step 2 lets a buyer pick several settings: Small town, Suburban, Urban, Rural, Lakeside / waterfront. Several settings are **alternatives** ("either suburban or a small town"). If each one became a Match criterion, every home would fail all the settings but one. So, like nearby amenities, settings are stored as unscored context: `priorities.discoveryContext.neighborhoodSettings` (keys). Match is unchanged, and a test proves it.

- A returning buyer's existing location criteria (for example a scored "Suburban" set in My Search) are untouched. The review lists them as "Also in your search, kept as they are".
- *Lakeside / waterfront* (a setting) is distinct from the scored Step 5 feature *A waterfront setting* (`location:Waterfront`).
- **Founder decision (PR #216 review):** settings stay unscored context in this package, with multi-selection and the exclusive "No preference". Existing scored location criteria are preserved for returning buyers. No "any of" Match scoring is implemented.

### Fix: the Waterfront pick was dropped when saved

`outdoor.waterfront` is the one preset whose identity is a `location` criterion. Draft normalization only kept `features` and `exterior` items, so the pick vanished on the first save. Normalization, rebase and seeding now accept any preset identity (`isCollectionIdentity`); `setNeighborhoodPreference` refuses preset identities, so they can't be edited twice.

## 2. Home Collection

`src/components/neighborhood-desk/HomeCollection.jsx`, used on every step. It is driven only by `homeCollectionView` and the existing operations (`moveCollectionItem`, `removeCollectionItem`, `undoCollectionRemoval`).

| | Desktop (≥960px) | Phone and tablet |
|---|---|---|
| Steps 1–2 | Compact line, expands in place | Compact line, expands in place |
| Steps 3–5 | Full panel: Fresh Picks above three levels | Compact powder line, "24 features · 4 Fresh Picks"; with more than 12 features, levels open collapsed and Fresh Picks open; **Done** closes it |
| Step 6 | Full panel | Full panel, levels collapsible |

- **Move.** Every chip is a button. Click, tap, Enter or Space opens a small menu in place: Move to Must Have, Important or Nice to Have; Remove from collection; Cancel. Escape closes it and returns focus to the chip. After a move, focus follows the chip, and the level it moved to opens. On desktop a chip can also be dragged onto a level. Fresh Picks is never a destination.
- **Remove and undo.** A removal shows "… removed · Undo" (a polite status) until the next step. Removing a feature only takes it out of the collection: it is never recorded as a dislike, and a removed feature never comes back by itself. Typing it again or selecting its card again restores it.
- **Announcements.** Moves, removals and undo are announced in a polite live region.
- **Expansion state.** Whether the compact collection is open, and which levels are collapsed, is kept from step to step for the session. It is not stored in the draft.
- The approved mobile bottom sheet and sticky collection footer were marked "Exploration / not approved" in the Figma, so they are not built; the in-place menu replaces them.

## 3. Review, confirmation and what follows

The whole sequence is one shared function, `runDiscoveryConfirmation` (`src/lib/homeDiscoveryConfirmation.js`). The screen and the tests both use it.

1. **A retry first checks the previous attempt.** If an earlier attempt never got an answer, a read-only check (`homeDiscoveryConfirmationStatus`) asks whether this participant's draft was closed by exactly that `confirmationId`. If it was, the confirmation succeeded and only its response was lost: the buyer goes straight to the confirmed view. Nothing is saved, reviewed or confirmed again. This matters because the closed draft can no longer be reviewed, so retrying through review would fail.
2. **Reveal my Home Profile** saves the draft first. If the save fails, the buyer stays on the review with the WPA "Try again" alert, and nothing is confirmed.
3. The client reviews the saved revision (`reviewHomeDiscoveryConfirmation`). This writes nothing.
4. **Conflicts** (a change Discovery would make competing with an edit made elsewhere since Discovery started): the approved card, "Choose which change to keep". It names the confirmed value and the Discovery value, with nothing preselected. **Keep selected value** saves the choice into the draft (`resolveHomeDiscoveryConflict`), then the buyer is reviewed again. **Back to review** changes nothing. Each competing change is asked in turn ("Change 1 of 2").
5. **Confirm** (`confirmHomeDiscoveryDraft`) with the reviewed revision and a `confirmationId`. The id is reused for every retry of the same revision; a new revision gets a new id. A second click while confirming does nothing.
6. **If confirm fails**, the response may have been lost after the database committed, so the status is checked once:
   - **Confirmed** by this id: the confirmed view.
   - **Still in progress**: "We couldn't confirm your choices. Nothing has changed…". This is the only time the buyer is told nothing changed.
   - **Check impossible** (still offline): "We couldn't hear back about your confirmation, so it may already be done… your choices are only ever confirmed once." Neither success nor failure is claimed. The next try starts at step 1.
   - Unresolved conflicts (`CONFLICTS_UNRESOLVED`) and a draft changed elsewhere (`DRAFT_CONFLICT`, which reloads the latest draft) behave as before.
   - Nothing is written to confirmed preferences before a confirmation succeeds; the atomic database function is unchanged.
   - Edits made after an unanswered attempt that in fact succeeded cannot be saved (the draft is closed). The recovery shows the confirmed view, which reflects what was confirmed.
7. **After success**, `?confirmed=1` shows "Your choices are confirmed." with what was confirmed (unsorted Fresh Picks are counted as the Important they became). The explanation does not imply that chosen features are verified or scored as facts. Choosing a feature doesn't mean a home has it: until the buyer or the listing confirms it, it stays Unknown, and Unknown never counts against a home. Settings and nearby places don't change Match. A buyer who had not finished account onboarding has it finished once, with setup path `personalize`; on failure they get a retry, and nothing about their preferences changes. **Go to my homes** opens `/homes`; **Save a home** opens `/homes?add=1`. *(Work package C: the confirmed screen now hands off to the Home Profile reveal, `/profile?reveal=1`, with **See my Home Profile** as the fallback button; see [work-package-c.md](./work-package-c.md).)* `DISCOVERY_COMPLETION` (`src/lib/homeDiscoveryFlow.js`) is the single place Work package C points at the Home Profile.

Unsorted Fresh Picks become **Important** at confirmation. A pick of something already confirmed keeps its confirmed level. Prioritizing is never required.

## 4. Co-buyers and returning buyers

| Who | Entry (flag on) |
|---|---|
| New account, invited co-buyer | `/onboarding` → `/discovery` (as in WPA) |
| **Already-onboarded** co-buyer with no preferences on the shared search | `/onboarding` (shared-search setup) → `/discovery` when the **owner's** search is Home to Buy or not set; a renting search keeps today's shared setup. Their "Save a home first" goes to that existing setup (`/onboarding?from=discovery`), which has the established "not now" exit. Their own Homes would otherwise send them straight back |
| Co-buyer whose owner's search is renting, at `/discovery` | Redirected to `/onboarding?from=discovery` |
| Returning buyer | `/discovery` directly. The in-app entry point belongs to Work package C (founder decision); none is added here |

Only the owner's display name and the search intent are read for a co-buyer. Neither person's preferences, drafts or destinations reach the other's browser. Collaboration permissions are unchanged, and Realtors still cannot modify buyer preferences.

## 5. Photography

The Figma uses photographs for all six neighborhood settings and all 33 property presets. They exist only as low-resolution screenshot exports with no licensing record, so none were extracted.

- **Neighborhood settings:** all six use line icons on oat tiles (`Store`, `House`, `Building2`, `Tractor`, `Waves`, `CircleMinus`). Only Suburban has a plausible existing photograph, and one photograph beside five icons read worse than a consistent set.
- **Presets:** the 21 existing founder photographs, and the catalog's icon for the 12 still needed (listed in [design-system.md](./design-system.md) §4).

**Founder decision (PR #216 review):** the icon placeholders stay for now. Low-resolution Figma photographs are not extracted, and no unlicensed assets are introduced. **Licensed replacement photography for the six neighborhood settings and the 12 presets is a prelaunch requirement:** V9 is not activated until it is delivered.

Dropping in delivered photographs needs no code change: a preset gets a photo key in its catalog entry, and settings get an `image` beside the icon.

## 6. Verification

| Check | Command |
|---|---|
| Unit (all) | `npm test` |
| Journey rules | `node --test test/home-discovery-v9-journey.test.js` |
| Real PostgreSQL | `FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node --test test/home-discovery-v9-*-db.test.js` |
| Browser, WPA flows | `node scripts/visual/discovery-e2e.mjs <base>` |
| Browser, the journey | `node scripts/visual/discovery-journey-e2e.mjs <base>` |
| Screenshots and target / overflow audit | `node scripts/visual/discovery-screens.mjs <base> docs/home-discovery-v9/screenshots` |

The preview (`/dev/discovery`) confirms in memory with the same pure rules as the database path. It has these fixtures:

- `state=conflict`: the Figma budget conflict.
- `state=returning`: the Figma collection of 24 features, 4 of them Fresh Picks.
- `<html data-nd-preview-confirm-fails>`: makes confirmation fail.
- `<html data-nd-preview-confirm-response-lost>`: confirmation commits, then its response is lost.
- `<html data-nd-preview-status-fails>`: the follow-up status check fails as well.

## 7. Not in this package

- Billing and subscription enforcement.
- Driving-time checks.
- The permanent Home Profile (Work package C).
- An app entry point for returning buyers.
- Production migrations.
- Activating the flag.
- Scoring neighborhood settings.
