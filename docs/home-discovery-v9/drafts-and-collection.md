# Home Discovery V9.0 — private drafts and Home Collection foundations

The data model, persistence, permissions and collection operations behind the approved Home Discovery experience ([spec](./spec-v9.0.md) §3, [catalog](./catalog.md) §4). This is a functional foundation: there is no UI, and nothing in the app calls it.

- **Dormant.** No page, layout, route or component imports the new modules, and `FLH_HOME_DISCOVERY_V9` stays off. `test/home-discovery-v9-drafts.test.js` and `test/home-discovery-v9-catalog.test.js` pin both.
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

**Why a new table, not `profiles.onboarding_state` or a column on `search_member_priorities`:**

- Realtors can read `search_member_priorities` (`smp_participant_or_realtor_select`), so a draft stored there would not be private.
- `profiles.onboarding_state` is per account, not per search, and is capped at 16 KB.

## 2. Storage and permissions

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

- A participant removed from the search loses access to their draft there.
- Drafts are per search, so a co-buyer's draft on a shared search is separate from their draft on their own search.
- No existing SECURITY DEFINER function reads the table. The collaborator context and the co-buyer Compare scorer never see drafts.

## 3. The draft and the Home Collection

The pure rules are in `src/lib/homeDiscoveryDraft.js`. The draft holds:

- **`collection`.** The property-feature Home Collection. Each item is keyed by its scoring identity (`category:label`), so an identity can never appear twice.
  - Fields: `bucket` (`fresh_picks`, `must`, `important`, `nice`), `origin` (`confirmed` or `new`), `baseTier` (its confirmed level when the draft started), `source` (`catalog` or `custom`) and the preset ids that name it.
- **`removed`.** Removals, for undo. The undo window is the last 20. A removed priority that was already confirmed is remembered until confirmation, because removing it is a change.
- **`essentials`.** Screen 1 numbers. Only the fields the buyer answered: `{ value?, firm? }`.
- **`location`.** Screen 2, kept apart from the collection:
  - `neighborhood`: existing Location criteria, `{ selected, tier }` per answered setting;
  - `searchAreas`, `nearbyAmenities`, `importantDestinations`: present only when answered.
- **`progress`** (current and visited screens) and **`answers`** (participation, Realtor involvement). These are presentation only and are never written to preferences.

**Operations.** Each one is pure and deterministic, and returns a new draft:

- Selecting presets: `selectPreset`, `deselectPreset`.
- The collection: `addCustomFeature`, `moveCollectionItem`, `removeCollectionItem`, `undoCollectionRemoval`.
- Answers: `setSearchEssential`, `setNeighborhoodPreference`, `setSearchAreas`, `setNearbyAmenities`, `setImportantDestinations`, `setDiscoveryStep`, `setDiscoveryAnswers`.
- Views: `homeCollectionView` (the four buckets) and `presetSelectionsForStep`, which is what a revisited screen shows.

**Rules:**

- **New picks land in Fresh Picks.** The buyer may move an item to Must Have, Important or Nice to Have. Fresh Picks is never a destination.
- **Existing priorities appear already sorted.** A buyer's confirmed features seed the collection at their levels. Retired built-ins are not brought back.
- **Undo restores exactly.** Undoing a removal restores the same level and garage types. Re-selecting a removed confirmed priority restores its level rather than demoting it to Fresh Picks.
- **Canonical deduplication.** Typed text that exactly names a catalog feature selects it instead of creating a duplicate.
  - The match ignores case, repeated spaces, curly quotes and a trailing full stop.
  - It checks the V9 wording, the stored label, the Home to Buy catalog and Home Preferences, and anything already in the draft.
  - "Hardwood Floors" therefore selects `features:Hardwood Flooring`, never the retired label.
- **Custom features** are otherwise kept exactly as typed (`source: 'custom'`), in Fresh Picks, and never interpreted.
  - Text that is exactly a retired identity (for example "Pantry") is refused, because Match would silently ignore it.
  - A fenced yard and an unfenced yard cannot both be chosen.
- **Garage alternatives.** Attached and Detached garage are one Garage item with its garage types.
  - Both types mean the qualifier `any`; one type means that type.
  - Deselecting one type keeps the other. Garage is counted once.
- **Mudroom stays gated.** It cannot be selected or typed in. A buyer who already has Mudroom confirmed keeps it.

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
| Essential explicitly **not firm** that was Must Have | Important |
| Essential otherwise | Its existing level; a new number replaces the old one, `''` clears it |
| Neighborhood setting selected | The chosen level; else its existing level; else Important |
| Neighborhood setting deselected | Not selected (`dontcare`) |
| Areas | `priorities.searchAreas` |
| Amenities, destinations | `priorities.discoveryContext`: context only, read by nothing that scores |
| Anything skipped or never selected | Nothing is written |

- **Kept as it is.** Every key Discovery does not handle (home type, layout, condition, rental fields) is kept exactly as stored.
- **Not negative.** No unselected feature or skipped question is ever written as a negative preference.
- **Applies once.** Planning is idempotent: confirming the same draft against its own result changes nothing and duplicates nothing.
- **Home to Buy only.** A search already set to rent or invest is refused (`not_home_buy`). A brand-new buyer gets `searchType: 'purchase'`. Property type is not asked and not set.
- **Conflicts are reported.** `conflicts` lists priorities the buyer changed in Discovery that were also changed elsewhere after the draft started. The Discovery choice, the buyer's latest explicit one, is applied; the final review can show these.

`confirm_home_discovery_draft` makes the write **atomic** in one transaction. It:

1. Checks the caller is a decision-maker on the search.
2. Locks the draft. A repeat of a confirmation that already succeeded (same `confirmation_id`, or the same reviewed revision) returns `already_confirmed` and writes nothing.
3. Refuses (40001 `home_discovery_draft_conflict`) if the draft changed after the buyer reviewed it, because the buyer has not seen that version.
4. Locks the participant's confirmed row. It refuses (40001 `home_discovery_priorities_changed`) if that row differs from the document the merge was computed from. `confirmHomeDiscoveryDraft` then recomputes from the latest document and retries.
5. Writes the participant's own row and marks the draft confirmed.

Any failure rolls back both writes. The test suite forces a failure after the preferences write and checks that nothing changed.

The merged document is computed in the application. This grants nothing new: a decision-maker can already write any document to their own row through RLS.

## 5. Deployment order, compatibility and rollback

**Order:**

1. Run `supabase/home-discovery-drafts-check.sql` in the Production SQL Editor. Every `preflight` row must be `ok = true`.
2. Apply `supabase/migrations/2026-12-09-home-discovery-drafts.sql`.
3. Run the check again. Every row must be `ok = true`.
4. Turn on `FLH_HOME_DISCOVERY_V9` only in a later PR that wires the UI, Preview first.

**Compatibility:**

- **Additive.** One new table, two new functions and their grants. No existing table, column, policy, grant, function or row changes. `test/home-discovery-v9-drafts-check-db.test.js` compares every existing function body, policy, privilege, column and stored preference before and after.
- **Either order.** The application code can deploy before or after the migration, because nothing calls it while the flag is off.
- **Re-runnable.** Re-running the migration is harmless.
- **Match unchanged.** No scoring change and no Match parity migration are needed: Match reads only confirmed documents, which keep their existing shape. The only new key, `discoveryContext`, is ignored by both scorers.

**Rollback.** Safe at any time. Only unconfirmed drafts are lost; confirmed preferences are ordinary `search_member_priorities` rows and stay.

```sql
-- Rollback: 2026-12-09-home-discovery-drafts.sql
begin;
drop function if exists public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb);
drop function if exists public.save_home_discovery_draft(uuid, integer, jsonb);
drop table if exists public.home_discovery_drafts;
notify pgrst, 'reload schema';
commit;
```

## 6. Not in this PR

- Any UI: screens, the visual Home Collection, drag-and-drop or tap-to-move.
- Wiring the flag, the Home Profile, or changes to onboarding routing.
- The driving-time provider and nearby amenity data. Destinations and amenities are stored as context only.
- Offering the 11 new identities or Guest bedroom in My Search, and new photography.
- Un-gating Mudroom. That waits for Production verification of `2026-10-15-cobuyer-compare-mudroom-parity.sql`.
- Any scoring change, blended household scoring, inferred preferences or importance suggestions.
