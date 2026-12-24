# Isolated Preview database: cost and configuration

Status: approved in principle. **Nothing has been created or changed.**

## Why

Preview and Production share one Supabase database and the same Google, RentCast and Geocodio keys. Any Preview can read and write real accounts, and can spend money.

## Options

Prices are from Supabase's [pricing](https://supabase.com/pricing), [compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute) and [branching](https://supabase.com/docs/guides/platform/manage-your-usage/branching) pages, read through web search results on 24 December 2026. Confirm them in the dashboard before approving.

| Option | Estimated cost | Suits | Limits |
| --- | --- | --- | --- |
| **A. Separate Free project** (recommended to start) | $0 a month | Preview QA with invented accounts | Pauses after a week without activity; 2 active Free projects allowed, so check one is available |
| B. Second project in a Pro organization | About $10 a month more on Micro compute, if already on Pro. Two Micro projects on Pro come to about $35 a month in total | A Preview that must always be on | Needs Pro ($25 a month) |
| C. Supabase preview branches | $0.01344 an hour each: about $10 a month if one runs all the time | A database per pull request | Pro pricing; not covered by the spend cap |

**To confirm first:** which Supabase plan Production is on. That was not visible to this work.

Vercel should cost nothing extra: this needs only separate Preview values for existing variables.

## Configuration

**Supabase**

1. New project in Production's region, with a new database password. Copy no customer data.
2. Run one prepared script: `supabase/schema.sql`, then the later migrations in the order listed in `test/support/supabaseDb.mjs`, then the `home-photos` bucket. `scripts/build-preview-database-setup.mjs` (PR #236) writes it. The script stops at once if the project already has FLH tables or accounts, so it cannot run in Production by mistake. It was tested on an empty local database.
3. Run `home-photos-storage-check.sql`, `home-floor-plans-verification.sql` and `personal-places-privacy-check.sql`. The last must say `APPLIED AND VERIFIED`. Also run `no-garage-no-basement-match-check.sql` and `home-discovery-vision-check.sql`; every preflight and verification row must be true.
4. Authentication: site URL and redirect URLs for Preview addresses only, email confirmation as in Production, a separate email sender or none.
5. Create invented accounts: organizer, co-buyer, Realtor and outsider.

**Vercel** (Preview scope only; Production values are not touched)

| Variable | Preview value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | The new project. Remove Preview from the shared entry, which leaves Production's value alone, then add a Preview one |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The new project's publishable key |
| `GOOGLE_ROUTES_API_KEY`, `GOOGLE_GEOCODING_API_KEY`, `RENTCAST_API_KEY`, Geocodio key | Leave out at first, so Preview cannot make paid requests; later, separate low-limit keys |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAP_ID` | Separate key limited to Preview addresses, or none |
| `FLH_*` flags | Set for Preview, starting equal to Production |

Changing a variable affects new deployments only. The 89 Previews that existed on 24 December 2026 keep using the Production database. They open only for people signed in to the Vercel team; delete them once the new Preview works.

**Until this exists:** the project's Ignored Build Step skips Previews of the PR #234 and #235 branches. Any other branch still builds a Preview on the Production database, so add new branches to that rule before pushing them. Return the setting to its default when Preview has its own database.

## Done when

- A new Preview shows only invented accounts, and a Production account cannot sign in there.
- A test save on Preview appears in the new project and not in Production.
- Production's variables and deployment are unchanged.

## Undo

Delete the Preview values and the Preview project. Production is not involved. Do not point Preview back at Production.
