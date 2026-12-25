# Home Discovery: older versions never overwrite newer drafts

**Released and closed, 25 December 2026.** The code went live with [PR #237](https://github.com/ciaramikesell/feelslikehome/pull/237), and the migration is applied in Production. Two read-only checks confirmed it:

- **Draft guard:** all 11 preflight and verification rows true; no malformed, incompatible or unfinished newer draft.
- **Places privacy**, run again afterwards: `APPLIED AND VERIFIED`.

No draft was changed. The rest of this page is the record. Drafts at version 1 or 2 behave exactly as before.

## The problem

The app reads a saved draft by dropping every field it does not know, then saves what is left. Once VNext saves richer drafts, an old tab, an old deployment or a rolled-back app would erase those answers. A test reproduces this on the database as it is today.

## Two layers

| Layer | What it does | What it covers |
| --- | --- | --- |
| Database: `2026-12-27-home-discovery-draft-version-guard.sql` | Refuses an older save, confirmation or direct delete of a newer draft in progress | Tabs already open, old deployments, rollbacks, direct function calls |
| App: `homeDiscoveryDrafts.js` | Recognizes a newer draft and never opens, saves, confirms or discards it | The same, before the migration is applied; and a clear message |

A buyer who meets a newer draft sees **Refresh to keep going**, with a Refresh button and a way to their homes. Their answers and confirmed preferences are unchanged. In Home Profile, editing places waits, as it does today for any unfinished Discovery.

Tabs opened before this release show their existing "couldn't open" or "couldn't save" message instead. Nothing is lost.

## Rules for VNext

- VNext drafts are **version 4**. PR #233 used 3 and is not merged.
- `confirm_home_discovery_draft` can confirm version 2 or lower. VNext's own function declares version 4 first; PR #236 already does.
- Signed-in people can't delete a VNext draft in progress directly. If VNext offers "start over", it needs its own function.
- PR #233's version 3 is retired. Nothing may write it again.

## For review: a confirmed draft can be replaced

Protection covers drafts **in progress**. Once confirmed, the answers are saved in their own places, and the draft row is only a record. A new round or a Home Profile edit of places replaces it, as today. Protecting it too would stop people from editing places if VNext were ever switched off.

Tested both ways: after a VNext confirmation, editing places in the older Discovery or in Home Profile leaves all 36 featured preferences, both None choices, every level, the lifestyle answers and the Home Personality exactly as they were. Only what the person changes, changes.

## The version 3 draft in Production

PR #233's Preview used the Production database. Discovery was on there from 24 December 2026, 02:13 UTC, and one person confirmed a version 3 draft. The founder's read-only query showed that it is confirmed, every pick is in their saved preferences, and it holds no VNext answers.

- **It stays exactly as it is.** The guard never applies to a confirmed draft. As with any confirmed draft, its owner's next Discovery round or places edit replaces it; their preferences stay.
- **It is compatible with version 4.** A VNext draft can start over it, and an older version then can't overwrite that.
- **An unfinished version 3 draft would not be safe.** Its owner would be asked to refresh, and PR #233 could no longer confirm it. That Preview deployment and its flag were deleted before the migration.

The check accepts none or one such draft. It fails on an unfinished draft above version 2, a second version 3 draft, anything above version 3, a missing or malformed version, or a version 3 draft that PR #233 would not have written or whose picks are not all saved. Never change a draft to make it pass.

## Release (completed)

Each step needed approval. The app and the migration are safe in either order; both must be live before VNext drafts.

1. Delete PR #233's Preview deployment that has Discovery on, and its branch-only flag.
2. Run `supabase/home-discovery-draft-version-guard-check.sql`. All 8 `preflight` rows must be true. The 3 `verification` rows are false until step 4.
3. Merge and deploy the app change.
4. Apply the migration.
5. Run the check again. All 11 `preflight` and `verification` rows must be true.

Run the check again right before steps 3 and 4 if time has passed. Once VNext saves version 4 drafts, "no draft is above version 3" is false by design.

**Rollback:** drop the trigger, then the function (statements are in the migration's header). Never after VNext drafts exist.

## Tests

`test/home-discovery-draft-version-guard-db.test.js`: the problem without the guard; refused saves, confirmations and deletes by direct call; this app version with and without the guard; Home Profile; today's drafts unchanged; two people on one search; account and search deletion; 12 deliberate mistakes that the check must catch; the stored drafts the preflight accepts and rejects; and the version 3 draft before and after the migration.
