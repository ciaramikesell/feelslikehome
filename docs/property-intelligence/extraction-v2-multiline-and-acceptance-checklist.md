# Extraction V2 (PR #224): multiline limitations and listing-transcript acceptance checklist

**Status (2026-12-16):** the multiline correction was authorised and is on PR #224 at head `105ca5cb54151dc9a94f30737aa2cd9673a548bd`. **All 34 checklist cases now pass** (`test/listing-extraction-multiline.test.js`).

The *#224 before* columns below record the original head, `e2e7d6bd66a02d169f0c67072e8a34e1041edeae`, measured on 2026-12-15: **28 of 34**. An earlier version of this document said "27 of 33"; that was a counting error, and there are 34 cases. All text is synthetic.

## 1. Why this matters

Screenshot OCR rarely keeps a portal's facts list as `Label: Value` on one line. Apple Vision returns text in reading order, block by block. A two-column facts table often comes back in one of three ways:
- a label on one line and its value on the next;
- all the labels, then all the values;
- a value list wrapped across lines.

PR #224 reads labelled facts only when the label and value share a line.

## 2. Measured behaviour

The same text was run through current main and through PR #224.

| Layout | Example | Main | PR #224 | Correct result |
|---|---|---|---|---|---|
| Same line | `Fireplace: None` | fireplace **No** | fireplace **No** | No |
| Label line, then value line | `Fireplace` / `None` | fireplace **Yes** ✗ | fireplace **Yes** ✗ | No |
| Label with colon, value next line | `Basement:` / `Finished` | basement Yes (bare label) | nothing | finished basement |
| Two columns (labels, then values) | `Fireplace` `Pool` `Basement` / `None` `None` `None` | fireplace **Yes** ✗, basement Yes ✗ | fireplace **Yes** ✗ | No, No, No (or Unknown) |
| Value list wrapped | `Interior features: Walk-In Closet(s), Kitchen` / `Island, Walk-In Pantry` | walk-in closet, walk-in pantry (via prose) | same | same |
| Labelled None, then prose Yes, multiline | `Fencing` / `None` / `Fully fenced backyard.` | fenced yard **Yes** ✗ | fenced yard **Yes** ✗ | conflict, so Unknown |
| Header stats one token per line | `4` / `bd` / `2.5` / `ba` / `2,140` / `sqft` | 4 bd, 2.5 ba, 2140 sqft | same | same |
| Street, then City/ST/ZIP | `1234 Example Ln` / `Ann Arbor, MI 48104` | `1234 Example Ln` only (first numbered line) | joined into one address | joined |
| House number on its own line | `1234` / `Example Ln` / `Ann Arbor, MI 48104` | no address | no address | one address |

### The risk to fix first: a bare label becomes a false Yes

When a label stands alone on its line (`Fireplace`, `Basement`), the prose reader sees the word with no negation next to it and reads it as a mention. The `None` on the next line is a separate scope, so it never negates it.

- **Already true on main, and PR #224 does not make it worse.** On these layouts #224 removes the bare-label Basement Yes that main produced. It does not remove the Fireplace one.
- **What contains it today:**
  - Feature answers are only ever *suggested*. The buyer must press Confirm before Match uses them, and nothing is scored automatically.
  - The suggestion shows its evidence (`Fireplace`), which a careful buyer would question.
- **Why it still matters:** a confident-looking wrong suggestion undermines trust. With screenshot OCR it would be common.

### Other gaps on separate lines
- Labelled values are not paired, so `Bedrooms` / `4` fills nothing (unless the header stats line supplies it).
- Home Facts suggestions (basement condition, laundry location, garage type) need same-line labels.
- An address split after the house number is not found. That is safe: Places Autocomplete is the fallback.

## 3. Fix (steps 1–3 and 5 implemented on #224 at `105ca5c`; step 4 remains package 7)

1. **Orphan-label guard.** A line that is only a known facts-list label is never prose evidence. This removes every false Yes above.
2. **Line pairing.** A known label alone on its line (with or without a colon), followed by a short value-like line that is not itself a known label, is read as `Label: Value`. The negation, hedge and conflict rules then apply as on one line.
3. **Wrap joining.** A labelled value ending in a comma, or followed by a line that continues the list (no label, starts with a capital word, under about 40 characters), is joined to it.
4. **Two-column layouts, with native OCR (package 7).** Pair labels and values by their **bounding boxes** from Vision (same row, label left of value), not by text order. Text order alone cannot pair them reliably, so until then a run of labels followed by a run of values stays Unknown.
5. **Address.** Join a lone house number with the following street line when that line has a street suffix.

Each step becomes a checklist item below that must pass. None needs a new dependency, network access or a database change.

## 4. Listing-transcript acceptance checklist

**How to use it with real transcripts:**
1. Capture the screenshots on the phone and transcribe them (or later, use on-device OCR).
2. Remove the street number, agent names and phone numbers with the existing redaction rules.
3. Run each transcript and record the result in the last column.

Screenshots are never committed. Only redacted text, and only with your consent.

The *#224 now* column is the result of running PR #224's head on a synthetic transcript of the pattern shown.

### Multiline facts

| ID | Pattern (synthetic) | Expected | #224 before | #224 now | Real transcript |
|---|---|---|---|---|---|
| M1 | `Bedrooms: 4` / `Basement: Finished` | beds 4; basement finished | PASS | PASS | |
| M2 | `Bedrooms` / `4` / `Bathrooms` / `2.5` | beds 4; baths 2.5 | **FAIL** (nothing) | PASS | |
| M3 | `Basement:` / `Finished, Walk-out` | finished; walkout | **FAIL** (nothing) | PASS | |
| M4 | `Fireplace` / `None` | never a Yes | **FAIL** (Yes) | PASS | |
| M5 | `Fireplace` / `None` | fireplace No | **FAIL** | PASS | |
| M6 | `Fireplace` `Pool` `Basement` / `None` `None` `None` | no Yes from a bare label | **FAIL** (fireplace Yes) | PASS | |
| M7 | `Interior features: Walk-In Closet(s), Kitchen` / `Island, Walk-In Pantry` | walk-in closet; walk-in pantry | PASS | PASS | |
| M8 | `4` / `bd` / `2.5` / `ba` / `2,140` / `sqft` | 4 bd; 2.5 ba; 2140 sqft | PASS | PASS | |
| M9 | `1234 Example Ln` / `Ann Arbor, MI 48104` | one joined address | PASS | PASS | |
| M10 | `1234` / `Example Ln` / `Ann Arbor, MI 48104` | one address | **FAIL** (none; safe) | PASS | |
| M11 | Two screenshots repeat `Bedrooms: 4` | beds 4, no conflict | PASS | PASS | |

### Negation

| ID | Pattern | Expected | #224 before | #224 now | Real transcript |
|---|---|---|---|---|---|
| N1 | `Basement: None` / `Has HOA: No` / `Fireplaces: 0` | basement No; HOA No; fireplace No | PASS | PASS | |
| N2 | "No garage. No basement." | garage spaces 0; basement none | PASS | PASS | |
| N3 | "The home no longer has a pool." | pool No | PASS | PASS | |
| N4 | "No HOA, but a private in-ground pool." | pool Yes; HOA No | PASS | PASS | |
| N5 | `Appliances: None` | dishwasher Unknown | PASS | PASS | |
| N6 | "Charming 3 bedroom ranch." | no No anywhere | PASS | PASS | |

### Conflicting information

| ID | Pattern | Expected | #224 before | #224 now | Real transcript |
|---|---|---|---|---|---|
| C1 | `4 bd 2 ba` / `Bedrooms: 3` | beds Unknown | PASS | PASS | |
| C2 | `Fencing: None` / "Fully fenced backyard." | conflict; fenced yard Unknown | PASS (same line only; see §2) | PASS | |
| C3 | Two different street addresses | address conflict; none filled | PASS | PASS | |
| C4 | `Pending` / `Off market` | status conflict | PASS | PASS | |
| C5 | `Basement: Finished` / "Unfinished basement." | basement condition conflict | PASS | PASS | |
| C6 | `4 bd 3 ba` / `Full bathrooms: 2` / `Half bathrooms: 1` | baths 2.5 (agrees) | PASS | PASS | |

### Historical references

| ID | Pattern | Expected | #224 before | #224 now | Real transcript |
|---|---|---|---|---|---|
| H1 | "Last sold for $250,000 in 2019" / `$425,000` | price 425000 | PASS | PASS | |
| H2 | `Price history` / `Sold 3/2/2019 $250,000` / `Pending 2/1/2019` | no price; no status | PASS | PASS | |
| H3 | "The pool was filled in. Fireplace was removed in 2015." | pool and fireplace Unknown | PASS | PASS | |
| H4 | "Garage was converted to a family room." | garage Unknown | PASS | PASS | |
| H5 | `Zestimate: $430,100` | never read; presence noted | PASS | PASS | |

### Incomplete listings

| ID | Pattern | Expected | #224 before | #224 now | Real transcript |
|---|---|---|---|---|---|
| I1 | Facts only, no address | no address invented; facts kept | PASS | PASS | |
| I2 | `Pool: Possible` / `Basement: Buyer to verify` / `Bedrooms: 4?` | all Unknown | PASS | PASS | |
| I3 | Screenshot cut mid-line (`Bathr`) | nothing invented | PASS | PASS | |
| I4 | Empty text | nothing | PASS | PASS | |
| I5 | `Similar homes` block with other homes' stats | not read | PASS | PASS | |
| I6 | "Move-in ready with great schools." | claim only; no fact; never Match | PASS | PASS | |

**Totals:** original head 28 of 34 (all six failures were multiline layouts: M2–M6 and M10; M4 and M6 produced a wrong suggestion). Corrected head **34 of 34**.

### Release gates for the Share Once import (proposed)
- All 34 synthetic items pass (met at `105ca5c`).
- On at least 20 consented real transcripts covering at least 3 portals' app layouts:
  - **zero** wrong Yes or No;
  - zero addresses taken from a stats line or another home;
  - every conflict reported.
- Precision ≥ 0.98 on explicit facts and ≥ 0.90 on suggestions (plan A-E2), with recall reported.
- A-E3 (≥ 25 of 72 criteria evaluated for the all-criteria buyer) is measured on the PI-0 §6.3 transcript and reported. It is not a hard gate.
