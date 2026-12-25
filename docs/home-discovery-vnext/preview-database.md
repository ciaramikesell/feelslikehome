# Isolated Preview database: cost and configuration

Status: option A, a separate free project, is the preferred choice. No paid resources are authorized. **Nothing has been created or changed.**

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

**Supabase** (option A). Do these in order.

1. In the Supabase dashboard, check that the organization is on the Free plan and has a free project slot. If it asks for payment, stop.
2. Create a project named `flh-preview` in Production's region, with a new database password. Copy no customer data.
3. Check the project name at the top of the page says `flh-preview`. Open SQL Editor, paste all of `FLH-Preview-Database-Setup.sql` and run it once. It ends with no error. If the editor refuses it for size, run the file with `psql` and the project's connection string instead.
   - `STOP: this project already has FLH tables or accounts` means the wrong project is open. Nothing was changed.
   - After any other error, do not run it again on that project. Delete the new project and start over.
4. Run these read-only checks, one at a time:

| Check | Expect |
| --- | --- |
| `FLH-Preview-Access-Check.sql` | First row: `ACCESS IS EXACTLY AS EXPECTED` |
| `personal-places-privacy-check.sql` | First row: `APPLIED AND VERIFIED` |
| `no-garage-no-basement-match-check.sql` | All 6 preflight and verification rows true |
| `home-discovery-vision-check.sql` | All 14 preflight and verification rows true |
| `home-discovery-draft-version-guard-check.sql` | All 11 preflight and verification rows true |
| `home-photos-storage-check.sql`, `home-floor-plans-verification.sql` | Every row true |

   If the access check says `STOP`, keep the rows it lists and connect nothing. A difference can be something Supabase itself adds to new projects, so have it reviewed before changing anything.
5. Authentication: site URL and redirect URLs for Preview addresses only, email confirmation as in Production, and Supabase's built-in email or none.
6. Create invented accounts: organizer, co-buyer, Realtor and outsider.

`scripts/build-preview-database-setup.mjs` (PR #236) writes the setup file from the repository. The current copy, rebuilt on 25 December 2026, applies the migrations in Production's order, draft version guard included. Replace any earlier copy of the setup file, the access check and the checks above. It ran on an empty local database set up like a new Supabase project, and has not run on Supabase itself. The access check compares table, column, sequence and function grants, row security, policies, triggers and storage buckets with what the schema expects.

New Supabase projects [stopped giving the app access to new tables by default](https://supabase.com/changelog/45329) in May 2026. The file sets that access itself, so the matching dashboard option can be left as it is.

**Vercel** (Preview scope only; Production values are not touched)

| Variable | Preview value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | The new project. Remove Preview from the shared entry, which leaves Production's value alone, then add a Preview one |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The new project's publishable key |
| `GOOGLE_ROUTES_API_KEY`, `GOOGLE_GEOCODING_API_KEY`, `RENTCAST_API_KEY`, Geocodio key | Leave out at first, so Preview cannot make paid requests; later, separate low-limit keys |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAP_ID` | Separate key limited to Preview addresses, or none |
| `FLH_*` flags | Set for Preview, starting equal to Production |

Changing a variable affects new deployments only. The 89 Previews that existed on 24 December 2026 keep using the Production database. They open only for people signed in to the Vercel team; delete them once the new Preview works.

**Until this exists:** the project's Ignored Build Step skips Previews of the PR #235 and #236 branches. Any other branch still builds a Preview on the Production database, so add new branches to that rule before pushing them. Return the setting to its default when Preview has its own database.

## Done when

- A new Preview shows only invented accounts, and a Production account cannot sign in there.
- A test save on Preview appears in the new project and not in Production.
- Production's variables and deployment are unchanged.

## Undo

Delete the Preview values and the Preview project. Production is not involved. Do not point Preview back at Production.
