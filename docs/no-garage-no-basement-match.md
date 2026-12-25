# No garage, no basement

"None" for garage and basement in Home Discovery's Basics: a buyer who wants a home **without** one. The scoring is approved and included here. **Nothing offers either choice yet**: the screens come with Home Discovery VNext. Home to Buy only; rental and investment searches score exactly as before.

## 1. Stored as

Two ordinary Yes / No preferences in the participant's own document, at Must Have, Important or Nice to Have like any other: `exterior:No Garage` and `features:No Basement`. **Any** is still stored as nothing at all, so "no preference" and "wants none" can never be confused. No existing document gains either one.

## 2. How a home answers

The buyer's own Yes or No comes first, as always. Otherwise the existing Home Facts answer. No new fact is needed.

| Home Facts | No garage | No basement |
|---|---|---|
| Confirmed none (garage type None or 0 spaces; basement condition or style None) | Met | Met |
| Confirmed present (attached, detached or a count above 0; any basement condition or style) | Missed | Missed |
| Two facts that contradict each other (type None with 2 spaces; condition None with a walkout) | Unknown | Unknown |
| Nothing recorded, or text that isn't a clear count | Unknown | Unknown |

Unknown is never scored: silence about a garage or a basement never confirms there isn't one. Weights and every other criterion are unchanged.

**Parity.** `src/lib/homeFactCriteria.js` (a buyer's own Match) and `resolve_cobuyer_compare_perspectives` (co-buyer Compare) apply the same table. `test/no-garage-no-basement-match-db.test.js` checks every garage type with every kind of count, every basement condition with every style, and own answers over facts, against real PostgreSQL, for both buyers.

## 3. Choosing it (rules for the screens, not built here)

- None stands alone. It replaces a minimum capacity and a garage type, or any kind of basement; choosing any of those replaces None.
- Where both are already saved, both are shown and the buyer decides. Nothing is dropped silently.

The exact conflicts are in `VNEXT_ABSENCES` (`src/lib/homeDiscoveryVNextCatalog.js`).

## 4. Migration

`supabase/migrations/2026-12-25-no-garage-no-basement-match.sql` replaces the Compare scorer's body: the 2026-12-10 body plus the two readings. Same signature, access check and grants. No table, column or row is touched. Re-runnable.

**It has not been applied to any live database.** Its place in the release is in [foundations](home-discovery-vnext/foundations.md#release-order). Order:

1. Run `supabase/no-garage-no-basement-match-check.sql`. Every `preflight` row must be ok.
2. Apply the migration.
3. Run the check again. Every `preflight` and `verification` row must be ok.
4. Only then may a screen offer either choice.

**If the code is live before the migration**, only someone who typed exactly "No Garage" or "No Basement" as their own priority could see a difference: their own Match would answer it from the Home Facts while Compare still shows Unknown. The check counts these documents (two `info` rows). When both are 0, the order does not matter.

**Rollback.** Re-apply `supabase/migrations/2026-12-10-garage-capacity-match.sql`. Compare then treats both as Unknown unless the participant answered. No preference is lost.

## 5. Limits

- The property-record lookup is unchanged. It asks for garage facts when a buyer wants a garage, not when they want none, so No garage may stay Unknown until the fact is recorded some other way. Changing that could affect paid lookups and needs its own approval.
- My Search can still add a garage or a basement beside None; both are then scored.
