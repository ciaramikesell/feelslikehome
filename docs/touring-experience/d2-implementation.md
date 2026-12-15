# The Touring Experience — Work Package D2: Post-Tour Reflections

D2 implements the reflection half of the merged D0 specification
([technical-spec-d0.md](technical-spec-d0.md) §3.2, §5, §6, §7.2, §9, §10.1,
§14) on top of the released D1 ([d1-implementation.md](d1-implementation.md)).
After a visit, a buyer tells us whether the home felt like home, keeps a
private note, optionally answers what the visit showed them, and chooses what
(if anything) to share with their co-buyer. Favorites now come from how a
visit felt.

Everything is behind a new flag, **`FLH_TOUR_REFLECTIONS`** (off by default),
which takes effect only together with `FLH_TOURING_EXPERIENCE`. **No
migration**: D2 uses the D1 schema exactly as applied. No flag is activated by
this package and no Vercel environment variable changes.

## 1. What ships

| Area | Files |
|---|---|
| Flag | `src/lib/featureFlags.js` → `tourReflectionsEnabled()` |
| Access | `src/lib/supabase/touringAccess.js` — `resolveTouringAccess` adds `reflections`; `loadHomeReflection`, `resolveReflectionPartner`; board records trimmed by `boardTourRecord` |
| Pure logic | `src/lib/tourReflectionFlow.js` (draft validation, operations, outcomes, answers candidates, sharing orchestration); `src/lib/touringLifecycle.js` (feelings, excerpts, strip copy, entry points, empty-state and tutorial copy) |
| Personal writes | `src/lib/supabase/personalAnswers.js` — conditional own-row writes for post-tour answers and Archive (§4.4) |
| Freshness | `src/lib/tourRecordSync.js` — reflection broadcasts, `flh-tour-personal` channel, ledger scoped to user + search |
| Route | `/tour/[homeId]/reflect` (`src/app/(app)/tour/[homeId]/reflect/page.js`) — 404 unless both flags are on and the caller is eligible |
| UI | `src/components/touring/TourReflectionFlow.jsx` (feeling → answers → outcome), `src/components/touring/YourReflection.jsx` (`YourReflection`, `SharedReflections`), `TourStatusStrip.jsx` (excerpt), `BeforeYourVisit.jsx` (entries), `touring.css` (D2 section) |
| Wiring | `HomesBoard.jsx`, `HomeOverlay.jsx`, `TourFeedback.jsx`, `AppShell.jsx` (tutorial), `app/(app)/layout.js`, `homes/(board)/layout.js`, `homes/(board)/[homeId]/page.js`, `tour/[homeId]/page.js` |
| Tests | `test/touring-d2.test.js` (unit), `test/touring-d2-db.test.js` (real Postgres), `test/touring-d2-postgrest-db.test.js` (real PostgREST), `scripts/qa/touring-d2-e2e.mjs` (authenticated browser, every flag state); D1 source tests updated for the gated route |
| Screenshots | `docs/touring-experience/screenshots/d2/` |

## 2. Flags

`tourReflectionsEnabled(env) = touringExperienceEnabled(env) && FLH_TOUR_REFLECTIONS is on`.

| `FLH_TOURING_EXPERIENCE` | `FLH_TOUR_REFLECTIONS` | Result |
|---|---|---|
| off | off | Legacy experience (unchanged): `/tour` list, heart, Record your take, PostTourModal |
| on | off | **The released D1 experience, exactly** (verified by the D1 e2e and the D2 `d1` phase) |
| off | on | Nothing is exposed: the reflect route is a 404, no entry point or copy changes; legacy experience |
| on | on | D2 for eligible callers (Home to Buy owner or co-buyer). Renters, Realtors and ineligible callers keep D1/legacy behavior and get a 404 on the reflect route |

`FLH_HOME_DISCOVERY_V9` is independent; all combinations with it were run
(§6). Flags are read at request time on the server; the client receives only
`touring.reflections` / `tourReflections` booleans from server components.

## 3. Product behavior

### Entry points (D0 §5, §9)

| Where | Label | When |
|---|---|---|
| Before Your Visit (pre-tour) | "I’ve already toured this home" | no reflection yet — no tour start required |
| Before Your Visit (touring) | "Share your impressions" (primary) | a tour in progress |
| Before Your Visit / card / home detail | "Edit my reflection" | a reflection exists |
| Card (R1/R2 replacement) and strip action | "Share your impressions" | toured or touring, no reflection |
| Home detail, Tour Feedback | `YourReflection` | always (CTA or the reflection) |

### Flow (`/tour/[homeId]/reflect`)

1. **Feeling** — "Did it feel like home?" / "Could you picture yourself living
   here?"; three radio cards ("Yes, I could see myself here." / "I’m still
   thinking about it." / "It didn’t feel like home." → `home` / `unsure` /
   `not_home`); optional "Anything you want to remember?" (4,000 characters,
   `maxLength` + a live count from 500 left + validation). "Save my
   reflection" sends one operation through `complete_home_reflection` only.
2. **Answers** (optional, only when there is something to ask) — "Did you find
   any answers?" with the approved copy; Yes / No / Unsure per item; "Save my
   answers" / "Skip for now". Failure: "Your answers weren’t saved. Your
   reflection is safe." with Retry; the reflection is never resent.
3. **Outcome** — "A little closer to home." / "Take your time." / "Every visit
   teaches you something." / "Your reflection is updated."; "Removed from
   Favorites." when the function reports it; for `not_home`, "Archive this
   home" / "Keep in my homes for now" (never automatic).

Focus moves to each step's heading; errors are `role="alert"` and linked with
`aria-describedby` / `aria-invalid`; every control is ≥ 44 px.

### Lifecycle (§3.2) — all done by `complete_home_reflection` in one transaction

- First `home` → Favorite set, `toured_at = coalesce(toured_at, now())`.
- First `unsure` / `not_home` → Toured, Favorite removed (a legacy Favorite too).
- Change to `home` → Favorite set; change away from `home` → removed.
- Same feeling (notes-only edit) → Favorite untouched: a manually removed
  Favorite is never restored. `reflected_at` (first completion) is kept.
- Sharing-only change → no lifecycle effect (direct revision-guarded update).
- No fabricated dates; Restore never restores Want to Tour (unchanged
  `restoreHome`). No new lifecycle store.

### Your reflection, Shared reflections, sharing (§6)

- Private by default. Two independent checkboxes: "Share how I felt with …",
  "Share my notes with …" (the notes box appears when there are notes or
  notes are already shared). The only recipient is the other current
  decision-maker (owner ↔ co-buyer); with no co-buyer there are no controls,
  except to turn off a share saved for someone who has since left.
- The sharing line describes the SAVED state of the full record (§10.1): all
  four combinations, the current recipient by name, and "Checking what's
  shared…" (never "Private") while that state is not known to be current.
  Editing a shared reflection says saved changes stay shared; saving never
  changes sharing.
- Turning both off clears `shared_with_user_id` (database trigger + client).
- Others' reflections are read only through `resolve_shared_tour_reflections`
  (recipient-only projection) on mount and on `visibilitychange`. Only the
  latest read is shown, and a revalidation clears the old content first. A
  change of account, search, home or co-buyer, or unmounting, disowns any read
  in flight (§10.2). Never cached across navigation, users or searches.
- The reader has no edit rights (no controls, RLS + grants).

### Answers step (§7.2)

Candidates are exactly the visit-observable, still-Unknown **Must Have and
Important** items Before Your Visit listed (`buildTourPreparation`), at most
**five** in all, Must Have first, filtered to personal Yes / No criteria
(`answerableCriteriaKeys`), excluding the shared-fact exceptions (Pets
Allowed, Utilities Included, In-Unit Laundry) and `location:Commute`. Only
Yes (`true`) and No (`'no'`) are written, through `criterionAnswerPatch`;
Unsure stays Unknown. Match Reveal is claimed exactly as elsewhere (own
persisted save that crosses the threshold). The step follows only a buyer's
**first** reflection on a home; an ordinary edit never reopens it. A
criterion answered meanwhile in another tab or on another device is not
overwritten. The buyer chooses "Keep my answer" or "Use the saved answer",
and their own answer stays selected until they do (§10.4).

### Legacy retirement (D0 §5, §9) — only with D2 on

| ID | Entry point | D2 on | D2 off |
|---|---|---|---|
| F1 | `HomeDetail.jsx` header heart | Unchanged. Production reachability audited (§10.5): `HomeDetail` is mounted only by the Realtor route (`/people/…`, Realtor membership required, always `readOnly`, every Favorite and take control behind `!readOnly`) and by a `*.dev.js` preview that production builds exclude | unchanged |
| F2/F3 | Tour Feedback Favorite toggle (overlay) | Replaced by **"Remove from Favorites"** (only when a Favorite); no add | unchanged |
| F4 | Favorites empty state / tutorial | "No favorites yet." / "Homes you loved after a visit appear here."; tutorial steps 3 and 5 re-worded ("Visit, then tell us if it felt like home. …") | unchanged |
| F5 | Direct API `is_favorite` | **Unchanged** — the hms own-row policy still accepts `is_favorite` from the participant (tested); the after-a-visit rule is an app rule. Restricting it needs a migration (not in scope) | unchanged |
| R1 | Card "I toured this home" / "Edit my thoughts" | Links to the reflection ("Share your impressions" / "Edit my reflection") | unchanged |
| R2 | Native card sheet "Edit my thoughts" | Same link | unchanged |
| R3 | Board `PostTourModal` | Not rendered; `handleVerdict` refuses | unchanged |
| R4 | Tour Feedback Record / Edit your take | Replaced by `YourReflection`; an existing legacy take is shown read-only ("Your earlier take") | unchanged |
| R5 | `HomeDetail.jsx` wiring | Unchanged (Realtor read-only / dev only; audited, §10.5) | unchanged |
| R6 | Overlay `PostTourModal` | Not rendered | unchanged |
| M1 | `applyPostTourVerdict` | Unreachable from buyer UI with D2 on; reflections never write `reaction`, `ratings` or `homes.notes` | unchanged |

Historical takes stay readable (read-only). No data migration.

## 4. Concurrency and privacy

1. **One operation per action** (`{opId, expectedRevision, feeling, notes}`).
   An uncertain failure keeps the operation; "Try again" resends it unchanged
   (`already_applied` from the ledger, no second write). Any change to the
   draft gets a new op at the revision the form started from.
2. **No silent overwrites.** The form saves against the revision it was opened
   with; a newer save in another tab or device returns `conflict` and the
   form shows "Saved now" instead of overwriting. Another tab's save also
   shows an inline notice while the form is dirty.
3. **Never "Saved" before confirmation.** Only `applied` / `already_applied`
   advance the flow; sharing checkboxes are controlled by the confirmed row.
4. **Personal writes after a reflection** (`personalAnswers.js`): read the
   caller's own `home_member_state` row, derive only the changed columns with
   the existing helpers, `update … where home_id, user_id, updated_at = <read>`
   (the `hms_set_updated_at` trigger moves it on every write), retry from a
   fresh read on 0 rows, at most 3 times, then "contended". The existing
   whole-row `saveHomePersonalState` is not used here. A retry re-plans from
   the newer row: unrelated changes are merged, and a newer answer to the
   SAME criterion is kept and reported as a conflict (§10.4).
5. **Sharing**: one revision-guarded update; after an uncertain failure the
   app re-reads and shows what is shared now (`reconciled`); it never resends.
6. **Freshness across navigation, reload, Back / Forward and tabs**: reuses
   D1's per-tab ledger and `flh-tour-records` BroadcastChannel (higher
   revision wins; replays re-read once). D2 adds a `flh-tour-personal`
   channel for confirmed personal rows (ordered by `updated_at` through
   `confirmedHomeSaves`). The ledger is scoped to user + search and cleared
   on a change; messages from another user are ignored. The board keeps only
   feeling + a 90-character excerpt, never full notes: its state, its re-reads
   and what they teach the ledger are all in the board's shape. The reflection
   editor and Your reflection accept only full records (§10.3). Nothing is
   written to localStorage / sessionStorage / IndexedDB.

## 5. PostgREST audit (real PostgREST 12.2.3 and 14.5)

`test/touring-d2-postgrest-db.test.js` runs the app's own data functions
through a real PostgREST binary and `@supabase/postgrest-js` with signed JWTs.
Observed:

| Behavior | Observed |
|---|---|
| `complete_home_reflection` RPC | Returns `{result, reflection, lifecycle}` as the client expects; replay → `already_applied`; stale → `conflict` with the current row |
| Invalid feeling / notes > 4,000 | Definite SQLSTATE error → `invalid`, not retried, nothing written |
| Other participants / Realtor / stranger reading reflections | `200 []` (RLS), not an error |
| `applied_ops` select, direct insert, direct `notes` update | `42501` |
| anon | No rows; RPC refused |
| Stale sharing update (`revision=eq.<old>`) | `200 []` → `conflict`, nothing written |
| Three concurrent sharing updates at one revision | exactly one applies, two conflict, no hang |
| Recipient projection / revocation / Realtor recipient | recipient-only; revocation immediate; Realtor refused |
| `updated_at` CAS through the URL | timestamptz with offset and microseconds round-trips; a write in between → 0 rows → merged retry |
| Lost response (closed port) | reflection op kept and retried → `saved` once; sharing reconciled by read, not resent |
| Direct PATCH without the revision filter (guard conflict) | answers at once with HTTP 409 `PT409` since PR #221; recognised as a conflict; not retried (§8) |
| Post-tour answers with a same-criterion answer saved in between | first conditional write matches 0 rows; the retry keeps the newer answer, saves the unrelated one and reports the conflict; "Keep my answer" then replaces exactly that value |

## 6. Tests and results (local stand-in; not hosted verification)

Re-run after the review corrections (§10), on the branch reconciled with main
at `956fef5`. PostgreSQL 16.15, PostgREST 14.5. The production build ran
against the isolated stand-in.

| Suite | Result |
|---|---|
| `test/touring-d2.test.js` | 22 / 22 |
| `test/touring-d2-review.test.js` (review corrections, F1/R5 audit, answers decisions) | 24 / 24 |
| `test/touring-d2-db.test.js` (PostgreSQL) | 6 / 6 |
| `test/touring-d2-postgrest-db.test.js` (PostgREST 14.5) | 10 / 10 (adds the F5 scope test, §11.4) |
| `test/touring-d1.test.js` | 31 / 31 |
| Full suite with PostgreSQL + PostgREST | 2071 tests: 2069 pass, 0 fail, 2 skipped (RentCast live fixtures, not captured) |
| Full suite without PostgreSQL | 2070 tests: 1693 pass, 0 fail, 377 skipped (database tests skip with a reason) |
| `scripts/qa/touring-d2-e2e.mjs on`, production build, signed in | 25 / 25, with Home Discovery V9 off and with it on |
| Flag matrix, production build | Touring only: D2 `d1` 3 / 3, D1 `on` 16 / 16. Reflections only: D2 `reflections-only` 3 / 3, D1 `off` 4 / 4. Both off: D2 `off` 3 / 3, D1 `off` 4 / 4, drafts conflict `off` 2 / 2. V9 only: D2 `off` 3 / 3, D1 `profile` 2 / 2, drafts conflict `on` 4 / 4. All three on: D2 `on` 25 / 25, D1 `both` 6 / 6, drafts conflict `on` 4 / 4 |
| `scripts/qa/touring-d2-acceptance-e2e.mjs` (final acceptance, §11; disposable search and accounts) | 10 / 10 |
| Widths 320 / 375 / 390 / 430 / 768 / 1280 / 1440 | no horizontal overflow; no D2 target under 44 px (including the answer-conflict buttons at 375) |

The D1 e2e `on` phase asserts the D1-only experience ("no D2 entry"), so it
is run with Touring alone. With both flags on, it fails only that one check,
as designed.

## 7. Interpretations and limitations (for review)

- **Figma**: no Figma access from the build environment; the UI follows the
  D0 §14 handoff, the approved copy and the D1 style layer (Neighborhood
  Desk). No assets were extracted.
- **Answers list** = Before Your Visit's Must Have + Important (cap 5), limited
  to personal Yes / No criteria. Numeric, categorical and shared facts are
  never asked.
- **Answers after an edit**: never offered again (product decision). The
  step follows a first reflection only, and not when that save was
  superseded by a newer version.
- **Sharing controls live on home detail only**. The flow describes the saved
  sharing state, and says where to share.
- **Archive from the outcome** writes `status` only (an empty reason), through
  the conditional write.
- **Strip excerpt** = the first line of the notes (quoted, 90 characters), else
  the feeling label.
- **Initial focus**: the flow moves focus between steps; first paint leaves
  focus to Next.js route announcement (as Before Your Visit does).
- **F1 / R5** (`HomeDetail.jsx`) are Realtor read-only and dev-only and stay
  unchanged (audited, §10.5).
- **F5 — deferred API lifecycle enforcement.** A buyer can still set
  `is_favorite` on their own `home_member_state` row directly through the
  API, without a reflection; the after-a-visit rule is enforced by the app,
  not the database. Closing it needs a migration, which is out of scope for
  this PR. It is confined to the caller's own row: it gives no read or write
  access to another participant's reflection or private answers (§11.4,
  tested over HTTP).
- The Supabase/Vercel hosts are not reachable from the build environment:
  nothing here was verified on Preview or Production.
- Database tests ran on PostgreSQL 16.15, not Production's 17.6 (no permitted
  17.6 build). D2 adds no migration.
- Shared-reflection ordering, recipient removal and context switching are
  covered by deterministic unit tests, and in the browser: the main run holds
  back an older answer past a revocation, and the acceptance run (§11.2)
  removes a co-buyer through My Search in a disposable search, so the shared
  fixture is never changed.
- The D1-only browser assertion ("no D2 entry") stays as it is: it applies to
  the D1-only flag combination and is not run with both flags on.
- Hook-level behaviour (useTourRecordState) is covered in the signed-in
  production-build run, not by unit tests: the repository has no DOM test
  environment, so the unit tests cover the pure rules it uses.

## 8. Guard conflict SQLSTATE (resolved by PR #221)

The D1 guard trigger (`home_tour_reflections_guard`) originally raised
`FLH_REFLECTION_CONFLICT` with SQLSTATE `40001`. PostgREST retried that
without limit. This D2 PostgREST audit found the problem, and it was
reproduced with PostgREST 12.2.3. The fix is the D1 guard hotfix
(`2026-12-12-home-tour-reflections-guard-conflict-errcode.sql`, PR #221),
which raises `PT409` instead (HTTP 409, never retried). See
`docs/touring-experience/d1-guard-hotfix.md` for its rollout.

The app never reaches this branch in normal use. Every sharing update filters
on the revision it sends, so a stale write matches 0 rows instead. The client
(`isReflectionConflict` in `tourReflections.js`) accepts both `PT409` and the
legacy `40001`, so it works whichever version of the guard a database has.
The PostgREST audit asserts that a hand-written PATCH without the revision
filter answers at once with 409 `PT409` and is not retried.

## 9. Rollback

D2 is inert unless `FLH_TOUR_REFLECTIONS` is on. To roll back after an
activation: unset `FLH_TOUR_REFLECTIONS` (leave `FLH_TOURING_EXPERIENCE` on)
and redeploy — live D1 is preserved exactly; reflections already saved stay
in `home_tour_reflections` (unused by D1) and Favorites / Toured written by
them stay as they are. No schema change to undo.

## 10. Review corrections (2026-12-14)

### 10.1 Privacy messaging follows the saved sharing state

`sharingState`, `sharingSummary` and `editorSharingNote` in
`tourReflectionFlow.js` work from the full record's saved `share_feeling`,
`share_notes` and `shared_with_user_id`:

| Saved state | Your reflection | Reflection editor (under the notes) |
|---|---|---|
| Nothing shared | "Private to you." | "Private to you. You can choose to share it with {name} later, from this home's Tour Feedback." |
| Feeling only | "How you felt is shared with {name}. Your notes are private to you." | "How you felt is shared with {name}, so a change to how you felt will be shared with them too when you save. Your notes are private to you. You can stop sharing from this home's Tour Feedback." |
| Notes only | "Your notes are shared with {name}. How you felt is private to you." | "Your notes are shared with {name}, so changes to your notes will be shared with them too when you save. How you felt is private to you. …" |
| Both | "How you felt and your notes are shared with {name}." | "How you felt and your notes are shared with {name}, so your changes will be shared with them too when you save. …" |
| Saved for someone no longer on the search | "… is still marked as shared, but the person it was shared with is no longer on this search, so no one else can read it." (the off switch stays available) | same |
| Not known to be current | "Checking what's shared…"; if the re-read fails, "We couldn't check what's shared. Reload to see it." with a retry | the same, and the form is disabled |

{name} is the recipient saved on the row, named only when that is the
person this buyer can share with now. A new reflection is private: saving a
reflection never sends sharing (`complete_home_reflection` does not touch it),
and nothing enables or revokes sharing except the two controls.

### 10.2 Shared reflections: latest request wins

`createSharedReflectionsReader` (`src/lib/sharedReflectionsReader.js`)
numbers each read. Only the answer to the most recent one is shown, so an
older answer that lands late (from before a revocation or a removal) is
dropped. A revalidation on `visibilitychange` clears the shown content before
it asks again. A failed read (no access) shows nothing. `SharedReflections`
creates one reader per account, search, home and co-buyer. A change to any of
them, or unmounting, calls `dispose()`, which clears the content and disowns
reads in flight. There is no polling and no stored copy.

### 10.3 Full, board and minimal records

There are three shapes of the same row (`tourRecordFreshness.js`):

- **full:** the whole row (`rowToTourRecord`, or a reflection view's broadcast);
- **board:** times, revision, feeling and a 90-character excerpt;
- **minimal:** a D1 view's broadcast (times and revision).

`isFullTourRecord` tells them apart. Every merge uses `isBetterRecord`: a
higher revision wins, and at the same revision a full record completes a
partial one, never the reverse.

- The reflection editor and Your reflection use
  `useTourRecordState({ requireFull: true })`. They show and save only full
  records. A partial record of a newer revision is never adopted: it raises
  the highest revision the view has heard of, the view becomes `stale`, and
  it makes one authoritative re-read. The latest re-read wins, and there is
  no polling. Until that settles, the sharing line says "Checking…", the
  controls and the form are disabled, and a save first re-reads instead of
  sending. A re-read that is still older than a revision heard of is shown as
  unconfirmed, with a retry, rather than looping.
- A board excerpt can therefore never initialise the editor. Older full
  answers never overwrite newer revisions, because revisions only grow and
  are compared everywhere.
- The views are keyed by user, search and home. A change starts from nothing
  heard before and disowns reads in flight. The tab ledger is still cleared
  when the user or search changes.
- The board passes `project: boardTourRecord`. Its server snapshot, its
  re-reads and the ledger knowledge it starts from are all in the board's
  shape, so full notes are not held for board rendering.
- D1 views pass neither option, so D1's ordering, ledger and replay re-read
  are unchanged. The D1 tests and the D1 e2e pass unchanged in behaviour;
  their source-pattern assertions were updated for the new parameter names.
- When the newer revision changed only sharing or the tour time, the editor
  moves its draft onto it without a conflict prompt.

### 10.4 Concurrent personal Match answers

When the answers step opens, it records the criteria shown and the answer
each had then (its `baseline`). `savePostTourAnswers` re-plans from every row
it reads (`planPostTourAnswers`), per criterion:

- **write:** still as seen;
- **same:** already the buyer's answer;
- **conflict:** changed meanwhile to something else. It is left as saved and
  reported with both values.

Unrelated criteria and columns are still merged through the conditional
write, and its bounded retries are unchanged. The step stays open with the
buyer's answer selected and offers two choices:

- "Keep my answer" moves that criterion's baseline to the value seen, so
  only exactly that value is replaced on the next save, and a further change
  conflicts again.
- "Use the saved answer" adopts it.

"Save my answers" waits until every conflict is settled. A failed answer save
still keeps the reflection untouched and offers Retry. The reflection is
never resent or altered by this step.

### 10.5 Legacy F1 / R5 reachability (production)

`HomeDetail.jsx` is imported only by:

- `src/app/(app)/people/[searchId]/homes/[homeId]/page.js`, which requires a
  Realtor membership (`getRealtorSearchContext`: `role = 'realtor'`) and
  always passes `readOnly`;
- `HomeFactsPreview.jsx`, used only by `src/app/dev/home-facts/page.dev.js`.
  Production builds exclude `*.dev.js` routes (`next.config.mjs`
  `pageExtensions`).

Every Favorite toggle (F1) and take entry (R5) in `HomeDetail` and
`TourFeedback` is behind `!readOnly`. So with D2 on, no buyer can reach F1 or
R5 in production. `test/touring-d2-review.test.js` asserts this.

### 10.6 Reconciled with main

Main was merged at `956fef5`. It brings the D1 guard hotfix (PR #221,
`PT409`) and the drafts safeguards (PRs #222 and #223).
`isReflectionConflict` accepts `PT409` and the legacy `40001`. The opt-in
`40001` retry probe is replaced by a PostgREST test that the guard answers
409 at once (§8). There are no new migrations.

## 11. Final acceptance checks (2026-12-14)

Run on the reviewed head `9d178ac` (production build against the isolated
stand-in, both flags on) with `scripts/qa/touring-d2-acceptance-e2e.mjs`.
The script creates its own search, three accounts (owner, co-buyer,
replacement co-buyer) and six homes through the app's own functions
(`savePriorities`, `createInvitation`, `acceptInvitation`, `setActiveSearch`)
and deletes them at the end. It never touches the stand-in's shared fixture
and never uses Production. Result: **10 / 10**. No product code changed.

### 11.1 Answer conflict on phones (320, 375, 390 px)

Real touch viewports (`isMobile`, `hasTouch`, 700 px tall) with the fixed
bottom navigation present. On each width the buyer answers, a same-criterion
answer is saved meanwhile, and the buyer taps **Save my answers**. Then
"Keep my answer", "Use the saved answer" and Save are each reached by
ordinary wheel scrolling until the control sits above the navigation's top
edge; `document.elementFromPoint` at the control's centre must return the
control itself (not the navigation, the Feedback tab or anything else); every
control is at least 44 px tall; and the choice is made with a real
`touchscreen.tap` at that point. At the end of the page, the last control
(Skip for now) is above the navigation: the page reserves the navigation's
height. 320 and 390 keep the buyer's answer, 375 takes the saved one; the
database holds the chosen value and the unrelated answer each time.

The 375 px full-page screenshot earlier in review showed the navigation over
"Keep my answer". That is a capture artifact: a full-page capture paints the
fixed navigation once, at the bottom of the expanded canvas, over whatever
content is there. On a real viewport the navigation covers content only until
it is scrolled, and every control is reachable and tappable. No layout
correction was needed. Evidence (viewport captures, not full page):
`screenshots/d2/acceptance-conflict-320.png`,
`acceptance-conflict-375-end.png`, `acceptance-conflict-390.png`. At 320 px
the existing Feedback tab sits near the right end of "Use the saved answer"
when that button is at the same height; the button's centre stays clear and
the button scrolls past the tab.

### 11.2 Co-buyer removal (app and database membership path)

The owner shares feeling and notes with the co-buyer, who reads them. Then:

| Check | Result |
|---|---|
| Context change: a read in flight for one home (held, carrying the shared notes) is released after the view moves to another home | nothing from the first home appears |
| Removal through the UI: My Search → Your People → "Remove … from this search" → Remove (`removeMember`, `search_members` DELETE) | membership row gone; `revoke_departed_reflection_shares` cleared `share_feeling`, `share_notes`, `shared_with_user_id` |
| A delayed earlier answer: the co-buyer's read answered by the database before the removal (it carries the notes) is released after the removal and the revalidation | the revoked content does not come back |
| The removed participant, page and API (`resolve_shared_tour_reflections`, raw `home_tour_reflections`) | nothing shared, no rows |
| Re-invite the same co-buyer | sharing is not restored; nothing shown in the app or the API |
| Replace with a new co-buyer | nothing shown; the author's controls name the new co-buyer, unchecked |
| The author's reflection | feeling and notes intact; "Private to you." |

### 11.3 Intentional Match refinement

Audit: the existing Match interface already gives the intentional way back.
Home → Match Criteria (`/homes/{id}?section=match`, `MatchCriteria` with
`answerCriterion`) lists the same personal Yes / No criteria with
Yes / No / Unknown and saves them to the same `home_member_state.checks`. It
is not gated by reflections. No duplicate questionnaire was built.

Checked in the browser: the buyer reflects, is offered Kitchen Island, and
skips (nothing written). In Match Criteria they answer Kitchen Island Yes; the
database holds `features:Kitchen Island = true`. An ordinary edit (notes),
and a second edit that changes the feeling, end on the updated outcome
without the questions; the Match answer is kept.

### 11.4 F5 scope

F5 is deferred (§7). A PostgREST test pins its limit: the co-buyer's direct
`is_favorite` write succeeds on their own row only. The co-buyer and an
outsider read zero rows of the owner's `home_member_state` (answers) and
`home_tour_reflections`, their updates to the owner's row match nothing,
nothing is resolved as shared, and the owner's answers, Favorite and notes are
unchanged. (Reads of `home_member_state` are own-row, plus the search's
Realtor for its decision makers, by the existing policy; D2 changes no
policy.)

### 11.5 Accepted limitations

PostgreSQL 17.6 is not available in the build environment; database tests ran
on 16.15 (no further installation was attempted). Nothing was verified on
hosted Preview or Production.
