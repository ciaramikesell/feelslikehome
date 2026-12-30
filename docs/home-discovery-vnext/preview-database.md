# Isolated Preview database: cost and configuration

**Status, 29 December 2026: in use.** Option A was chosen: a separate free project, `flh-preview`.

- The founder ran the setup file there, and every check below passed. The first access check reported 42 differences. All came from the check, not the database ([PR #240](https://github.com/ciaramikesell/feelslikehome/pull/240)).
- Vercel Preview has its own database address and key. The Google, RentCast and Geocodio keys are Production and Development only, so Preview has no maps, drive times or listing lookup.
- A Preview build of the VNext branch stops if a paid key is present or the database is Production's ([PR #241](https://github.com/ciaramikesell/feelslikehome/pull/241)). Other branches get that check once #241 is merged.
- Four test accounts and the sample homes are in place. Keep them. How to use them is in `preview.md` (#241).

The rest of this page records the choice and the setup.

## Why

Until December 2026, Preview and Production shared one Supabase database and the same Google, RentCast and Geocodio keys. Any Preview could read and write real accounts, and could spend money. Previews built before the change still use the old settings.

## Options

Prices are from Supabase's [pricing](https://supabase.com/pricing), [compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute) and [branching](https://supabase.com/docs/guides/platform/manage-your-usage/branching) pages, read through web search results on 24 December 2026. Confirm them in the dashboard before approving.

| Option | Estimated cost | Suits | Limits |
| --- | --- | --- | --- |
| **A. Separate Free project** (recommended to start) | $0 a month | Preview QA with invented accounts | Pauses after a week without activity; 2 active Free projects allowed, so check one is available |
| B. Second project in a Pro organization | About $10 a month more on Micro compute, if already on Pro. Two Micro projects on Pro come to about $35 a month in total | A Preview that must always be on | Needs Pro ($25 a month) |
| C. Supabase preview branches | $0.01344 an hour each: about $10 a month if one runs all the time | A database per pull request | Pro pricing; not covered by the spend cap |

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
| `home-to-buy-commute-check.sql` | All 5 preflight and verification rows true. On a project set up before 31 December 2026, "scorer body" is false until that migration runs |
| `home-discovery-draft-version-guard-check.sql` | All 11 preflight and verification rows true |
| `home-photos-storage-check.sql`, `home-floor-plans-verification.sql` | Every row true |

   If the access check says `STOP`, keep the rows it lists and connect nothing. A difference can be something Supabase itself adds to new projects, so have it reviewed before changing anything.
5. Authentication: site URL and redirect URLs for Preview addresses only, email confirmation as in Production, and Supabase's built-in email or none.
6. Create invented accounts: organizer, co-buyer, Realtor and outsider.

`scripts/build-preview-database-setup.mjs` (PR #236) writes the setup file from the repository. The current copy, rebuilt on 25 December 2026, applies the migrations in Production's order, draft version guard included. Replace any earlier copy of the setup file, the access check and the checks above. It has run on an empty local database set up like a new Supabase project, and on `flh-preview`. The access check compares table, column, sequence and function grants, row security, policies, triggers and storage buckets with what the schema expects.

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

**Still to do:** the project's Ignored Build Step skipped Previews of branches that would have used Production's database. Once #241 is merged and carries the build check, it can return to its default.

## Done when

- A new Preview shows only invented accounts, and a Production account cannot sign in there.
- A test save on Preview appears in the new project and not in Production.
- Production's variables and deployment are unchanged.

## Undo

Delete the Preview values and the Preview project. Production is not involved. Do not point Preview back at Production.
