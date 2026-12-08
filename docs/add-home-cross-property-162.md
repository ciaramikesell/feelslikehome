# Issue #162: one property's data never saved on another

Issue #162: a second address lookup in one Add Home session could leave the
first property's facts in the form, save them on the second home, and label
them "Added by you".

What this change does not do:
- no schema change or migration;
- no Match, paywall or native change;
- no change to Floor Plans, or to PRs #166 and #198.

## 1. What `main` already did, and what was still open

`main` (since `acd3897`) decides at every Find whether the input names a
different property (`findSwitchPlan`). A different property gets a fresh
draft, and the buyer is asked first if they had entered something. That
closed the simple path in the issue (A found, then B found, B saved with A's
facts). Four paths were still open:

| Path | What could happen on `main` |
|---|---|
| **A late answer.** Find A, then while it loads press *Enter manually*, type B's address and wait | A's answer lands after B's address was typed. The card turns into "We found your home" for B with A's price, beds, year built, HOA and taxes, and Save stores them on B with A's snapshot. Reproduced in the browser on `main`, desktop and iPhone (QA step 3) |
| **The buyer's own values.** A found, buyer edits something, Find B | The only choices were to discard everything the buyer entered (*Start fresh*) or to cancel the switch (*Keep A*). There was no way to keep an edit and be told it may describe A |
| **An address changed after a lookup** (the full editor: apartment searches and Realtor suggestions keep the address editable) | A's untouched facts, A's snapshot ("From listing" on B) and A's map point would be saved on B. Coordinates were already guarded at save, but the point itself and the other facts were not |
| **Reopening Add Home.** A second share arriving while Add Home is open | The same component instance stayed mounted with the earlier draft, lookups and pending answers |

## 2. The rules now

**Nothing a lookup or pasted listing supplied for property A is ever saved on
property B.** That covers facts, the snapshot (`listing_import`), the map point
and coordinate status, the listing link, and the partial-save id.

**What the buyer entered is never dropped or kept silently.**

| Situation | What happens |
|---|---|
| A → B, nothing the buyer entered | Fresh draft (unchanged). "Started fresh. Nothing from A carries over to this one." |
| A → B, the draft holds the buyer's own values | The question: **Switch to a different home?** "B is a different home from A. Nothing FLH found for A carries over, and neither do the listing details you pasted. Your photo and details you edited can come along, or you can start fresh." Answers: **Bring them along** · **Start fresh** · **Keep A** |
| Bring them along | `carryOverDraft`: a fresh draft plus each value the buyer typed or changed. Then B's lookup fills the remaining empty fields as usual; it never overwrites a person's value. A **Kept from A** notice lists every kept value until it is saved, changed or removed, for example "Beds: 5" with "This home's lookup says 4". **Remove them** puts each kept value back to Unknown (only while it is unchanged), and B's lookup then fills those fields |
| Only pasted listing text for A (no own values) | Unchanged: Start fresh or Keep A |
| Address changed after the lookup (any surface), then Save | Save is held: **This isn't the address FLH looked up.** "FLH looked up A. N details it found there are still filled in and may not describe this property." **Remove details from A** clears exactly what that lookup wrote and nobody changed, then the buyer saves. **Keep them and save** saves those values as the buyer's. In both cases A's snapshot and map point are never saved. If only the (never shown) map point is left, nothing is asked: it is dropped and the save goes on |

What counts as **the buyer's own value**:
- a field that differs both from what the lookup or paste wrote (`importApplied`) and from blank;
- notes, pros and cons, a staged photo or photo URL;
- Match answers and ratings.

What does **not** count:
- a value still equal to what a lookup or paste wrote;
- a shared fact added from A's pasted text and still holding that value (that is A's listing material);
- a Match answer confirmed from A's pasted text;
- identity: address, link, coordinates, property type and id.

**Semantics kept:**
- Unknown stays Unknown: a field the buyer cleared is not carried, and B may fill it.
- `0` and `false` the buyer chose are values. They are kept, shown as "$0" and "No", and never replaced by B's lookup.
- Personal answers move only when the buyer keeps them, as given.
- Match scoring is unchanged; the tests check that Match on B equals Match computed from B's facts plus the kept answers.

## 3. Async guards

- **Generations.** Every `lookupAddress` takes a number (`lookupSeq`). A switch
  (`startFresh`), *Enter manually* during a lookup (`abandonLookup`) and every
  later lookup move it on. An answer is applied only while Add Home is still
  mounted, its number is still current and, once it has waited on the network,
  the draft still names the property it asked about. The merge re-checks the
  last point inside the state updater.
- **Dropped answers** never leave "Finding…" on screen, and an abandoned lookup
  doesn't reset the in-flight flag a newer one owns. Successful answers are
  still cached by their own property key, so A → B → A makes no extra request.
- **Pasted text during a lookup.** Text pasted for the same draft before the
  answer arrives stays on the snapshot next to it (`combineImportResults`).
  Before, the answer replaced it.
- **Failures** after a switch end on the address card with the fresh draft and
  B's address.
- **Closing and reopening.** `HomesBoard` gives every open its own `key`, so
  each open is a new session (cache, counters, draft and answers).

## 4. Files

- `src/lib/lookupSession.js`:
  - `carryOverDraft`, `carriedStillHeld`, `removeCarriedValues`, `carriedLabel` and `carriedValueText`;
  - `staleLookupFields`, `clearLookupFields` and `lookupIsStale`.
- `src/components/HomeModal.jsx`:
  - the lookup generation and guards, `abandonLookup` and the `startFresh(…, { keep })` carry-over;
  - `SwitchPropertyConfirm` (Bring them along), `CarriedNotice`, `StaleLookupNotice` and the held save;
  - `detachLookup` (the lookup is let go in state, so the one save path saves no snapshot or point).
- `src/components/HomesBoard.jsx`: a per-open `key` for Add / Edit Home.
- `src/app/globals.css`: `.flh-carried-note` and `.flh-stale-lookup`.
- Tests:
  - `test/cross-property-isolation-162.test.js` (new), with 4 real-Postgres cases;
  - updated wiring assertions in `test/lookup-efficiency.test.js` and `test/buyer-mobile-add-edit-account.test.js`.
- QA:
  - `scripts/qa/add-home-cross-property-162-e2e.mjs` (new);
  - `scripts/qa/rentcast-fixture.mjs` gains an "other house", slow answers and a total failure;
  - `scripts/qa/add-home-lookup-efficiency-e2e.mjs`: its P → Q step no longer uses the found card's notes field, which `main` no longer has (the step was already failing on `main` for that reason), and it expects the new question.

## 5. Verification

- **Unit and real Postgres** (`test/cross-property-isolation-162.test.js`):
  - A → B: B's values, Unknown where B is silent (including no $0 HOA from A), B-only provenance, snapshot and resolved point;
  - A → edits → B with Bring them along: A's untouched facts are cleared; kept beds, $0 HOA, No pets and answers are labelled "Added by you"; Match is the same after save and reopen;
  - Remove them; the carry-over rules; a stale lookup with Remove and with Keep (no snapshot, no point);
  - source checks for every async guard and the per-open key.
- **Browser** (`scripts/qa/add-home-cross-property-162-e2e.mjs`, desktop 1440 and iPhone 13, real Postgres through the stand-in, 12/12):
  1. A → B → Save → reopen B;
  2. photo and pasted text → Bring them along;
  3. slow A overtaken by Enter manually and B's address;
  4. B's lookup fails → manual Save;
  5. slow A, close, reopen, B;
  6. apartment editor: address changed → held → Remove / Keep.
- **On `main`**, step 3 fails on both viewports: A's late answer turns B's card into A.
- `scripts/qa/add-home-lookup-efficiency-e2e.mjs`: 16/16.

Screenshots: `docs/add-home-cross-property-162-screenshots/`.
