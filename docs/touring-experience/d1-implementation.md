# The Touring Experience — Work Package D1: lifecycle and preparation

D1 implements the first functional slice of the merged D0 specification
([technical-spec-d0.md](technical-spec-d0.md)) and the 30-frame design. A buyer
saves a home, marks it Want to Tour, finds it in their personal Want to Tour
view, opens Before Your Visit from the card, reads what is still unknown, and
explicitly starts the tour. There is no reflection UI in D1.

Everything is behind `FLH_TOURING_EXPERIENCE` (off by default) and is
independent of `FLH_HOME_DISCOVERY_V9` (also off). Neither flag is activated
by this package. The migration is **written and tested, not applied**.

## 1. What ships

| Area | Files |
|---|---|
| Migration | `supabase/migrations/2026-12-11-home-tour-reflections.sql` |
| Read-only check | `supabase/home-tour-reflections-check.sql` |
| Flag | `src/lib/featureFlags.js` → `touringExperienceEnabled()` |
| Persistence | `src/lib/supabase/tourReflections.js` (records, `start_home_tour`, `complete_home_reflection`, sharing CAS, reconcile), `src/lib/supabase/touringAccess.js` (eligibility, board records, Profile visits) |
| Pure logic | `src/lib/touringLifecycle.js` (views, counts, strips, eligibility), `src/lib/tourPreparation.js` (Before Your Visit), `src/lib/tourStartFlow.js` (start / cancel operations), `src/lib/tourRecordFreshness.js` |
| Freshness | `src/lib/tourRecordSync.js` (Back / Forward replays and other tabs; §4) |
| UI | `src/components/touring/` — `SavedHomesFilters`, `TourStatusStrip`, `BeforeYourVisit`, `ProfileVisitSection`, `touring.css` |
| Routes | `/tour/[homeId]` (new, 404 with the flag off); `/tour`, `/favorites`, `/archive` redirect to `/homes?view=…` only with the flag on and an eligible caller |
| Wiring | `HomesBoard.jsx` (`touring` prop), `homes/(board)/layout.js`, `HomeProfile.jsx` (`touringVisits` prop), `app/profile/page.js` |
| Development preview | `/dev/touring`, `/dev/profile?touring=1` (404 in production builds) |
| Tests | `test/touring-reflections-db.test.js`, `test/touring-reflections-check-db.test.js`, `test/touring-d1.test.js`, `scripts/qa/touring-d1-e2e.mjs` (authenticated, real Postgres), `scripts/visual/touring-e2e.mjs` (preview), `scripts/visual/touring-screens.mjs` |
| Screenshots | `docs/touring-experience/screenshots/` |

## 2. Flag and eligibility

- **Flag off** (the default): no touring module is reached at runtime, no
  touring query runs, and every page renders exactly as before — the `/tour`
  union list, `/favorites`, `/archive`, the Want to Tour chip, the card badge,
  the heart, Record your take and the Home Profile's "My touring guide ·
  Coming later" placeholder. Existing journeys work before the migration is
  applied.
- **Flag on**: the experience is offered only when `touringEligible` holds —
  a **Home to Buy** search and a caller who is its **owner or co-buyer**.
  The intent is read as the Home Profile reads it: the caller's own confirmed
  document, and for a co-buyer whose document carries none, the owner's
  intent (only the intent; never their preferences). Renters, Realtors, an
  owner with no declared intent ("Save a home first") and any unrecognised
  context keep today's behavior.
- **The table is missing or unreadable** (flag on before the migration): the
  board still shows the views and strips computed from `home_member_state`;
  tour-in-progress state is simply absent, and Before Your Visit explains that
  tour tracking isn't available and hides the start button. Nothing claims a
  save.

## 3. Data (migration, not applied)

`home_tour_reflections`: one row per (property, participant). D1 writes only
`tour_started_at` (start / cancel); the reflection columns, sharing columns and
`complete_home_reflection` are implemented and tested now so D2 is UI-only.

- **Additive only.** A new table, two trigger functions, three callable
  functions and one trigger on `search_members`. No existing table, column,
  policy, function or row changes. No backfill, no invented tours, no
  historical notes migrated.
- **RLS** on; two policies (author select / update while a decision-maker).
- **Grants**: `authenticated` gets column `SELECT` (everything but the
  operation ledger) and `UPDATE (share_feeling, share_notes,
  shared_with_user_id, revision)` only. No client `INSERT`, `DELETE` or
  `TRUNCATE`; `anon` and `service_role` get nothing (the Supabase default
  privileges are revoked explicitly). Realtors read nothing.
- **Functions**: `start_home_tour`, `complete_home_reflection`,
  `resolve_shared_tour_reflections` (security definer, `search_path = ''`,
  fully qualified, `EXECUTE` for `authenticated` only);
  `home_tour_reflections_guard` and `revoke_departed_reflection_shares`
  (trigger functions, not callable by any client role).
- **Concurrency** (§10.1): every function write carries `(op_id,
  expected_revision)`. An op already in the row's ledger returns
  `already_applied` and writes nothing; otherwise the revision must match
  (0 = no row) or the call returns `conflict` with the current row. The ledger
  keeps the last 16 operations. First creation is `insert … on conflict do
  nothing` followed by a re-read, so two simultaneous first writes cannot both
  win. Client sharing updates must set `revision = old + 1` (the guard raises
  `40001` otherwise); internal writes (functions, cascades, the cleanup
  trigger) increment it themselves. An uncertain sharing update is never
  resent: `reconcileSharingAfterUncertainFailure` only re-reads and reports.
- **Coexistence**: the new `search_members` trigger runs alongside
  `withdraw_departed_realtor_suggestions`; both are exercised together in the
  departure tests.
- **One rule stricter than D0 §3.1 L3**: starting a tour on a home the caller
  archived is refused (`FLH_TOUR_HOME_ARCHIVED`, SQLSTATE `55000`); cancelling
  is always allowed. The UI shows "Restore it to plan a visit."

### Applying (after founder approval only)

1. Run `supabase/home-tour-reflections-check.sql` (read-only; one statement).
   Every `preflight` row must be `ok`; the `info` row says the table is absent.
2. Apply the migration in the SQL editor.
3. Run the check again: every row must be `ok`. It never reads table contents.
4. Only then consider turning the flag on, in Preview first.

## 4. Product behavior

### Saved Homes views
All homes · Want to Tour · Toured · Favorites · Archived, with personal counts,
as one row of buttons (`aria-pressed`) under the toolbar. Membership overlaps
(a toured Favorite is in both); Archived excludes the rest. **Want to Tour is
personal**: a co-buyer's interest is still labelled on the card but never adds
a home. The old Want to Tour chip is hidden while the views are shown (it would
duplicate the view). `?view=` preselects a view and is kept in the URL;
`/tour`, `/favorites` and `/archive` open the board with their view.
Restore never restores Want to Tour (unchanged `restoreHome`). There is no
master-list archive.

### Card strips
`TourStatusStrip` replaces only the status badge (and the native tag) after
Match and facts: Saved · Want to Tour (→ Get ready for your visit) · Touring
today (→ Worth a closer look) · Favorite · Toured · Archived. Card anatomy,
Favorite entry points and Record your take are unchanged. A date is shown only
from the buyer's own completed reflection, never invented for a legacy
`toured_at`. Favorite excerpts are D2.

### Before Your Visit (`/tour/[homeId]`)
"Worth a closer look." Unknown Must Haves, then at most five unknown Important
items, in the buyer's own board order, limited to things a visit can show
(`tourPreparation.js`, D0 §7.1). Unknown is never a mismatch and nothing
changes Match. Hints say where to look, never what the home has; custom
priorities get "You added this yourself. See how it looks in person." Listing
facts (price, square footage, lot, type, commute, HOA, garage count) are not
visit prompts; missing ones get a quiet link to Home Facts. The preference cases are told
apart from Match's own output, never by inventing preferences:

| Case | Status | Shown |
|---|---|---|
| No confirmed document (the page falls back to defaults) | `no_priorities` | "Tell us what matters to you first." |
| A confirmed but empty collection | `no_priorities` (computeMatch has nothing to evaluate) | same |
| Every Must Have / Important answered | `complete` | "You already know a lot about this home." |
| Must Have / Important unknown, none visible on a visit | `listing_only` | "Nothing here needs checking in person." plus the Home Facts note |
| Unknown, visit-observable items | `ready` | the lists |

Other states: home unavailable (removed or no access), archived, tour
tracking unavailable. No checkboxes, counts, percentages,
room-by-room tasks or required answers.

### Start and cancel
"I'm starting my tour" calls `start_home_tour(…, true)` and nothing else: no
Toured, no Favorite, no Match change, no location, no notification. The screen
becomes "Enjoy your visit." with "Not touring after all? Cancel tour."
Duplicate taps are ignored while a request is in flight; a definite answer
always replaces local state with the authoritative row; a conflict shows where
things stand now; a lost response keeps the same operation so "Try again" is
recognised by the ledger instead of applied twice. Reopening reads the
persisted row. No countdown or dashboard.

### Keeping Saved Homes current
Saved Homes and Before Your Visit read the caller's tour records on the
server. Verified on the real app: a Link back to Saved Homes renders fresh,
but **Back / Forward replay Next's cached render** (`router.refresh()` does
not change that), so before this fix the card still said "Want to Tour" after
a start and a reopened page showed the pre-start state.
`src/lib/tourRecordSync.js` closes it without polling or a stored copy:
- every server render carries a fresh `renderId`; a view that mounts with an
  id it has already seen in this tab is a replay and re-reads the caller's
  own records once (fresh renders make no extra request — asserted);
- after a definite write the record is posted on a `BroadcastChannel`; open
  views of the same user in this browser adopt it when its revision is newer;
- another device is picked up on the next navigation, and a write from a
  stale view is answered by the database's compare-and-swap (conflict, then
  the current state).

**Ordering (final synchronization review).** A replay re-read is
asynchronous, so a newer broadcast can arrive while it is in flight. Neither
the board nor Before Your Visit replaces its records wholesale any more: both
go through `useTourRecordState` (`tourRecordSync.js`), a small reducer in
`tourRecordFreshness.js`:
- a present record replaces what is held only when its `revision` is higher
  (equal or older is ignored), whether it comes from a re-read, a server
  render or a broadcast;
- each held record is stamped with the local sequence number at which it was
  learned. A re-read takes a token when it *starts*; if the database no longer
  returns a record, the record is removed only when it was learned before that
  token (a broadcast that arrives mid-read survives). A server render, whose
  read time is unknown, removes only records that came from the database and
  never one learned locally after a write;
- state belongs to one user + search (`userId|searchId`); a change of either
  starts over from the new server payload, and a read that began under the
  previous context is discarded. Homes that leave the list are dropped;
- nothing is persisted and nothing polls; the flag-off board never mounts it.

### Home Profile
With the flag on, "Before your visit" replaces the "My touring guide"
placeholder and lists up to three of the buyer's **own** Want to Tour homes
(or "Touring today"). With none, the section is absent.

## 5. Interpretations and deviations (for review)

1. **Eligibility is Home to Buy owners and co-buyers only**, per the D1 brief.
   `tourPreparation.js` keeps D0's rental branch (experiential criteria) for a
   later package, but no rental caller reaches it in D1.
2. **"I've already toured this home" and "Share your impressions" are not
   shown.** Both lead into the D2 reflection flow; offering them now would
   need a placeholder or an unbuilt route. The tour-started strip reads
   "Touring today · Worth a closer look" instead of D0's "· Share your
   impressions".
3. **No reminder copy.** D1 schedules nothing, so the started screen makes no
   promise about a reminder.
4. **Archived homes cannot be started** (database rule above). Cancel is always
   allowed.
5. **Toured dates** come only from `reflected_at`; legacy and back-filled
   `toured_at` values show "Toured" without a date.
6. The touring UI uses a scoped `.tx` style layer (Neighborhood Desk tokens,
   Bricolage Grotesque and Figtree) instead of D0's `nd-embedded` modifier, so
   the existing shell and cards are untouched.

### Known limitations
- A Saved Homes page left open on **another device** updates on its next
  navigation, not live (no polling by design). Any write from it is answered
  by the database's compare-and-swap.
- A record that disappears from a fresh server render after this tab learned
  it from its own write or a broadcast stays shown until the next re-read
  (Back / Forward), the next fresh render that is newer, or the home leaving
  the list — the server render's read time is unknown, so it cannot prove it
  is newer than the local write. Records cannot currently be deleted by the
  app's own D1 actions; this covers account/property deletion only.
- The Home Profile section is verified with the development preview and
  source tests only: `/profile` requires `FLH_HOME_DISCOVERY_V9`, which was not
  enabled even locally.
- The authenticated run uses the repository's Supabase stand-in (real Postgres
  and the app's real requests; a PostgREST subset and unsigned test sessions),
  not a hosted Supabase project.
- Whether the flags are off in Vercel's environment settings, and whether the
  migration is absent from Production, cannot be inspected from this
  environment; nothing here applies migrations or sets flags.

## 6. Tests

| Suite | Command | Result |
|---|---|---|
| Database and privacy (real Postgres sessions) | `FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node --test test/touring-reflections-db.test.js test/touring-reflections-check-db.test.js` | 26 passed |
| Unit and source | `node --test test/touring-d1.test.js` | 28 passed (7 ordering tests) |
| Whole suite with Postgres | `FLH_TEST_PGHOST=… npm test` | 1976 tests: 1974 passed, 0 failed, 2 skipped (pre-existing: no captured RentCast fixtures). Without Postgres: 1641 passed, 335 skipped (database files), 0 failed |
| **Authenticated, real Postgres** | `scripts/qa/touring-d1-e2e.mjs <standin.json> on` / `off` | flag on 16 passed (incl. the held-read race); flag off 4 passed |
| Browser (development preview) | `node scripts/visual/touring-e2e.mjs <baseUrl>` | 17 passed |
| Screenshots | `node scripts/visual/touring-screens.mjs <baseUrl> <outDir>` | 320 / 375 / 390 / 430 / 768 / 1280 / 1440 px |

The database tests cover: migration and check script; uniqueness; foreign
keys; anon, Realtor, outsider, removed co-buyer and cross-search denial;
staged suggestions; isolation; sharing flags, recipient-only reads,
revocation, removal and replacement; cleanup coexistence with the Realtor
suggestion trigger; column restrictions; concurrent sharing (two real
sessions); concurrent first record; atomic rollback; all Favorite transitions;
start and cancel; replay; a lost response followed by another write; ledger
eviction; stale revisions; account and property deletion; re-running the
migration; and a reversible-rollback snapshot.

The authenticated run (`scripts/qa/touring-d1-e2e.mjs`) drives the real app
— real routes, server components, the Supabase client — as signed-in owner,
co-buyer and Realtor against an isolated Postgres built from the migrations
(`scripts/qa/supabase-standin.mjs`: every request runs as `authenticated` with
RLS, grants, triggers and the D1 functions). It covers: Want to Tour through
the existing card action and the personal view; the real Before Your Visit
route; `start_home_tour` persisted with `home_member_state` unchanged; the
card after returning by link and by Back / Forward; reload; cancel; a second
tab updating live; a replay re-read held in flight (request intercepted)
while another tab starts the tour, then released with the older row — the
board keeps the newer state; a second device producing a conflict instead of an
overwrite; the co-buyer's own list; a co-buyer with an empty document (intent
from the owner) seeing "Tell us what matters to you first."; listing-only
unknowns; the Realtor and a rental search denied (the 404 page; HTTP 200 as for
every streamed page in this group); the table unreadable through the API by
the Realtor and the co-buyer; and, with the flag off, no route, no views, the
existing `/tour` `/favorites` `/archive` pages and **zero scans** of the touring
table (`pg_stat_user_tables`). The flag is set only in that local process.

The browser preview runs the real components with fixtures and an in-memory
store that follows the same ledger and compare-and-swap rules as the
function; it is not a substitute for the Postgres tests above. With a
dummy Supabase environment:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=preview npx next dev -p 3100
PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium node scripts/visual/touring-e2e.mjs http://localhost:3100
```

**Known preview artifact**: the board preview renders without the app shell,
so the existing quick-filter chip row is 16px wider than a phone window with
or without touring; the touring views add no overflow (asserted).

## Rollback

Only before anything depends on it (D2). It drops the touring table and its
functions; `home_member_state` keeps whatever Toured / Favorite values
reflections set, exactly as if the buyer had set them.

```sql
-- Rollback for migrations/2026-12-11-home-tour-reflections.sql
begin;
drop trigger if exists search_members_revoke_reflection_shares on public.search_members;
drop function if exists public.start_home_tour(uuid, integer, uuid, boolean);
drop function if exists public.complete_home_reflection(uuid, integer, uuid, text, text);
drop function if exists public.resolve_shared_tour_reflections(uuid, uuid[]);
drop table if exists public.home_tour_reflections;
drop function if exists public.home_tour_reflections_guard();
drop function if exists public.revoke_departed_reflection_shares();
commit;
```
