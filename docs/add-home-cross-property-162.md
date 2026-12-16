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

## 6. Review follow-up: links and pasted listing material

The independent review found two gaps that were still open after an address
change.

| Gap | What could happen before |
|---|---|
| **A stale listing link.** Find with a link for A, press *Enter manually* while it loads, then type B (or change the address after any link lookup) | B was saved with A's listing link. Nothing asked about it, and it could even send Save to A's saved home as a duplicate |
| **Stale pasted material.** Paste A's listing text (and add its facts, or confirm answers from it), then change the address | The address check only looked at a provider lookup. A's pasted basics, added facts and confirmed answers were saved on B, and A's snapshot and evidence went with them. Where the provider lookup had been let go, the facts used from A's text rebuilt a snapshot on Save (`importResultWithHomeFacts(null, usedFacts)`). Where the paste and the provider disagreed (the text says 4 beds, A's record 5), the pasted value survived Remove, because only fields matching the provider's value were cleared |

**The rule now:** listing material and links belong to the property they came from.

- **Listing material** is everything a lookup or a paste produced: basics, shared facts added from pasted text, Match answers confirmed from it, evidence, the snapshot and the map point. Its property is the lookup's address or, for pasted text, the draft's address when it was pasted.
- **A listing link FLH set** belongs to the property the link names.
- Once the draft's address names another property (strict identity, so a respelling is the same property), nothing of that material or link is saved there unasked.

| Situation | What happens |
|---|---|
| Material for A is still filled in, then Save | Save is held. The heading is **This isn't the address FLH looked up**, or **This isn't the address of the listing you pasted**. The notice counts the details and Match answers still filled in and names the link if there is one. **Remove details from A** puts each unchanged value back to Unknown, the answers included. **Keep them and save** saves those values as the buyer's own. In both cases A's snapshot, evidence, offered facts, map point and link are never saved |
| Only A's link is stale | Save is held: **This isn't the address in the listing link**. "The listing link is for A, so it won't be saved with this home. To keep it, change the address back to A." Answer: **Save without the link** |
| Pasting new text while A's material is still on the draft | The same question first. Then the new text is read for the new address |
| A's lookup answers after the address changed | It is dropped (§3). Text pasted for A while it was loading is still A's material |

**Kept as before:**
- **The buyer's own values.** A value the buyer typed or changed is theirs, including 0 and No, and an answer they gave themselves.
- **A link FLH read no address from.** It goes with the address the buyer gives it: the "Add the address and save it" fallback, and the apartment identity fallback.
- **A link the buyer typed in the editor.** It is the buyer's.
- **Bring them along** carries exactly what it carried before.
- **Edit an existing home.** Nothing changes unless a lookup or a paste happens in that session.

**Code:**
- `lookupSession.js`: `boundElsewhere`, `linkIsStale`, `heldListingMaterial`, `clearListingMaterial` and `staleListingCheck`.
- `HomeModal.jsx`:
  - `pastedFor` and `linkFor` record the property for each source;
  - `detachListing` replaces `detachLookup` and clears every source: lookup, pasted text, used facts, offered facts, confirmed answers, applied fields and the link;
  - Save and paste are held through the same notice;
  - `set('listingUrl')` marks a typed link as the buyer's;
  - the duplicate-link check ignores a stale link.

**Tests:**
- `test/cross-property-isolation-162-review.test.js` (new), with 3 real-Postgres cases. It covers:
  - stale links, including an abandoned link lookup;
  - pasted material with Remove and with Keep;
  - a snapshot that is never rebuilt;
  - paste and provider disagreeing in both arrival orders;
  - an address changed between the paste and a late answer;
  - what stays unchanged.
- Updated wiring assertions: `test/cross-property-isolation-162.test.js`, `test/add-home-simple-save.test.js` and `test/home-facts-redesign.test.js` (the duplicate-link check).

**Browser** (`scripts/qa/add-home-cross-property-162-e2e.mjs`, desktop 1440 and iPhone 13, 18/18):
- **Step 7:** a slow link lookup is abandoned and B typed. Save is held for the link, and B is saved without it.
- **Step 8:** A's text is pasted and its facts added while A loads (the text disagrees with A's record), then B is typed. A's answer is dropped and Save is held. Desktop Remove saves nothing of A. iPhone Keep saves the values with no snapshot, point or link.
- **Step 9:** a link FLH reads no address from, then the buyer's address. It is saved with the link and nothing is held.
- Steps 7 and 8 fail on the code before this follow-up (no hold appears); step 9 passes on both.
- Step 4 now deletes its row only after leaving My Homes. Before, the board could ask for the deleted id ("Invalid home batch") and break the next step. That failed on the code before this follow-up too.
- **Fixture:** 51723, 51726 and 51729 are slow addresses.

**Screenshots:** `desktop-1440-7-link-held.png`, `iphone-390-7-link-held.png`, `desktop-1440-8-paste-held.png` and `iphone-390-8-paste-held.png`.

## 7. Second review: property identity before anything is combined

Independent testing at `55b112c` found two more ways in.

| Journey | What could happen |
|---|---|
| **A URL inside pasted text.** Paste A's listing text that includes its link, change the address to B, then Remove details | The text reader fills `listingUrl`, but the paste never recorded it as A's link, and the held material left it out. A's URL was saved on B |
| **Paste A, type B, Find B.** | The switch plan compared B (the address field) with B, so it kept the draft. B's lookup merged onto A's pasted facts. Then the lookup's address stood in for the whole draft, so A's material counted as B's |

**The rule now: imported material is only ever combined with more material for the same property, whatever its source.**

- **`draftProperty(address, sources)`.** The draft's property is what its imported material describes: the lookup's address, the address pasted text was read for, or the address of a link FLH set. The address field counts only when nothing else is bound to another property, and an emptied field never hides bound material. Each source keeps its own property: a lookup for B never makes text pasted for A into B's.
- **Find.** The switch plan compares the target with `draftProperty`. Paste A, type B, Find B is therefore a switch from A: the usual question, with *Start fresh*, *Bring them along* or *Keep A*.
- **A lookup answer.** It never lands while text pasted for another property is on the draft. This guard holds on every path and reads a ref that is set synchronously, so a cached answer in the same tick as a switch is judged correctly.
- **Paste.** A new paste is held while the draft carries another property's material (§6).
- **A URL in pasted text** is recorded as a link for the property the text was read for. The held material also counts a link it wrote itself, so Remove and Keep both drop it.

**Kept as before:**
- the buyer's own values, and *Bring them along* (iPhone step 11 brings the buyer's photo);
- a link FLH read no address from goes with the buyer's address;
- a link the buyer typed is theirs;
- text pasted before there was an address goes with the address it brings, or the one the buyer gives.

**Tests:**
- `test/cross-property-isolation-162-review.test.js`, now 19 tests: both journeys, the identity helper, the wiring, and 2 more real-Postgres saves.
- Browser steps 10 and 11, desktop and iPhone, 22/22 in all. Both steps fail on `55b112c`.
- **Fixture:** 51714 and 51716 are "other" houses.

**Screenshots:** `*-10-pasted-link-held.png` and `*-11-switch-from-pasted.png`.
