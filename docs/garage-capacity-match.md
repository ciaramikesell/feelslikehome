# Minimum garage spaces

An optional buyer requirement: "at least N garage spaces". It is an approved Home Discovery V9 numerical essential (Screen 1). This change adds its storage, its scoring in both Match scorers, and its place in the dormant Discovery draft. There is no UI. `FLH_HOME_DISCOVERY_V9` stays off, and nothing in the app writes the requirement yet.

## 1. Storage

`priorities.garageSpacesMin = { value, tier }` in the participant's own confirmed document (`search_member_priorities`), beside `bedsMin` and the other numeric essentials.

- **Absent unless answered.** The key is deliberately not in `defaultPriorities`. Existing documents never gain it: they normalize, save and score exactly as before. A malformed stored value is dropped.
- **A requirement only with a positive number** at Must Have, Important or Nice to Have.
- **Per participant.** Each owner and co-buyer has their own minimum, or none. There is no household value.

## 2. The home fact it reads

No new property fact. It reuses the two existing garage Home Facts, `homes.garage_spaces` and `homes.garage_type`. They are filled by:

- the RentCast import (`features.garageSpaces`, a number);
- listing-text suggestions, which a person must accept;
- Home Facts editing.

`garageCapacityReading` (`src/lib/homeFactCriteria.js`) reads them with the existing `garageSpacesCount` rules:

| Home facts | Capacity |
|---|---|
| One count (`2`, `2 car`, `2.5`) | That many spaces |
| `3+`, `2 or more` | A lower bound: at least that many |
| `0`, `none`, `no garage`, or type None with no count | **0: a confirmed "no garage"** |
| Type None with a count above 0, or Attached / Detached with 0 | A contradiction: Unknown |
| Type Attached / Detached with no count | Unknown. A type never implies a count |
| Blank, several numbers (`1-2`), a word (`Attached`), or a negation beside a number | Unknown |

## 3. Scoring

The rules match minimum bedrooms:

- **Met** when the known capacity is at or above the minimum.
- **Missed** when the known capacity is below the minimum. Partial credit is spaces ÷ minimum, so confirmed zero scores 0.
- **Unknown** when the capacity is Unknown, or when a lower bound is below the minimum (`3+` against a minimum of 4). Unknown is never scored and never counts as a miss.

**Garage presence is counted once:**

| The buyer has | Scored |
|---|---|
| A minimum, and no Garage criterion | The capacity |
| A minimum, and Garage with **Any** type at the same level or below | The capacity only. It already requires a garage, so the Garage line is not added |
| A minimum, and Garage with **Any** type at a **higher** level | Both, each at its own level. For example, "a garage is a Must Have; 3 spaces would be nice". A 2-car garage never fails the Must Have |
| A minimum, and Garage **Attached** or **Detached** | Both. The type requirement keeps exactly its existing semantics |
| No minimum | Garage exactly as before |

**Parity.** `computeMatch` (`src/lib/matching.js`) and the co-buyer Compare scorer (`resolve_cobuyer_compare_perspectives`) apply the same rules. `test/garage-capacity-match-db.test.js` checks that both buyers get the same pct, selected count and evaluated count for 16 garage readings across 8 preference combinations. There is no blended household scoring.

## 4. Home Discovery (dormant)

`garageSpacesMin` is a sixth Screen 1 essential in `src/lib/homeDiscoveryDraft.js`. It follows the essentials policy:

- A firm number is Must Have.
- A flexible number gets the existing level. A buyer without the key gets the default, Nice to Have, the same as bathrooms and square footage.
- An unanswered field writes nothing.
- A confirmed Must Have is lowered only by `relaxFirmRequirement`.

The private-draft, conflict, atomic-confirmation and per-participant guarantees are unchanged. A competing edit to the minimum is a conflict like any essential. The Garage presets never create a minimum.

## 5. Migration

`supabase/migrations/2026-12-10-garage-capacity-match.sql` replaces the Compare scorer's body. It is the 2026-11-16 body plus the capacity reading, the capacity criterion and the counted-once rule.

- **No other changes.** The signature, SECURITY DEFINER setting, empty `search_path`, access check and grants are unchanged. No table, column or row is touched. It is re-runnable.

**Deployment order:**

1. Run `supabase/garage-capacity-match-check.sql` in the Production SQL Editor. Every `preflight` row must be ok. It recognizes the expected 2026-11-16 scorer by fingerprint, and reports an unrecognized body.
2. Apply the migration.
3. Run the check again. Every `preflight` and `verification` row must be ok.
4. Activate the Home Discovery UI only after step 3, in a later PR. Until a document holds `garageSpacesMin`, the old and new scorers give identical results. Before activation, the `info` row must show 0 documents with a minimum.

**Compatibility.** The app and the migration can deploy in either order while no document holds the key. Nothing writes it until the Discovery UI ships.

**Rollback.** Re-apply `supabase/migrations/2026-11-16-home-facts-match-fulfillment.sql`. Do this only while the check's `info` row shows 0 documents with a minimum; otherwise Compare stops scoring those buyers' minimum while their own Match still does. The tests exercise the rollback.
