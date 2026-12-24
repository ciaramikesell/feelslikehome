# Home Discovery VNext: foundations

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
- **The None migration has a new date** (25 December, was 24), so file order is apply order after the places privacy migration.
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
- A second device gets a conflict, never a silent overwrite.
- Explore First is refused for the search's owner.
- Personality names are checked for shape only, because the archetypes are not approved.

## Photos

All 56 choices have a photo, mapped by exact file name. Formats are recorded from the file itself: `single-floor-living.jpg` is really AVIF, and many older `.webp` files are JPEG or PNG. No upload was renamed, changed or removed.

**On hold:** `lifestyle-quiet-secluded.jpg` has a visible Northwest Multiple Listing Service watermark. Replace it, or confirm the right to use it, before any screen shows it.

**To look at**

- `energy-efficient-home.jpg` is computer-made.
- `guest-bedroom-private-bathroom.avif` does not clearly show a bathroom.
- `accessibility-features.jpg` shows only a wide entry.
- `lifestyle-preparing-for-empty-nest.jpg` has black bars.
- 18 originals are under 800 px wide; the smallest is `lifestyle-connected-community.png` at 420.

**Settled from the images:** `front-porch.webp` shows a covered porch. The multigenerational `.jpg` is the family photo used in the approved design; the `.avif` stays unused.

**Cottage artwork:** the founder is exporting it from Figma. This package needs none and has no placeholder.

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

1. Places privacy migration applied and verified.
2. None and private storage migrations applied and verified.
3. A Discovery that refuses newer drafts instead of overwriting them, live before any VNext draft exists.
4. The Discovery engine, then every screen package.
5. Commute removed from Home to Buy Match, reviewed separately.
6. An isolated Preview database, with VNext accepted there first.
7. PR #232's branding, card-sized photo copies, the cottage artwork and the held photo.
8. Approved personality archetypes and rules.
9. A redeploy: the flag is read by the server.

VNext takes precedence over `FLH_HOME_DISCOVERY_V9`, which is on in Production. It applies to Home to Buy only; rentals and investment searches ignore it. Where its migrations are missing, `loadHomeVision` reports `available: false` and V9 is shown.

## Migrations

None has been applied anywhere but local test databases. Each needs its own approval. Run its check before and after.

| Order | Migration | Check |
| --- | --- | --- |
| 1 | `2026-12-24-personal-places-privacy.sql` | `personal-places-privacy-check.sql` |
| 2 | `2026-12-25-no-garage-no-basement-match.sql` | `no-garage-no-basement-match-check.sql` |
| 3 | `2026-12-26-home-discovery-vision.sql` | `home-discovery-vision-check.sql` |
| 4 | Commute removal in Compare, Home to Buy only (not written) | |
| 5 | Starting suggestions for co-buyers (not written) | |

This code is safe before 2 and 3: no screen offers None or uses the storage. The one exception is a buyer who typed exactly "No Garage" or "No Basement" as their own priority. The None check counts them; if there are any, apply 2 first.

**Rollback:** 2, re-apply `2026-12-10-garage-capacity-match.sql`. 3, drop the three functions and leave the columns, so no one's answers are lost.

## Preview database

```bash
node scripts/build-preview-database-setup.mjs preview-setup.sql
```

It connects to nothing. The file stops at once if the project already has FLH tables or accounts. Nothing has been created.
