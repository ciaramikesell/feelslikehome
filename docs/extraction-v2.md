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

## Multiline facts (screenshot OCR)

OCR returns a facts table in reading order, so a label and its value often land on separate lines. Before anything is read (`pairLines` in `listingExtraction.js`):

| Rule | Example | Result |
|---|---|---|
| A known label alone on its line, followed by one value-like line, is read as `Label: Value` | `Fireplace` / `None` | fireplace **No** |
| A bare known label with no clear value is dropped: it never states that the home has the feature | `Fireplace`, `• Deck`, `Basement:` at the end | Unknown |
| Two or more bare labels in a row (a two-column table read as all labels, then all values) are never paired | `Fireplace` `Pool` `Basement` / `None` `Yes` `Finished` | all Unknown |
| These are never a value: sentences, stats lines, addresses, other labels, headings and bullet items | `Fireplace` / "Fully fenced backyard with mature trees." | not paired; label dropped |
| In a labelled line, prose readers see only the value; the labelled-facts reader alone decides what it means | `Fireplace: Hardwood floors throughout` | Unknown (no longer a false Yes) |
| A lone number followed by a stats unit or a street line is joined | `4` / `bd`; `1234` / `Example Ln` | 4 bd; one address |
| A count and its unit must share a line | `Bedrooms: 4` / `Bathrooms: 2` | baths 2 (no longer read as "4 Bathrooms") |
| A bare label that is also a section heading stays a heading when nothing value-like follows | `Basement` / `Basement: Unfinished` | heading, then the labelled fact |

The 34-case listing-transcript acceptance checklist (synthetic) passes in full: `test/listing-extraction-multiline.test.js`, plus regressions for each failure mode.

Trade-off: a one-word bullet item that is only a label (`• Deck`, `• Fireplace`) no longer suggests the feature. A described item (`• Gas fireplace`, `• Wood deck`) still does.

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

`test/listing-extraction-v2.test.js` (19 tests) and `test/listing-extraction-multiline.test.js` (8 tests, including the 34-case acceptance checklist) cover:
- 32 stats/count layouts never becoming an address (A-E1);
- address conflicts and agreement with the address in the listing link;
- segmentation, portal estimates and past sales;
- portal facts lists, label synonyms and the full/half bathroom count;
- negation, absence, uncertainty, historical wording and conflicts;
- status, provenance and Match use;
- extraction leaving Match unchanged.

## Known limitations

- Precision and recall are measured on synthetic fixtures only. No founder-consented real transcripts yet (plan §R5 corpus), so A-E2's numeric thresholds and the A-E3 "≥ 25 of 72" target are **not yet measured**.
- A two-column table read as all labels, then all values, stays Unknown. Pairing those needs Vision bounding boxes (package 7), not text order.
- Measured on synthetic text only; real consented transcripts still need to be run against the checklist.
- Property tax, stories/levels, flooring, view, style, heating and kitchen-island-type interior features are read by the facts-list reader but not mapped to any field. They need package 5 destinations.
- Address finding is US-format only (state codes, 5-digit ZIP).
- Subjective-claim detection uses a fixed phrase list.
