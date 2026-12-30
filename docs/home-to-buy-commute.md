# Commute and Home to Buy Match

31 December 2026. For someone buying a home, travel is private and informational: it never changes a Match. This removes the last part that still did, the older **Commute** priority. Decisions 2, 16 and 17 in the [technical plan](home-discovery-vnext/technical-plan.md).

## What changes

| | Home to Buy | Rentals and investments |
| --- | --- | --- |
| Commute as a chosen priority | Not counted, at any level | Counts exactly as before |
| A 1 to 5 Commute rating on a home | Kept, not counted | Counts exactly as before |
| The choice, the ratings, saved places and limits | Kept as they are | Kept as they are |
| Drive times, and the My Homes filter for them | Unchanged | Unchanged |

It applies wherever a Home to Buy Match appears: My Homes, Home Details, Compare (your own Match and your co-buyer's), the map, and a Realtor's view of each buyer. A Realtor no longer sees Commute listed among a Home to Buy buyer's priorities.

Typing "Commute" as your own feature now points to Places instead of adding something that can't be answered. VNext already did this.

**This is not behind the VNext flag.** The database cannot read the flag, so a flag would let two people see different scores for the same home. A drive-time limit on a private place still counts for a buyer while VNext is off, as today; turning VNext on is what stops that.

**Who would notice:** anyone buying a home who chose Commute and rated a home for it. The founder's status check on 30 December 2026 counted 0 people with a Commute priority.

## How

- App: `location:Commute` joins the retired Home to Buy criteria in `src/lib/constants.js`, which `computeMatch` and every list of priorities already follow.
- Database: `supabase/migrations/2026-12-31-home-to-buy-commute.sql` adds the same key to the same list in the co-buyer Compare scorer. Nothing else in the function changes, and it changes no table, row or permission.

## Release

Needs approval to merge, then separately to run the migration.

1. In Production, run `supabase/home-to-buy-commute-check.sql`. It only reads. All 3 preflight rows are true, and "scorer body" is false.
   - "Not 2026-12-25" means the None migration is missing. Stop and apply that first.
   - The `info` rows count people who chose Commute.
2. Merge and wait for the deployment.
3. Run the migration, then the check again: all 5 preflight and verification rows true.

Between steps 2 and 3, the only possible difference is in Compare, for a person counted in step 1 who has also rated a home for Commute.

**Undo:** return the app to the previous deployment and re-apply `2026-12-25-no-garage-no-basement-match.sql`. Every choice and rating is still there.

## Checked

- `test/home-to-buy-commute-db.test.js`, on a real Postgres: My Homes, Compare and the Realtor's view agree for both buyers, whatever the level or rating. Rental and investment Compare scores are identical before and after. No stored row changes, and the rollback restores every score.
- `test/home-to-buy-commute.test.js`: the same in the app, plus places over their limit, the drive-time filter and typed "Commute".
- `test/home-discovery-vnext-release-db.test.js`: the migration in its place in the release sequence.
- The app before and after, over 7,168 combinations of search, level, rating, answer and drive time: only Home to Buy searches that chose Commute differ.
