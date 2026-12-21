# Package 5: Property Evidence & Match integration (technical specification)

**Status:** proposed for review. No code is changed by this document.
**Base:** `main` at `4ea4394` (Extraction V2, #224, merged).
**Constraints:** no migrations, no new subscriptions or realtime channels, no new paid API calls or endpoints, no feature-flag changes, no native work. Persistence reuses `homes.listing_import` (jsonb, already granted and covered by the homes RLS policy).

## 0. Inputs reviewed and one gap

| Input | Where | Used for |
|---|---|---|
| Extraction contract | `docs/extraction-v2.md` § "Contract for package 5"; `extractListingEvidence()` in `src/lib/extractListing.js` | Evidence item shape: `kind`, `matchUse`, `evidence`, `source`, `capturedAt`, `conflicts[]`, `claims[]` |
| Snapshot storage | `src/lib/importSnapshot.js`, `src/lib/homeProvenance.js`, `supabase/schema.sql:184-189` | `listing_import` is documented there as "immutable-at-edit… never canonical Home truth" |
| Shared and personal state | `src/lib/supabase/collaboration.js` (`SHARED_FIELDS`, `PERSONAL_FIELDS`, `saveHomeSharedFields`, `saveHomePersonalAndShared`) | Co-buyer independence |
| Match | `src/lib/matching.js` `computeMatch` | Unknown is not evaluated |
| RentCast | `src/app/api/import-listing/route.js`, `src/lib/lookupSession.js`, `src/lib/rentcast.js` | Conditional enrichment within existing limits |
| Prior audit | `docs/import-enrichment-v1-technical-product-design-audit.md` | "collect aggressively, promote conservatively" |

**Gap: the Share Once implementation plan (§R5, R7, R8, R10) and the PI-0 audit are not in this repository, in PR #224, or among the founder's artifacts available to this session.** This spec follows the brief's description of those sections: R7 is evidence persistence and provenance, R8 is conflicts, overrides and confirmations, and R10 is conditional RentCast enrichment. Before implementation starts, compare every acceptance criterion with those documents. Any difference is listed under "open decisions" (§9) and is not settled here.

## 1. Findings on current `main` that this package must fix or respect

1. **A stale copy can overwrite the snapshot.** `saveHomePersonalAndShared` writes the whole shared row, including `listing_import: home.listingImport || null` (`collaboration.js:1220`). That is safe as long as the snapshot is written once, at Add Home. Once evidence can be appended after saving, a co-buyer editing from an older copy would erase it.
2. **Disagreement between sources is hidden.** `combineImportResults` (`listingTextHomeFacts.js:620`) keeps the RentCast value whenever pasted text states a different one. The difference is never shown, so the buyer cannot know about it.
3. **`saveHomeSharedFields` can't write the snapshot.** It accepts only `SHARED_FIELDS`, and `listingImport` is not one of them. Evidence added from Home Facts after saving has no safe write path yet.
4. **Some facts are read but have nowhere to go.** Extraction V2 reads `hasHoa`, heating, property tax, stories, flooring, view and style but offers none of them. `hasHoa`, `heating`, `propertyTaxAnnual` and `homeLayout` already have shared columns. Flooring, view and style have none.
5. **Match is already safe for Unknown.** An unanswered `features:*` check, an empty shared fact and `false` (historical) are not evaluated. Package 5 must keep it that way; it changes no scoring rule.

## 2. Evidence persistence (R7)

### 2.1 Shape: `listing_import.evidence`, an additive key, version 1

```js
listing_import = {
  // existing keys, unchanged and still read: fields, listingFacts, descriptionFeatures,
  // pastedFacts, offeredFacts, pastedFields, source, importedAt, listing, sources
  evidence: {
    version: 1,
    captures: [{
      id,                 // 'cap_' + ISO time + short hash of (source, addressKey, extractionVersion)
      source,             // 'pasted_text' | 'share_text' | 'screenshot_ocr' | 'rentcast_property' | 'rentcast_listing'
      capturedAt,         // when the material was taken, from the contract
      addedAt, addedBy,   // server time of the append; user id of the member who added it
      extractionVersion,  // EXTRACTION_VERSION, or the RentCast normaliser's version
      addressKey,         // propertyAddressKey() of the capture's address; must equal the home's
      listingStatus,      // { value, capturedAt } or null
      setAside,           // counts only, as today
    }],
    items: [{
      id, captureId, concept, value,
      kind,               // 'reported_fact' | 'subjective_claim' (from the contract, never changed)
      matchUse,           // 'applied_field' | 'after_confirmation' | 'never'
      destination,        // { scope: 'shared', field } | { scope: 'personal', checkKey } | { scope: 'none' }
      evidence,           // the line or sentence, trimmed to 240 characters
    }],
    conflicts: [{
      concept,
      scope,              // 'within_capture' | 'across_captures'
      values: [{ value, captureId, evidence }],  // empty values for an unreadable contradiction
    }],
    reviews: {            // per member, holding concept keys and times only (no values); see §9 D-3
      [userId]: { dismissed: { [concept]: { captureId, at } } },
    },
  },
}
```

### 2.2 Rules

- **Pasted text is never stored.** Only the evidence line of each item is kept, at most 240 characters. History, similar-homes and agent blocks keep their counts only, as in Extraction V2.
- **Captures are append-only.** A capture and its items are never edited. Editing a home's facts never touches `evidence`.
- **Caps:** at most 6 captures; when a 7th arrives, the oldest capture with no confirmed items is dropped. At most 150 items and 30 conflicts. A full snapshot stays under 64 KB, which a unit test checks with a worst-case fixture.
- **Identity:** a capture whose `addressKey` is not the home's own (`propertyAddressKey`, strict identity from #211) is refused before writing. Text about another home, or text naming two homes, is never written.
- **Legacy snapshots:** a pure `evidenceView(listingImport)` gives one view of new and old snapshots. It reads `evidence` when present and otherwise derives items from `fields`, `pastedFacts`, `offeredFacts` and `descriptionFeatures`. Old snapshots are never rewritten. `fieldProvenance` keeps working unchanged on both.

### 2.3 Write path (no migration)

- **New helper:** `appendListingEvidence(supabase, homeId, capture)` in `collaboration.js`. It reads `id, updated_at, listing_import`, merges with a pure `mergeEvidence(current, capture)`, and updates with `.eq('updated_at', read.updated_at)`. On a lost race it tries again, at most 4 times, the same pattern `saveHomeSharedFields` already uses. It writes only `listing_import` and `updated_at`.
- **Fix for finding 1:** an update through `saveHomePersonalAndShared` no longer sends `listing_import`. Only an insert (Add Home) and `appendListingEvidence` write it. A regression test saves an edit from a stale copy and checks that evidence appended in between survives.
- **Add Home:** on insert, `listingImportSnapshot()` also writes `evidence` built from the same import result, so a new home's first capture lands in the same insert, as today.

## 3. Provenance

`homeProvenance.js` gains `factProvenance(home, field, { members })`. It extends `fieldProvenance` without changing its existing return values.

| State | Condition | Label (existing vocabulary, extended) |
|---|---|---|
| Unknown | The field is empty | **Unknown** (neutral, never "No") |
| From listing | The value equals an item from a capture | **From listing** · source ("Listing text", "Property record", "Listing feed") · date captured |
| Added by you or a co-buyer | Filled, and different from every item | **Added by you**, unchanged. Naming a co-buyer is decision D-2 |
| Listing differs | Filled, with an item stating a different value that the buyer hasn't dismissed | The label above plus a quiet note: "The listing says 3 (12 Dec)". This is informational, not a prompt (§4.3) |

Subjective claims are shown only as "The listing says…" and never carry a field label.

## 4. Conflicts and buyer overrides (R8)

### 4.1 Kinds of conflict

| Kind | Example | Handling |
|---|---|---|
| Within one capture | `Bedrooms: 3` beside "4 bd" | As in Extraction V2: nothing filled, the concept is Unknown, the conflict is stored with its lines |
| Across captures, same kind of source | Two pastes with different prices | The newer capture is offered as an update ("Listing now says $X, was $Y"). The value is never replaced automatically |
| Across source kinds | Pasted text says 4 beds; RentCast's property record says 3 | **Fixes finding 2.** If the field is empty, neither value fills it: the concept stays Unknown and a conflict choice is offered. If the field is already filled, its value stays and the other source's value is shown as "Listing differs" |
| Evidence against the buyer | The buyer entered 2 garage spaces; text says 3 | The buyer's value always stands. See §4.3 |

**Ranking sources:** sources are never ranked automatically to settle a conflict. Only the buyer, choosing between values, settles one. The single exception is the existing rule: `applied_field` basics fill **empty** fields when no other capture contradicts them.

### 4.2 Resolution

`ConflictChoice` (design foundation) shows each value with its source, date and evidence line, plus "Neither / I'll check". Choosing a value writes that shared field through `saveHomeSharedFields`, so concurrent edits are protected. "Neither" writes nothing and leaves the concept Unknown. The conflict entry stays in `evidence` as history; whether it is settled comes from the field's current value.

### 4.3 Overrides are sticky

- A value that differs from all evidence is the buyer's override.
- A later capture that repeats a value the buyer already overrode is **not offered again**. It shows only as the "Listing differs" note.
- A later capture with a **new** value (different from the override and from all earlier evidence) is offered once, as an update the buyer may take or ignore.
- Personal answers (`features:*` checks) follow the same rule inside the member's own `home_member_state.checks`. An existing answer, including `'no'`, is never offered for change (`hasRecordedAnswer`).

## 5. Co-buyer independence and Match

| Destination | Stored in | Who confirms | Effect on the co-buyer |
|---|---|---|---|
| Shared property fact (beds, `hasHoa`, `heating`, `homeLayout`, rental booleans…) | `homes` columns | Any decision-maker, as today | Both members' Match read the same fact, each against their own priorities. No change to how shared facts already behave |
| Personal criterion answer (`features:Fireplace`, `features:Finished basement`…) | `home_member_state.checks` of the confirming member only | Each member separately | **None.** The co-buyer gets their own suggestion from the same evidence. An answer is never copied between members |
| Dismissal | `evidence.reviews[userId]` | That member | None. A dismissal is not an answer, and the concept stays Unknown for that member |

**Invariants, each backed by a test:**

- **I-1, Unknown is not a mismatch.** Unconfirmed items, conflicts, dismissals, claims, stale or superseded captures and hedged or historical statements never produce a `met: false` and never enter the denominator. This is a property test over random evidence sets, with `computeMatch` run before and after.
- **I-2, independence.** Member A confirms a personal concept; B's `computeMatch` result is identical before and after. A confirms a shared fact; B's result changes only through that fact's own criterion.
- **I-3, no automatic application.** No code path writes a `check` or a shared field from `after_confirmation` evidence without an explicit buyer action (Use, Confirm, or a conflict choice). This is enforced by a static test over the write helpers' call sites, and by a constant `EXTRACTED_FACTS_AUTO_APPLY = false` in `propertyEvidence.js`. The constant is code, not a runtime flag, and a test checks it stays false. Changing it is a separate, founder-approved change made after G-1 (§8).
- **I-4, no scoring change.** The `computeMatch` source and its existing tests are unchanged, and every Match snapshot test in `test/` passes without being updated.

## 6. Prioritized confirmations

`prioritizeConfirmations({ evidence, home, priorities, checks, userId })` is a pure function giving each member their own ordered list:

1. **Conflicts on a selected priority**, must-have before important before nice-to-have.
2. **Items that answer a selected priority still Unknown for this member**, by tier. An explicit negative on a must-have ranks first in its tier: it is the most decision-relevant thing the listing can say.
3. **Updates** (a newer capture states a new value for a field that came from the listing).
4. **Home Facts with no selected priority** (heating, `hasHoa`, tax…).

Excluded: claims, `matchUse: 'never'`, items already answered or dismissed by this member, and items whose concept is in conflict (the conflict is shown instead).

**Presentation:** the top 3 appear as `ConfirmCard`s in the Add Home review and at the top of Home Facts. The rest sit behind "More from the listing (n)". Ties break deterministically by the priority catalogue's order. The order is recomputed from the stored state each time and is not stored.

**New destinations from Extraction V2 (finding 4), all existing columns:**

- `hasHoa` goes to the `hasHoa` column.
- Heating goes to `heating`.
- Property tax goes to `propertyTaxAnnual` / `propertyTaxYear`, only when a year is stated.
- Stories goes to `homeLayout`, only for the three exact concepts the audit allows.
- Flooring, view and style have no column, so they appear only as "The listing says…" and never enter Match.

## 7. Conditional RentCast enrichment (R10)

Pasted, shared or OCR text calls the existing `/api/import-listing` only when **all** of these hold:

1. The text's address resolved (`address.status === 'found'`, no address conflict) and is bound to this draft or home (`listingTextIdentity` / `pastedTextFits`).
2. At least one basic that the member's selected priorities need (price or rent, beds, baths, sqft, lot, garage, property type) is still Unknown after the text, **or** the snapshot has no RentCast capture for this `addressKey`.
3. There is no RentCast result already in the session (`lookupCacheKey`) and no saved `rentcast_*` capture with the same `addressKey`.
4. The existing guards allow it: `SESSION_LOOKUP_LIMIT`, the per-user `createLookupLimiter`, `BUSY_COOLDOWN_MS`.
5. The buyer is in Add Home or has tapped "Check property records" in Home Facts. Nothing runs in the background, on load, on opening Home Facts, or for a co-buyer viewing the home.

The RentCast result becomes a capture (`rentcast_property` and/or `rentcast_listing`) and goes through §4 like any other source, so it fills only empty fields and is never ranked above pasted text. There is no new endpoint, no AVM or value endpoint, and nothing new is cached server-side. If the text already supplies every needed basic, **no call is made**, so the call count is at most today's and usually lower.

**Tests and QA use fixtures only:** `fetch` is stubbed, and QA runs with the existing local fixture mode. A test fails if a network request to RentCast is attempted.

## 8. Gates that stay in place

- **G-1, real-device transcripts.** Before `EXTRACTED_FACTS_AUTO_APPLY` changes or any `after_confirmation` item is applied without a tap, founder-consented real-device transcripts (plan §R5 corpus) must be run against the 34-case checklist and the A-E2/A-E3 thresholds, with results recorded. This package ships with the gate closed.
- **G-2:** two-column OCR stays in package 7, along with all screenshot and Vision work and the native share extension.

## 9. Open decisions for review

- **D-1:** check §2–§7 against Share Once §R7, §R8, §R10 and the PI-0 audit, which this session could not reach.
- **D-2:** should provenance name the co-buyer who added or confirmed a shared fact ("Added by Sam")? The proposal keeps "Added by you" and records `addedBy` only on captures.
- **D-3:** dismissals in the shared snapshot (`evidence.reviews[userId]`) are visible to the co-buyer through the shared row: concept keys and times only, no values. Option: keep dismissals in client storage only (not synced across devices). The recommendation is the snapshot, for cross-device consistency.
- **D-4:** caps (6 captures, 150 items, 240 characters per line). Should anything persist from screenshot OCR at all before package 7?
- **D-5:** should "Check property records" from Home Facts on a saved home ship in this package, or only conditional enrichment within Add Home?

## 10. Proposed implementation scope (four PRs, each mergeable on its own)

| PR | Contents | Main files |
|---|---|---|
| **5a: Evidence store** | `propertyEvidence.js` (`captureFromExtraction`, `captureFromRentCast`, `mergeEvidence`, `evidenceView`, caps, identity check); `appendListingEvidence`; remove `listing_import` from update writes; `listingImportSnapshot` writes `evidence` | `src/lib/propertyEvidence.js` (new), `importSnapshot.js`, `supabase/collaboration.js` |
| **5b: Conflicts, overrides and provenance** | Cross-source conflict detection (replaces the silent pick in `combineImportResults`); sticky overrides; `factProvenance`; `ConflictChoice` in Add Home and Home Facts | `listingTextHomeFacts.js`, `homeProvenance.js`, `HomeModal.jsx`, `HomeFacts.jsx` |
| **5c: Prioritized confirmations** | `prioritizeConfirmations`; top 3 plus "More from the listing"; new destinations (`hasHoa`, heating, tax, layout); per-member dismissals | `propertyEvidence.js`, `listingTextAnswers.js`, `HomeFacts.jsx`, `HomeOverlay.jsx` |
| **5d: Conditional enrichment** | `shouldEnrichFromRentCast()` (pure) wired into Add Home's paste path; RentCast result becomes a capture | `lookupSession.js`, `HomeModal.jsx` |

Out of scope: migrations, RLS or grant changes, realtime, new API routes, Match scoring, flags, iOS or native code, OCR, AI extraction.

## 11. Acceptance criteria

**Persistence and provenance**
- [ ] AC-1: a paste saved in Add Home produces one capture with items, conflicts and claims. The raw text is not in the stored JSON, which a test checks with a sentinel string.
- [ ] AC-2: evidence appended by member A survives member B saving an edit from a copy loaded earlier (regression for finding 1).
- [ ] AC-3: two concurrent `appendListingEvidence` calls both land: the optimistic `updated_at` loop is tested with a stub that loses the first race.
- [ ] AC-4: a capture for a different `addressKey` is refused and nothing is written.
- [ ] AC-5: a worst-case snapshot is under 64 KB, and the caps drop the oldest unconfirmed capture first.
- [ ] AC-6: every pre-package snapshot fixture yields the same `fieldProvenance` results as on `main`.

**Conflicts and overrides**
- [ ] AC-7: text and RentCast disagree on an empty field: the field stays empty, Match shows "Not evaluated yet" for it, and a conflict choice offers both values with their sources.
- [ ] AC-8: after the buyer chooses, the field holds that value with "From listing" and its source. "Neither" leaves it Unknown.
- [ ] AC-9: a buyer's override is never offered for replacement by a later capture repeating the old value. A capture with a new value is offered exactly once.
- [ ] AC-10: an existing personal answer, including `'no'`, is never offered for change.

**Match safety and co-buyers**
- [ ] AC-11 (I-1): a property test confirms evidence without confirmation never changes any member's `computeMatch` output.
- [ ] AC-12 (I-2): a personal confirmation by A leaves B's Match result unchanged, which is verified in a two-member DB test with real Postgres.
- [ ] AC-13 (I-3): no write of `checks` or a shared field happens without a buyer action, and `EXTRACTED_FACTS_AUTO_APPLY === false`.
- [ ] AC-14 (I-4): `computeMatch` is unchanged and all existing Match tests pass without being updated.

**Prioritized confirmations**
- [ ] AC-15: ordering follows §6 for a fixture of must-have, important and nice-to-have priorities, with deterministic ties.
- [ ] AC-16: claims, `never` items, items already answered and dismissed items are never listed. Dismissing one item hides it for that member only.
- [ ] AC-17: `hasHoa`, heating, tax (with year) and layout are offered and write their existing columns. Flooring, view and style appear only as "The listing says…".

**Conditional RentCast**
- [ ] AC-18: text that supplies every needed basic results in zero lookups, and text missing a needed basic results in one.
- [ ] AC-19: no lookup happens for an unresolved or conflicting address, for text about another home, when a matching result is already cached or saved, or when an existing limit applies.
- [ ] AC-20: opening a saved home or Home Facts, or viewing as a co-buyer, makes no lookup. No test or QA script sends a live RentCast request.

**Release hygiene**
- [ ] AC-21: `npm test` passes. On `main` today that is 2182 tests: 1795 pass, 0 fail, 387 skipped without Postgres. The DB-backed suite also passes with Postgres, and `next build` passes.
- [ ] AC-22: browser QA on a 390 px viewport and on desktop, with fixtures, for paste-to-confirm, conflict choice and two-member independence, with screenshots in `docs/property-evidence-screenshots/`.
- [ ] AC-23: the diff has no file under `supabase/migrations/`, no `.sql`, no `ios/` and no flag or env change, which a CI-style check script verifies.
