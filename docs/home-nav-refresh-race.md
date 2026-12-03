# A home tapped right after a save opens (issue #208)

On My Homes, tapping a home shortly after **Want to Tour**, **Remove from Want
to Tour**, **Archive**, **Restore** or another card save sometimes did nothing:
Home Details never opened and the buyer stayed on My Homes. This happened on the
website card and on the native iPhone card.

## Root cause

Every card save (`saveHome` in `HomesBoard`) ended in `router.refresh()`. The
refresh did not change anything on screen. The card, Want to Tour, Favorites,
Archived, the counts and Match all come from the board's own copy of the homes,
which the save had already updated, and the layouts above the board read nothing
a save changes. The refresh only rebuilt the App Router's client cache, so that
a page restored later by Back/Forward would not show the home as it was.

A refresh is applied in two steps. Its response opens after about 100 ms, and the
router takes the new state then. The My Homes data inside `(app)/loading.js`'s
Suspense boundary keeps streaming for about a second (about 1.1 s locally). A tap
during that second dispatched a navigation built on the refresh's state, which
was still pending. With Next.js 15.5's router (traced by instrumenting
`app-router-instance.js` and `use-action-queue.js` in a throwaway build):

```
  45 ms  refresh dispatched (queue empty)
 130 ms  refresh "applied" — Flight root resolved, (board) layout still streaming
 500 ms  card tap → navigate dispatched (queue empty) → its own RSC request goes out
 700 ms  navigate "applied"; React renders it inside the still-suspended refresh transition
1.3 s    refresh stream completes; the router state renders as /homes/[id] …
1.8 s    … the navigation's data arrives, but that render never commits: URL stays /homes
```

A tap before the refresh's response opened was safe, because Next.js discards a
pending refresh when a navigation starts. A tap after the stream finished was safe
too. Only taps in the window in between were dropped. That is why the failures
grouped around 300–500 ms after Want to Tour (and later on the native card, where
closing the actions sheet comes first).

**Why the earlier attempts did not hold:**

* A `useTransition` deferral (issue #208's prototype) queued the tap inside the
  board, which the refresh could remount, so the tap was lost.
* A revalidating Server Action (`refreshMyHomes()`) is applied the same way, with
  a streamed render. "View home" after Add Home needed a re-issue loop for this
  reason (`openSavedHome`, Milestone 4).
* Retrying the navigation can't tell a dropped tap from a buyer who has since
  closed Home Details.

## The fix

**Card saves no longer refresh the router.** Personal state (Want to Tour,
Archive, Restore, Favorites, tour reactions, Match overrides) and the board's
shared-fact saves already update the board's copy of the homes. Nothing on screen
needs the server re-render. Delete stops refreshing too.

**Cached pages still can't show a save as undone.** Without the refresh, the
client Router Cache keeps pages read before the save. In QA, Back to My Homes,
Forward to Tour, the prefetched Homes tab and a cached Home Details all showed
the home as it was. So every confirmed save is recorded in
`src/lib/confirmedHomeSaves.js` (tab memory only), and every place a server read
of homes becomes client state passes through it:

| Where | What |
|---|---|
| `HomesWorkspace` (My Homes + Home Details) | initial homes, and every Home Details read (`adoptServerHome`) |
| `HomeOverlay` | the home it was given (a cached read can predate a board save) |
| `HomesBoard` (Want to Tour, Favorites, Archive) | initial homes |
| `CompareBoard`, `SavedHomesMap` | all of the buyer's homes, then archived homes are left out |

Compare and Map are given **every** home in the buyer's search, archived ones
included, and leave archived homes out only after the record of confirmed saves
has been applied. If the pages left archived homes out on the server, a Compare
or Map read while a home was archived would have no row for that home. Restoring
it on this tab would then leave it missing when that page came back by
Back/Forward or prefetch (QA reproduced this at the previous head: 33/45). With
the full list, the restore applies to the home's own server row, so it reappears
with its real data and Match. A read made after the restore, or a newer archive
made elsewhere, still wins. A home the server did not return is never invented.
The Realtor's read-only Compare (`/people/[searchId]/compare`) is unchanged.

The order comes from the database, not the clock. A save now returns the
`updated_at` Postgres set on the row it wrote (`home_member_state` for personal
state, `homes` for shared facts). A read now includes the same values per home
(`personalUpdatedAt`, `updatedAt`). A read older than a recorded save gets the
saved values. A read at or after it is used as is. A write made anywhere else
(Home Details, another device, a co-buyer) moves the row's `updated_at` past the
record, so the server copy wins. Personal state is one row per person and is
always written whole. Shared facts are compared field by field, so a co-buyer's
newer edit of another fact is never replaced. Records are per account, so another
person signing in on the same tab is unaffected. A reload starts empty and reads
everything fresh.

Unchanged: a brand-new home still awaits `refreshMyHomes()` before it opens (a
cached read has no row for it to update), and Home Details' Close still awaits
`refreshMyHomes()` after its own saves. Both are navigations the app makes itself,
after the revalidation.

No timeouts, retries, deferred taps or disabled cards. No schema, RLS, Match or
import change. Two extra columns are read: `home_member_state.updated_at` and
`homes.updated_at`, which `getHomesForUser` already selected.

## Verification

`scripts/qa/home-nav-refresh-race-e2e.mjs` runs a production build against the
Supabase stand-in on real PostgreSQL. It covers the website card (390 and 1280)
and the native card (390, inside the Capacitor bridge). Each trial saves, waits
0/200/300/400/500/700 ms and taps a home (alternating between the saved home and
another one). The trial passes only if Home Details opens within 6 s, is still
open 2.5 s later, the save is in Postgres, and a reload shows it. It also covers
Remove from Want to Tour, Archive, a slower network (+300 ms on every Supabase
call, +900 ms on every RSC request), rapid repeated saves, a failed save (aborted
write: the tap still opens, the card rolls back, the error shows, nothing
persists), tap-then-Close (Home Details must not reopen), and the cached-page
checks above.

`test/home-nav-refresh-race.test.js` pins the code. It proves the ordering rules
in isolation and against real Postgres (stale/fresh/later reads, rapid saves,
Unknown vs No, co-buyer independence and newer shared edits, Realtor
permissions, deleted homes).

### Results (production builds, local stand-in on PostgreSQL 16)

Timing windows, 4 trials per cell (the tap alternates between the saved home and
another). Final run at the head of this PR, fresh databases for each build:

| Delay after the save | `main` website 390 | `main` website 1280 | `main` native 390 | fix website 390 | fix website 1280 | fix native 390 |
|---|---|---|---|---|---|---|
| 0 ms | 2/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 |
| 200 ms | 1/4 | 1/4 | 4/4 | 4/4 | 4/4 | 4/4 |
| 300 ms | 1/4 | 3/4 | 2/4 | 4/4 | 4/4 | 4/4 |
| 400 ms | 0/4 | 3/4 | 2/4 | 4/4 | 4/4 | 4/4 |
| 500 ms | 1/4 | 1/4 | 3/4 | 4/4 | 4/4 | 4/4 |
| 700 ms | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 |
| **Total** | **9/24** | **16/24** | **19/24** | **24/24** | **24/24** | **24/24** |

Other scenarios (`main` → fix):

| Scenario | `main` | Fix |
|---|---|---|
| Remove from Want to Tour | 4/4 | 4/4 |
| Archive | 1/4 | 4/4 |
| Rapid repeated saves | 2/4 | 4/4 |
| Tap then Close (must not reopen) | 5/6 | 6/6 |
| Slower network | 6/6 | 6/6 |
| Failed save | 4/4 | 4/4 |
| Cached pages | 13/13 | 13/13 |
| Compare and Map | 42/45 | 45/45 |
| **Whole run** | **121/158** | **158/158** |

`main`'s cached-page checks pass because its refresh lands during the waits.
Without the record of confirmed saves, the same checks failed (Back to My Homes,
the prefetched Homes tab, Forward to Home Details, Back to Tour). Which cells
fail on `main` changes from run to run. An earlier run had Remove from Want to
Tour at 1/4, for example.

With the slower network, `main` also passed 6/6. Delaying every request moves
the refresh's streaming window, so those taps fell outside it. The race is
timing-dependent, and a passing run on its own proves nothing; the timing-window
table is the evidence.

### Compare and Map after Archive and Restore

`compare-map` in the same script, at website 1280 and native 390, using in-app
links and browser Back/Forward:

1. Visit Compare and Map, then archive the home on My Homes. Compare, Map and
   Tour leave it out, and their counts equal the active homes in Postgres.
2. The co-buyer's Compare and Map still list it (an archive is personal).
3. Restore it from Archived, then go Back to the Map and the Compare read while
   it was archived. Both list it again, their counts match Postgres, and Compare
   shows the same personal Match as before and as the My Homes card.
4. Forward, links to Homes, Tour and Compare, and a reload all still list it.
5. An archive written directly in Postgres (another device) wins on the next read.
6. The Realtor's read-only Compare loads without errors.

| Build | Result |
|---|---|
| previous head `2b4fad0` | 33/45 (restored home missing from Back/Forward Compare and Map, Match blank) |
| this fix | 45/45 |
| `main` | 42/45 (transient empty Compare/Map lists while its refresh is still streaming) |

## Browser QA suites (audit for the #205/#206 designs)

Three older suites failed identically on `main` and on this branch. Each failure
came from an outdated harness assumption or the run setup, not from this fix.
The harnesses now follow the current UI. No functional assertion was removed.

* `native-homes-refinement.mjs`: compact Home Details is closed with its
  "Back to My Homes" control, not "Close". The other three failures followed from
  the page staying on Home Details. The check now taps straight after the card
  saves instead of reloading first, so it also covers issue 208. **40/40** on this
  branch. On `main` the tap after the saves is dropped (issue 208), and 35/39.
* `home-details-mobile.mjs`: the menu and photo-sheet checks need
  `FLH_QA_PHOTO`, as its usage header says. The earlier run left it out, and a home
  without a photo correctly offers "Add photo". Saving a Condition gives the sparse
  home its first Match, which opens the Match reveal. The check now confirms the
  reveal shows a Match and chooses "Keep going" before the next step. **67/67** on
  both builds.
* `home-overlay-e2e.mjs`: it needs `next dev` with the RentCast fixture, as its
  usage header says. The earlier 0/27 came from the listing import failing without
  it. Its selectors were from before #205 ("Simplify saved Home Details", `b382fa9`):

  * The Match score is `.flh-match-overview-score`.
  * The Tour view heading is "Tour Feedback".
  * Year Built and the per-school names are no longer edited in saved Home
    Details. The step edits Lot size, Type and school notes instead, with the same
    persist, reopen and failed-save/Retry checks.
  * The older home's listing hint is the Basement "Use as Finished Walkout"
    suggestion, and viewing must not change its stored listing facts.
  * The open-menu editing capture uses Condition.
  * The Match reveal is read and dismissed like a buyer would.

  Failed steps now save screenshots. **25/27** on both builds.

### Genuine pre-existing bug found (not changed here)

The remaining two `home-overlay-e2e` failures (step 3, 1440 and 390) are real,
and identical on `main`. **Scroll a long My Homes list, open a home, edit a fact,
close, and My Homes is back at the top** (220 → 0). Closing without an edit keeps
the scroll position. With an edit, Home Details' Close awaits the revalidating
`refreshMyHomes()` Server Action. Its streamed re-render passes through
`(app)/loading.js`, the same streaming path as issue 208, and the restored page
starts at the top. This PR leaves that Close path unchanged on purpose. A separate
targeted fix would record Home Details' confirmed saves in
`src/lib/confirmedHomeSaves.js` and drop that Close refresh, as the cards now do.
It is tracked separately and is not part of this change.

