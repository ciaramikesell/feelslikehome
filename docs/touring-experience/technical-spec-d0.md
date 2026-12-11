# The Touring Experience — Work Package D0: technical specification

**Status:** audit and specification only. Nothing here is implemented. No runtime code, no migration file under `supabase/migrations/`, no flag, no Production change. The migration in §10 is a **proposal for founder approval** and must be applied separately, after review, the same way the drafts and garage-capacity migrations were.

**Baseline:** `main` at `f4f737d` (PR #217, Work Package C, merged; Production deployment for that commit is READY). `FLH_HOME_DISCOVERY_V9` stays off.

**Inputs reviewed:** `docs/home-discovery-v9/*` (spec, design system, drafts, WPA–WPC), `docs/product/subscription-model-v1.0.md`, the approved Touring Experience frames (30 frames: Desktop 1440, Mobile 390, Compact 320, Neighborhood Desk), and the earlier tour work: `docs/tour-feedback-integration.md`, `docs/tour-evaluated-criteria-audit.md`, `docs/my-search-post-tour-v2-audit.md`, `docs/realtor-notes-tours-invitations.md`.

**The short version:**
- Most of the participant lifecycle already exists and is already per participant: Want to Tour, toured date, Favorite and Archive all live in `home_member_state`, one row per person per home.
- The Touring Experience should **reuse** those fields, not copy them.
- One small new table is still needed, for two reasons:
  1. **Realtors can read every buyer's `home_member_state` row**, including `reaction` and `ratings`. Today's post-tour notes go into the shared `homes.notes`, which Realtors and co-buyers also read. A private-by-default reflection therefore can't live in either place.
  2. Nothing stores "tour started at" or a shareable reflection.

---

## 1. Current implementation audit

### 1.1 Tables and who owns what

| Table | Owner | Touring-relevant columns | Read access (RLS) | Write access |
|---|---|---|---|---|
| `searches` | Account holder (`user_id`) | `id`, `user_id` (`priorities` is legacy and revoked from clients) | Column grants `id, user_id, created_at, updated_at`. Access through `can_access_search` | Owner |
| `search_members` | Search | `search_id`, `user_id`, `role ∈ {co_buyer, realtor}` (`2026-09-16-realtor-role-foundation.sql`) | Self or owner | Acceptance RPCs only (the owner insert policy was dropped). Self or owner may delete (leave/remove) |
| `homes` | **Shared property** in one search | Shared facts (address, price, beds, baths, garage, layout, basement, laundry …), shared free text `notes`, `pros`, `cons`. `user_id` is the adder. `search_id` is immutable (`enforce_home_shared_identity`). Legacy personal columns (`status`, `reaction`, `toured_at`, `is_favorite`, `rejection_reason`, `ratings`, `checks`) remain but are **revoked from clients** (`2026-09-09-pass-3c3-lock-legacy-privacy.sql`) | `homes_select_member`: current owner or member of the search, **Realtors included** | Decision-makers update shared columns. Delete: see §1.4 |
| `home_member_state` (hms) | **Participant** | `home_id`, `user_id`, `status`, `reaction`, `toured_at`, `is_favorite`, `rejection_reason`, `ratings`, `checks`, `updated_at`; `unique (home_id, user_id)` | `hms_participant_or_realtor_select`: own row, **or a current Realtor of the search reading a current decision-maker's row** (`2026-10-12-realtor-access-and-home-ownership.sql`). Co-buyers cannot read each other's rows | Own row, decision-makers only (`hms_decision_maker_insert/update`) |
| `search_member_priorities` | Participant | `priorities` (the confirmed preferences Match reads) | Own row, or a Realtor reading a current decision-maker's | Own row |
| `tour_suggestions` | Realtor → search | `home_id`, `suggested_by` | Decision-makers and the search's Realtor | `suggest_home_tour` RPC (Realtor). Eligibility checks for a non-archived hms row |
| `realtor_notes` | Realtor | Professional notes | Decision-makers and the Realtor | Realtor RPCs |
| `match_reveals` | Participant | One-time Match reveal claim | Own | `claim_match_reveal` |

### 1.2 Lifecycle fields: shared or participant

| Concept | Where it lives today | Shared or participant | Code |
|---|---|---|---|
| Saved / in the list | A `homes` row in the search | **Shared** (the property) | `getHomesForUser` |
| Want to Tour | `hms.status = 'Want to Tour'` | **Participant** | `lifecycle.hasOutstandingWantToTour` (WTT and not toured) |
| Toured | `hms.toured_at` (plus legacy `status = 'Toured'`) | **Participant** | `lifecycle.hasToured` |
| Favorite | `hms.is_favorite` (an independent flag; legacy `reaction = 'love'` was folded into it by `2026-09-09-add-participant-lifecycle-fields.sql`) | **Participant** | `toggleFavorite`, `isFavoriteHome` |
| Archived | `hms.status = 'Archived'` (legacy `'Passed'` reads the same, `isArchivedStatus`), with `hms.rejection_reason` | **Participant** | `archiveHome`, `restoreHome` (`src/lib/lifecycle.js`) |
| "Globally archived" | Derived: every current participant archived it | Derived, never stored | `resolve_cobuyer_lifecycle_signals` → `all_participants_archived`; `isGloballyArchived` |
| Post-tour verdict | `hms.reaction ∈ {love, considering, not_for_me}` | **Participant**, but **readable by the Realtor** | `PostTourModal`, `applyPostTourVerdict` |
| Post-tour in-person answers | `hms.ratings['tour-v2:*']`, `ratings['tour:overall']` | Participant. Realtor-readable. A co-buyer sees `overall_feeling` and "different takes" through `resolve_cobuyer_compare_perspectives` | `TourFeedback.jsx`, `CompareBoard.jsx` |
| Post-tour note | **Appended to shared `homes.notes`** (`appendPostTourNote`) | **Shared**: co-buyer and Realtor read it | `applyPostTourVerdict` |
| Match Criteria answers | `hms.checks[key]` (`true` / `'no'`), or a shared fact | Participant (with a shared Home Facts fallback) | `criterionAnswerPatch`, `homeFactCriteria.js` |

**Conclusion:** the proposed touring lifecycle maps onto existing **participant** fields for Want to Tour, Toured, Favorite and Archive. It does **not** map onto anything for tour start, a private reflection or sharing. The existing "reaction" and post-tour note are not private, so they must not be reused for the new reflection (§6).

### 1.3 Co-buyer signals (privacy-preserving projections)

`resolve_cobuyer_lifecycle_signals(search, home_ids)` (security definer, `2026-09-09-pass-3c1a-privacy-foundation.sql`) returns only four booleans per home: `co_buyer_wants_to_tour`, `co_buyer_favorited`, `co_buyer_archived` and `all_participants_archived`. Raw participant rows never reach the client. `addCoBuyerPersonalSignals` and `deriveWantToTourState` turn them into labels ("Co-Buyer wants to tour", "Favorited by Co-Buyer"). **This is the established pattern** for showing a narrow, approved projection of another participant's state. Shared reflections should follow it (§6).

### 1.4 Delete, archive and restore

- **Archive** is personal: it writes only the caller's `hms.status = 'Archived'` and a `rejection_reason`. A co-buyer's list is unaffected. Their card shows "Archived by Co-Buyer" (via the signals RPC).
- **Restore** is personal: `restoreHome` sets `status = 'Saved'` and clears `rejection_reason`. `toured_at`, `is_favorite`, `reaction`, `ratings` and `checks` are preserved. A Want to Tour intent from before the archive is **not** restored.
- **Delete** is the only action on the shared property:
  - `homes_delete_own`: the adder, while a current decision-maker;
  - `homes_delete_departed_adder`: any decision-maker, when the adder has left.
  
  Deleting cascades every participant's hms row, Realtor notes and tour suggestions.
- **Owner-only archive of the master list does not exist.** The subscription model (§2 of `subscription-model-v1.0.md`) describes the account holder managing the master list, but that is future entitlements work and is not implemented.

### 1.5 Screens and components

| Area | Route / component | Notes |
|---|---|---|
| Saved Homes | `src/app/(app)/homes/(board)/layout.js` + `HomesBoard` (`mode='homes'`); cards in `HomesBoard.jsx` (`hh-home-card`, native `hh-native-card-summary`) | Card anatomy: identity → photo → price/specs → Match → facts → commute → actions. A `WANT TO TOUR` badge (`hh-card-status`) and a native "Want to Tour" tag already exist |
| Want to Tour | `src/app/(app)/tour/page.js` → `HomesBoard mode='tour'` | Lists homes where **either** participant wants to tour (`currentUserWantsToTour(h) || h.coBuyerWantsToTour`) |
| Favorites | `src/app/(app)/favorites/page.js` → `mode='favorites'` | `activeHomes.filter(isFavoriteHome)`: no tour requirement |
| Archived | `src/app/(app)/archive/page.js` → `mode='archive'` | Personal archive |
| Navigation | `PRIMARY_TABS` / `MOBILE_PRIMARY_TABS` (`src/lib/constants.js`) | Homes · Want to Tour · Compare · Map · Archived |
| Home detail | `/homes/[homeId]` overlay (`HomeOverlay.jsx`), `HomeDetail.jsx`, `TourFeedback.jsx` | Favorite heart, Record your take (`PostTourModal`), archive and restore, co-buyer's take, Realtor read-only view |
| Realtor home view | `src/app/(app)/people/[searchId]/homes/[homeId]/page.js` | Reads the owner's and co-buyer's hms `reaction`, `ratings` and `checks` and renders their takes |
| Home Profile | `src/components/profile/HomeProfile.jsx` (behind `FLH_HOME_DISCOVERY_V9`) | `nd-profile-soon` placeholder "My touring guide · Coming later" |

### 1.6 Subscription model

`docs/product/subscription-model-v1.0.md` is direction only, with nothing implemented. Touring is not an entitlement. Sharing reflections requires a co-buyer, who exists only on FLH++ in the future model. No billing work is in scope.

### 1.7 Native shell

- Capacitor 8 in remote-hosted mode (`capacitor.config.js`, `server.url = https://feelslikehome.app`).
- Plugins: `@capacitor/app`, `@capacitor/haptics`, `@capacitor/ios`.
- Minimum iOS **15.0** (`IPHONEOS_DEPLOYMENT_TARGET`).
- There is **no notification plugin** (local or push) and no notification code.
- Universal Links and the Share Extension exist (`docs/universal-links.md`, `docs/ios-share-extension.md`).

---

## 2. Proposed data model

**Principles:** reuse participant fields that already exist. Add only what has no home. Keep the new data private and caller-owned by default, readable by nobody else except through one narrow projection.

| Need | Store in | Why |
|---|---|---|
| Want to Tour | `hms.status = 'Want to Tour'` (existing) | Already participant-owned and read by `/tour`, the signals RPC and Realtor tour eligibility. A second copy would drift |
| Toured | `hms.toured_at` (existing) | Same. Set by a completed reflection or "I've already toured this home" |
| Favorite | `hms.is_favorite` (existing) | Same. Eligibility changes, storage doesn't (§5) |
| Archive / restore | `hms.status`, `hms.rejection_reason` (existing) | Same |
| Tour start | **new** `home_tour_reflections.tour_started_at` | Nothing stores it |
| Reflection | **new** `feeling`, `reflected_at` | Must be invisible to Realtors. hms is Realtor-readable |
| Private notes | **new** `notes` | `homes.notes` is shared |
| Sharing | **new** `shared_with_user_id`, `share_feeling`, `share_notes` | Per item, revocable, bound to one person (§6) |
| Concurrency | **new** `revision`, `last_op_id` | Same compare-and-swap and lost-response pattern as `home_discovery_drafts` (WPC §3a) |

**`public.home_tour_reflections`**: one editable record per participant per property. A home belongs to exactly one search, so `(home_id, user_id)` is "per participant per property within a search".

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `search_id` | uuid not null → `searches(id)` on delete cascade | Copied from `homes.search_id` by trigger; immutable. Used by RLS and the sharing projection |
| `home_id` | uuid not null → `homes(id)` on delete cascade | |
| `user_id` | uuid not null → `auth.users(id)` on delete cascade | Always `auth.uid()`; immutable |
| `tour_started_at` | timestamptz null | Last explicit "I'm starting my tour" |
| `feeling` | text null, check in (`home`, `unsure`, `not_home`) | `home` = "Yes, I could see myself here." · `unsure` = "I'm still thinking about it." · `not_home` = "It didn't feel like home." |
| `notes` | text not null default '', check length ≤ 4000 | Private by default |
| `reflected_at` | timestamptz null | First completed reflection. Not reset on edit |
| `reflection_updated_at` | timestamptz null | Last reflection edit |
| `favorite_from_reflection` | boolean not null default false | True when this reflection set `hms.is_favorite`. A later edit away from `home` may clear only that Favorite (D-6). A legacy Favorite stays false and is never cleared |
| `shared_with_user_id` | uuid null → `auth.users(id)` on delete set null | The co-buyer the owner shared with. Null means nothing is shared |
| `share_feeling` | boolean not null default false | |
| `share_notes` | boolean not null default false | |
| `revision` | integer not null default 1 | Bumped by trigger on every update |
| `last_op_id` | uuid null | Client operation id of the last successful write, for lost-response recovery |
| `created_at`, `updated_at` | timestamptz | `set_updated_at` trigger |

**Constraints:**
- `unique (home_id, user_id)`;
- `check (feeling is not null or reflected_at is null)`;
- `check ((share_feeling or share_notes) = (shared_with_user_id is not null))`.

**Indexes:** the unique index above serves per-home lookups. Add `(search_id, user_id)` for loading the board, and `(search_id, shared_with_user_id) where shared_with_user_id is not null` for the sharing projection.

**Why not columns on hms?**
- hms's select policy deliberately lets the search's Realtor read buyer rows, and the Realtor home view renders them.
- Adding private columns to hms would mean either column-level revokes, which every hms reader (`getHomesForUser`, the Realtor view, the Compare RPC) would have to respect, or changing the Realtor policy, which would broaden or narrow existing permissions.
- A separate table with an own-only policy is smaller and safer.

---

## 3. Lifecycle transition table

All transitions are the **caller's own**. Nothing here writes another participant's rows.

| # | From (caller's state) | Action | Writes | Result |
|---|---|---|---|---|
| L1 | Saved, not archived | Want to Tour | `hms.status = 'Want to Tour'` (existing `saveHomePersonalState`) | Card strip "Get ready for your visit" |
| L2 | Want to Tour | Remove from tour list | `hms.status = 'Saved'` (existing `removeFromTour`) | Back to standard |
| L3 | Any active (Want to Tour or not) | I'm starting my tour | Upsert reflection: `tour_started_at = now()` (repeat taps update it; one row). Native: schedule one reminder (§8) | Card strip "Touring today · Share your impressions" while `tour_started_at` is set, `reflected_at` is null and the tour started within 24 hours. After that, the strip reads "Share your impressions" |
| L4 | Any active | I've already toured this home | None until the reflection is saved | Opens the reflection directly |
| L5 | Any active | Complete reflection, `home` | One transaction (§10 RPC): reflection `feeling`, `notes`, `reflected_at`; hms `toured_at = coalesce(toured_at, now())`, `is_favorite = true` | Outcome "A little closer to home." Home is in Favorites and Toured |
| L6 | Any active | Complete reflection, `unsure` | Reflection; hms `toured_at = coalesce(...)`. `is_favorite` unchanged on a first reflection | "Take your time." Listed under Toured |
| L7 | Any active | Complete reflection, `not_home` | Reflection; hms `toured_at = coalesce(...)`. **No archive** | "Every visit teaches you something." with an archive offer |
| L8 | After L7 | Archive this home | Existing `archiveHome` (caller's hms only) | In the caller's Archived list. Co-buyer unaffected apart from the existing "Archived by Co-Buyer" signal |
| L9 | After L7 | Keep in my homes | None | Stays under Toured |
| L10 | Toured | Edit reflection | Reflection CAS update, `reflection_updated_at`. Favorite follows the edit (Decision D-6): to `home` sets Favorite; away from `home` clears a Favorite **that this reflection created**, after inline confirmation | |
| L11 | Archived | Restore | Existing `restoreHome` (`status = 'Saved'`); reflection, `toured_at` and `is_favorite` untouched | Returns under Toured or Favorites if those still hold. A pending Want to Tour from before the archive is not restored (D-9) |
| L12 | Any | Archive without touring | Existing `archiveHome` | Allowed. No reflection required |
| L13 | Favorite (legacy or new) | Remove from Favorites | `hms.is_favorite = false` | Always allowed. The reflection stays |
| L14 | Shared home deleted | (decision-maker delete) | Cascade deletes every participant's hms row and reflection | Pending reminders resolve to "This home is no longer in your search" |

**Derived states (pure, in `src/lib/lifecycle.js`, D1):**
- `isToured = Boolean(toured_at) || status === 'Toured'`;
- `isFavorite = is_favorite`;
- `isWantToTour = hasOutstandingWantToTour`;
- `isTouring = tour_started_at && !reflected_at`;
- `reflectionOutcome = feeling`.

**Filters:**
- All homes = active (not archived);
- Want to Tour = mine outstanding (D-4);
- Toured = active and `isToured` (includes Favorites);
- Favorites = active and `is_favorite`;
- Archived = mine archived.

**Model check against the brief:**
- Want to Tour, start, Toured and Favorite are participant-specific ✓.
- A Favorite is a toured home ✓ for new favorites. Legacy favorites may not be toured (§5).
- Toured without Favorite ✓. Archive without tour ✓.
- Archive preserves reflections and shared facts ✓ (nothing deletes them).
- Restore preserves touring data ✓.
- A negative reflection never archives for anyone automatically ✓ (`handleVerdict` already never archives implicitly).
- No blended status or Match ✓. The `/tour` household union is a list view, not a stored status; see D-4.

**Incompatibility:** the brief says "archiving a property from the shared master list follows existing owner permissions". **Existing archive is per participant, not an owner action.** The only shared, permissioned removal is delete. Recommendation: keep the existing per-participant archive for the Touring Experience (it already satisfies "never archives for the co-buyer") and leave any owner-managed master-list archive to the entitlements work (D-3).

---

## 4. Participant permissions matrix

"Own" means the caller's own records. "Co-buyer's" means the other decision-maker's.

| Capability | Owner (account holder) | Co-buyer | Realtor | Removed participant |
|---|---|---|---|---|
| See shared home and facts | ✓ | ✓ | ✓ (existing) | ✗ (existing) |
| Set own Want to Tour / Favorite / archive | ✓ own | ✓ own | ✗ (existing hms write policy) | ✗ |
| See co-buyer's Want to Tour / Favorite / archived **signal** | ✓ (existing RPC) | ✓ (existing RPC) | Existing Realtor views read hms directly (unchanged) | ✗ |
| Start tour, write own reflection and notes | ✓ own | ✓ own | ✗ | ✗ |
| Read own reflection | ✓ | ✓ | n/a | ✗ (select also requires current decision-maker; data kept) |
| Read co-buyer's **raw** reflection row | ✗ | ✗ | ✗ | ✗ |
| Read co-buyer's feeling / notes **when shared with me** | ✓ via projection RPC | ✓ via projection RPC | ✗ (**never**, shared or not) | ✗ |
| Edit another person's reflection | ✗ | ✗ | ✗ | ✗ |
| Share / revoke own items | ✓ (to the current co-buyer only) | ✓ (to the current owner only) | ✗ | ✗ |
| Post-tour Match Criteria answers | Own `checks` (existing) | Own `checks` (existing) | ✗ | ✗ |
| Post-tour shared Home Fact (pets, utilities, in-unit laundry) | ✓ (existing decision-maker update) | ✓ (existing) | ✗ | ✗ |
| Delete shared home | Existing rules (§1.4) | Existing rules | ✗ | ✗ |

**New permission requiring approval (D-2):** "a decision-maker may read the specific reflection items another current decision-maker explicitly shared with them". It is read-only, item-scoped, revocable and excludes Realtors. No existing permission is broadened.

---

## 5. Legacy Favorites compatibility

**Today:**
- `hms.is_favorite` is a free toggle (the heart in `HomeDetail`, `TourFeedback` and `HomeOverlay`).
- The 2026-09-09 migration set it for every legacy `reaction = 'love'` row.
- `toured_at` was back-filled to the migration time for legacy `status = 'Toured'`. Those timestamps are "known toured by", not real tour times (column comment).

**Recommendation (no data change):**
1. **Preserve** every existing `is_favorite = true`. They stay in Favorites with no tour record and no reflection. No `home_tour_reflections` row is created for them. Nothing is fabricated or reclassified.
2. **Display:**
   - A legacy Favorite card shows the Favorite mark without a reflection excerpt.
   - If it isn't toured, it shows under Favorites only, not Toured.
   - Its legacy verdict, if any, stays visible only where it is today (Tour Feedback's existing take block).
3. **Eligibility after activation:**
   - The heart toggle is hidden when the flag is on.
   - The only way to **add** a Favorite is a completed `home` reflection (L5, L10).
   - **Removing** a Favorite is always allowed (L13).
4. **Enforcement is client-side plus RPC-side.** The reflection RPC is the sanctioned setter. The existing hms update policy still technically allows a direct `is_favorite = true` write, as it does today. Tightening hms writes is out of scope, because it would affect the flag-off path. Activation documentation lists this as an accepted residual.
5. **The legacy `reaction` and `PostTourModal`:**
   - The modal is not shown when the flag is on (Record your take is replaced by the reflection).
   - Existing `reaction`, `tour-v2:*` and `tour:overall` values are never converted into a `feeling`.
   - They remain read by Tour Feedback, Compare and the Realtor view exactly as today.

---

## 6. Reflection privacy and sharing

**Can existing infrastructure support it?**
- Only partially.
- The building blocks exist: own-only RLS, security-definer projection RPCs scoped to current decision-makers (`resolve_cobuyer_lifecycle_signals`, `is_search_decision_maker`, `is_search_realtor`).
- No existing table can hold private reflections, because hms is Realtor-readable and `homes.notes` is shared.

**Model:**
- **Private by default.** RLS on `home_tour_reflections`:
  - `select`: `auth.uid() = user_id and is_search_decision_maker(search_id, auth.uid())`;
  - `insert` / `update`: same, plus the identity trigger;
  - no `delete` policy (deleting a home cascades).
  
  There is no Realtor branch, so **Realtors cannot read any reflection**, shared or not.
- **Item-level sharing:**
  - `share_feeling` and `share_notes` are independent.
  - Both are bound to `shared_with_user_id`, the person who was the current co-buyer (or owner) when the buyer chose to share.
- **Projection RPC `resolve_shared_tour_reflections(p_search_id, p_home_ids)`** (security definer, stable, `search_path = ''`, batch ≤ 200, the same validation as the signals RPC). For each home and each other **current decision-maker** whose row has `shared_with_user_id = auth.uid()`, it returns:
  - `display_name`;
  - `reflected_at`;
  - `feeling` **only if** `share_feeling`;
  - `notes` **only if** `share_notes`.
  
  The caller must be a current decision-maker; a Realtor gets `42501`.
- **Revocation:** clearing a flag (or both, which nulls `shared_with_user_id`) takes effect on the next read. The projection is live and nothing is copied.
- **Co-buyer replacement:** a new co-buyer is a different `user_id`, so earlier shares (bound to the old co-buyer) are invisible to them until the buyer shares again. The removed co-buyer stops seeing anything because they fail `is_search_decision_maker`.
- **No editing others':** writes are own-row only. The RPC is read-only.
- **No blending:** the UI lists each buyer separately (frame 10). No combined feeling, no combined Match.
- **UI rule:** a buyer's own notes are labelled "private to you" unless shared. Shared items say "Shared with {name}". A shared note shows "Shared by {name}" on the recipient's side.

**Existing exposures this work does not change:**
- Realtors read buyers' legacy `reaction` and `ratings`.
- Co-buyers see `tour:overall` and "different takes" in Compare.
- Post-tour notes appended to the shared `homes.notes` stay shared.

These are existing behaviors. D-8 asks whether to keep them once the new experience is on.

---

## 7. Before Your Visit generation and Home Facts integration

### 7.1 Preparation model (D1). Deterministic, no new Match semantics

Inputs:
- the shared home;
- the **caller's** resolved personal state (`getHomesForUser`);
- the **caller's** confirmed priorities (`resolvePriorities`, i.e. `search_member_priorities`);
- the caller's commute evaluation (as the card uses).

Algorithm (`src/lib/tourPreparation.js`, pure):
1. `match = computeMatch(home, priorities, commuteEvaluation)`.
2. `unknown = match.allSelected.filter(c => !c.evaluated)`. This is exactly the set Match treats as Unknown. Nothing is re-derived, so **Unknown never becomes a mismatch** and no score changes.
3. Keep only criteria **observable during a visit**, using a static allow-list keyed by canonical criterion key.
   - **Boolean or categorical:** every check-kind feature, exterior and location item that `isYesNoCriterion` accepts, plus Home Fact concepts (garage, basement, laundry, first-floor primary, central air) and layout and condition.
   - **Numerical, include:** `beds`, `baths` (countable in person).
   - **Numerical, exclude:**
     - `budget`, `sqft`, `lotSize` — listing facts that can't be checked by eye, so the Home Facts editor is where to add them;
     - `preferredPropertyTypes`;
     - `location:Commute` (comes from saved places);
     - `location:No HOA`.
   - **In-person experiential criteria** (`isExperientialCriterion`, active in rental searches): include.
   - **Custom priorities** (`source: custom`): include with a generic hint ("You added this yourself. See how it looks in person."). The label is never parsed and nothing is inferred.
4. **Groups:**
   - **Must Haves**: all unknown `must` items;
   - **Also worth noticing**: unknown `important` items, capped at 5.
   
   Nice-to-haves are omitted. Order follows `computeMatch` order (the buyer's own board order), so the list is stable.
5. **Hints** come from a static catalog keyed by canonical key (the three approved hints, plus one line per supported criterion). With no hint, show the label alone. No hint states or implies a fact about the property.
6. **Empty state:** "You already know a lot about this home." The start-tour actions stay.
7. **Per participant:** a co-buyer sees a list built from their own priorities. There is no Realtor surface.

It is informational only: no checkboxes, counts, percentages or persistence of "checked" items.

### 7.2 Optional post-tour answers (D2)

**Which items:** the preparation items that `answerableCriteriaKeys(priorities)` accepts (boolean Yes/No criteria) **and** that are still Unknown when the screen opens. Numeric and categorical facts are not asked; a "Update Home Facts" link opens the existing editor. Controls: Yes / No / Unsure radios. Unsure and blank are omitted.

**Write path:** reuse `criterionAnswerPatch(home, key, value, searchType)` per answered item. It already returns one of two paths:
- **personal** (`{ personal: { checks } }`): the buyer's own Match Criteria answer in their hms row. This covers most criteria, including Home Fact concepts, where the existing rule is "the buyer's own Yes/No overrides the fact for that buyer only" (`homeFactCriteria.js`).
- **shared** (`{ shared: { field } }`): only the shared boolean fields (pets, utilities, in-unit laundry, `SHARED_BOOLEAN_FACT_FIELDS`), saved through `saveHomeSharedFields` with `expected` set to the value read when the screen opened (the existing compare-and-swap).

Shared Home Facts (garage type, laundry location …) are **not** written from this screen. Their controls are not Yes/No, and writing them would change the shared fact the co-buyer's Match reads. See D-5 for the wording "update Home Facts".

**Provenance:**
- Personal answers carry the existing provenance ("Your answer", `criterionResolution.source = 'answer'`).
- Shared boolean fields use the existing shared save, which records "Added by you" per `homeProvenance.js`.
- Notes are never parsed into facts.

**Sequence and recovery:**
1. The reflection is saved first by the atomic RPC (§10). Only after success does the facts screen appear, so a later failure can never lose the reflection.
2. **Confirm answers & finish:**
   - one personal write: re-read the caller's hms row, merge only the answered keys into `checks`, write with an `updated_at` guard, and retry on conflict up to 3 times;
   - then any shared writes, each guarded.
   
   Re-reading protects against another tab's edits. `upsertPersonalState` writes the whole `checks` object, so a blind write could drop a concurrent answer.
3. **Partial failure:**
   - Items that saved show as saved; failed items show "Not saved — Retry" in place.
   - The reflection is never retried or touched.
   - A shared conflict (`SharedNotesConflictError`-style) shows the current value with "Keep theirs / Use mine", the same pattern as the existing shared-notes conflict.
4. **Skip for now** writes nothing.
5. **Match recalculation** is immediate on the client (`computeMatch` over the updated home). A Match Reveal crossing goes through the existing `claimMatchReveal` path after the save. The co-buyer's Compare perspective is recomputed on read.

---

## 8. Notification feasibility (native iOS)

**Feasible, with modest complexity, using local (not push) notifications.**

| Topic | Finding / proposal |
|---|---|
| Plugin | `@capacitor/local-notifications` (v8, matching Capacitor 8). Not installed. D2 adds it, plus an iOS build and TestFlight. No push and no APNs server work |
| iOS permission | Request `UNUserNotificationCenter` authorization **at the first "I'm starting my tour" tap**, never at launch. Explain inline before the system prompt |
| Minimum iOS | 15.0 (current target). Local notifications and categories are supported |
| Scheduling | `schedule({ at: now + 30 min })` after the start RPC succeeds. The id is derived from `hash(userId, homeId)`, a stable 32-bit int, so re-starting replaces rather than duplicates |
| Cancellation | Cancel that id when: the reflection is completed (any route, including web on another device, reconciled when the app next opens by listing pending notifications); the home is archived or deleted; the user signs out; or the user is no longer a participant |
| Duplicate prevention | Stable id per home and user, plus `getPending()` reconciliation on app resume. One reminder only, no snooze chain |
| Deep link | `extra: { searchId, homeId, userId }` → route `/tour/{homeId}/reflect?search={searchId}` |
| Backgrounded or terminated | iOS delivers a scheduled local notification regardless of app state. A tap cold-launches the remote-hosted WebView. The plugin retains the action event until a listener attaches (to verify on device in D2). Register the listener early in `AppShell` |
| Permission denied | No reminder. The card's "Share your impressions" strip is the fallback (also the web behavior). Show no error |
| Logout / account switch | Cancel all pending FLH tour reminders on sign-out (`AppShell.signOut`, `AccountSettings`). On tap, if `extra.userId` ≠ the current user, open Saved Homes with no reflection screen |
| Search switching | On tap, if `searchId` ≠ the active search and the user can access it, switch with the existing `setActiveSearch`. Otherwise show "This home is no longer in your search" |
| Deleted or archived home | Cancel on archive. A stale tap lands on the neutral message above |
| Completed before firing | Cancel on reflection save. The resume reconciliation catches web completions |
| Location | None. No GPS, geofence or background location |
| "Later" action | Feasible: register one action type with `share` and `later`. **Later only dismisses** (no reschedule), so the cost is a category registration. Recommended |
| Web | No background delivery promised. The card strip stays the accessible post-tour action |

---

## 9. Route and component mapping

Every new route and component is behind a new flag, **`FLH_TOURING_EXPERIENCE`** (off). Flag-off behavior is unchanged. Screens render in the Neighborhood Desk styles inside the existing app shell. `.nd` sets `min-height: 100vh`, so add an `nd-embedded` modifier rather than nesting `NdRoot`.

| Frame | Route / component | Reuses | New |
|---|---|---|---|
| 1 Saved Homes filters | `/homes` (`HomesBoard mode='homes'`) | `activeHomes`, `favoriteHomes`, `archivedHomes`, filter infrastructure | `SavedHomesFilters` (All homes · Want to Tour · Toured · Favorites · Archived), state in `?view=`. `/tour`, `/favorites` and `/archive` keep working and open the board with that view preselected. No navigation redesign |
| 1 Card status strips | `HomeCard` in `HomesBoard.jsx` (desktop card and native summary) | Existing anatomy; replaces the `hh-card-status` badge and native tag | `TourStatusStrip` (standard, Want to Tour, touring, toured, favorite, archived) rendered after the Match/facts, never above identity |
| 2 Before Your Visit | `/tour/[homeId]` (new page) | `getHomesForUser({ homeId })`, `resolvePriorities`, `computeMatch` | `BeforeYourVisit`, `tourPreparation.js` |
| 3 Tour started | Same page, started state | | Start RPC call, reminder scheduling (D2) |
| 4 Notification | Native only | | `src/lib/tourReminders.js` (capability-checked) |
| 5 Reflection | `/tour/[homeId]/reflect` (step `feeling`) | ND choice and field styles | `TourReflectionFlow` |
| 6 Fact answers | Same flow, step `answers` | `criterionAnswerPatch`, `saveHomeSharedFields` | `PostTourAnswers` |
| 7–9 Outcomes | Same flow, step `outcome` | `archiveHome` for "Archive this home" | `ReflectionOutcome` |
| 10 Returning and editing | `HomeDetail` → `TourFeedback` section; edit = `/tour/[homeId]/reflect?edit=1` | Existing Tour Feedback layout | `YourReflection`, `SharedReflections` (D2) |
| Home Profile section | `HomeProfile.jsx`: replaces the `nd-profile-soon` span | Profile page loader | `ProfileVisitSection`, rendered **only** when the caller has ≥ 1 outstanding Want to Tour home (max 3 listed) |

The Realtor view (`/people/[searchId]/homes/[homeId]`) gets **no** reflection UI.

---

## 10. Migration proposal (not applied)

**Needed:** yes, one additive migration. It creates no rows, changes no existing policy, grant or column, and backfills nothing. Proposed file name: `supabase/migrations/2026-12-xx-home-tour-reflections.sql`, plus read-only `supabase/home-tour-reflections-check.sql`. Both are written in D1 and applied to Production manually only after founder approval.

Contents:
1. `create table public.home_tour_reflections` (§2), with RLS enabled. Grant `select, insert, update` to `authenticated`, and nothing to `anon`.
2. Trigger `home_tour_reflections_identity` (before insert/update):
   - sets `search_id` from `homes` and rejects a staged suggestion or a missing home;
   - forces `user_id = auth.uid()` on insert;
   - rejects changes to `id`, `home_id`, `user_id`, `search_id` and `created_at`;
   - bumps `revision`;
   - validates `shared_with_user_id` is a current decision-maker of the search other than the owner of the row (reject otherwise).
3. Policies:
   - `htr_own_select`, `htr_own_insert`, `htr_own_update`: own row and current decision-maker;
   - no delete policy.
4. `complete_home_reflection(p_home_id, p_expected_revision, p_op_id, p_feeling, p_notes, p_clear_favorite)`, security definer:
   - **one transaction**: upsert the reflection with compare-and-swap on `revision` (null expected = insert-only), set `reflected_at` on first completion;
   - update the caller's hms row: `toured_at = coalesce(toured_at, now())`. When `feeling = 'home'` and the home isn't already a Favorite, set `is_favorite = true` and `favorite_from_reflection = true`. When the feeling moves away from `home` and `p_clear_favorite` is true (the client's inline confirmation), clear only a Favorite with `favorite_from_reflection`. Insert the hms row if absent, with `status = 'Saved'`;
   - if `last_op_id = p_op_id`, return the stored row as success, so a lost response is idempotent and causes no duplicate writes;
   - a stale revision returns `CONFLICT` with the current row.
5. `start_home_tour(p_home_id, p_op_id)`: upsert `tour_started_at`. Idempotent per op id.
6. `resolve_shared_tour_reflections(p_search_id, p_home_ids)` (§6). Revoke from `public` and `anon`; grant to `authenticated`.
7. Sharing updates go through the own-row update policy (trigger-validated).

**Lifecycle behavior:**

| Event | Behavior |
|---|---|
| Duplicate saves | `unique (home_id, user_id)` plus op-id idempotency |
| Concurrent edits (two tabs or devices) | `revision` compare-and-swap. The loser sees "Your reflection changed on another device", with both versions, and chooses one (WPC pattern) |
| Lost save response | Retry with the same `op_id` returns the stored row. The client never says "saved" before a definite answer |
| Search switching | Records are keyed by home, which is in one search, so they are naturally scoped |
| Property deletion | Cascade |
| Archive / restore | Untouched |
| Participant removal | Row kept. Hidden from its author by the decision-maker select clause, never shown to anyone else, and visible again if re-invited |
| Co-buyer replacement | Shares are bound to the old co-buyer's id, so the new co-buyer sees nothing until the buyer re-shares. A deleted account nulls `shared_with_user_id`; the trigger then also clears the share flags |
| Sharing revocation | Immediate (live projection) |
| Account deletion | Cascade on `user_id` |

---

## 11. Testing and regression plan

**Unit tests (`npm test`):**
- lifecycle derivations and filters (Toured includes Favorites; legacy Favorite not toured; archived excluded);
- the L1–L14 pure helpers;
- `tourPreparation` (must first; important capped at 5; numeric include/exclude; custom generic hint; Unknown-only; per-participant priorities; no score change, by asserting `computeMatch` output is identical before and after);
- post-tour answer patching (Unsure and blank omitted; shared vs personal split via `criterionAnswerPatch`);
- the reminder id and payload builder.

**Real-PG tests (`FLH_TEST_PG*`):**
- RLS:
  - own select only;
  - co-buyer cannot read raw rows;
  - **Realtor cannot read any row** and gets `42501` from the projection;
  - a removed participant loses access;
  - an `anon` call is denied.
- Identity trigger: rejects `search_id`, `user_id` and `home_id` changes and a staged suggestion; enforces the sharing target.
- `complete_home_reflection`:
  - atomic with hms (simulate a failure, and neither table changes);
  - op-id idempotency;
  - revision conflict;
  - Favorite is set only for `home`;
  - `toured_at` is preserved.
- Projection: item flags respected; revoke takes effect immediately; replacement hides old shares; current decision-maker only.
- Cascades on home delete.

**End-to-end (Playwright, dev preview pattern as in `/dev/profile`):**
- card strips by state;
- the Before Your Visit content;
- start, reflect and each outcome;
- a facts partial failure, where the reflection is retained and Retry works;
- a lost response on reflection save, with no duplicate;
- two-tab edit conflict;
- the Home Profile section appearing only with Want to Tour homes;
- 320/390/1440 screenshot audit.

**Regression:**
- `test/lifecycle.test.js`, `test/tour-feedback-integration.test.js`, `test/tour-evaluated-criteria.test.js`, `test/realtor-notes-tours-invitations.test.js`, the home-fact parity tests and the Compare parity tests all unchanged;
- flag-off: `/tour/[homeId]` returns 404 and the boards are byte-identical in behavior;
- `FLH_HOME_DISCOVERY_V9` still off;
- the full PG suite.

**Native (D2):**
- a device QA checklist added to `docs/native-device-qa.md`: permission prompt timing; delivery in the background and after termination; tap deep link; Later; sign-out cancellation; reflection-completed cancellation.

---

## 12. D1 and D2 implementation boundaries

**D1 — Lifecycle and preparation (all dark behind `FLH_TOURING_EXPERIENCE`)**
- The migration file and check script (applied separately after approval), plus `start_home_tour`.
- Lifecycle derivations and the Toured filter. `SavedHomesFilters`, `TourStatusStrip` (all six states, read from the new table and hms).
- `tourPreparation.js` and Before Your Visit (`/tour/[homeId]`), with tour initiation (web) and the tour-started state.
- The Home Profile Before Your Visit section.
- Tests as in §11 for these parts.

**D2 — Reflection and reminders**
- `complete_home_reflection`; the reflection, notes and outcomes; Favorite eligibility (hide the heart, Favorite only via `home`); archive offer; editing.
- Optional post-tour answers.
- Sharing (`resolve_shared_tour_reflections`, share controls, Shared reflections), **only if D-2 is approved**. Otherwise D2 ships private-only.
- Native local notifications (plugin, iOS build, reconciliation, sign-out cancellation).

**Sequencing notes:**
1. **The whole migration ships in D1**, including `complete_home_reflection` and the projection RPC, so Production is migrated once. D2 adds no schema. The RPCs are inert until called.
2. **Favorite eligibility belongs in D2**, not D1. Hiding the heart before reflections exist would leave no way to favorite. D1 only adds the predicate.
3. **The flag is not activated after D1 alone:** the "Share your impressions" strip and "I've already toured" need D2's reflection. D1 merges dark.
4. **Native notifications are the last step of D2**, because they depend on an App Store/TestFlight build cycle. The web D2 can be complete and reviewed first, and the reminder is capability-checked.

---

## 13. Founder decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D-1 | Approve one new table and three functions (§10), applied manually after review | Approve. hms is Realtor-readable and `homes.notes` is shared, so private reflections can't be stored safely without it |
| D-2 | Approve the new, narrowly scoped collaboration permission: decision-makers can read reflection items explicitly shared with them (feeling and notes separately), bound to that specific co-buyer, revocable, never Realtors | Approve. Otherwise D2 ships private-only |
| D-3 | Archive semantics. The brief assumes an owner-permissioned master-list archive; today's archive is per participant and only delete is shared | Keep the per-participant archive. Leave master-list management to the entitlements work |
| D-4 | The Want to Tour filter today lists homes **either** buyer wants to tour (the `/tour` household union) | Want to Tour filter = mine. Keep the existing quiet "Co-Buyer wants to tour" label on cards |
| D-5 | The fact-answers screen writes the buyer's **own** Match Criteria answers (and only the three shared boolean fields), not shared Home Facts such as garage type | Approve, and reword the frame copy to "Only answers you confirm are saved to this home." |
| D-6 | Editing a positive reflection to undecided or negative: remove the Favorite it created? | Yes, with an inline confirmation. Legacy Favorites are never auto-removed |
| D-7 | When the flag is on, retire Record your take (`PostTourModal`) and the post-tour append to shared notes | Yes. Legacy values stay readable where they are today |
| D-8 | Keep the existing exposures (Realtor reads the legacy reaction and ratings; co-buyer sees overall feeling and different takes in Compare)? | Keep for now (out of scope). Revisit in a privacy pass |
| D-9 | Restoring an archived home returns it to Saved (a pre-archive Want to Tour is not restored) | Keep the existing behavior. Toured, Favorite and the reflection are preserved |
| D-10 | The notification "Later" action only dismisses (no snooze) | Approve |
