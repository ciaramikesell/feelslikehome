# Home Discovery: older versions never overwrite newer drafts

**Release this before any VNext draft can exist in Production.** Drafts at version 1 or 2, which is every draft today, behave exactly as before. It does not depend on PR #236.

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
- If PR #233's version 3 drafts were ever released, their confirmation would need the same declaration.

## For review: a confirmed draft can be replaced

Protection covers drafts **in progress**. Once confirmed, the answers are saved in their own places, and the draft row is only a record. A new round or a Home Profile edit of places replaces it, as today. Protecting it too would stop people from editing places if VNext were ever switched off.

Tested both ways: after a VNext confirmation, editing places in the older Discovery or in Home Profile leaves all 36 featured preferences, both None choices, every level, the lifestyle answers and the Home Personality exactly as they were. Only what the person changes, changes.

## Release

Each step needs approval. The app and the migration are safe in either order; both must be live before VNext drafts.

1. Run `supabase/home-discovery-draft-version-guard-check.sql`. Every `preflight` row must be true and "drafts above version 2" must be 0.
2. Merge and deploy the app change.
3. Apply the migration.
4. Run the check again. Every `preflight` and `verification` row must be true.

**Rollback:** drop the trigger, then the function (statements are in the migration's header). Never after VNext drafts exist.

## Tests

`test/home-discovery-draft-version-guard-db.test.js`: the problem without the guard; refused saves, confirmations and deletes by direct call; this app version with and without the guard; Home Profile; today's drafts unchanged; two people on one search; account and search deletion; and 12 deliberate mistakes that the check must catch.
