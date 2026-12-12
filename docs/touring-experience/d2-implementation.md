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
  decision-maker (owner ↔ co-buyer); with no co-buyer there are no controls.
- Turning both off clears `shared_with_user_id` (database trigger + client).
- Others' reflections are read only through `resolve_shared_tour_reflections`
  (recipient-only projection) on mount and on `visibilitychange`, and are
  dropped on unmount: never cached across navigation, users or searches.
- The reader has no edit rights (no controls, RLS + grants).

### Answers step (§7.2)

Candidates are exactly the visit-observable, still-Unknown **Must Have and
Important** items Before Your Visit listed (`buildTourPreparation`, Important
capped at 5), filtered to personal Yes / No criteria
(`answerableCriteriaKeys`), excluding the shared-fact exceptions (Pets
Allowed, Utilities Included, In-Unit Laundry) and `location:Commute`. Only
Yes (`true`) and No (`'no'`) are written, through `criterionAnswerPatch`;
Unsure stays Unknown. Match Reveal is claimed exactly as elsewhere (own
persisted save that crosses the threshold).

### Legacy retirement (D0 §5, §9) — only with D2 on

| ID | Entry point | D2 on | D2 off |
|---|---|---|---|
| F1 | `HomeDetail.jsx` header heart | Unchanged: `HomeDetail` is reached only by Realtors (`/people/…`, read-only) and a dev preview | unchanged |
| F2/F3 | Tour Feedback Favorite toggle (overlay) | Replaced by **"Remove from Favorites"** (only when a Favorite); no add | unchanged |
| F4 | Favorites empty state / tutorial | "No favorites yet." / "Homes you loved after a visit appear here."; tutorial steps 3 and 5 re-worded ("Visit, then tell us if it felt like home. …") | unchanged |
| F5 | Direct API `is_favorite` | **Unchanged** — the hms own-row policy still accepts `is_favorite` from the participant (tested); the after-a-visit rule is an app rule. Restricting it needs a migration (not in scope) | unchanged |
| R1 | Card "I toured this home" / "Edit my thoughts" | Links to the reflection ("Share your impressions" / "Edit my reflection") | unchanged |
| R2 | Native card sheet "Edit my thoughts" | Same link | unchanged |
| R3 | Board `PostTourModal` | Not rendered; `handleVerdict` refuses | unchanged |
| R4 | Tour Feedback Record / Edit your take | Replaced by `YourReflection`; an existing legacy take is shown read-only ("Your earlier take") | unchanged |
| R5 | `HomeDetail.jsx` wiring | Unchanged (Realtor read-only / dev only) | unchanged |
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
   whole-row `saveHomePersonalState` is not used here.
5. **Sharing**: one revision-guarded update; after an uncertain failure the
   app re-reads and shows what is shared now (`reconciled`); it never resends.
6. **Freshness across navigation, reload, Back / Forward and tabs**: reuses
   D1's per-tab ledger and `flh-tour-records` BroadcastChannel (higher
   revision wins; replays re-read once). D2 adds a `flh-tour-personal`
   channel for confirmed personal rows (ordered by `updated_at` through
   `confirmedHomeSaves`). The ledger is scoped to user + search and cleared
   on a change; messages from another user are ignored. The board keeps only
   feeling + a 90-character excerpt, never full notes. Nothing is written to
   localStorage / sessionStorage / IndexedDB.

## 5. PostgREST audit (real PostgREST 12.2.3)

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

## 6. Tests and results (local stand-in; not hosted verification)

| Suite | Result |
|---|---|
| `test/touring-d2.test.js` | 22 / 22 |
| `test/touring-d2-db.test.js` (Postgres 16) | 6 / 6 |
| `test/touring-d2-postgrest-db.test.js` (PostgREST 12.2.3) | 7 / 7 (+ 1 opt-in probe, run separately: reproduces §8) |
| Full suite with Postgres + PostgREST | 2016 tests: 2013 pass, 0 fail, 3 skipped (2 pre-existing + the opt-in probe) |
| Full suite without Postgres | 2016 tests: 1666 pass, 0 fail, 350 skipped (database tests skip with a reason) |
| `scripts/qa/touring-d2-e2e.mjs on`, production build | 18 / 18; also 18 / 18 in `next dev`; also with V9 on |
| Flag matrix, production build | Touring on / Reflections off: D1 e2e 16 / 16 + `d1` 3 / 3; Reflections only: D1 `off` 4 / 4 + `reflections-only` 3 / 3; both off: D1 `off` 4 / 4 + `off` 3 / 3; Touring + V9: D1 `both` 6 / 6; V9 only: D1 `profile` 2 / 2 |
| Widths 320 / 375 / 390 / 430 / 768 / 1280 / 1440 | no horizontal overflow; no D2 target under 44 px |
| axe (WCAG 2.1 AA) | flow: 0 violations; home detail: 2 `color-contrast` nodes, both pre-existing Tour Feedback styles (`.flh-tour-empty-line`, 4.45:1), not D2 |

## 7. Interpretations and limitations (for review)

- **Figma**: no Figma access from the build environment; the UI follows the
  D0 §14 handoff, the approved copy and the D1 style layer (Neighborhood
  Desk). No assets were extracted.
- **Answers list** = Before Your Visit's Must Have + Important (cap 5), limited
  to personal Yes / No criteria. Numeric, categorical and shared facts are
  never asked.
- **Answers after an edit**: the step is offered again when candidates remain;
  it is skipped when the save was superseded by a newer version.
- **Sharing controls live on home detail only**; the flow says "Private to
  you" and where to share.
- **Archive from the outcome** writes `status` only (an empty reason), through
  the conditional write.
- **Strip excerpt** = the first line of the notes (quoted, 90 characters), else
  the feeling label.
- **Initial focus**: the flow moves focus between steps; first paint leaves
  focus to Next.js route announcement (as Before Your Visit does).
- **F1 / R5** (`HomeDetail.jsx`) are Realtor read-only and dev-only and stay
  unchanged; **F5** (direct-API `is_favorite`) is unchanged (needs a migration).
- The Supabase/Vercel hosts are not reachable from the build environment:
  nothing here was verified on Preview or Production.

## 8. Schema finding (for separate approval)

**Deficiency.** The D1 guard trigger (`home_tour_reflections_guard`, in the
applied migration `2026-12-11-home-tour-reflections.sql`) raises
`FLH_REFLECTION_CONFLICT` with **SQLSTATE `40001` (serialization_failure)**
when a client update does not set `revision = old.revision + 1`. PostgREST
treats `40001` as a transient serialization failure and **retries the
transaction without limit**. Reproduced locally with PostgREST 12.2.3
(`FLH_TEST_POSTGREST_RETRY_PROBE=1`): the request never answers, and the
retry loop (thousands of attempts per second) keeps a pool connection busy
after the client has disconnected.

**Impact.** The app never reaches this branch: every sharing update filters on
the revision it sends, so a stale write matches 0 rows and concurrent writes
are re-checked by READ COMMITTED (tested over HTTP). But any signed-in user
can send a hand-written PATCH to their own reflection row without that
filter, and each such request pins one PostgREST connection and CPU until
PostgREST restarts. That is an availability risk for the whole API, present
in Production since the D1 migration, with or without D2. Not verified
against Supabase's hosted PostgREST version.

**Proposed correction (not applied).** A one-line migration replacing the
guard function with a non-retryable SQLSTATE, e.g.
`raise exception 'FLH_REFLECTION_CONFLICT' using errcode = 'PT409'` (PostgREST
maps `PTxyz` to HTTP `xyz`, so a 409) or `'P0001'`. The client already
recognises the conflict by its message as well as `40001`
(`tourReflections.js`), so no app change is needed when it lands. Apply only
with founder approval, after a read-only check of the live function.

## 9. Rollback

D2 is inert unless `FLH_TOUR_REFLECTIONS` is on. To roll back after an
activation: unset `FLH_TOUR_REFLECTIONS` (leave `FLH_TOURING_EXPERIENCE` on)
and redeploy — live D1 is preserved exactly; reflections already saved stay
in `home_tour_reflections` (unused by D1) and Favorites / Toured written by
them stay as they are. No schema change to undo.
