# Home Discovery V9.0 — private drafts and Home Collection foundations

The data model, persistence, permissions and collection operations behind the approved Home Discovery experience ([spec](./spec-v9.0.md) §3, [catalog](./catalog.md) §4). This is the functional foundation. Its first screens (the Welcome and Step 1, behind `FLH_HOME_DISCOVERY_V9`) are in [work-package-a.md](./work-package-a.md).

- **Behind the flag.** Only the flag-gated `/discovery` route (a 404 while `FLH_HOME_DISCOVERY_V9` is off), its development preview and the flag-gated onboarding redirect reach these modules. `test/home-discovery-v9-drafts.test.js`, `-catalog.test.js` and `-shell.test.js` pin that.
- **No behaviour change while the flag is off.** Onboarding, renter flows, My Search and Match are untouched. Match still reads only `search_member_priorities`.
- **One additive migration**, `supabase/migrations/2026-12-09-home-discovery-drafts.sql`. It is not applied to Production by this PR.

## 1. What was reused

| Need | Reused |
|---|---|
| Confirmed preferences | The participant's own `search_member_priorities` row and its document shape. There is no second preference store. |
| Writing a criterion at a level | `addCriterion` and `moveCriterion` (`searchProfile.js`): the same promotion into `customItems` and the same `tiers` map that My Search writes. |
| Who may edit | `is_search_decision_maker` (owner or co-buyer), the same rule as `smp_decision_maker_insert` / `_update`. |
| Which search | `resolveOnboardingSearch` (`collaboration.js`), as onboarding uses: an invited co-buyer's Discovery belongs to the shared search. |
| Garage | The one `exterior:Garage` criterion and its `exterior.garagePreference` qualifier. |
| Areas | `priorities.searchAreas` and `normalizeSearchAreas`. |
| Optimistic concurrency, atomic RPC, real-Postgres tests | The repo's existing patterns (`docs/database-tests.md`). |

**Why new tables, not `profiles.onboarding_state`, `commute_destinations` or a column on `search_member_priorities`:**

- Realtors can read `search_member_priorities` (`smp_participant_or_realtor_select`), so a draft, or a destination address, stored there would not be private.
- `commute_destinations` is readable by the search's Realtor, so it cannot hold private destinations either.
- `profiles.onboarding_state` is per account, not per search, and is capped at 16 KB.

## 2. Storage and permissions

**Per participant, not per payer.** Every decision-maker on a search — the owner and each co-buyer — has their own draft, their own confirmed preferences and their own private context. Nothing in the schema refers to who owns the search's master homes list or who pays for a subscription ([subscription model](../product/subscription-model-v1.0.md)). A future entitlement may limit *invitations*; it must never make preferences or drafts belong to the payer.

`public.home_discovery_drafts`: one row per (search, participant).

| Column | Meaning |
|---|---|
| `draft` | The Discovery draft (`src/lib/homeDiscoveryDraft.js`), up to 256 KB |
| `revision` | Incremented by every save. Writes compare-and-swap on it |
| `status` | `in_progress` or `confirmed` |
| `confirmed_revision`, `confirmation_id`, `confirmed_at` | Set together by a confirmation. Used for idempotency |

**Who can do what:**

| | Owner / co-buyer (own row) | Other co-buyer | Realtor | Outsider |
|---|---|---|---|---|
| Read the draft | yes | no | no | no |
| Save (`save_home_discovery_draft`) | yes | own row only | refused (42501) | refused (42501) |
| Confirm (`confirm_home_discovery_draft`) | yes | own row only | refused (42501) | refused (42501) |
| Delete (discard) | yes | no | no | no |
| `insert` / `update` the table directly | no one | | | |

`public.home_discovery_private_context`: one row per (search, participant), holding `important_destinations` (names, addresses, optional maximum drive time; up to 10). Same permissions as the draft: only its participant reads or deletes it while they are a decision-maker, no one inserts or updates it directly, and only `confirm_home_discovery_draft` writes it.

- A participant removed from the search loses access to their draft there.
- Drafts are per search, so a co-buyer's draft on a shared search is separate from their draft on their own search.
- No existing SECURITY DEFINER function reads either table. The collaborator context and the co-buyer Compare scorer never see drafts or destinations.

> **Work package C:** a draft that the Home Profile writes to save private destinations carries `draft.profileEdit = { id }`. Such a draft is never resumed or edited as a Discovery; see [work-package-c.md](./work-package-c.md) §3a. The schema is unchanged.

## 3. The draft and the Home Collection

The pure rules are in `src/lib/homeDiscoveryDraft.js`. The draft holds:

- **`collection`.** The property-feature Home Collection. Each item is keyed by its scoring identity (`category:label`), so an identity can never appear twice.
  - Fields: `bucket` (`fresh_picks`, `must`, `important`, `nice`), `origin` (`confirmed` or `new`), `baseTier` (its confirmed level when the draft started), `source` (`catalog` or `custom`) and the preset ids that name it.
- **`removed`.** Removals, for undo. The undo window is the last 20. A removed priority that was already confirmed is remembered until confirmation, because removing it is a change.
- **`essentials`.** Screen 1 numbers. Only the fields the buyer answered: `{ value?, firm?: true, relaxed?: true }`.
- **`location`.** Screen 2, kept apart from the collection:
  - `neighborhood`: existing Location criteria, `{ selected, tier }` per answered setting;
  - `neighborhoodNoPreference`, `amenitiesNoPreference`: the exclusive "No preference" answers;
  - `searchAreas`, `nearbyAmenities`, `importantDestinations`: present only when answered.
- **`retiredReplacements`.** Retired selections the buyer explicitly moved to their exact replacement (§3.3).
- **`basis`.** What the confirmed essentials and neighborhood settings were when the draft started, so a competing edit made elsewhere is detected (§4.1).
- **`progress`** (current and visited screens) and **`answers`** (participation, Realtor involvement). These are presentation only and are never written to preferences.

**Operations.** Each one is pure and deterministic, and returns a new draft:

- Selecting presets: `selectPreset`, `deselectPreset`.
- The collection: `addCustomFeature`, `moveCollectionItem`, `removeCollectionItem`, `undoCollectionRemoval`.
- Answers: `setSearchEssential`, `relaxFirmRequirement`, `setNeighborhoodPreference`, `setNeighborhoodNoPreference`, `setSearchAreas`, `setNearbyAmenities`, `setAmenitiesNoPreference`, `setImportantDestinations`, `setDiscoveryStep`, `setDiscoveryAnswers`.
- Retired criteria: `retiredSelectionsView`, `adoptCanonicalEquivalent`.
- Conflicts: `resolveConfirmationConflict`.
- Views: `homeCollectionView` (the four buckets), `presetSelectionsForStep` (what a revisited screen shows), `searchEssentialsView`, `neighborhoodView`.

**Rules:**

- **New picks land in Fresh Picks.** The buyer may move an item to Must Have, Important or Nice to Have. Fresh Picks is never a destination.
- **Existing priorities appear already sorted.** A buyer's confirmed features seed the collection at their levels. Retired built-ins are not brought back.
- **Undo restores exactly.** Undoing a removal restores the same level and garage types. Re-selecting a removed confirmed priority restores its level rather than demoting it to Fresh Picks.
- **Canonical deduplication.** Typed text that exactly names a catalog feature selects it instead of creating a duplicate.
  - The match ignores case, repeated spaces, curly quotes and a trailing full stop.
  - It checks the V9 wording, the stored label, the Home to Buy catalog and Home Preferences, and anything already in the draft.
  - "Hardwood Floors" therefore selects `features:Hardwood Flooring`, never the retired label.
- **Custom features** are otherwise kept exactly as typed (`source: 'custom'`), in Fresh Picks, and never interpreted.
  - Text that is a retired identity in any case or spacing (for example "pantry") is refused, because Match would silently ignore it. Where the catalog defines an exact replacement ("Walk-In Closet", "Hardwood Floors") the replacement is selected instead.
  - A fenced yard and an unfenced yard cannot both be chosen.
- **Garage alternatives.** Attached and Detached garage are one Garage item with its garage types.
  - Both types mean the qualifier `any`; one type means that type.
  - Deselecting one type keeps the other. Garage is counted once.
- **Mudroom stays gated.** It cannot be selected or typed in. A buyer who already has Mudroom confirmed keeps it.
- **Switching the only garage type** (deselect Attached, then select Detached) restores the Garage's level with just the new type.

### 3.1 Search essentials (Screen 1)

Screen 1 stays streamlined: a number per essential and an optional firm mark. There is no extra importance question.

| Essential | Storage (existing, scored as today) | Status |
|---|---|---|
| Budget | `budget { value, tier }` | Supported |
| Bedrooms | `bedsMin { value, tier }` | Supported |
| Bathrooms | `bathsMin { value, tier }` (decimals) | Supported |
| Square footage | `sqftTarget { value, tier }` | Supported |
| Lot size | `lotSizeTarget { value, tier }` (decimals) | Supported |
| Garage spaces (minimum) | `garageSpacesMin { value, tier }`, absent until answered ([garage capacity](../garage-capacity-match.md)) | Supported |

- **Firm with a number → Must Have.** Firm without a number writes nothing.
- **Unanswered → nothing.** A skipped field keeps its existing value and level (for a new buyer, the default level).
- **Flexible (not firm) → existing level.** A new number replaces the old one; the level is not changed. A new buyer's flexible budget therefore stays at the default Important, and a flexible bathroom count at the default Nice to Have. Nothing is inferred.
- **Flexible lot size, new → Nice to Have.** Lot size's default level is *not selected*, so under the rule above a flexible lot size would be stored but never scored. A buyer who enters a minimum lot size has expressed a real preference, so when the lot size had no value and no level before (`value ''`, `dontcare`), a flexible number starts at Nice to Have (founder decision, PR #215). A lot size the buyer already had — a value at any level, or a level set without a value — keeps its level, as above. Firm is still Must Have, and blank still writes nothing.
- **Never silently demoted.** Unticking a firm mark only takes back a firm mark made in this draft. Lowering a confirmed Must Have takes the explicit `relaxFirmRequirement`, which makes it Important.
- **Garage spaces.** Stored only once answered; a flexible number takes the default Nice to Have, like bathrooms and square footage. It is never inferred from the Garage presets or their type. Scoring, the counted-once rule with Garage, and its migration are in [garage-capacity-match.md](../garage-capacity-match.md).

### 3.2 Neighborhood, amenities and destinations (Screen 2)

- **New selections default to Important**; a setting the buyer already confirmed keeps its level unless they choose another.
- **"No preference" is exclusive.** The spec in this repository does not detail Screen 2's options; this follows FLH's existing `toggleWithNoPreference` pattern. Choosing No preference deselects every setting shown as selected (an explicit buyer action, so confirmed settings become not selected), and writes no preference of its own. Choosing any setting ends it. Amenities have the same exclusive No preference, which empties the list.
- **Amenities** are general categories, stored as unscored context (`discoveryContext.nearbyAmenities`).
- **Neighborhood settings in the approved Step 2 grid** (Small town, Suburban, Urban, Rural, Lakeside / waterfront) are also unscored context (`discoveryContext.neighborhoodSettings`, keys in catalog order; `location.settings` / `location.settingsNoPreference` in the draft), because several settings are alternatives. The per-label location criteria above remain for returning buyers' existing criteria; Discovery's grid does not create them. See [work-package-b.md](./work-package-b.md) §1.
- **Preset identities in `location`** (the Step 5 *A waterfront setting*, `location:Waterfront`) are collection items like any other preset. Before Work package B normalization dropped them; that is fixed.
- **Important destinations are private.** Names and addresses stay in the private draft and, at confirmation, move only to `home_discovery_private_context`. They never enter the confirmed document, which co-buyers and Realtors can read. Nothing scores them (there is no driving-time provider), so an unverified destination can never fail a home.

### 3.3 Retired criteria

Retired purchase identities are still never offered or reintroduced, because both scorers ignore them. Where the catalog defines an **exact** current replacement — the same feature under a new identity — the buyer can choose to move to it:

| Retired (ignored by Match) | Exact replacement |
|---|---|
| `features:Walk-In Closet` | Walk-in closet (`features:Walk-in Closets`) |
| `features:Hardwood Floors` | Hardwood floors (`features:Hardwood Flooring`) |

- `retiredSelectionsView` lists the buyer's retired selections, each with its replacement or `null`.
- `adoptCanonicalEquivalent` is the explicit action. The replacement joins the collection at the retired selection's level; at confirmation the retired identity becomes not selected. Removing the replacement before confirming leaves the retired selection as it was.
- Nothing else is equated. `features:Pantry` is not a walk-in pantry, `features:Basement` is not a full basement, and the retired tour ratings (Natural Light, Character / Charm, Openness / Ceiling Height) are not the new features. These have no replacement.

## 4. Confirmation

`planHomeDiscoveryConfirmation(draft, currentConfirmed)` produces the document to confirm. It applies only what the buyer changed in Discovery, on top of the **current** confirmed document:

| Draft | Confirmed result |
|---|---|
| Item in Fresh Picks, not already confirmed | Important |
| Item in Fresh Picks that is already confirmed (for example, added in My Search meanwhile) | Keeps its confirmed level |
| Item the buyer sorted | The level the buyer chose |
| Confirmed priority left untouched | Unchanged, including a My Search edit made after the draft started |
| Confirmed priority removed in Discovery | Not selected (`dontcare`) |
| Garage types changed | `garagePreference` (`any`, `attached`, `detached`) |
| Essential with a number and **firm** | Must Have |
| Essential the buyer explicitly **relaxed** that was Must Have | Important |
| Essential otherwise | Its existing level; a new number replaces the old one, `''` clears it |
| Neighborhood setting selected | The chosen level; else its existing level; else Important |
| Neighborhood setting deselected, or No preference | Not selected (`dontcare`) |
| Retired selection moved to its exact replacement | Replacement at the chosen level; retired identity not selected |
| Areas | `priorities.searchAreas` |
| Amenities | `priorities.discoveryContext.nearbyAmenities`: context only, read by nothing that scores |
| Important destinations | `home_discovery_private_context` only (never the confirmed document) |
| Anything skipped or never selected | Nothing is written |

- **Kept as it is.** Every key Discovery does not handle (home type, layout, condition, rental fields) is kept exactly as stored.
- **Not negative.** No unselected feature or skipped question is ever written as a negative preference.
- **Applies once.** Planning is idempotent: confirming the same draft against its own result changes nothing and duplicates nothing.
- **Home to Buy only.** A search already set to rent or invest is refused (`not_home_buy`). A brand-new buyer gets `searchType: 'purchase'`. Property type is not asked and not set.
- **Conflicts block confirmation** (§4.1).

### 4.1 Conflicting edits

A conflict is something the buyer changed in Discovery that was **also** changed elsewhere (My Search, another device) after the draft started, where the two now disagree. The same change made in both places is not a conflict, and an edit elsewhere to something Discovery did not touch simply stands.

Detected for collection levels (including a new pick explicitly sorted when the same feature was meanwhile confirmed at another level), removals, garage types, essentials and neighborhood settings. Each conflict is UI-facing data:

```js
{ id: 'essential:budget', type: 'essential', key: 'budget', label: 'Budget',
  before: { value: '600000', tier: 'important' },   // when Discovery started
  current: { value: '700000', tier: 'nice' },       // what is confirmed now
  discovery: { value: '650000', tier: 'must' } }    // what Discovery would set
```

The workflow cannot silently overwrite a competing edit:

1. `reviewHomeDiscoveryConfirmation` returns the revision under review, the changes and the conflicts.
2. While any conflict exists, `confirmHomeDiscoveryDraft` writes nothing and throws `home_discovery_conflicts_unresolved` with the conflicts.
3. The buyer resolves each one with `resolveHomeDiscoveryConflict(id, 'keep_current' | 'use_discovery')`. Resolving one conflict can also settle another on the same feature (a Garage level and its type), so the UI re-reads the list after each resolution; an id that no longer exists is refused (`no_such_conflict`), never guessed at. Discovery's explicit choice may take precedence, but only when the buyer has seen the competing value and chosen it. Resolving saves the draft, so its revision moves on and the buyer reviews again.
4. If a competing edit lands between the final review and the write, the database refuses the stale merge (`home_discovery_priorities_changed`); the helper recomputes, finds the new conflict and stops at step 2.

`confirm_home_discovery_draft` makes the write **atomic** in one transaction. It:

1. Checks the caller is a decision-maker on the search.
2. Locks the draft. A repeat of a confirmation that already succeeded (same `confirmation_id`, or the same reviewed revision) returns `already_confirmed` and writes nothing.
3. Refuses (`PT409`, HTTP 409, `home_discovery_draft_conflict`; `40001` before `2026-12-13-home-discovery-drafts-conflict-errcode.sql`, see `drafts-conflict-hotfix.md`) if the draft changed after the buyer reviewed it, because the buyer has not seen that version.
4. Locks the participant's confirmed row. It refuses (`PT409` `home_discovery_priorities_changed`; `40001` before the conflict fix) if that row differs from the document the merge was computed from. `confirmHomeDiscoveryDraft` then recomputes from the latest document: it retries if nothing conflicts, and otherwise stops for the buyer (§4.1).
5. Writes the participant's own row, their private context when Discovery changed it (`p_private_context`, validated as up to 10 objects), and marks the draft confirmed.

Any failure rolls back every write. The test suite forces a failure after the preferences write and checks that nothing changed.

The merged document is computed in the application. This grants nothing new: a decision-maker can already write any document to their own row through RLS.

## 5. Deployment order, compatibility and rollback

**Order:**

1. Run `supabase/home-discovery-drafts-check.sql` in the Production SQL Editor. Every `preflight` row must be `ok = true`.
2. Apply `supabase/migrations/2026-12-09-home-discovery-drafts.sql`.
3. Run the check again. Every row must be `ok = true`.
4. Turn on `FLH_HOME_DISCOVERY_V9` only in a later PR that wires the UI, Preview first.

**Compatibility:**

- **Additive.** Two new tables, two new functions and their grants. No existing table, column, policy, grant, function or row changes. `test/home-discovery-v9-drafts-check-db.test.js` compares every existing function body, policy, privilege, column and stored preference before and after.
- **Either order.** The application code can deploy before or after the migration, because nothing calls it while the flag is off.
- **Re-runnable.** Re-running the migration is harmless. It also drops the unreleased five-argument `confirm_home_discovery_draft` from the first revision of this PR, so a database that applied that revision upgrades to a single six-argument function; the check verifies this.
- **Match unchanged.** No scoring change and no Match parity migration are needed: Match reads only confirmed documents, which keep their existing shape. The only new key, `discoveryContext`, is ignored by both scorers.

**Rollback.** Safe at any time. Unconfirmed drafts and confirmed private destinations are lost; confirmed preferences are ordinary `search_member_priorities` rows and stay. Export `home_discovery_private_context` first if destinations have been confirmed.

```sql
-- Rollback: 2026-12-09-home-discovery-drafts.sql
begin;
drop function if exists public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb);
drop function if exists public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb);
drop function if exists public.save_home_discovery_draft(uuid, integer, jsonb);
drop table if exists public.home_discovery_private_context;
drop table if exists public.home_discovery_drafts;
notify pgrst, 'reload schema';
commit;
```

## 6. Not in this PR

- Any UI: screens, the visual Home Collection, drag-and-drop or tap-to-move.
- Wiring the flag, the Home Profile, or changes to onboarding routing.
- The driving-time provider and nearby amenity data. Destinations and amenities are stored as context only.
- Payments, subscriptions, saved-home limits, entitlements or invitation restrictions ([subscription model](../product/subscription-model-v1.0.md) is documentation only).
- Offering the 11 new identities or Guest bedroom in My Search, and new photography.
- Un-gating Mudroom. That waits for Production verification of `2026-10-15-cobuyer-compare-mudroom-parity.sql`.
- Any scoring change, blended household scoring, inferred preferences or importance suggestions.
