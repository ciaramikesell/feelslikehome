# Home Discovery VNext: release

31 December 2026. **VNext is officially released on the web.** Every step is done, and the founder's Production acceptance review passed on desktop and iPhone. See [Activation](#activation).

## Activation

Approved by the founder and done on 31 December 2026 (1 January 2027, 03:09 UTC).

| Check | Result |
| --- | --- |
| Production database | None, private storage, places privacy, draft guard and Commute checks all pass, run by the founder. The migrations were not repeated |
| Flag | `FLH_HOME_DISCOVERY_VNEXT=on` added for Production only. `FLH_HOME_DISCOVERY_V9` stays on |
| Deployment | `dpl_9BYsgu2xv2MDpjuam2Bmd1Uh2Kou`, a fresh build of `d703e15` ([#242](https://github.com/ciaramikesell/feelslikehome/pull/242) and [#243](https://github.com/ciaramikesell/feelslikehome/pull/243) included), serving `feelslikehome.app` |
| Database address | The live site uses the Production project, `kglzvorpbgbgzqyrfxcn` |
| Signed out | Sign-in and For Realtors open. My Homes, Discovery and Home Profile ask for sign-in |
| Errors | None recorded just after activation |
| Signed in, maps, drive times, listing lookup, collaboration, installed iPhone app | Passed in the founder's acceptance review |
| Sharing from the Zillow iPhone app | Feels Like Home is not offered. This is in the native app, not VNext, and is tracked separately |

## Before starting: Production's real state

**Result, 30 December 2026, run by the founder:** lines 1, 2 and 3 `APPLIED`; lines 4, 5 and 6 `0`. The earlier record said the first two were not applied, so step 5's checks must be run in Production before step 6.

In Supabase, check that the project is **Production**, open SQL Editor and run this. It only reads.

```sql
-- READ-ONLY. One SELECT: writes nothing, returns statuses and counts only.
with
scorer as (
  select md5(replace(p.prosrc, chr(13), '')) as body from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'resolve_cobuyer_compare_perspectives'
),
storage as (
  select
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'home_discovery_private_context'
      and column_name in ('lifestyle_answers', 'discovery_path', 'home_personality', 'personality_calculated_at', 'vision_revision')) as cols,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('home_to_buy_document', 'require_home_to_buy', 'lock_home_vision', 'apply_home_vision', 'save_home_vision', 'confirm_home_discovery_vnext')) as fns
),
guard as (
  select count(*) as n from pg_trigger where tgname = 'home_discovery_drafts_version_guard' and tgenabled = 'O' and tgrelid = to_regclass('public.home_discovery_drafts')
),
documents as (
  select user_id, priorities from public.search_member_priorities
  union all
  select user_id, priorities from public.searches
)
select 1 as line, 'None scoring (2026-12-25)' as item,
  case when (select count(*) from scorer) <> 1 then 'STOP: unexpected number of versions'
       when (select body from scorer) in ('4b7a48f4d10d8cf6194c0f43fb9b48e0', 'b43bbedd04365f9ea18880feb8080d5e') then 'APPLIED'
       when (select body from scorer) = 'abee645ea1373afe974e5a52458e9458' then 'NOT APPLIED'
       else 'STOP: unrecognised version' end as status
union all select 2, 'Private storage (2026-12-26)',
  (select case when cols = 5 and fns = 6 then 'APPLIED' when cols = 0 and fns = 0 then 'NOT APPLIED' else 'STOP: partly applied' end from storage)
union all select 3, 'Draft version guard (2026-12-27)', (select case when n = 1 then 'APPLIED' else 'STOP: missing' end from guard)
union all select 4, 'People who already want no garage or no basement', (select count(distinct user_id)::text from documents
  where coalesce(priorities #>> '{exterior,tiers,No Garage}', 'dontcare') <> 'dontcare' or coalesce(priorities #>> '{features,tiers,No Basement}', 'dontcare') <> 'dontcare')
union all select 5, 'People with an older Commute priority', (select count(distinct user_id)::text from documents
  where coalesce(priorities #>> '{location,tiers,Commute}', 'dontcare') <> 'dontcare')
union all select 6, 'Preview test accounts here (must be 0)', (select count(*)::text from auth.users where email like '%@flh-preview.test')
order by line;
```

| Line | Expect | Otherwise |
| --- | --- | --- |
| 1, 2 | `APPLIED` or `NOT APPLIED` | `APPLIED`: skip that migration, and run its check from step 5. `STOP`: stop |
| 3 | `APPLIED` | Stop |
| 4 | `0` | Above 0: do step 5's None migration before step 3 |
| 5 | Any number | People who chose the older Commute priority. It stops counting with step 5a |
| 6 | `0` | Stop |

It is a quick status. The full checks named in step 5 decide whether a migration can run and whether it worked.

## Order

Use **merge commits**, not squash. #241 contains #239's commits, so squashing #239 would make them appear twice. Each merge deploys Production by itself; wait for it and check sign-in and My Homes before the next.

Steps 1 to 4 and 7 were done on 30 December 2026, and 5 to 6 on 31 December, each checked in Production before the next.

| Step | What | What customers notice |
| --- | --- | --- |
| 1 | Merge [#240](https://github.com/ciaramikesell/feelslikehome/pull/240): database checks and tests | Nothing |
| 2 | Merge [#239](https://github.com/ciaramikesell/feelslikehome/pull/239): the engine. Nothing uses it yet | Nothing |
| 3 | Change [#241](https://github.com/ciaramikesell/feelslikehome/pull/241)'s base to main, check that only its own changes remain, then merge | See "Not behind the flag" |
| 4 | Merge [#235](https://github.com/ciaramikesell/feelslikehome/pull/235): documents | Nothing |
| 5 | In Production, run the None and private storage checks, and either migration only if its check says it is missing | Nothing |
| 5a | Merge the [Commute change](../home-to-buy-commute.md), then run its migration between its checks | Home to Buy only: Commute stops counting. Line 5 above says how many people chose it |
| 6 | Set `FLH_HOME_DISCOVERY_VNEXT=on` for Production and redeploy | VNext, for everyone buying a home |
| 7 | Close #232 and #233, keeping both branches | Nothing |

**Step 5, exactly.** Files are in `supabase/` on main. If a check already shows every row true, skip its migration.

1. `no-garage-no-basement-match-check.sql`: 4 preflight rows true.
2. `migrations/2026-12-25-no-garage-no-basement-match.sql`, then the check again: all 6 rows true.
3. `home-discovery-vision-check.sql`: 8 preflight rows true.
4. `migrations/2026-12-26-home-discovery-vision.sql`, then the check again: all 14 rows true.
5. `personal-places-privacy-check.sql`: first row `APPLIED AND VERIFIED`.

A lock timeout changes nothing and can be tried again. After any other error, stop.

**Step 6 has no gradual option.** The flag covers every Home to Buy search at once. Leave `FLH_HOME_DISCOVERY_V9` on, because it is what customers return to if VNext is turned off. Afterwards check, with a founder account: Discovery opens, a home's Match, drive times on a card, and Home Profile. Maps, drive times and listing lookup have never been tested with VNext on a hosted site, because the Preview has no keys for them.

## Not behind the flag

These reach everyone at step 3:

- **Realtors** see each buyer's own Match, named, in place of one percentage. That figure was the organizer's priorities scored without anyone's saved answers, so it could be badly wrong.
- **Invitations** stop saying that personal places are shared.
- Realtor priority colours match the rest of the app, and Compare no longer shows "NaN sqft".

## Match before and after

| | Today, and after step 3 | After step 6, Home to Buy |
| --- | --- | --- |
| A place with a drive-time limit | Counts in that buyer's own Match | Does not count |
| What a Realtor or co-buyer sees | Leaves the place out, so it can differ from the buyer's own figure | Also leaves it out, so places no longer cause a difference |
| The older Commute rating | Counts once a home is rated, until step 5a | Does not count, once step 5a is done |
| Rentals and investments | Unchanged | Unchanged |

## Undoing it

- **After step 6:** remove the flag and redeploy. The older Discovery and Home Profile return, confirmed priorities stay valid, and VNext drafts are left alone.
- **After step 5a:** return the app to the previous deployment and re-apply `2026-12-25-no-garage-no-basement-match.sql`. Nothing saved is lost.
- **After step 5:** normally leave both in place; nothing uses them without the flag. None can be put back with `2026-12-10-garage-capacity-match.sql`.
- **After step 3:** return Production to the previous deployment in Vercel. That also brings back the incorrect Realtor figure.
- Never undo the places privacy or draft guard migrations.

## Checked

29 December 2026, on main with #240, #239, #241 and #235 merged in that order. No conflicts.

- 2,531 tests pass with a real Postgres and 2,012 without; none fail. The production build passes.
- **VNext on:** ten signed-in journeys in a browser on a local database, and nine in-memory ones.
- **VNext off,** with Production's flags and neither VNext migration: the buyer's Match on six sample homes is the same as on main. For one of them, main showed a Realtor 100% where the buyer saw 60%; both now read 60%.
- The status query above was tried before, between and after the two migrations, and with one partly applied.
- **Not checked:** Production's database itself, a real phone, and maps or drive times with VNext on a hosted site.
