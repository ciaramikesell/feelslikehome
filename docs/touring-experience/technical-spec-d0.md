# The Touring Experience — Work Package D0: technical specification

**Status:** **final, for independent review.**
- All ten product decisions (D-1 to D-10) were **approved by the founder on 2026-12-11** and are built into the sections below. §13 maps each decision to where it lives.
- This is documentation only. Nothing here is implemented: no runtime code, no file under `supabase/migrations/`, no flag, no native change, no Production change.
- The migration in §10 is approved in principle (D-1). It is written in D1, reviewed separately, and applied to Production manually only after explicit founder approval.

**Baseline:** `main` at `f4f737d` (PR #217 merged; Production deployment READY). `FLH_HOME_DISCOVERY_V9` stays off.

**Inputs reviewed:**
- `docs/home-discovery-v9/*`, `docs/product/subscription-model-v1.0.md`;
- the approved 30-frame Touring Experience design (Desktop 1440, Mobile 390, Compact 320, Neighborhood Desk);
- the earlier tour work: `docs/tour-feedback-integration.md`, `docs/tour-evaluated-criteria-audit.md`, `docs/my-search-post-tour-v2-audit.md`, `docs/realtor-notes-tours-invitations.md`.

**How to read this document:**
- **Requirement** = founder-approved product behavior. Implementation may not change it without a new decision.
- **Verify** = a technical detail believed correct from the code audit that still needs implementation-time verification (on device, against Production schema, or by test).

**The short version:**
- Want to Tour, Toured, Favorite and Archive already exist **per participant** in `home_member_state`. The Touring Experience reuses them.
- One small new table, `home_tour_reflections`, holds what has no safe home today: tour start, the emotional response, private notes, and item-level sharing. It is needed because:
  - Realtors can read buyers' `home_member_state` rows;
  - the old post-tour note goes into the shared `homes.notes`.
- Reflection and lifecycle changes happen in one database transaction.
- Realtors never see new reflections.
- The whole experience sits behind a new flag, `FLH_TOURING_EXPERIENCE`, and flag-off behavior is unchanged.

---

## 1. Current implementation audit

### 1.1 Tables and who owns what

| Table | Owner | Touring-relevant columns | Read access (RLS) | Write access |
|---|---|---|---|---|
| `searches` | Account holder (`user_id`) | `id`, `user_id` (`priorities` is legacy and revoked from clients) | Column grants `id, user_id, created_at, updated_at`. Access through `can_access_search` | Owner |
| `search_members` | Search | `search_id`, `user_id`, `role ∈ {co_buyer, realtor}` (`2026-09-16-realtor-role-foundation.sql`). V1 allows one co-buyer | Self or owner | Acceptance RPCs only (the owner insert policy was dropped). Self or owner may delete (leave/remove) |
| `homes` | **Shared property** in one search | Shared facts (address, price, beds, baths, garage, layout, basement, laundry, the rental booleans `pets_allowed`, `utilities_included`, `in_unit_laundry` …) and shared free text `notes`, `pros`, `cons`. `user_id` is the adder. `search_id` is immutable (`enforce_home_shared_identity`). Legacy personal columns remain but are **revoked from clients** (`2026-09-09-pass-3c3-lock-legacy-privacy.sql`) | `homes_select_member` = `can_access_search`: owner or **any member, Realtors included** | Decision-makers update shared columns. Delete: §1.4 |
| `home_member_state` (hms) | **Participant** | `home_id`, `user_id`, `status`, `reaction`, `toured_at`, `is_favorite`, `rejection_reason`, `ratings`, `checks`, `updated_at`; `unique (home_id, user_id)` | `hms_participant_or_realtor_select`: own row, **or a current Realtor of the search reading a current decision-maker's row** (`2026-10-12-realtor-access-and-home-ownership.sql`). Co-buyers cannot read each other's rows | Own row, decision-makers only (`hms_decision_maker_insert/update`) |
| `search_member_priorities` | Participant | `priorities` (the confirmed preferences Match reads) | Own row, or a Realtor reading a current decision-maker's | Own row |
| `tour_suggestions` | Realtor → search | `home_id`, `suggested_by` | Decision-makers and the search's Realtor | `suggest_home_tour` RPC. Eligibility requires a non-archived hms row |
| `realtor_notes` | Realtor | Professional notes | Decision-makers and the Realtor | Realtor RPCs |
| `match_reveals` | Participant | One-time Match reveal claim | Own | `claim_match_reveal` |

### 1.2 Lifecycle fields: shared or participant

| Concept | Where it lives today | Shared or participant | Code |
|---|---|---|---|
| Saved / in the list | A `homes` row in the search | **Shared** | `getHomesForUser` |
| Want to Tour | `hms.status = 'Want to Tour'` | **Participant** | `lifecycle.hasOutstandingWantToTour` (WTT and not toured) |
| Toured | `hms.toured_at` (plus legacy `status = 'Toured'`). Legacy rows were back-filled to the 2026-09-09 migration time ("known toured by", per the column comment) | **Participant** | `lifecycle.hasToured` |
| Favorite | `hms.is_favorite`, a free toggle today (legacy `reaction = 'love'` was folded in by `2026-09-09-add-participant-lifecycle-fields.sql`) | **Participant** | `toggleFavorite`, `isFavoriteHome` |
| Archived | `hms.status = 'Archived'` (legacy `'Passed'` reads the same, `isArchivedStatus`), with `hms.rejection_reason` | **Participant** | `archiveHome`, `restoreHome` (`src/lib/lifecycle.js`) |
| "Globally archived" | Derived: every current participant archived it | Derived | `resolve_cobuyer_lifecycle_signals.all_participants_archived`, `isGloballyArchived` |
| Legacy post-tour verdict | `hms.reaction ∈ {love, considering, not_for_me}` | Participant, **Realtor-readable** | `PostTourModal`, `applyPostTourVerdict` |
| Legacy in-person answers | `hms.ratings['tour-v2:*']`, `ratings['tour:overall']` | Participant, Realtor-readable. A co-buyer sees `overall_feeling` and "different takes" through `resolve_cobuyer_compare_perspectives` | `TourFeedback.jsx`, `CompareBoard.jsx` |
| Legacy post-tour note | **Appended to shared `homes.notes`** (`appendPostTourNote`) | **Shared**: co-buyer and Realtor read it | `applyPostTourVerdict` |
| Match Criteria answers | `hms.checks[key]` (`true` / `'no'`). Three rental booleans live in shared `homes` columns instead (§7.2) | Participant, with exceptions | `criterionAnswerPatch`, `homeFactCriteria.js` |

**Conclusion:**
- The touring lifecycle maps onto existing **participant** fields for Want to Tour, Toured, Favorite and Archive.
- Nothing stores tour start, a private reflection or sharing.
- The legacy reaction, ratings and post-tour note are not private and **must not be reused** for new reflections (D-7, D-8).

### 1.3 Co-buyer signals

`resolve_cobuyer_lifecycle_signals(search, home_ids)` (security definer, `2026-09-09-pass-3c1a-privacy-foundation.sql`) returns four booleans per home: `co_buyer_wants_to_tour`, `co_buyer_favorited`, `co_buyer_archived` and `all_participants_archived`. `addCoBuyerPersonalSignals` and `deriveWantToTourState` turn them into labels ("Co-Buyer wants to tour", "Favorited by Co-Buyer", "Archived by Co-Buyer"). **These signals stay exactly as they are** (D-2, D-4). Shared reflections follow the same pattern: a narrow security-definer projection, never raw rows (§6).

### 1.4 Delete, archive and restore (today)

- **Archive** is personal: it writes only the caller's `hms.status = 'Archived'` and a `rejection_reason`. A co-buyer's list is unaffected.
- **Restore** is personal: `restoreHome` sets `status = 'Saved'` and clears `rejection_reason`. `toured_at`, `is_favorite`, `reaction`, `ratings` and `checks` are preserved. A Want to Tour from before the archive is not restored.
- **Delete** is the only shared removal:
  - `homes_delete_own`: the adder, while a current decision-maker;
  - `homes_delete_departed_adder`: any decision-maker, when the adder has left.
  
  Deleting cascades every participant's hms row, Realtor notes and tour suggestions.
- **There is no owner-managed master-list archive**, and the Touring Experience does not add one (D-3).

### 1.5 Screens, components and legacy entry points

| Area | Route / component | Notes |
|---|---|---|
| Saved Homes | `src/app/(app)/homes/(board)/layout.js` + `HomesBoard` (`mode='homes'`); cards `HomeCard` in `HomesBoard.jsx` (desktop `hh-home-card`, native `hh-native-card-summary`) | Anatomy: identity → photo → price/specs → Match → facts → commute → actions. A `WANT TO TOUR` badge (`hh-card-status`) and a native "Want to Tour" tag |
| Want to Tour | `src/app/(app)/tour/page.js` → `HomesBoard mode='tour'` | Lists the **union**: `currentUserWantsToTour(h) \|\| h.coBuyerWantsToTour` (`HomesBoard.jsx` `tourHomes`) |
| Favorites | `src/app/(app)/favorites/page.js` → `mode='favorites'` | `activeHomes.filter(isFavoriteHome)` |
| Archived | `src/app/(app)/archive/page.js` → `mode='archive'` | Personal archive |
| Navigation | `PRIMARY_TABS` / `MOBILE_PRIMARY_TABS` (`src/lib/constants.js`) | Homes · Want to Tour · Compare · Map · Archived |
| Home detail | `/homes/[homeId]` overlay (`HomeOverlay.jsx`), `HomeDetail.jsx`, `TourFeedback.jsx` | Favorite heart, Record your take, archive and restore, co-buyer's take |
| Realtor home view | `src/app/(app)/people/[searchId]/homes/[homeId]/page.js`, `RealtorWorkspace.jsx`, `people/[searchId]/compare/page.js` | Read buyers' hms `reaction`, `ratings`, `is_favorite`, `status` |
| Home Profile | `src/components/profile/HomeProfile.jsx` (behind `FLH_HOME_DISCOVERY_V9`) | `nd-profile-soon` placeholder "My touring guide · Coming later" |

**Favorite entry points that write `is_favorite` (D-6 audit):**

| # | Entry point | Location |
|---|---|---|
| F1 | Header heart toggle | `HomeDetail.jsx` (`flh-icon-button`, `savePersonal(toggleFavorite(home))`) |
| F2 | "Favorite / Favorited" button in Tour Feedback, via `onToggleFavorite` | `TourFeedback.jsx`, wired from `HomeDetail.jsx` |
| F3 | The same Tour Feedback button, wired from the overlay | `HomeOverlay.jsx` (`applyChange({ ...home, ...toggleFavorite(home) })`) |
| F4 | Copy that tells users to favorite | `HomesBoard.jsx` Favorites empty state ("Favorite a home from its details page…"); `AppShell.jsx` tutorial step ("Favorite the standouts…") |
| F5 | Direct API | The hms own-row update policy accepts `is_favorite` from the participant's own client, as it does today |

Read-only displays (no write): `CompareBoard.jsx`, `RealtorWorkspace.jsx`, the Realtor compare page, the co-buyer signal labels. `applyPostTourVerdict` does **not** set `is_favorite` (it writes `reaction` only).

**Legacy Record your take entry points and mutation paths (D-7 audit):**

| # | Entry point | Location |
|---|---|---|
| R1 | Card post-tour buttons (`onOpenPostTour`) | `HomesBoard.jsx` `HomeCard` (`hh-card-tour-action`, primary and quiet variants) |
| R2 | Native card actions sheet "Edit my thoughts" | `HomesBoard.jsx` `HomeCard` (`hh-native-card-actions`) |
| R3 | Board modal render | `HomesBoard.jsx` `postTourTarget` → `<PostTourModal>` → `handleVerdict` |
| R4 | Tour Feedback "Record your take / Edit your take" and "I've toured it — record my take" (`onRecordTake`) | `TourFeedback.jsx` |
| R5 | Detail wiring and mobile sticky button "Record your take / Edit your take" | `HomeDetail.jsx` (`setReflecting(true)`, `<PostTourModal>`, `handleVerdict`) |
| R6 | Overlay wiring | `HomeOverlay.jsx` (`setReflecting(true)`, `<PostTourModal>`, `applyAndConfirm(applyPostTourVerdict(...))`) |
| M1 | Mutation | `applyPostTourVerdict` (`src/lib/lifecycle.js`) → `hms.reaction`, `hms.ratings['tour-v2:*']`, `hms.toured_at`, and **appends to shared `homes.notes`** via `appendPostTourNote` and the shared save |

`TourFeedback`'s in-person Match answers (`onAnswerInPerson`, rental only) are Match Criteria, not the legacy form, so they stay.

### 1.6 Subscription model

`docs/product/subscription-model-v1.0.md` is direction only, with nothing implemented. Touring is not an entitlement. Co-buyer sharing applies wherever a co-buyer exists. No billing work is in scope.

### 1.7 Native shell and the iOS build dependency

- Capacitor 8 in remote-hosted mode (`capacitor.config.js`, `server.url = https://feelslikehome.app`).
- Plugins: `@capacitor/app`, `@capacitor/haptics`, `@capacitor/ios`.
- Minimum iOS **15.0** (`IPHONEOS_DEPLOYMENT_TARGET`).
- There is **no notification plugin** and no notification code.

**Engineering dependency: the existing iOS build failure.** It is not addressed in D0 and blocks only the native part of D2 (§8, §12).

| Field | Value |
|---|---|
| Check run | Xcode Cloud, **"App \| Default \| Build - iOS"**, conclusion `action_required` |
| Commit status | **"App \| Default"**, state `failure` ("failed") |
| Commit | `f4f737d1e711649c3f58dd8f1db51c84904a1585` (also `action_required` on the previous merge `a008988`, so it predates #217) |
| Build | App Store Connect → Xcode Cloud build `a2da9457-78a0-4875-8c78-0a2a2c6826ff` (requires founder sign-in; not readable from this environment) |
| Known context | `docs/testflight-readiness.md`: uploads require Xcode 26 / iOS 26 SDK; signing and Xcode steps are founder steps |
| Treatment | Diagnose before native notification work. D0 changes no native configuration and installs no plugin |

---

## 2. Data model

**Principle:** reuse existing participant fields. Add only what has no safe home. Keep new data private and caller-owned, readable by no one else except through one narrow projection.

| Need | Stored in | Why |
|---|---|---|
| Want to Tour | `hms.status = 'Want to Tour'` (existing) | Already participant-owned. Feeds `/tour`, the signals RPC and Realtor tour eligibility |
| Toured | `hms.toured_at` (existing) | Set once by the first completed reflection, never overwritten |
| Favorite | `hms.is_favorite` (existing) | Storage unchanged. Eligibility changes in D2 (§5) |
| Archive / restore | `hms.status`, `hms.rejection_reason` (existing) | Unchanged (D-3, D-9) |
| Tour start | **new** `home_tour_reflections.tour_started_at` | Nothing stores it |
| Emotional response | **new** `feeling`, `reflected_at`, `reflection_updated_at` | hms is Realtor-readable (D-8) |
| Private notes | **new** `notes` | `homes.notes` is shared (D-7) |
| Sharing | **new** `shared_with_user_id`, `share_feeling`, `share_notes` | Item-level, revocable, bound to one person (D-2) |
| Concurrency | **new** `revision`, `applied_ops` | Database-enforced compare-and-swap on every write, and lost-response recovery that stays correct after later writes (§10.1) |

### `public.home_tour_reflections`: one editable record per participant per property (Requirement, D-1)

A home belongs to exactly one search, so `unique (home_id, user_id)` is one record per participant per property within a search.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `search_id` | uuid not null → `searches(id)` on delete cascade | Copied from `homes.search_id` by trigger; immutable |
| `home_id` | uuid not null → `homes(id)` on delete cascade | |
| `user_id` | uuid not null → `auth.users(id)` on delete cascade | Always `auth.uid()`; immutable |
| `tour_started_at` | timestamptz null | Set by "I'm starting my tour", cleared by "Cancel tour" |
| `feeling` | text null, check in (`home`, `unsure`, `not_home`) | `home` = "Yes, I could see myself here." · `unsure` = "I'm still thinking about it." · `not_home` = "It didn't feel like home." |
| `notes` | text not null default '', check length ≤ 4000 | Private unless shared |
| `reflected_at` | timestamptz null | First completed reflection; never reset |
| `reflection_updated_at` | timestamptz null | Last reflection edit |
| `shared_with_user_id` | uuid null → `auth.users(id)` on delete set null | The specific co-buyer (or owner) shared with. Null = nothing shared |
| `share_feeling` | boolean not null default false | |
| `share_notes` | boolean not null default false | |
| `revision` | integer not null default 1 | Every update must set it to exactly `old.revision + 1`; the guard trigger rejects anything else (§10.1) |
| `applied_ops` | jsonb not null default '[]', check `jsonb_array_length(applied_ops) <= 16` | Bounded ledger of the most recent function writes, each `{op, rev}` (the op id and the revision it produced). Written only by the two functions; never granted to clients (§10.1) |
| `created_at`, `updated_at` | timestamptz | `set_updated_at` |

**Constraints:**
- `unique (home_id, user_id)`;
- `check (feeling is not null or reflected_at is null)`;
- `check ((share_feeling or share_notes) = (shared_with_user_id is not null))`.

**Indexes:** the unique index serves per-home reads. Add `(search_id, user_id)` for the board and `(search_id, shared_with_user_id) where shared_with_user_id is not null` for the projection.

**Write surface (so lifecycle rules cannot be bypassed):**
- Clients get **`select`** and a column-level **`update (share_feeling, share_notes, shared_with_user_id, revision)`**. `revision` is in the grant only so that a sharing update can carry its compare-and-swap; the guard accepts nothing but `old.revision + 1` (§10.1).
- There is no `insert`, no `delete`, and no update of any other column (`applied_ops` included).
- `tour_started_at`, `feeling`, `notes` and the timestamps are written **only** by the two security-definer functions in §10. So a reflection can never change without its Favorite and Toured consequences.

**Why not hms columns:** hms's select policy deliberately lets the search's Realtor read buyer rows, and three Realtor screens render them. Private columns there would need column revokes respected by every hms reader, or a Realtor policy change. Both are riskier than a separate own-only table.

---

## 3. Lifecycle (Requirement unless marked)

All transitions are the **caller's own**. Nothing writes another participant's rows. Rows marked **(D2)** belong to D2; everything else can ship in D1.

### 3.1 Transitions

| # | From (caller) | Action | Writes | Result |
|---|---|---|---|---|
| L1 | Active, not WTT | Want to Tour | `hms.status = 'Want to Tour'` (existing personal save) | Strip "Get ready for your visit" |
| L2 | WTT | Remove from tour list | `hms.status = 'Saved'` (existing `removeFromTour`). Cancels a pending reminder | Back to standard |
| L3 | Any active | I'm starting my tour | `start_home_tour(home, rev, op, true)`: `tour_started_at = now()`; repeat taps update the same row (each with the current `revision`). Native: schedule one reminder (§8, D2) | Tour-started state. Strip "Touring today · Share your impressions" |
| L3b | Tour started, not reflected | Cancel tour ("Not touring after all?") | `start_home_tour(home, rev, op, false)`: `tour_started_at = null`. Cancels the reminder | Back to the previous strip |
| L4 | Any active | I've already toured this home **(D2)** | None until the reflection is saved | Opens the reflection |
| L5 | Any | Complete reflection **(D2)** | `complete_home_reflection` (§3.2, §10): one transaction | Outcome by feeling |
| L6 | After a `not_home` outcome | Archive this home | Existing `archiveHome` (caller's hms only). Cancels the reminder | In the caller's Archived list only |
| L7 | After a `not_home` outcome | Keep in my homes for now | None | Negative reflection preserved. Home stays active, under Toured |
| L8 | Reflected | Edit reflection **(D2)** | `complete_home_reflection` with the current `revision` | Favorite per §3.2 |
| L9 | Reflected | Change sharing **(D2)** | Direct column update of the share fields that also sets `revision = expected + 1`; the guard enforces the compare-and-swap (§10.1) | Never touches Favorite or Toured |
| L10 | Favorite | Remove from Favorites | `hms.is_favorite = false` (existing personal save) | Reflection untouched. Not restored later unless the feeling changes to `home` from something else |
| L11 | Any active | Archive (with or without a tour) | Existing `archiveHome`. Cancels the reminder | Reflection, `toured_at`, `is_favorite` untouched |
| L12 | Archived | Restore | Existing `restoreHome`: `status = 'Saved'` | **Want to Tour not restored** (D-9). Reflection, `toured_at`, `is_favorite` preserved; no new dates. May be marked WTT again explicitly (L1) |
| L13 | Shared home deleted | (existing delete rules) | Cascade removes every participant's hms row and reflection | Stale reminder → neutral screen (§8) |

### 3.2 Reflection → Favorite and Toured (Requirement, D-6). The atomic boundary

`complete_home_reflection` runs in **one transaction**:
1. Lock the caller's hms row (`select … for update`, inserting `status = 'Saved'` if absent).
2. Read and lock the reflection row.
3. Apply the §10.1 rules: a `p_op_id` already in `applied_ops` returns success with the current row and writes nothing; otherwise the row's `revision` must equal `p_expected_revision` (0 = no row yet), or the call returns `CONFLICT` with the current row and writes nothing.
4. Write the reflection.
5. Apply the rules below to hms.
6. Commit.

Any error rolls back both tables. The client never reports "saved" without a definite success answer.

**Toured:** `toured_at = coalesce(toured_at, now())` on any completed reflection. An existing (even back-filled) value is never overwritten. Restore never sets it.

**Favorite.** `prev` = the stored `feeling` before this save (null if none); `next` = the new feeling.

| prev → next | `is_favorite` | Outcome screen |
|---|---|---|
| none → `home` (first positive) | set true (a legacy Favorite is retained) | "A little closer to home." |
| `unsure` / `not_home` → `home` | set true | same |
| `home` → `unsure` | set false | "Take your time." |
| `home` → `not_home` | set false | "Every visit teaches you something." + archive offer |
| none → `unsure` / `not_home` | **set false**, even though `prev` is null: a legacy Favorite is preserved only until the first reflection (§5) | per feeling. If a legacy Favorite was removed, the outcome says "Removed from Favorites". `not_home` also offers archiving |
| `unsure` ↔ `not_home` | unchanged | per feeling |
| same → same (notes-only edit) | **unchanged**, so a manually removed Favorite is not restored | "Your reflection is updated." |
| sharing change (L9) | unchanged (not this function) | — |

**Archive:** never set by this function. A `not_home` reflection always offers archiving (L6), including on a home that was a legacy Favorite; the Favorite has already been removed by the reflection itself, whether or not the buyer archives.

### 3.3 Derived states and filters (Requirement, D-4)

Pure helpers in `src/lib/lifecycle.js`:
- `isToured = Boolean(toured_at) || status === 'Toured'`;
- `isFavorite = is_favorite`;
- `isWantToTour = hasOutstandingWantToTour(mine)`;
- `isTouring = tour_started_at && !reflected_at && !archived`.

| Filter | Membership (caller's own state only) |
|---|---|
| All homes | Not archived by me |
| Want to Tour | **I** marked it WTT, haven't toured it, and haven't archived it. A co-buyer's interest never adds a home |
| Toured | Not archived by me, and `isToured` (Favorites included) |
| Favorites | Not archived by me, and `is_favorite` |
| Archived | Archived by me |

- **Counts** use the same predicates.
- **Empty states** are personal ("You haven't marked any homes Want to Tour yet."). They never mention or count a co-buyer's homes.
- The co-buyer's "Co-Buyer wants to tour" label stays on cards where it shows today.
- The same Want to Tour predicate drives the Saved Homes filter, its count, `/tour` (when the flag is on, §9) and the Home Profile section.

---

## 4. Participant permissions matrix (Requirement, D-2, D-3, D-8)

| Capability | Owner | Co-buyer | Realtor | Removed participant |
|---|---|---|---|---|
| See shared home and facts | ✓ | ✓ | ✓ (existing) | ✗ |
| Own Want to Tour / Favorite removal / archive / restore | ✓ own | ✓ own | ✗ | ✗ |
| Add a Favorite (flag on, D2) | Only via a positive reflection | Same | ✗ | ✗ |
| Co-buyer lifecycle **signals** | ✓ (existing) | ✓ (existing) | Existing Realtor views unchanged | ✗ |
| Start/cancel tour, write own reflection and notes | ✓ own (functions) | ✓ own (functions) | ✗ | ✗ |
| Read own reflection | ✓ | ✓ | n/a | ✗ (row kept, hidden) |
| Read another buyer's **raw** reflection row | ✗ | ✗ | ✗ | ✗ |
| Read items shared **with me** | ✓ projection | ✓ projection | ✗ **never** | ✗ |
| Edit another person's reflection or sharing | ✗ | ✗ | ✗ | ✗ |
| Share / revoke own items | ✓ to the current co-buyer | ✓ to the owner | ✗ | ✗ |
| Personal Match answers after a tour | Own `checks` (existing) | Own `checks` (existing) | ✗ | ✗ |
| Archive the shared property for everyone | ✗ (no such action, D-3) | ✗ | ✗ | ✗ |
| Delete shared home | Existing rules | Existing rules | ✗ | ✗ |

**The one new permission (approved, D-2):** a current decision-maker may read the specific reflection items that the other current decision-maker explicitly shared with **them**. It is read-only, item-scoped, revocable and never available to Realtors. No existing permission is broadened.

---

## 5. Legacy Favorites compatibility (Requirement, D-6)

1. **Preserve until the first reflection.** Every existing `is_favorite = true` is kept as is until that buyer completes their **first** Touring Experience reflection for that home. No reflection row is created, no `toured_at` is set, no historical tour record is fabricated, and no `feeling` is inferred from the legacy `reaction`. Nothing is migrated, deleted or reclassified in advance.
   - **First reflection positive (`home`):** the Favorite is retained.
   - **First reflection `unsure` or `not_home`:** the Favorite is removed in the same transaction (§3.2), even though there was no earlier reflection. `not_home` also offers archiving; declining keeps the home active under Toured.
   - The first reflection sets `toured_at = coalesce(toured_at, now())` like any reflection: the real completion time, never a back-dated one.
2. **Display:** a legacy Favorite shows the Favorite mark without an excerpt. It appears under Favorites, and under Toured only if `toured_at` already exists. No tour date is shown when none exists.
3. **Eligibility (D2, flag on):** a Favorite can be **added** only by a positive reflection (§3.2). **Removing** is always available (L10).
4. **Entry points under the flag (D2):**
   - F1 (header heart) becomes "remove only": a filled mark with "Remove from Favorites", and no add affordance.
   - F2 and F3 (the Tour Feedback button) are replaced by the Your reflection block (§9) and its remove action.
   - F4 copy changes to "Homes you loved after a visit appear here." (empty state) and the tutorial line "Visit, then tell us if it felt like home."
   - All add paths are removed from the UI and from client lifecycle helpers when the flag is on: `toggleFavorite` is not called for adding.
5. **F5, direct API (Verify / accepted residual):**
   - The hms own-row update policy still lets a participant set their **own** `is_favorite` through a hand-crafted API call, exactly as today.
   - Enforcing it in the database would change flag-off behavior, since the flag is an app setting, not a database one. Impact is limited to that participant's own list, with no privacy or cross-user effect.
   - Re-evaluate at activation.
6. **D1 changes no Favorite entry point.** The rule takes effect only in D2, with the replacement experience.

---

## 6. Reflection privacy and sharing (Requirement, D-2, D-8)

### 6.1 Enforcement

| Boundary | Enforced by |
|---|---|
| Private by default | RLS `htr_own_select`: `auth.uid() = user_id and is_search_decision_maker(search_id, auth.uid())`. `share_*` default false |
| Realtors never read | No Realtor branch in any policy. The projection raises `42501` unless the caller is a current decision-maker. New data is never written to hms `reaction`/`ratings` or `homes.notes`, the sources the Realtor screens and Compare read |
| Feeling and notes shared independently | `share_feeling`, `share_notes` |
| Tied to the specific co-buyer | `shared_with_user_id`. The identity trigger requires it to be a current decision-maker of the search other than the author. The projection returns a row only when `shared_with_user_id = auth.uid()` |
| Revocable | Clearing a flag. When both are false the trigger nulls `shared_with_user_id`. Takes effect on the next read (live projection, no copies) |
| Concurrent sharing changes | Database-enforced compare-and-swap: every update must set `revision = old.revision + 1` or the guard raises `FLH_REFLECTION_CONFLICT` (§10.1). The column grant alone does not provide this |
| No transfer on removal or replacement | A trigger on `search_members` delete (same pattern as `withdraw_departed_realtor_suggestions`) clears `share_*` and `shared_with_user_id` for shares targeting the departed user in that search. A replacement co-buyer has a different `user_id`, and a returning one starts with nothing shared |
| No editing others' reflections | Column update only on own rows (RLS). Writes to content go only through the caller-scoped functions |
| Existing signals unchanged | `resolve_cobuyer_lifecycle_signals` and Compare are not modified |

### 6.2 The projection

`resolve_shared_tour_reflections(p_search_id, p_home_ids)`: security definer, stable, `search_path = ''`, batch ≤ 200, the same input validation as the signals RPC.

- **Caller:** must be a current decision-maker.
- **Returns,** per home, for the other current decision-maker whose row has `shared_with_user_id = auth.uid()`:
  - `display_name`;
  - `reflected_at`;
  - `feeling` only if `share_feeling`;
  - `notes` only if `share_notes`.

### 6.3 UI rules

- Own notes are labelled "Private to you" unless shared.
- Two independent controls: "Share how I felt with {name}" and "Share my notes with {name}".
- Recipient labels: "Shared by {name}".
- Each buyer's reflection is shown separately, with no combined feeling and no combined Match.

### 6.4 Compatibility (D-8)

Existing exposures of **historical** data stay as they are: Realtors read legacy `reaction`/`ratings`; Compare shows `tour:overall` and different takes; old notes remain in `homes.notes`. New reflections never appear in any of those surfaces. Showing deliberately shared reflections in Compare would need a separate product approval.

---

## 7. Before Your Visit and post-tour Match answers

### 7.1 Before Your Visit (D1). Deterministic, no new Match semantics

**Inputs:**
- the shared home;
- the **caller's** resolved personal state (`getHomesForUser`);
- the **caller's** confirmed priorities (`resolvePriorities`, i.e. `search_member_priorities`);
- the caller's commute evaluation.

**Algorithm** (`src/lib/tourPreparation.js`, pure):
1. `match = computeMatch(home, priorities, commuteEvaluation)`.
2. `unknown = match.allSelected.filter(c => !c.evaluated)`. This is exactly Match's Unknown set, so Unknown is never shown or treated as a mismatch, and no score changes.
3. Keep criteria **observable during a visit** (static allow-list by canonical key):
   - **Yes/No criteria** (`isYesNoCriterion`): check-kind features, exterior and location items, and the buyer's own custom priorities.
   - **Home Fact concepts:** garage, finished/walkout basement, first-floor laundry, first-floor primary, central air.
   - **Layout and condition.**
   - **Countable numbers:** `beds`, `baths`.
   - **Excluded:** `budget`, `sqft`, `lotSize`, `preferredPropertyTypes`, `location:Commute`, `location:No HOA`. These are listing or place facts, not visit observations.
   - **Rental in-person criteria** (`isExperientialCriterion`) are included only where active (rental searches). Retired purchase built-ins (`RETIRED_PURCHASE_BUILT_INS`) are already excluded by `computeMatch`, so Home to Buy shows no rental criteria.
4. **Groups:** "Your Must Haves" = all unknown `must`; "Also worth noticing · Important to you" = unknown `important`, max 5. Nice-to-haves omitted. Order follows `computeMatch` (the buyer's own board order).
5. **Hints:** a static catalog keyed by canonical key (the three approved hints, plus one per supported criterion). Custom priorities get the generic "You added this yourself. See how it looks in person." Nothing is parsed from labels and no hint implies a fact about the property.
6. **Empty state:** "You already know a lot about this home." The start actions stay.
7. **Per participant:** co-buyers get their own list. There is no Realtor surface.

It is informational only: no checkboxes, percentages, counts or persistence.

### 7.2 Post-tour answers (D2). Personal Match answers (Requirement, D-5)

**Copy (approved):**
- Title "Did you find any answers?"
- Body "There were a few things we weren’t sure about before your visit. Tell us what you discovered to help refine your Match."
- Supporting "Your confirmed answers help personalize your Match. Anything you’re unsure about stays unchanged."
- Primary **Save my answers**; secondary **Skip for now**.

The screen is entirely optional.

**Which criteria and which control:**

| Criterion type | Shown? | Control | Write |
|---|---|---|---|
| Personal Yes/No criteria (features, exterior, location checks; custom priorities) still Unknown | Yes | Yes / No / Unsure | `criterionAnswerPatch` → `{ personal: { checks } }` |
| Home Fact concepts (garage, basement, laundry floor, first-floor primary, central air) still Unknown | Yes | Yes / No / Unsure | Same personal `checks`, the existing "your answer overrides the fact for you only" rule. The shared fact is untouched |
| Rental in-person criteria (rental searches only) | Yes | Existing tour responses (e.g. Too noisy / Noticeable / Comfortable) + Unsure | `inPersonAnswerPatch` → own `ratings[key]` (existing Match semantics) |
| **Shared-fact exceptions:** `features:Pets Allowed`, `features:Utilities Included`, `features:In-Unit Laundry` (`SHARED_BOOLEAN_FACT_FIELDS`) | **No** | — | `criterionAnswerPatch` would write the shared `homes` column, so they are excluded to avoid a silent shared write. They are rental/attached-only (`PROPERTY_TYPE_APPLICABILITY`) and retired for purchase searches, so Home to Buy never sees them. In rental searches they stay editable in Home Facts / Match Criteria as today |
| Numeric (`beds`, `baths`, `sqft`, lot, price) and categorical facts (layout, condition, garage type) | **No** | — | Never forced into Yes/No. A quiet "Edit Home Facts" link opens the existing shared editor; any change there is that editor's own explicit, existing action |

**Rules:**
- **Unsure and blank** are omitted from the patch. Nothing is written, existing values are untouched, and `false` is never written (Unknown ≠ No).
- **General notes** are never parsed into answers or facts.
- **Provenance, permissions and scoring:** existing ones only. Personal answers show as "Your answer" (`criterionResolution.source = 'answer'`).

**Sequence and recovery:**
1. The reflection is already saved (§3.2) before this screen appears.
2. **Save my answers:**
   - re-read the caller's hms row;
   - merge only the answered keys into `checks` (and `ratings` for in-person);
   - write conditionally on the read `updated_at`, retrying up to 3 times.
   
   This protects other tabs' answers, because `upsertPersonalState` writes whole objects. **Verify:** no existing helper does a conditional personal write, so add one beside `saveHomePersonalState`.
3. **Failure:**
   - "Your answers weren’t saved. Your reflection is safe." with Retry.
   - The reflection is never re-sent or altered.
   - Answers stay filled in for the retry.
4. **Success:** `computeMatch` recomputes on the client. The existing Match Reveal path (`claimMatchReveal`) runs if the threshold is crossed.
5. **Skip for now** writes nothing.

---

## 8. Notification lifecycle (Requirement, D-10; native details Verify)

**Approved behavior:**
- One local reminder about 30 minutes after explicit tour start.
- No GPS, geofence or inferred location. No repeats, no snooze, no rescheduling.
- **Later** only dismisses.
- Permission denial never blocks touring.
- The card's "Share your impressions" action is always available, with or without notifications (and on the web).

| Topic | Design (native details are Verify) |
|---|---|
| Plugin | `@capacitor/local-notifications` (v8). Installed in D2 only, after the iOS build dependency (§1.7) is understood |
| Permission | Requested at the first "I'm starting my tour" tap, with a one-line explanation. Never at launch |
| iOS | 15.0 minimum (current target) |
| Schedule | After `start_home_tour` succeeds: `at = now + 30 min`, `id = stable 31-bit hash(userId, homeId)`, `extra` per the Payload row. Restarting replaces (same id) |
| Content | Generic, with **no property address or other property detail**: title "So, what did you think?", body "How did your visit go? Capture your first impressions while they’re still fresh." |
| Payload | `extra = { userId, searchId, homeId }` (identifiers only, never shown) so the tap can deep-link |
| Actions | One category: **Share my thoughts** (opens the app) and **Later** (dismiss only; nothing scheduled) |
| Tap routing | `/tour/{homeId}/reflect?search={searchId}`. **Revalidate before showing any property detail:** the session user must equal `extra.userId` and must still be a current decision-maker who can read that home and search (a fresh server read, not cached data). If any check fails, open `/homes` with no property details. If the search ≠ the active search and is accessible, switch with the existing `setActiveSearch` |
| Cancel | On reflection completed, tour canceled (L3b), Want to Tour removed (L2), archived (L6, L11), deleted, sign-out (`AppShell.signOut`, `AccountSettings`) |
| Reconcile | On app start and resume: `getPending()`. Cancel any reminder whose `userId` ≠ the session user (account switch or expired session), whose home is no longer readable (access lost or deleted), or whose reflection is already completed (e.g. on the web) |
| Backgrounded / terminated | iOS delivers scheduled local notifications in any app state. A tap cold-starts the remote-hosted WebView. **Verify** the action event is retained until the listener registers in `AppShell` |
| Residual | If access is lost and the app isn't opened before the reminder fires, the generic reminder can still appear once. It reveals no property detail, and the tap is revalidated. Reconciliation removes pending reminders on the next launch |
| Web | No background delivery promised |

---

## 9. Route and component mapping

Everything is behind **`FLH_TOURING_EXPERIENCE`** (off).
- With the flag off, every existing route, component and mutation behaves exactly as today, including `/tour`'s union list, the heart and Record your take.
- Screens use Neighborhood Desk styles inside the existing shell. `.nd` sets `min-height: 100vh`, so add an `nd-embedded` modifier.

| Frame | Route / component | Reuses | New | Package |
|---|---|---|---|---|
| 1 Filters | `/homes` (`HomesBoard mode='homes'`) | Board lists, filter infrastructure | `SavedHomesFilters` (All homes · Want to Tour · Toured · Favorites · Archived; personal counts §3.3), `?view=` | D1 |
| 1 Want to Tour page | `/tour` | | With the flag on, it opens the board with `view=tour` (personal). With the flag off it is unchanged | D1 |
| 1 `/favorites`, `/archive` | Existing pages | | With the flag on, open with that view preselected | D1 |
| 1 Card strips | `HomeCard` (desktop and native summary) | Anatomy; replaces the `hh-card-status` badge and native tag only | `TourStatusStrip`: standard, WTT, touring, toured, favorite, archived. After Match/facts, never above identity | D1 (Favorite excerpt in D2) |
| 2 Before Your Visit | `/tour/[homeId]` | `getHomesForUser({ homeId })`, `resolvePriorities`, `computeMatch` | `BeforeYourVisit`, `tourPreparation.js` | D1 |
| 3 Tour started | Same page | | Start / Cancel tour | D1 (reminder D2) |
| 4 Notification | Native | | `src/lib/tourReminders.js` | D2, last |
| 5 Reflection | `/tour/[homeId]/reflect` (step `feeling`) | ND choice and field styles | `TourReflectionFlow` | D2 |
| 6 Personal answers | Same flow, step `answers` | `criterionAnswerPatch`, `inPersonAnswerPatch` | `PostTourAnswers` + conditional personal save | D2 |
| 7–9 Outcomes | Same flow, step `outcome` | `archiveHome` | `ReflectionOutcome` | D2 |
| 10 Returning, editing, sharing | `HomeDetail` → `TourFeedback` section; edit = `/tour/[homeId]/reflect?edit=1` | Tour Feedback layout | `YourReflection`, `SharedReflections`, sharing controls | D2 |
| Legacy form retirement | R1–R6, M1 (§1.5) | | Flag on: entry points become links to the reflection route, `PostTourModal` is not rendered, `applyPostTourVerdict` is not called. Legacy takes stay readable | D2 |
| Favorite entry points | F1–F4 (§1.5) | | Flag on: add affordances removed, remove kept, copy updated | D2 |
| Home Profile | `HomeProfile.jsx` (replaces the `nd-profile-soon` span) | Profile loader | `ProfileVisitSection`, shown **only** when the caller personally has ≥ 1 outstanding WTT home (§3.3), max 3 listed | D1 |

The Realtor views get **no** reflection UI and read nothing new.

---

## 10. Migration (approved in principle, D-1; written in D1, applied manually after approval)

**Proposed files:**
- `supabase/migrations/2026-12-xx-home-tour-reflections.sql`;
- read-only `supabase/home-tour-reflections-check.sql`.

The migration is additive: it creates no rows, changes no existing table, policy or grant, and backfills nothing.

**Contents:**
1. **Table** `public.home_tour_reflections` (§2), with RLS enabled.
   - Grants to `authenticated`: `select`, plus `update (share_feeling, share_notes, shared_with_user_id, revision)`, matching §2 and §10.1. `revision` is granted only to carry the sharing compare-and-swap; the guard (item 3) accepts nothing but `old.revision + 1`.
   - No client grant on `applied_ops`, `feeling`, `notes`, `tour_started_at`, the timestamps or the identity columns.
   - Nothing to `anon`.
2. **Policies:**
   - `htr_own_select` (own row and current decision-maker);
   - `htr_own_update` (same, for the granted columns: the three share columns and `revision`);
   - no insert or delete policy.
3. **Trigger function** `home_tour_reflections_guard` (before insert/update; not callable):
   - derives `search_id` from `homes` and rejects a staged suggestion or a missing home;
   - rejects identity changes;
   - enforces the compare-and-swap: on every update `new.revision` must equal `old.revision + 1`, otherwise it raises `FLH_REFLECTION_CONFLICT` (errcode `40001`) and nothing is written (§10.1);
   - rejects any change to `applied_ops` other than by the two functions (clients have no grant on it);
   - validates `shared_with_user_id` (current decision-maker, not the author) and nulls it when both flags are false.
4. **Trigger function** `revoke_departed_reflection_shares` (after delete on `search_members`; not callable). It clears shares targeting the departed user in that search.
5. **Callable functions** (the approved three; security definer, `search_path = ''`; revoke from `public`, `anon`; grant to `authenticated`):
   - `start_home_tour(p_home_id uuid, p_expected_revision integer, p_op_id uuid, p_active boolean)`:
     - the caller must be a current decision-maker of the home's search;
     - upserts the caller's row, setting or clearing `tour_started_at`;
     - §10.1 idempotency and compare-and-swap, so an old start can never be replayed after a later cancel (or the reverse).
   - `complete_home_reflection(p_home_id uuid, p_expected_revision integer, p_op_id uuid, p_feeling text, p_notes text)`:
     - the §3.2 transaction;
     - §10.1 idempotency and compare-and-swap;
     - returns `{ result: 'applied' | 'already_applied' | 'conflict', row }`.
   - `resolve_shared_tour_reflections(p_search_id uuid, p_home_ids uuid[])`: §6.2.

**Lifecycle safeguards:**

| Event | Behavior |
|---|---|
| Duplicate saves | `unique (home_id, user_id)`; the `applied_ops` ledger (§10.1) |
| Concurrent edits | Database-enforced `revision` compare-and-swap on every write path. The loser sees both versions and chooses (the WPC pattern) |
| Lost response | Per §10.1: confirmed only from a definite answer; an older operation is never re-applied as a new write. Never "saved" before a definite answer |
| Search switching | Rows are keyed by home (one search each) |
| Property deletion | Cascade |
| Archive / restore | Untouched (§3.1) |
| Participant removal | Row kept but hidden by the select clause. Shares targeting them are cleared |
| Co-buyer replacement | New `user_id`; nothing transfers |
| Revocation | Immediate (live projection) |
| Account deletion | Cascade on `user_id`; `shared_with_user_id` set null, flags cleared by the guard |

### 10.1 Compare-and-swap and lost-response recovery (Requirement)

**Compare-and-swap is enforced in the database, on every update path.** Column-level privileges limit *which* columns a client may change; they do not stop two writers from overwriting each other. So:
- `home_tour_reflections_guard` (before update) requires `new.revision = old.revision + 1`. A missing revision (unchanged) or a stale one raises `FLH_REFLECTION_CONFLICT` (errcode `40001`), and the statement writes nothing.
- Postgres takes the row lock before the trigger runs and re-reads the row if a concurrent update committed first. So of two updates sent with the same expected revision, the second sees the new `old.revision` and fails. No new function, policy or permission is needed: the existing column grant only gains `revision`.
- Sharing updates (L9) are a direct update `set share_feeling, share_notes, shared_with_user_id, revision = expected + 1 where id = … and revision = expected`. Zero rows updated, or the conflict error, means "changed elsewhere": re-read and show the current state.
- The two functions follow the same rule and set `revision = old.revision + 1` themselves.

**Function idempotency: a bounded ledger, not a single last-op id.** A single `last_op_id` is lost as soon as another write succeeds after the original. Every function call therefore carries `(p_op_id, p_expected_revision)`, and `applied_ops` keeps the last 16 `{op, rev}` entries (oldest dropped). Inside the locked transaction:
1. **`p_op_id` is in `applied_ops`:** the original call succeeded. Return `already_applied` with the current row, and write nothing. If the current `revision` is higher than the entry's `rev`, a later write superseded it; the client shows the current row (for example, another tab's edit) as the state, not its own retried values.
2. **Otherwise, `revision = p_expected_revision`** (0 = no row yet): apply the write, set `revision = old + 1`, append `{op, rev}`.
3. **Otherwise:** return `conflict` with the current row and write nothing.

So an older operation is **never retried as a new write**: once anything else has succeeded, its expected revision is stale and only rules 1 or 3 can apply. If its ledger entry has aged out (16 later writes), rule 3 answers `conflict` and the client re-reads; the worst case is a conflict prompt, never a duplicate or an overwrite.

**Client rules:**
- A retry after a lost response reuses the **same** op id and expected revision. A new user action gets a new op id and the current revision.
- **Sharing (direct updates, no ledger):** a sharing update whose response is lost is **uncertain**, and the app never resends it automatically.
  - Re-read the row. If the share fields equal the intended values, the app shows them as the **current sharing state**. That confirms what is shared now, not that the original request succeeded: another tab or device may have made the same change, or the original may have applied and then been changed and changed back. The UI therefore says what is shared, never "your change was saved".
  - If the values differ, show the current state and let the buyer choose again. Any new attempt is a new user action with the freshly read `revision`.
  - Conflict and revocation behavior are unchanged: a stale revision still raises `FLH_REFLECTION_CONFLICT` and writes nothing, and a revocation takes effect on the next projection read.
- "Saved" appears only after `applied` or `already_applied`.

**Verify:**
- That a column-level `update` grant plus RLS behaves as intended through PostgREST in this project's Supabase version. There is existing precedent: `homes` column grants in pass 3C.3.
- That the `search_members` delete trigger coexists with `withdraw_departed_realtor_suggestions`.

---

## 11. Testing and regression

**Unit tests (`npm test`):**
- lifecycle derivations and the five filters and counts, personal only (a co-buyer's WTT never adds a home);
- the §3.2 Favorite table, every row, including legacy Favorites: first reflection `home` retains the Favorite; first `unsure` and first `not_home` remove it (with `prev` null), and `not_home` offers archiving; no `toured_at` back-dating or invented tour record;
- notes-only and sharing-only edits never touch Favorite;
- restore never restores WTT or sets `toured_at`;
- `tourPreparation`:
  - Must first, Important capped at 5;
  - includes and excludes per §7.1;
  - Home to Buy shows no rental criteria;
  - custom priorities get the generic hint;
  - `computeMatch` output is identical before and after;
- post-tour answers:
  - control per type;
  - shared exceptions excluded;
  - Unsure and blank omitted;
  - `false` never written;
  - numeric never offered;
- reminder id and payload; the notification title and body contain no address or property detail; reconcile decisions (user mismatch, access lost, completed); tap revalidation (user mismatch or lost access opens `/homes` with no property details);
- lost-response client logic: same op id on retry; `already_applied` with a superseded row shows the current state; sharing reconciles by value, reports the result as the current sharing state (not as confirmation of the original request) and never resends automatically.

**Real-PG tests:**
- **RLS:**
  - own select only;
  - co-buyer cannot read raw rows;
  - **Realtor reads nothing and gets `42501` from the projection**;
  - a removed participant loses access;
  - `anon` denied;
  - direct insert, delete and update of `feeling`/`notes` denied.
- **Guard:** identity immutability; staged and missing home rejected; the share target must be the other current decision-maker (a Realtor and the author are rejected).
- **Sharing compare-and-swap:** a direct update without a revision change, or with a stale one, raises `FLH_REFLECTION_CONFLICT` and writes nothing; of two concurrent sessions updating with the same expected revision, exactly one succeeds; **concurrent-edit regression:** session A's sharing update commits, then session B's update with the same expected revision fails with `FLH_REFLECTION_CONFLICT`, leaves A's share values and `revision` intact, and a revocation by A after that is still effective on the next projection read; clients cannot write `applied_ops`, `feeling`, `notes` or `tour_started_at`.
- **`complete_home_reflection`:**
  - atomic with hms (forced failure leaves both unchanged);
  - every §3.2 transition;
  - `toured_at` never overwritten;
  - legacy Favorite: first `home` keeps `is_favorite`, first `unsure`/`not_home` clears it in the same transaction;
  - op-id replay with no intervening write (`already_applied`, nothing written);
  - **lost response after another write:** op A applies, op B (other tab) applies, A is retried with its original expected revision → `already_applied` with B's row; nothing re-applied;
  - a ledger-evicted op (17 later writes) retried → `conflict`, nothing written;
  - a fresh op with a stale revision → `conflict`;
  - `applied_ops` never exceeds 16 entries.
- **`start_home_tour`:** start, cancel, replay; a retried old start after a later cancel → `already_applied`, `tour_started_at` stays null.
- **Projection:** per-item flags; revocation immediate; removal clears shares; a replacement co-buyer sees nothing; a re-invited co-buyer sees nothing until re-shared.
- **D-8:** after reflections exist, hms `reaction`/`ratings`, `homes.notes`, `resolve_cobuyer_compare_perspectives` and the Realtor context reads are byte-identical.
- **Cascades:** home delete and user delete.

**Browser (Playwright, dev-preview pattern as in `/dev/profile`):**
- card strips in all six states;
- the personal Want to Tour filter and count with a co-buyer signal present;
- the Before Your Visit content;
- start and cancel;
- every outcome, including declining the archive offer (home stays under Toured);
- answers partial failure (reflection retained, Retry);
- lost-response replay with no duplicate;
- lost response followed by a save in another tab: the retry shows the other tab's state and never overwrites it;
- two-tab conflict, for reflections and for sharing toggles;
- independent share toggles and revoke;
- legacy entry points absent with the flag on and present with it off;
- Favorite add affordances absent with the flag on;
- Home Profile section only with personal WTT homes;
- 320/390/1440 screenshot audit.

**Regression:**
- `test/lifecycle.test.js`, `test/tour-feedback-integration.test.js`, `test/tour-evaluated-criteria.test.js`, `test/realtor-notes-tours-invitations.test.js`, the home-fact parity tests, the Compare parity tests and the full PG suite;
- flag-off: `/tour/[homeId]` returns 404, `/tour` is the union list, the heart and `PostTourModal` work as today;
- `FLH_HOME_DISCOVERY_V9` still off.

**Native (D2, last):** device QA added to `docs/native-device-qa.md`:
- permission timing;
- delivery in the background and after termination;
- tap routing;
- Later dismisses with nothing rescheduled;
- cancellation on each trigger;
- reconciliation after an account switch;
- denial fallback.

---

## 12. Implementation boundaries

**D1 — Lifecycle and preparation** (merged dark; the flag stays off)
- The complete migration and check script (§10), including all three functions and both trigger functions, so Production needs **one** planned touring migration, applied manually after separate approval.
- Lifecycle derivations; the personal Want to Tour filter and counts; `SavedHomesFilters`; `/tour`, `/favorites` and `/archive` view preselection under the flag.
- `TourStatusStrip` (all states; the Favorite excerpt arrives in D2).
- `tourPreparation.js`, Before Your Visit, start and cancel tour.
- The Home Profile section.
- Feature-flag gating; database, unit and browser regression coverage for these parts.
- **Not in D1:**
  - any change to Favorite entry points (F1–F5) or the legacy form (R1–R6, M1);
  - reflection UI;
  - sharing UI;
  - native work.
  
  Links to the reflection route ("Share your impressions", "I've already toured this home") target a D2 route and stay unreachable because the flag is off.

**D2 — Reflection experience**
- The reflection, notes and outcomes, with the atomic Favorite and Toured updates (§3.2).
- The archive prompt; editing; personal Match answers (§7.2).
- Narrow sharing and Shared reflections (§6).
- Legacy Favorites compatibility and entry-point changes (§5).
- Legacy form retirement (§9).
- Full end-to-end verification.
- **Last:** native local notifications (§8), after the web experience is stable and the iOS build dependency (§1.7) is understood.

**Sequencing notes:**
- D2 adds no schema.
- Neither package activates `FLH_TOURING_EXPERIENCE`. Activation needs separate founder approval.
- D2 ships behind its own flag, `FLH_TOUR_REFLECTIONS` (off), which takes effect only with `FLH_TOURING_EXPERIENCE` on. Touring on + Reflections off is the released D1 experience; Reflections alone exposes nothing. Activating it needs separate founder approval ([d2-implementation.md](d2-implementation.md)).
- Found while implementing D2 (not fixed, reported for approval): the guard's `FLH_REFLECTION_CONFLICT` uses SQLSTATE `40001`, which PostgREST retries without limit. See [d2-implementation.md §8](d2-implementation.md#8-schema-finding-for-separate-approval).

---

## 13. Founder decisions: all approved 2026-12-11

| # | Approved decision | Where it lives |
|---|---|---|
| D-1 | `home_tour_reflections` and three narrowly scoped functions. One record per participant per property. Written in D1, applied manually after approval | §2, §10, §12 |
| D-2 | Narrow, revocable, item-level sharing to the specific co-buyer. Private by default. No transfer on removal or replacement. Never Realtors. No editing others'. Existing signals unchanged | §4, §6, §10 |
| D-3 | Participant-specific archiving only. A negative reflection never auto-archives. An explicit archive offer; declining keeps the reflection and the home active. Delete unchanged. No master-list archive | §1.4, §3.1 (L6, L7, L11), §4 |
| D-4 | Want to Tour = the caller's own marks, for filters, counts, `/tour`, the Home Profile section and empty states. Co-buyer signals preserved but never used for membership | §3.3, §9 |
| D-5 | Post-tour answers are personal Match answers through the existing infrastructure, with the approved copy, type-appropriate controls and shared-fact exceptions excluded | §7.2 |
| D-6 | Favorite requires a positive reflection (D2). Explicit transition table. Manual removal is preserved. Atomic boundary. Legacy Favorites preserved until the buyer's first reflection: kept if positive, removed if undecided or negative (refined in review, see the note below). Entry points audited | §1.5, §3.2, §5 |
| D-7 | Legacy Record your take retired when the flag is on, unchanged when off. No writes to `homes.notes`, `reaction` or `ratings` | §1.5, §9, §12 |
| D-8 | Historical takes keep their existing Realtor and Compare visibility. New reflections never appear there | §6.4, §11 |
| D-9 | Restore never restores Want to Tour. Reflection and toured data preserved. No invented dates | §3.1 (L12) |
| D-10 | Later dismisses only. One reminder, no repeats, cancellation and reconciliation rules. Generic copy with no address; access revalidated on tap (refined in review) | §8 |

**No founder decision remains open.** Remaining items are implementation verifications (marked **Verify**): the PostgREST column grant, retention of the native action event, the conditional personal-save helper and coexistence with the `search_members` trigger. None blocks D1. The iOS build dependency (§1.7) blocks only the native step of D2.

**Review refinements (documentation only).** Two rows above were refined after approval at review: the legacy-Favorite rule in D-6 (previously "untouched" after a first nonpositive reflection) and the reminder body in D-10 (previously included the address). Concurrency was also specified in full (§10.1): the `applied_ops` ledger replaces `last_op_id`, `revision` joins the existing column grant, and `start_home_tour` gains `p_expected_revision`. That stays within D-1's unapplied table and its three functions: no new table, function, policy or permission.

---

## 14. Design handoff

The approved 30-frame design stays the visual reference. No new design round is needed. Implementation applies these adjustments; the design file is not modified in D0.

| Frame(s) | Adjustment |
|---|---|
| 1 Saved Homes | Want to Tour filter membership and **count** are personal. Empty states are personal. The "Co-Buyer wants to tour" card label may still appear |
| 3 Tour started | Add a quiet "Not touring after all? Cancel tour" text action (L3b) |
| 4 Notification | **Later** dismisses only; no reschedule copy anywhere. Body becomes the generic §8 copy with **no address** |
| 6 Answers | Replace the copy with §7.2's approved copy. Primary **Save my answers** (was "Confirm answers & finish"). Remove "update Home Facts" wording. Only personal-answerable criteria appear, with type-appropriate controls; the "Must Have" tag is kept |
| 5 / 10 Reflection and editing | Two independent sharing controls (feeling, notes) replace the single "Share this note" checkbox. Editing a positive reflection to unsure or negative, or a first unsure or negative reflection on a legacy Favorite, shows "Removed from Favorites" on the outcome |
| 9 Negative outcome | The archive applies to **your** homes only ("Archive this home from your list"). Declining keeps it under Toured |
| 1 / 10 Favorites | Favorite cards without a reflection (legacy) show no excerpt and no tour date, and stay Favorites until the buyer's first reflection. No "add to Favorites" control anywhere when the flag is on; "Remove from Favorites" stays |
| Home Profile | The section appears only with the buyer's own Want to Tour homes |
