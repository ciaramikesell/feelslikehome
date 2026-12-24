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

1. Run `supabase/personal-places-privacy-check.sql` (read-only, counts only).
   Continue only if every `required` row is true.
2. Deploy the app code. It works against the old database, and it already stops
   the app from sending places to anyone else.
3. Apply `supabase/migrations/2026-12-24-personal-places-privacy.sql`. Until
   then, a Realtor or co-buyer calling the database API directly can still read
   places: the code alone does not close the gap.
4. Run the check again. Every `required` and `state` row should be true.

Applying step 3 before step 2 leaks nothing, but a Realtor would see empty
buyer priorities until the code is deployed.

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
to confirm this on real data, including an `AMBIGUOUS OWNERSHIP` row. If it is
not 0, places are still private to the person each row names; review those rows
before proposing any reassignment.

A person who has left a search keeps their own places there, visible only to them.

## Scoring

Match and Compare are unchanged: neither ever used another person's places. The
older Commute criterion still counts wherever it counted before. Retiring it is
part of Home Discovery VNext.
