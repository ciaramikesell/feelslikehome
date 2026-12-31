# Home Discovery VNext: foundations

The Discovery engine built on this is described in [engine.md](engine.md).

The first implementation package. It adds data, private storage and approved scoring rules. **No screen changes, and nothing reads the VNext flag yet.** The specification and technical plan are in [PR #235](https://github.com/ciaramikesell/feelslikehome/pull/235).

## What is here

| Piece | File |
| --- | --- |
| 36 features, 20 lifestyle options, suggestions, None rules, path stages | `src/lib/homeDiscoveryVNextCatalog.js` |
| Photo for each of the 56 | `src/lib/homeDiscoveryVNextImages.js` |
| Private answers, path and Home Personality | `supabase/migrations/2026-12-26-home-discovery-vision.sql`, `src/lib/supabase/homeVision.js` |
| No garage, No basement scoring | `src/lib/homeFactCriteria.js`, `supabase/migrations/2026-12-25-no-garage-no-basement-match.sql`, [notes](../no-garage-no-basement-match.md) |
| `FLH_HOME_DISCOVERY_VNEXT` reader, off by default | `src/lib/featureFlags.js` |
| Setup file for an empty Preview database | `scripts/build-preview-database-setup.mjs` |

## Reconciled with main and the plan

- **24 reused criteria and 12 new ones, not 25 and 11.** The plan counted Dedicated Laundry Room as existing. Only PR #233 has it; nothing on main stores `features:Laundry Room`. It stays separate from First-floor laundry, which says where the laundry is.
- **Reused criteria keep their stored names.** VNext wording lives in the VNext catalog, so My Search, V9 and rentals read as before.
- **Production's order is not file-name order.** The draft version guard (27 December) was applied first; None (25) and private storage (26) follow. The test database and the Preview setup file use Production's order. A test shows that both orders give the same database.
- **None is Home to Buy only.** PR #233 would also have applied it to a renter or investor who typed "No Garage" themselves. Both scorers now leave those searches as they were.
- **The places privacy check** accepts the Compare scorer from before or after the None migration, so it still says `APPLIED AND VERIFIED` afterwards.
- **V9 is live, so its confirmation function is untouched.** VNext has its own, which calls it.

## Reused from PRs #232 and #233

| From | Taken | Left |
| --- | --- | --- |
| #233 | None scoring in both scorers, its migration, check, tour prompts and parity tests | Welcome, flow, 24-feature gallery, yard choices, priority pass, review. Its rename of `single-floor-living.jpg` |
| #233, for the next packages | Draft engine, atomic confirmation with conflict screen, Basics, Places, three-column board, card image pipeline | |
| #232 | Nothing yet | The brand system is needed from the first screen package |

## Private storage

Lifestyle answers, the chosen path and the saved Home Personality are new columns on `home_discovery_private_context`, which already lets a person read or delete only their own row.

- Not readable by a co-buyer, Realtor, former member or outsider. Never copied into priorities, and never read by Match.
- One confirmation saves priorities, places, answers and result together, or nothing.
- A saved personality changes only when the person saves a new one.
- A second device gets a conflict, never a silent overwrite. **Every saved record has a number that is never used again**, so a device holding an older record's number can't overwrite one that was deleted and made again. That includes places in a VNext confirmation.
- **Home to Buy only.** Both write functions refuse a rental or investment search, for the person's own confirmed type or, while they have none, the organizer's. They can't turn one into a purchase either; that stays in My Search. Before any type is confirmed, answers belong in the draft and only a Home to Buy confirmation is accepted.
- **Explore First is only for an invited co-buyer with no priorities of their own yet.** The organizer, a Realtor, and anyone who has confirmed priorities are refused. If the organizer has not confirmed a Home to Buy search, it can't be saved yet.
- The live V9 functions are untouched, so rental and investment searches save as before.
- Personality names are checked for shape only, because the archetypes are not approved.

## Photos

All 56 choices have a photo, mapped by exact file name. Formats are recorded from the file itself: `single-floor-living.jpg` is really AVIF, and many older `.webp` files are JPEG or PNG. No upload was renamed, changed or removed.

`lifestyle-quiet-secluded.jpg` was replaced by the founder on 26 December 2026 and is in use.

**To look at**

- `energy-efficient-home.jpg` is computer-made.
- `guest-bedroom-private-bathroom.avif` does not clearly show a bathroom.
- `accessibility-features.jpg` shows only a wide entry.
- `lifestyle-preparing-for-empty-nest.jpg` has black bars.
- 17 originals are under 800 px wide; the smallest is `lifestyle-connected-community.png` at 420.

**Settled from the images:** `front-porch.webp` shows a covered porch. The multigenerational `.jpg` is the family photo used in the approved design; the `.avif` stays unused.

**Cottage artwork:** drawn for the app; see [screens.md](screens.md).

## Design refinements, by package

| Refinement | Where it lands |
| --- | --- |
| Progress shows all five Full stages | Fixed here in `VNEXT_PATHS`, with a test |
| Populated board; tap to move on phones | Ranking board |
| Unmistakable selected and unselected photo cards | Selections |
| More prominent, rewarding personality reveal | Personality |
| Unset essentials hidden from the summary, still editable | Home Profile |
| One set of ranking colors: the board's green, blue and peach, on the profile too (proposed) | Ranking board, Home Profile |
| "Places Important to Me" everywhere in Discovery and Profile | The Basics, Home Profile |
| Navigation outside Discovery unchanged | Every package |

## Before the VNext flag can be turned on

1. Places privacy migration verified. **Done, 25 December 2026.**
2. None and private storage migrations applied and verified.
3. A Discovery that refuses newer drafts instead of overwriting them, live before any VNext draft exists. **Done, 25 December 2026** ([record](draft-version-guard.md)).
4. The Discovery engine (#239) and the screens (#241), merged. Built, tested and accepted by the founder on the Preview.
5. Places removed from Home to Buy Match. **Done in the app with #241, behind the flag.** The older Commute priority leaves Home to Buy Match in both scorers with its own change ([home-to-buy-commute.md](../home-to-buy-commute.md), migration 5 below).
6. An isolated Preview database, with VNext accepted there first. **Done, December 2026.**
7. Card-sized photo copies, cottage artwork and the held photo. **Done with #241.** #232's public-page branding is separate and does not hold up VNext.
8. Personality archetypes and rules. **Approved and built in #239.**
9. A redeploy: the flag is read by the server.

VNext takes precedence over `FLH_HOME_DISCOVERY_V9`, which is on in Production. It applies to Home to Buy only; rentals and investment searches ignore it. Where its migrations are missing, `loadHomeVision` reports `available: false` and V9 is shown.

## Migrations

| Order | Migration | Status | Check |
| --- | --- | --- | --- |
| 1 | `2026-12-24-personal-places-privacy.sql` | **Applied and verified**, 25 December 2026 | `personal-places-privacy-check.sql` |
| 2 | `2026-12-27-home-discovery-draft-version-guard.sql` | **Applied and verified**, 25 December 2026 | `home-discovery-draft-version-guard-check.sql` |
| 3 | `2026-12-25-no-garage-no-basement-match.sql` | Reported applied by the founder's status check, 30 December 2026. **Its full check is still to be run** | `no-garage-no-basement-match-check.sql` |
| 4 | `2026-12-26-home-discovery-vision.sql` | Reported applied by the founder's status check, 30 December 2026. **Its full check is still to be run** | `home-discovery-vision-check.sql` |
| 5 | `2026-12-31-home-to-buy-commute.sql` | Written, not applied. Right after its code | `home-to-buy-commute-check.sql` |
| 6 | Starting suggestions for co-buyers | Not written | |

Do not run 1 or 2 again, or 3 or 4 where their check is already fully true. Each one still to run needs its own approval.

## Release order

Each step needs approval. Stop at any result other than the one shown.

1. **Check Production.** Run the four checks above. All are read-only.

   | Check | Expect before 3 and 4 |
   | --- | --- |
   | Places privacy | First row `APPLIED AND VERIFIED` |
   | Draft guard | All 11 preflight and verification rows true |
   | None | 4 preflight rows true. Verification: "scorer body" false, "callable by signed-in users only" true. Note the two `info` counts |
   | Private storage | 8 preflight rows true, 6 verification rows false |

2. **Merge and deploy the code.** Nothing on screen changes, and the VNext flag stays unset. Check the deployment and the signed-out pages.
3. **Apply None.** Run the None check again: all 6 preflight and verification rows true. Then places privacy: `APPLIED AND VERIFIED`.
4. **Apply private storage.** Run its check again: all 14 preflight and verification rows true. Then places privacy and the draft guard, as in step 1.
5. **Stop.** The flag stays unset until the rest of "Before the VNext flag can be turned on" is done.

**Why this order.** The approved plan lists None as "migration first", because it assumed the code would include a screen that offers None. This package has no such screen, so the code can go first, as in the last two releases. The one exception is a buyer who typed exactly "No Garage" or "No Basement" as their own priority: their Match and Compare would differ until both the code and None are live. The None check counts them. **If either count is above 0, apply None first, as the plan says.**

**While it runs.** Private storage adds columns to one small table and waits at most 5 seconds for it. If it reports a lock timeout, or any other error, nothing was changed. After a lock timeout it can be run again; after any other error, stop.

Each migration is one transaction and can be run twice. `test/home-discovery-vnext-release-db.test.js` rehearses the whole sequence from Production's current state: every check at every step, every stored row and Compare score unchanged, the live Discovery still working, places still private, newer drafts still protected, and both rollbacks.

**Rollback:** None, re-apply `2026-12-10-garage-capacity-match.sql`. Private storage, drop the six functions and leave the columns and sequence, so no one's answers are lost.

## Going back to the older Discovery

If VNext is switched off after someone confirms, the older Discovery or Home Profile can still edit their places. `test/home-discovery-older-version-db.test.js` confirms all 36 featured preferences, both None choices, a custom preference, the essentials, all 20 lifestyle answers and a Home Personality through the VNext function, then adds, changes and removes places through each older screen's own code. Everything else stays exactly as stored, and only what the person changes, changes.

## Preview database

```bash
node scripts/build-preview-database-setup.mjs preview-setup.sql
```

After it, run these read-only checks there:

- `supabase/preview-access-check.sql`: the first row must say `ACCESS IS EXACTLY AS EXPECTED`. `scripts/build-preview-access-check.mjs` rewrites the file when a migration changes access.
- `supabase/preview-crypto-dependency-check.sql`: every row true. Hosted projects keep pgcrypto in the `extensions` schema, so its functions must not be in `public`. FLH uses only `gen_random_uuid()`, which PostgreSQL has built in.

It connects to nothing. The file stops at once if the project already has FLH tables or accounts. The founder ran it in the isolated `flh-preview` project, where every check passed in December 2026, the access check included. Vercel Preview now uses that project; the setup is in `preview.md` (#241).

Use a separate free Supabase project. The person who creates it runs the file once in that project's SQL Editor, then the checks for places privacy (expect `APPLIED AND VERIFIED`), None, private storage, the draft guard, home photos and floor plans. Connecting Vercel Preview to it is a separate, approved step. The file also restores the table access that Supabase stopped giving new projects in May 2026; without it, the app could not read anything. `test/preview-database-setup-db.test.js` builds an empty project with Supabase's current defaults and compares every table, column, sequence and function grant, row security setting, policy, trigger and bucket with a database built the way Production's was.

## Safeguard review

The storage check now compares the exact text of every constraint, the exact list of who may run each function, owners, policies, the revision sequence and function bodies. It fails on any difference.

| Tested in `test/home-vision-db.test.js` | Result |
| --- | --- |
| Record deleted, then made again by VNext or by V9; old number used to save or confirm | Refused, nothing changed |
| Old number used after deletion, with no new record | Refused, not brought back |
| Two devices at the same moment | First is kept, second is told |
| Every write on six kinds of rental and investment search, and on an unstated one, as organizer and co-buyer | Refused, nothing changed |
| The live V9 confirmation on the same searches | Still works |
| Explore First by organizer, Realtor, outsider, and a co-buyer with priorities | Refused |
| 28 deliberate mistakes in grants, constraints, owners, policies, sequence, functions and the draft guard | Check fails each time |
