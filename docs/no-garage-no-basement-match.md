# No garage, no basement

"None" for garage and basement in Home Discovery's Basics: a buyer who wants a home **without** one. Founder-approved, migration included. The UI is behind `FLH_HOME_DISCOVERY_V9` (off).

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

## 3. Choosing it

- None stands alone. It replaces a minimum capacity and a garage type, or Full, Finished and Walkout; choosing any of those replaces None. Leaving None brings back the garage type it had just replaced.
- In the Home Profile and "Add your own", choosing No garage beside a garage (or a capacity), or No basement beside a basement, is refused with the reason. Typing a garage capacity in the Home Profile replaces No garage and says so before anything is saved.
- If two places were edited separately and a profile ends up holding both, both are shown and can be removed. Nothing is dropped silently.

## 4. Migration

`supabase/migrations/2026-12-24-no-garage-no-basement-match.sql` replaces the Compare scorer's body: the 2026-12-10 body plus the two readings. Same signature, access check and grants. No table, column or row is touched. Re-runnable.

**It has not been applied to any live database.** Order:

1. Run `supabase/no-garage-no-basement-match-check.sql`. Every `preflight` row must be ok.
2. Apply the migration.
3. Run the check again. Every `preflight` and `verification` row must be ok.
4. Only then turn on `FLH_HOME_DISCOVERY_V9` in that environment.

**If the flag is on before the migration** (a Preview, for example), a buyer's own Match answers None from the Home Facts while co-buyer Compare shows it as Unknown. Nothing stored is wrong, and applying the migration corrects it.

**Rollback.** Re-apply `supabase/migrations/2026-12-10-garage-capacity-match.sql`. Compare then treats both as Unknown unless the participant answered. No preference is lost. Rolling back the code keeps both too: every earlier Discovery version reads an unfinished draft or a confirmed profile that holds them and keeps their level (checked), though its Match can then answer them only from the buyer's own Yes or No.

## 5. Limits

- The property-record lookup is unchanged. It asks for garage facts when a buyer wants a garage, not when they want none, so No garage may stay Unknown until the fact is recorded some other way. Changing that could affect paid lookups and needs its own approval.
- My Search can still add a garage or a basement beside None; both are then scored.
