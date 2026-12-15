# Deterministic Extraction V2 (delivery package 4)

Pure JavaScript. No network, storage, AI, paid API or database change. Implements the extraction part of the Share Once plan (§R5) for pasted text today. The same engine is meant to run on text shared from other apps and on on-device OCR text later.

## What changed

| Area | Before | Now |
|---|---|---|
| Address | First line starting with a number (`/^\d+\s+\S+/`), so "4 bd 2.5 ba 2,140 sqft" became the address | `findListingAddress`: a street number, a name, and a street suffix or a `City, ST 12345` tail. Stats, price, count and phone lines are rejected. A following "City, ST ZIP" line is joined. Two different addresses are a **conflict**, so no address is filled. Agreement with the address in the listing link is preferred |
| Page structure | Whole text read as one | `segmentListingText` sets aside price/sale/tax history, "Similar / Nearby homes", payment calculators, portal estimates (Zestimate, Redfin Estimate) and agent blocks. The same applies to single "Last sold for…" and estimate lines. Only counts of set-aside lines are reported, never their content |
| Portal facts lists | Only a few `Label: value` forms by accident | `readLabeledFacts`: about 30 RESO-aligned label groups ("Bedrooms", "Full / Half bathrooms", "Basement", "Cooling", "Laundry", "Garage spaces", "Parking features", "Fireplace features", "Pool features", "Fencing", "Patio and porch", "Has HOA", "Appliances", "Interior features", "Primary bedroom level", "Home type"…). Labels are read by meaning, not by any site's markup |
| Negation | Prose only | Also labelled values: `Basement: None`, `Fireplaces: 0`, `Has HOA: No`, `Garage: None`; "no longer has a pool" |
| Uncertainty | Prose hedges | A labelled value's hedge now counts too ("Fireplace: Decorative", "Basement: Buyer to verify", "Pool: Possible", "Bedrooms: 4?"). Before, the colon cut the value off from its hedge |
| Historical references | "formerly", "previously", "used to", "removed" | Also "originally", "once had", "filled in", "torn out", "was converted / enclosed". History blocks are never status, price or address |
| Conflicts | Per concept in prose | Labelled vs prose (e.g. `Fencing: None` beside "Fully fenced yard"), labelled vs header (`Bedrooms: 3` beside "4 bd"), two addresses and two statuses all stay **Unknown** and are reported |
| Bathrooms | First "N ba" | Full + half stated separately give the exact count (2 + 1 → 2.5). A header that counts a half bath as whole ("3 ba") agrees with that count |
| Status | Not read | `readListingStatus`: active, coming soon, pending, contingent, under contract, sold or off market, with `capturedAt` |
| Subjective claims | Not separated | `subjectiveClaims`: "move-in ready", "great schools" and similar phrases are kept as "the listing says". They are never an answer and never used by Match |

## Contract for package 5 (Property Evidence)

`extractListingEvidence(text, { capturedAt, searchType, urlAddress, source })` in `src/lib/extractListing.js` returns:

- `address`, `status`, `facts[]`, `claims[]`, `conflicts[]`, `setAside` (counts) and `portalEstimateMentioned`.
- Every item carries `kind`, `matchUse`, `evidence` (the line or sentence that says it), `source` and `capturedAt`.
- `kind` is `reported_fact` or `subjective_claim`. Deterministic extraction never produces `inferred_suggestion`, and `personal_observation` comes only from the buyer.
- `matchUse`:
  - `applied_field`: basic listing fields, applied to empty fields only, as today.
  - `after_confirmation`: features and Home Facts. They are offered, and Match uses them only after the buyer confirms.
  - `never`: claims.

## How Match is protected

- Unknown is not a mismatch. A concept the text never states is absent; only an explicit negative is a No. There is a property test for this.
- Hedged, possible, historical, shared and conflicting statements produce nothing.
- No new path writes a buyer answer or a Home Fact. Labelled facts reach the buyer through the existing suggestion flows (`suggestListingAnswers`, `suggestHomeFacts`), which require the buyer's "Use" or "Confirm" and fill only empty fields.
- `hasHoa` is reported by the engine but not yet offered in the UI; that is package 5.

## Tests

`test/listing-extraction-v2.test.js` (19 tests) covers:
- 32 stats/count layouts never becoming an address (A-E1);
- address conflicts and agreement with the address in the listing link;
- segmentation, portal estimates and past sales;
- portal facts lists, label synonyms and the full/half bathroom count;
- negation, absence, uncertainty, historical wording and conflicts;
- status, provenance and Match use;
- extraction leaving Match unchanged.

## Known limitations

- Precision and recall are measured on synthetic fixtures only. No founder-consented real transcripts yet (plan §R5 corpus), so A-E2's numeric thresholds and the A-E3 "≥ 25 of 72" target are **not yet measured**.
- Labels must be on one line as `Label: Value`. A label and value on separate OCR lines are not paired yet.
- Property tax, stories/levels, flooring, view, style, heating and kitchen-island-type interior features are read by the facts-list reader but not mapped to any field. They need package 5 destinations.
- Address finding is US-format only (state codes, 5-digit ZIP).
- Subjective-claim detection uses a fixed phrase list.
