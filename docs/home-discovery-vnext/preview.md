# Home Discovery VNext: the interactive Preview

A Vercel Preview of `claude/vnext-screens`, on its own database, where the whole
Discovery can be tried with invented people and sample homes. Production is never
involved: its database, settings and flags stay as they are.

## What keeps it apart

- Preview has no Production database settings and no paid keys (map, drive times,
  listing lookup). Drive times and listing lookup are therefore unavailable there.
- **A Preview build stops** if a paid key is present, if the database is not the
  one named in `FLH_PREVIEW_DATABASE` or is Production's, or if the key is not a publishable one
  (`src/lib/previewEnvironment.mjs`). Production builds are not affected.
- Both SQL files below stop, changing nothing, if any account's email does not
  end in `@flh-preview.test`.

## Setting it up, in order

1. **Accounts.** In the Preview project: Authentication → Users → Add user →
   Create new user, with Auto Confirm User ticked. Make four, each with a password
   you choose: `organizer@flh-preview.test`, `cobuyer@flh-preview.test`,
   `realtor@flh-preview.test`, `outsider@flh-preview.test`.
2. **Sample homes.** SQL Editor: run `supabase/preview-sample-data.sql`.
3. **Test saves and separation.** SQL Editor: run
   `supabase/preview-isolation-check.sql`. All 15 rows must say `PASS`. It undoes
   its own test saves.
4. **Production has none of them.** In the *Production* project, this read-only
   query must say `0`:
   ```sql
   select count(*) from auth.users where email like '%@flh-preview.test';
   ```
5. **Vercel.** First check the project name at the top of Supabase says the
   Preview project, not Production. Settings → Environment Variables, each for **Preview only**:

   | Name | Value, from the Preview project |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Its Project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Its publishable key, starting `sb_publishable_` |
   | `FLH_PREVIEW_DATABASE` | The 20 letters before `.supabase.co` in that URL |

   Never the secret or `service_role` key.
6. Only then: `FLH_HOME_DISCOVERY_VNEXT=on` and `FLH_ONBOARDING_V3=on` for this
   branch's Previews, and this branch comes off the build-skip rule.

## What to try

| Sign in as | Try |
| --- | --- |
| Organizer | Quick or Full, then My Homes: each sample home's Match follows the answers. Home Profile: change something and look again |
| Co-buyer | Invite them from Home Profile → My Priorities → Search Team, open the invitation link as them (a private window), then Explore First, above the questions. The homes show no Match, and one Start my Discovery banner, until they finish their own Discovery |
| Realtor | Invite them as a Realtor. They see the homes and each buyer's own Match, never the places, lifestyle answers or personality |
| Outsider | A separate search. Nothing of the household's |

To start a person again, delete their account and repeat steps 1 and 2.

## The same journeys, automated

`scripts/visual/vnext-live-e2e.mjs` runs them in a browser on the real pages,
database functions and access rules, on a throwaway local database.
