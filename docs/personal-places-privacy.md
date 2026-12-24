# Personal places are private

A buyer's places (label, address, coordinates, drive-time limit) and the drive
times to them belong to the person who entered them. Co-buyers and Realtors
never receive them. The app already said "These places are private to you"; this
makes it true below the interface.

## What was shared, and what closes it

| Where | Who could read it | Now |
| --- | --- | --- |
| `commute_destinations` rows (table policy) | A connected Realtor: label, address, coordinates, limit | Own rows only |
| `resolve_collaborator_search_context` | The co-buyer, and a connected Realtor: label, address, limit | `commute_destinations` is always `[]` |
| Older copy inside `search_member_priorities.priorities` at `location.commuteDestinations` | The co-buyer (through that function); a Realtor (table policy) | Removed from everything another person receives; the table is own rows only |
| Map and My Search | The co-buyer: places drawn on the shared map; a count in My Search | Never loaded; own places only |

Already private, and now covered by tests: `/api/commute` (each person's own
places only), Home Discovery's private destinations and drafts, and
`searches.priorities`, which no signed-in person can select.

A connected Realtor still reads current buyers' priorities, through
`resolve_realtor_buyer_priorities`: same membership rule, places removed.

## Release order

Each step needs founder approval. Do not start one until the step before it has
the result shown.

1. **Remove the Preview guard.** Take `vercel.json` out of the branch (see
   "Preview guard"), and confirm the pull request no longer lists it.
2. **Check Production.** Run `supabase/personal-places-privacy-check.sql` in the
   SQL Editor. It is one read-only SELECT that returns counts, never personal
   data. The first row must say `READY TO APPLY`.
3. **Release the code.** Merge the pull request. Wait until the Production
   deployment is ready and its commit is the merge commit. This works against
   the old database, and the app stops sending places to anyone else.
4. **Smoke-test.** As a buyer: Map, My Search, a home, Compare. As a Realtor:
   a client's priorities still show.
5. **Apply the migration**,
   `supabase/migrations/2026-12-24-personal-places-privacy.sql`, as one paste.
   It commits completely or not at all. Until it is applied, a direct database
   API call can still read places: the code alone does not close the gap.
6. **Check again.** The first row must say `APPLIED AND VERIFIED`.
7. Repeat step 4.

### If the check says STOP

Do not continue. Rows with `ok = false` say why. The check recognises exact
policies, function bodies, security settings and grants; anything else stops the
release rather than passing it.

- `required`: Production differs from the repository. Reconcile it first
  (docs/production-schema-drift-repair.md).
- `review`, AMBIGUOUS OWNERSHIP above 0: a person must review those rows before
  release. Never reassign, merge or share them automatically. Until resolved,
  each place stays private to the person its row names.
- `neither the expected state before ... nor after`: something is half-applied
  or edited by hand.

Applying step 5 before step 3 leaks nothing, but a Realtor would see empty
buyer priorities until the code is deployed.

### Preview guard

Preview deployments use the Production database, so `vercel.json` on this branch
turns off automatic deployments for this branch alone. It must not reach `main`.
Vercel reads the file from the pushed commit, so removing it would itself start
a Preview. First set the project's Ignored Build Step to skip everything except
Production, or point Preview at its own database; then remove the file.

## Rollback

- Before the migration: roll the app back freely.
- After it: keep this app version or later. If the app must go back further,
  Realtors see empty buyer priorities; nothing else breaks. Prefer that to
  restoring the old policies, which would reopen the gap.
- No row is rewritten or deleted, so there is no data to restore.

## Ownership of older places

No structural ambiguity was found. `commute_destinations.user_id` is required.
The September backfill gave copies in `searches.priorities` to the search owner,
the only person who could write that column, and copies in a member's document to
that member. The migration therefore reassigns nothing. The check reports counts
to confirm this on real data, including an `AMBIGUOUS OWNERSHIP` row. Anything
above 0 stops the release for review.

A person who has left a search keeps their own places there, visible only to them.

## Scoring

Match and Compare are unchanged: neither ever used another person's places. The
older Commute criterion still counts wherever it counted before. Retiring it is
part of Home Discovery VNext.

## How it is tested

- `test/personal-places-privacy-db.test.js` (real Postgres): every table, and
  every function in the API by exact signature, called as owner, co-buyer,
  Realtor, former Realtor and outsider. A new function or signature fails the
  test until it is added. There are no views. The check is run against 40 altered
  databases and must stop on each.
- `scripts/qa/personal-places-privacy-e2e.mjs`: signed-in browser run on local
  data, on the migrated and the unmigrated database. It searches everything the
  app sends the browser for another person's places.
