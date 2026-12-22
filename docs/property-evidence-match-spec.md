# Package 5: Property Evidence & Match integration (technical specification, revision 3)

**Status:** founder decisions F-1 to F-5 are recorded (§0, §11). Packages 5a, 5b and 5c are merged (§12.1–§12.5). **Package 5d (Conditional RentCast) is implemented** in a draft PR for independent review (§12.6).
**Base:** `main` at `4ea4394` (Extraction V2 #224 and import reliability #211 both merged).
**Authoritative sources:** read from branch `claude/adoring-meitner-ywmw55` (commit `b2e2c1a`, not merged):
- `docs/property-intelligence/share-once-implementation-plan.md` (the **plan**): §R7 conditional RentCast enrichment, §R8 Property Evidence integration, §R9 destination intelligence, §R10 minimising confirmations;
- `PI-0-criterion-intelligence-audit.md` (**PI-0**), especially §4.1, §7.1 and §13 (the live RentCast capture);
- `founder-decisions.md` (D3, D9, D10, D11 and the approved directions);
- `delivery-sequence.md` (Package 5 = §R8 + §R10, plus §R7 enrichment; §4 usability target).

Where this spec and those documents differ, the documents win. §0 and §11 record the founder decisions that settled every interpretation.

**Constraints:**
- No migrations: SQL functions, policies and comments are unchanged too.
- No new subscriptions or external services, and no flag or environment-variable changes.
- No native work, no OCR, no AI.
- No paid API calls while building or testing: RentCast is stubbed and QA uses fixtures.
- Persistence reuses `homes.listing_import` and the caller's own `home_member_state` row.

**Deferred and preserved:**
- §R9 destination intelligence (Package 6). Only the shared "address established" helper is written here, as `delivery-sequence.md` §1 asks.
- OCR, the Share Extension and the App Group (Package 7).
- AI interpretation (§R6, D6).
- The `property_evidence` table (D11, after release QA).
- PI-0 attached/detached garage (P2).
- Anything requiring a database function change.

---

## 0. Revision 3: founder decisions and what they change

| Decision (founder's words, summarised) | Change in this spec |
|---|---|
| **F-1:** build evidence, Match integration and RentCast usage reduction. The budget guard may be an inert hook, documented as unenforced. Activation of **new paid saved-home lookup paths** is deferred until a reliable budget guard is separately approved. No migration or subscription now | §5.3: the guard is an **inert, unenforced** hook. §5.6: "Check property records" is specified but **not activated**; 5d ships no control that can make a new paid request from a saved home |
| **F-2:** dismissals are **device-local**, scoped to the member and the property, invisible to realtors and co-buyers. Cross-device sync is deferred | §8 rewritten: browser storage keyed by member and home, never in `home_member_state` or `homes`. The reserved `checks` key and the `answerEntries` guard of revision 2 are dropped |
| **F-3:** the 180-day county-record re-check interval is approved | §5.6 (applies once the saved-home path is activated) |
| **F-4:** confirm-first stays mandatory until real-device validation **and** separate founder approval. Future direction: automatic application of reliable, explicitly reported objective facts, with provenance and undo | §3.3: `EXTRACTED_FACTS_AUTO_APPLY = false` stays a code constant; the future direction is recorded, not built |
| **F-5:** a single-source listing URL needs buyer confirmation unless the established-address criteria are independently met. Confirmation is **part of the normal import action** | §4: a single URL, structured or not, is not established on its own. The import button names the address and pressing it is the confirmation; there is no extra step |
| For a previously empty field, **conflicting current evidence stays Unknown regardless of source strength** | §3.2: revision 2's "the provider fills first across strengths" is withdrawn |
| **Never overwrite a buyer's existing confirmed value automatically** | §3.1, §3.2, AC-A4 |
| **Attribution describes a reliably recorded action, never inferred authorship** | §6 (implemented in 5a) |
| Preserve all existing acceptance criteria, including stale co-buyer writes and legacy snapshot data loss | §13: every criterion kept; AC-E3 and AC-E6 are covered by 5a's database tests |

---

## 1. What revision 1 got wrong, now corrected

| Revision 1 | Corrected to |
|---|---|
| Labelled R7 = persistence, R10 = RentCast | R7 = conditional RentCast, R8 = Property Evidence, R9 = destinations (deferred), R10 = minimise confirmations |
| One combined RentCast condition | Separate eligibility for `/v1/properties` and the listing endpoint, the established-address rule, the 7-day freshness window (D9), stale listings as history only, the 80% / 100% budget guard (D10) (§5) |
| Two evidence kinds | All four plan kinds: reported fact, inferred suggestion, subjective claim, personal observation (§2) |
| "Top 3, rest behind a link"; item caps that dropped evidence | Must Have → Important → Nice to Have, then decision impact. Three is a target, not a cap. Nothing is dropped to meet it or to save space (§7) |
| Dismissals in the shared snapshot | Dismissals stay private to the member. Revision 3 (F-2): device-local, so realtors cannot see them either (§8) |
| Attribution optional; provenance inferred from matching values | Attribution recorded when the value is written; never inferred from a matching value (§6) |
| Saved-home lookup left open | Manual saved-home lookup included, under the same rules (§5.6) |
| Applied basics vs confirm-only left implicit | Resolved by a frozen allowlist (§3) |

---

## 2. Evidence model (plan §R8)

### 2.1 Kinds

| Kind | Produced by (Package 5) | Example | Match eligibility now |
|---|---|---|---|
| **Reported fact** | Extraction V2 labelled facts and explicit prose naming the concept. RentCast property and listing fields | `Basement: Finished`, `Has HOA: No`, RentCast `bedrooms: 3` | Allowlisted basics fill empty fields as today (§3). **Everything else is confirm-only** until G-1 and D3 (§3.3) |
| **Inferred suggestion** | The Package 5 resolver, when a concept is *derived* from a different statement | RentCast `floorCount: 1` → single-story layout; `features.garage: true` → Garage; "walkout to the fenced backyard" → Walkout basement | **Always confirm-only**, including after D3: D3 covers explicit reported facts only |
| **Subjective claim** | Extraction V2 `claims[]` | "move-in ready", "quiet street" | **Never.** Shown as "The listing describes it as…" |
| **Personal observation** | The buyer: answers, ratings, tour notes, dismissals | A member answers Fireplace = Yes | **That member's own Match only.** Kept in their `home_member_state`, never in shared evidence |

**Mapping from the Extraction V2 contract (unchanged):**
- `kind` and `matchUse` are read as given.
- The resolver may only **downgrade** an item, from reported fact to inferred suggestion, when the concept is not named in its own evidence line. It never upgrades one.
- Today's prose readers (`classifyListingText`) are reclassified per rule: a rule that matches the concept's own words is a reported fact, while a rule that infers it from another feature is an inferred suggestion. A table in `propertyEvidence.js` lists each rule and has a test.

### 2.2 Shape, an additive key in `listing_import`

```js
listing_import.evidence = {
  version: 1,
  captures: [{ id, source, capturedAt, requestedAt?, addedBy, addressKey, extractionVersion,
               outcome,                  // 'ok' | 'no_record' | 'error'  (RentCast; an error is never cached as a result)
               listingStatus?, lastSeenDate?, historical, // listing captures (§5.4)
               setAside? }],             // counts only
  items: [{ id, concept, value, polarity, kind, evidenceStrength, matchUse, destination,
            quote,                        // ≤ 240 characters, the exact line; never the whole text
            captureIds: [] }],            // the same concept, value and source seen again merges here: dedup, not discard
  conflicts: [{ concept, values: [{ value, captureIds, quote, strength }] }],
  attribution: { [field]: { userId, at, action, value } },   // §6
}
```

- `source` is one of the plan's §R8 values used here: `pasted_text`, `share_url`, `share_text`, `typed_address`, `rentcast_property`, `rentcast_listing`. The `screenshot_ocr`, `tour`, `floor_plan_ai` and `on_device_ai` values are reserved for later packages.
- **As built in 5a:** two further sources exist. `rentcast` is a combined capture when one lookup called both endpoints (it records which endpoints answered, and the listing's `lastSeenDate`); 5d splits it per endpoint. `legacy_snapshot` marks items *derived* from a pre-5a snapshot's own keys, so they can be told apart from captured evidence.
- **Attribution shares the column.** `listing_import` now also holds `evidence.attribution` for homes added by hand, so a non-null `listing_import` no longer means "imported". Code that asks "was this imported?" keeps using `hasImportSnapshot` (it reads `fields`). Tests that check "no snapshot from that property" or "the snapshot is unchanged" compare `listingContent(listing_import)`: the snapshot without attribution and without re-derivable legacy items, or null. The column comment ("never canonical Home truth") still holds: attribution records who wrote a column, it never supplies a value.
- `evidenceStrength` follows plan §R8: RentCast fields are `authoritative`, explicit text is `explicit`, hedged or inferred findings are `candidate`, and portal estimates are `forbidden` (never stored).
- **No personal data is in shared evidence:**
  - dismissals, answers and observations live in `home_member_state` (§8);
  - `addedBy` and `attribution` hold user ids only, resolved to names by the existing member list.
- Pasted text is never stored, only per-item quotes (plan §R12). Showing quotes to co-buyers is counsel item L2/L10 (D5), which gates **release**, not building.

### 2.3 Write path and integrity (no migration)

- **New helper:** `appendListingEvidence(supabase, homeId, capture)`.
  - It reads `id, updated_at, listing_import`, merges with the pure `mergeEvidence()`, and updates with `.eq('updated_at', …)`.
  - On a lost race it re-reads and tries again, at most 4 times. This is the `saveHomeSharedFields` pattern.
  - It writes only `listing_import`.
- **Stale copies can no longer erase evidence.** On `main`, an update through `saveHomePersonalAndShared` sends the editor's copy of `listing_import` (`collaboration.js:1220`), which would erase evidence appended since. **As built in 5a:** the editor's copy is never written as-is. The update reads the row and stores `mergeListingImport(stored, editorCopy)`:
  - no copy, or a copy not newer than the stored one (by `importedAt`): the stored snapshot stands untouched;
  - a newer import (the editor re-imported): its top-level keys replace the stored ones, as today, and stored evidence, legacy-derived evidence and attribution are merged in.
  - The whole shared-row update is guarded by `updated_at` and retried up to 4 times (`updateSharedHomeGuarded`). A guarded update that matches no row is told apart: the row moved (retry), the row is not visible (`PGRST116`), or RLS refused it (`42501`, "refused by row-level security"). Only after 4 lost races does the buyer see "This home is being edited right now".
- **Identity:** a capture whose `addressKey` is not the home's (`propertyAddressKey`, #211 strict identity) is refused, and nothing is written.
- **Legacy snapshots:** `evidenceView(listingImport)` derives items from `fields`, `listingFacts`, `pastedFacts`, `offeredFacts` and `descriptionFeatures` when `evidence` is absent. It never rewrites them.
- **Size:** quotes are capped at 240 characters. Repeats are merged into `captureIds`.
  - A test fixture with 10 rich captures stays under 128 KB.
  - **No item or capture is dropped to fit.** If a pathological snapshot passed 256 KB, the append would be refused with a visible "couldn't keep everything from this listing" message, never a silent loss.

---

## 3. Applied basics vs confirm-before-Match (resolves point 7)

The rules don't conflict once "existing applied basics" is defined as a **frozen allowlist taken from `main` at `4ea4394`**. "New evidence" is then everything outside it.

### 3.1 Allowlist: unchanged behaviour, still fills empty fields

The allowlist covers the fields that `mergeImportFields` / `runAutofill` fill today:
- From RentCast (`normalizeRentCastFields`): address, price or rent (**Active listing only**), beds, baths, sqft, lot, year built, property type, garage spaces, heating, cooling, exterior, roof, garage type (only when unambiguous), MLS number, days on market, coordinates (address match plus the 250 m rule), HOA fee, property tax and year.
- From pasted text (`parseListingTextDetailed`, including #224's labelled basics): price or rent, beds, baths, sqft, lot, garage spaces, year built, days on market, property type, availability; for rentals, pets, utilities and in-unit laundry.

Rules kept: empty fields only; never overwrite (in particular, never a buyer's confirmed value); Unknown stays Unknown.

### 3.2 Two tightenings, both of which can only *reduce* automatic application

- **A disagreement is shown, not settled silently.**
  - When two captures disagree on an allowlisted field, both values are shown (plan §R7 "visible conflict, not a silent overwrite").
  - If the field is already filled, it **keeps its value** until the buyer chooses: today's behaviour, now visible.
  - If current evidence disagrees on an empty field, the field stays empty and Unknown **regardless of source strength** (revision 3; founder decision). RentCast `authoritative` against text `explicit` is still a conflict: neither fills, and both are shown with nothing preselected. Revision 2's "provider fills first across strengths" is withdrawn. Historical listings are not current evidence (§5.4), so they cannot cause or settle a conflict.
  - **A buyer's confirmed value is never overwritten automatically.** A value with an attribution record (`entered`, `confirmed_from_listing`, `chose_in_conflict`) is changed only by a member's own write; new evidence that disagrees is shown beside it.
  - Example from PI-0 §13: county baths 1 against listing baths 1.5, used silently today, now shown.
- **A stale listing is never current.** A RentCast listing that is Inactive, or Active but `lastSeenDate` older than 7 days (D9), no longer supplies price, rent, status or days on market (§5.4).

### 3.3 Everything else is confirm-only

This covers Extraction V2's feature and Home Facts findings, `hasHoa`, stories and layout, garage presence, and every inferred suggestion. These are offered, and they change Match only after a member taps **Use** or **Confirm**, or chooses in a conflict.

`EXTRACTED_FACTS_AUTO_APPLY = false` is a code constant in `propertyEvidence.js`, pinned by a test; it is not a runtime flag. Turning it on is a separate change that requires both:
- **G-1:** founder-consented real-device transcripts measured against the 34-case checklist and plan A-E2 (explicit precision ≥ 0.98, candidates ≥ 0.90, zero negatives from silence) and A-E3; and
- **D3 = (a)** (founder-decisions.md): explicit reported facts only, objective criteria only, with source, date and one-tap undo. Inferred suggestions stay confirm-only even then; and
- **a separate founder approval** of the change itself (F-4).

**Recorded future direction (F-4), not built:** reliable, explicitly reported, objective facts applied automatically, each with its provenance (source, capture, date) and one-tap undo. 5a stores exactly that provenance, so the later change needs no new storage.

---

## 4. Address established (shared helper for 5 and 6)

`isAddressEstablished(draftOrHome)` in `src/lib/propertyEvidence.js`, following plan §R9. The address is established when:
1. **the buyer confirmed it:** chosen from Places Autocomplete, or confirmed with "This is the address" in Add Home. A saved home's address counts as confirmed; **or**
2. **it is high-confidence:** two independent sources agree (`sameListedAddress`: text address and URL path, or either one and the Autocomplete choice).

A **single listing URL is never established on its own**, however structured (F-5). Its address is established by the buyer's confirmation, which is **part of the normal import action**: the import button names the parsed address ("Look up 12 Oak St"), and pressing it records `confirmedByBuyer`. There is no separate confirmation step. Editing the address before pressing it replaces the URL's address with the buyer's.

Never established:
- a single URL parse, high or low confidence, until the import action confirms it;
- an address in conflict;
- text naming two homes;
- text that `pastedTextFits` rejects.

The 250 m rule is unchanged. It applies when a RentCast result is accepted (`normalizeRentCastFields` address match and coordinate agreement). Package 6 also uses it for destinations.

**Behaviour change:** a URL alone makes **0** requests until the buyer presses the import action that names its address; then 2, as today (plan A-R1). **As built in 5a:** `isAddressEstablished({ saved, confirmedByBuyer, text, url, autocomplete }, same)` exists and is tested. **As built in 5d (§12.6):** every lookup goes through it, with the import action as the confirmation.

---

## 5. Conditional RentCast enrichment (plan §R7)

### 5.1 Separate eligibility per endpoint

`enrichmentPlan({ address, evidence, priorities, searchType, cache, now })` is a pure function that returns `{ property: bool, listing: bool, reasons }`.

| Endpoint | Request it only when **all** hold | Skip when **any** holds |
|---|---|---|
| `/v1/properties` (county record) | The address is established (§4) · a field the record can supply is still missing and relevant (see below) · there is no `rentcast_property` capture for this `addressKey` (including `no_record`) in the session cache or the saved snapshot | Address not established or in conflict · the evidence already supplies every relevant field · a saved home with the same address key already has one (dedup) |
| `/v1/listings/sale` or `/v1/listings/rental/long-term` | The address is established · **and** at least one of: price (or rent) missing; status missing; the newest price or status evidence is older than **7 days** (D9); a URL-only share (no listing text); the buyer tapped "Check for the latest" · there is no non-error `rentcast_listing` capture for this `addressKey` requested within the last 7 days | The evidence has price **and** status captured within 7 days · an earlier request within 7 days |
| Either | — | The per-user limiter, the session limit, the busy cooldown or the budget guard (§5.3) says no · RentCast is unavailable: continue without it |

**"Relevant" for the property record** means:
- the card essentials (beds, baths, sqft, lot, year built, property type), always;
- stories, if this member selected a layout, single-floor or first-floor-primary criterion;
- garage, if they selected a garage criterion;
- HOA fee and tax, if they selected Budget or No HOA.

Only the **requesting member's** priorities are used. A co-buyer's priorities are private and are never read for this. The co-buyer's own later check makes no duplicate request, because the capture is shared (§5.6).

**Route change:** `POST /api/import-listing` accepts an optional `parts: ['property'] | ['listing'] | ['property','listing']`, defaulting to both, so callers and QA scripts that don't send it behave as today. The server checks that `parts` is a valid, non-empty subset. Eligibility itself is decided on the client, because it needs evidence and priorities. The server's own checks are unchanged plus `parts`: sign-in, the limiter, address length and the budget guard.

### 5.2 Existing limits, counted in requests, never more than today

| Limit | Today | Package 5 |
|---|---|---|
| Per user (in-memory, per instance) | 20 lookups (= 40 requests) per 10 min | **40 requests** per 10 min: `limiter.take(user, parts.length)` |
| Per Add Home session (`SESSION_LOOKUP_LIMIT`) | 8 lookups (= 16 requests) | **16 requests** |
| Busy cooldown after a 429 | 60 s | Unchanged |
| Session result cache (`lookupCacheKey`) | Per lookup | Per endpoint: `kind|addr|part` |

**Invariant, enforced by a property test:** for every import input, requests under Package 5 ≤ requests on `main`. The test enumerates the decision table (§12 AC-R1…R4). The only path that can add requests relative to today is the manual saved-home check (§5.6). It is explicitly initiated, uses the same limits and caches, and is bounded to at most 1 listing request per home per 7 days and 1 property request per home per re-check interval. It stays inactive until a budget guard is approved (F-1), so until then requests are ≤ `main` with no exception.

### 5.3 Budget guard (D10: 80% alert, 100% stop)

- **What exists:**
  - No durable request counter anywhere. The only limiter is per serverless instance, in memory.
  - RentCast returns no usage or rate-limit headers (PI-0 §13.2).
  - RentCast has **no hard cap**, so overage is billed (PI-0 §13).
- **What can be built without a migration or a new service:** the guard's logic and its hook point.
  - `budgetDecision({ used, allowance })` returns `ok`, `alert` (≥ 80%) or `stop` (≥ 100%).
  - It is called in the route before any request, with `stop` returning `{ reason: 'budget' }`; Add Home then continues by address with the manual path, as for `user_limit`.
- **What cannot be built:** a reliable `used` count shared across instances. That needs a durable store (a one-table migration) or an external service (a subscription), and both are outside this package (F-1).
  - **The guard is unenforced.** The hook gets `used = null` and always answers `ok`. The code comment, the route's comment and this spec say so in those words; nothing presents it as a limit.
  - The founder's dashboard check stays the meter, as in PI-0 §13.
  - Package 5 lowers usage (§5.2), so the exposure doesn't grow.

### 5.4 Stale listings are history only (PI-0 §13)

- A listing capture is **historical** when RentCast's status is Inactive, **or** `lastSeenDate` is older than 7 days at request time.
- A historical capture fills nothing, is never the current price, rent or status, and doesn't count as "fresh" for §5.1. It appears in Listing context as history ("Last listed at $X, seen 2.4 years ago"), as `listingSnapshotContext` does today.
- When the result is **no record** or **historical only**, the buyer sees plainly "There's no current listing on file for this address", with **Paste the listing** (PI-0 §7.1 step 6). The live sample shows this is the common case: 4 of 5 advertised homes had no record or a stale listing.

### 5.5 Results become evidence

Each response becomes a `rentcast_property` or `rentcast_listing` capture, and both go through §3: allowlisted basics fill empty fields, disagreements are shown, and everything else is confirm-only. A `no_record` result is cached as a capture, so the same 404 is never paid for twice. An `error` is not cached.

### 5.6 Manual saved-home property-record lookup (point 6)

**Not activated (F-1).** This is a new paid lookup path, so 5d builds its eligibility logic and tests only. No control that can send a request from a saved home ships until a reliable budget guard is separately approved; activating it is its own change.

**When activated:** "Check property records" sits on Home Facts for a saved home, available to decision-makers only (the existing `homes` update policy). It is the same code path: `isAddressEstablished` (the saved address), `enrichmentPlan` (with `trigger: 'manual'`), the same `parts`, limits, budget guard, caching and identity refusal.

Opening a home, opening Home Facts, a co-buyer viewing, or a realtor never triggers a request.

The button shows what it would do: "Checked 3 days ago", or "Property record checked on 2 Dec; listing will be checked". It is disabled with a reason when nothing is eligible.

**Re-check interval for the county record:** a saved `rentcast_property` capture (including `no_record`) is reused for **180 days**, then may be re-checked manually. Approved (F-3).

---

## 6. Provenance and attribution (point 5)

**Problem on main:** `fieldProvenance` labels any filled value that differs from the snapshot "Added by you", even when a co-buyer entered it. It also cannot tell who confirmed a listing value. A value equal to a captured value says only that the value *matches* the listing, not who put it there.

**Rule:** authorship is **recorded when the value is written** and never inferred. An attribution describes an action the app reliably recorded, not a guess about who wrote a value.

**As built in 5a**
- **Where it is recorded:** `listing_import.evidence.attribution[field] = { userId, at, action, value }`, written **in the same guarded UPDATE** as the field, by:
  - `saveHomePersonalAndShared`, insert (new home) and update (`updateSharedHomeGuarded`);
  - `saveHomeSharedFields` (Home Facts edits, Add-from-listing, accepting an offered fact), which also returns the stored `listing_import` so the open page shows the new author at once.
- **Which fields:** the shared property facts in `ATTRIBUTED_FIELDS`. Notes, pros and cons, photos and coordinates carry no author.
- **What counts as a change:** `attributedChanges(stored, next)` compares with the **stored row**, not the editor's copy. Re-saving the same value keeps the existing author; a cleared field loses its record (a blank has no author).
- **Actions:**
  - `entered`: the member wrote the value;
  - `filled_from_listing`: Add Home saved a value that the import applied **and** that is still unchanged in the form. This comes from the session's own record of what the import applied (`importAttributionActions`), never from comparing with the listing;
  - `confirmed_from_listing`: Add Home saved a Home Fact the member chose to use from the listing;
  - `chose_in_conflict`: reserved for 5b's conflict choice.
- **A record counts only while the field still holds the recorded value** (`attributionFor`). A write by any other path, such as an older client or a database function (accepting a realtor suggestion, `schema.sql:2330`), leaves the value different from the record, and the record is then ignored.
- **Display in Edit Home** (`fieldProvenanceTag`):
  - Unknown and **"From listing" are unchanged in 5a**: they are read from the snapshot exactly as on `main`, so no listing label regresses;
  - a value this viewer is changing in the open editor: "Added by you";
  - a valid record by this viewer: "Added by you"; by another member: "Added by a member";
  - no valid record: **"Entered manually"**. This replaces `main`'s guess "Added by you" for values nobody recorded, so a co-buyer's value is no longer presented as the viewer's.
- **Names** ("Added by Sam") are not shown in 5a. The record holds the user id; resolving it through the existing member list is a later, display-only change.

**Planned in 5b:** "From listing" will also require that a valid attribution record, if there is one, is a listing action (`filled_from_listing`, `confirmed_from_listing`, `chose_in_conflict`). A member who typed the value the listing states (`entered`) is then "Added by <member>", with "Listing says the same". With no record (legacy data), today's behaviour is kept. Captures record `addedBy`, so "Property record checked by Sam on 2 Dec" can be exact.

**Visibility:** attribution holds user ids in the shared row, readable by everyone who can read the home: co-buyers and the search's realtor. That is the purpose of attribution, so it is not personal data in the §8 sense.

---

## 7. Minimising confirmations (plan §R10, delivery-sequence §4)

`orderConfirmations({ evidence, home, priorities, checks, factContext })` is pure and computed per member, each time; the order is never stored.

1. **Group by the buyer's tier:** Must Have, then Important, then Nice to Have. A conflict sits in the tier of the criterion it affects.
2. **Within a tier, sort by decision impact:**
   - Impact is the largest change in this member's Match score if the item were answered Yes or No (or took its stated value), worked out with `computeMatch` on a copy.
   - When the swing is equal, an item that could change whether a must-have is met comes first.
   - Remaining ties follow the catalogue order.
3. **Last, "More we found":** items that touch no selected criterion (heating, tax, flooring, view, style, plus inferred and reported facts for unselected criteria).

**Three is a usability target, not a cap.**
- The first three unresolved items are the "next" cards (`ConfirmCard`, `ConflictChoice` with nothing preselected).
- **Every** other item stays listed under **Review more (n)**, with source and date, and can be answered later from the home's page.
- Nothing is dropped, hidden without a count, or aged out.
- The plan's A-U3 measure (median ≤ 3 confirmations across the fixture corpus) is reported, not enforced.

**Excluded from the questions, but still visible:**
- subjective claims (in "The listing describes it as…");
- items this member already answered;
- items this member dismissed, which go to a "Dismissed (n)" list with an undo.

---

## 8. Personal dismissals stay private (point 4, F-2)

**Decision (F-2):** dismissals are **device-local**, scoped to the member and the property, and visible to nobody else: not co-buyers, not the search's realtor. Cross-device synchronisation is deferred.

**Why not `home_member_state`:** revision 2 showed that the member's own row hides dismissals from co-buyers, but its RLS (`hms_participant_or_realtor_select`) lets the search's realtor read it. F-2 rules that out, and changing the policy would be a migration.

**Storage (5c):** browser `localStorage`, key `flh:evidence-dismissals:v1:<userId>:<homeId>`, value `{ [concept]: { at, captureId } }`.
- **Scope:** the user id keeps two accounts on one device apart; the home id keeps one property's dismissals off another. A draft in Add Home has no home id yet: its dismissals live in session memory and are written under the new home id only after a successful save **of the same property** (`propertyAddressKey`), so they can never carry to a different address.
- **Never sent anywhere:** not to `homes`, `home_member_state`, an API route or analytics. A static test greps the dismissal module for network and Supabase calls.
- **Never an answer:** `resolveCriterionAnswer` and `computeMatch` never read it; a dismissed concept stays Unknown; both scorers give the same result with and without dismissals. Because nothing enters `checks`, the revision 2 reserved key and its `answerEntries` guard are not needed.
- **Failure:** storage that is unavailable, full or corrupt means nothing is dismissed. The items stay listed; nothing breaks and nothing is lost.
- **Sign-out:** the keys stay on the device under that user id and are invisible to any other account. Clearing them is the user's browser control.
- **Limits stated to the buyer:** "Dismissed on this device" beside the Dismissed (n) list.

---

## 9. Co-buyer independence and Match invariants

| Destination | Stored | Who | Effect on the co-buyer |
|---|---|---|---|
| Shared property fact (beds, `hasHoa`, `homeLayout`, rental booleans…) | `homes` column + `evidence.attribution` | Any decision-maker | Both members' Match read the fact against their **own** priorities. This is today's semantics, now with attribution |
| Personal criterion answer (`features:*`, `exterior:Garage` presence) | The confirming member's `home_member_state.checks` | Each member separately | None. Each gets their own suggestion; an answer is never copied |
| Dismissal | Device-local storage, keyed by member and home (§8) | That member, on that device | None; invisible to co-buyers and realtors |

**Invariants, each with tests:**
- **I-1, Unknown is not a mismatch.** Unconfirmed items, conflicts, dismissals, claims, historical listings, `no_record`, hedged or historical statements and inferred suggestions never produce `met: false` or enter the denominator. Property test: `computeMatch` and the SQL scorer give identical results with and without arbitrary unconfirmed evidence.
- **I-2, independence.** A personal confirmation by A leaves B's JS and SQL Match unchanged, tested with two members on real Postgres. A shared confirmation changes B only through that fact's own criterion.
- **I-3, confirm-only.** No write of `checks` or a shared field from non-allowlisted evidence without a buyer action. `EXTRACTED_FACTS_AUTO_APPLY === false` is pinned, and a static test checks the write helpers' call sites.
- **I-4, no scoring change.** `computeMatch` and the database scorers are untouched, and existing Match tests pass unedited.

---

## 10. PI-0 live RentCast findings: how Package 5 treats them

| PI-0 finding (§13) | Package 5 treatment |
|---|---|
| `floorCount` 1 or 2 in 2 of 3 records (PI-0 Package 1 step 2) | **Inferred suggestion**, confirm-only: 1 → `homeLayout` "Ranch / Single Story" (and First-Floor Primary for that member, only when 1 story); 2 → "Two Story". Never Split Level. Shown with source "Property record". The automatic promotion PI-0 proposed waits for D3 and P1 |
| `features.garage: true`, `garageType: "Garage"`, no `garageSpaces` (step 3) | **Inferred suggestion**, offered only to members whose garage preference is "any". Confirmation writes **that member's** `checks['exterior:Garage'] = true`. The SQL scorer already falls back to checks when `garage_spaces` is empty, so JS and SQL agree **without a function change**. No count or type is written; attached and detached stay Unknown (P2) |
| No HOA: `hoa.fee` on 1 of 3; a $0 fee never proves No HOA (step 5) | The fee stays an allowlisted basic (today's `noHoaReading`: fee > 0 gives No HOA = No). Text "No HOA" or `Has HOA: No` → **reported fact** `hasHoa = false`, confirm-only. Text against a fee > 0 is a shown conflict (`noHoaReading` already gives Unknown). The fee's period stays as stated, not verified |
| Cooling `"Commercial"` | Unknown, unchanged; never guessed (PI-0 founder Q18) |
| `foundationType`, `architectureType` | Not used (dropped in PI-0) |
| Property-tax outlier year | The allowlisted tax keeps its year. Text tax is offered only with a stated year. PI-0 Q22 stays open, outside this package |
| County vs listing disagree (baths 1 against 1.5; lot about 3%) | A shown conflict (§3.2). The existing value is kept until the buyer chooses |
| 2 of 5 had no record; 2 had only stale listings | `no_record` is cached as a capture; history only; "Paste the listing" prompt (§5.4) |

---

## 11. Founder decisions

All five are decided (revision 3). None remains open for Package 5.

| # | Decision | Outcome |
|---|---|---|
| **F-1** | Budget guard without a durable counter | Build evidence, Match integration and usage reduction. The guard is an **inert hook, documented as unenforced**. New paid saved-home lookup paths are **not activated** until a reliable guard is separately approved. No migration or subscription |
| **F-2** | Where dismissals live | **Device-local**, per member and property, hidden from realtors and co-buyers. Cross-device sync deferred |
| **F-3** | County-record re-check interval | **180 days**, approved |
| **F-4** | Automatic application (D3) | **Confirm-first is mandatory** until real-device validation and a separate founder approval. Future direction recorded in §3.3 |
| **F-5** | Single-source listing URL | **Buyer confirmation required** unless two sources agree or the address is saved or chosen; the confirmation is the normal import action |
| — | Empty field, conflicting current evidence | **Unknown regardless of source strength** |
| — | Buyer's confirmed value | **Never overwritten automatically** |
| — | Attribution | **Recorded actions only**, never inferred authorship |

Already settled by the documents and not reopened: D9 (7 days), D10 thresholds (80% / 100%, unenforced until a counter exists), D11 (snapshot JSON until after release QA), and the usability target.

---

## 12. Implementation scope (four PRs, each mergeable on its own)

| PR | Contents | Main files |
|---|---|---|
| **5a: Evidence store and attribution** | `propertyEvidence.js` (`captureFromExtraction`, `captureFromRentCast`, `mergeEvidence`, `evidenceView`, kind mapping, `isAddressEstablished`); `appendListingEvidence`; remove `listing_import` from update writes; attribution recorded in the same guarded UPDATE; `factProvenance` | `src/lib/propertyEvidence.js` (new), `importSnapshot.js`, `homeProvenance.js`, `supabase/collaboration.js` |
| **5b: Conflicts, the allowlist and confirm-only** | Frozen allowlist; shown conflicts (replaces the silent pick in `combineImportResults`); `ConflictChoice`; `EXTRACTED_FACTS_AUTO_APPLY`; `hasHoa`, stories and layout, and garage presence offered | `listingTextHomeFacts.js`, `listingTextAnswers.js`, `HomeModal.jsx`, `HomeFacts.jsx` |
| **5c: Ordering and private dismissals** | `orderConfirmations`; next cards + Review more + More we found; device-local dismissals (§8) | as built (§12.5): `confirmationOrder.js` (new), `evidenceDismissals.js` (new), `PropertyEvidenceReview.jsx`, `HomeFacts.jsx`, `HomeOverlay.jsx`, `HomeModal.jsx` |
| **5d: Conditional RentCast** | `enrichmentPlan`; `parts` in the route and `lookupRentCast`; request-unit limits; historical listings; import action as address confirmation (F-5); inert, unenforced `budgetDecision` hook; saved-home check logic only, **not activated** (F-1) | as built (§12.6): `rentcastEnrichment.js`, `rentcastParts.js`, `rentcastBudget.js` (new), `api/import-listing/route.js`, `rentcastLookup.js`, `rentcast.js`, `lookupRateLimit.js`, `lookupSession.js`, `HomeModal.jsx` (no `HomeFacts.jsx` change: the saved-home check is not activated) |

### 12.1 Package 5a as built (draft PR)

| Area | What changed |
|---|---|
| `src/lib/propertyEvidence.js` (new, pure) | Evidence vocabulary (kinds and Match use equal to Extraction V2, pinned by a test); `captureFromExtraction`, `capturesFromImportResult`; `evidenceView` (legacy derivation without rewriting); `mergeCapture` / `mergeEvidence` (repeats merge, nothing dropped); `appendCapture` (refuses another property's capture or a result over 256 KB, never trims); `mergeListingImport`; `listingContent`; attribution (`recordAttribution`, `attributionFor`, `attributedChanges`); `isAddressEstablished`; `EXTRACTED_FACTS_AUTO_APPLY = false` |
| `src/lib/importSnapshot.js` | A new snapshot carries `evidence` (existing keys unchanged); `importAttributionActions` |
| `src/lib/supabase/collaboration.js` | `updateSharedHomeGuarded` (guarded full-row update that merges the snapshot and records attribution); `saveHomeSharedFields` records attribution in its guarded update; `appendListingEvidence` (unused by the UI until 5b/5d); `guardedNoRowError` |
| `src/lib/homeProvenance.js`, `HomeModal.jsx`, `HomeOverlay.jsx` | `fieldProvenanceTag`; Edit Home shows "Added by you", "Added by a member" or "Entered manually" from records; "From listing" and Unknown unchanged |
| Tests | `property-evidence-5a.test.js` (14), `property-evidence-5a-db.test.js` (5, real Postgres). Existing tests changed only where they pinned the old source text or compared the raw column; each still asserts its original intent (see the PR) |

### 12.2 Package 5a review corrections

| Review point | Correction |
|---|---|
| 1. Add Home paste must persist the full Extraction V2 evidence | `runAutofill` reads the pasted text with `extractListingEvidence` and keeps the reading **in memory** with the import (`combineImportResults` carries it beside a lookup). At save, `capturesFromImportResult` builds the text capture from it: reported facts, subjective claims, conflicts with their quotes, listing status with its quote, extraction version, capture time and author. What the buyer applied or used joins the same capture. Only quotes of at most 240 characters are stored; the text and the reading object are never stored. Nothing is applied: Match and `has_hoa` are unchanged |
| 2. Property identity on every path | Each capture records `address` and `addressKey`. Identity follows #211's address match, so a ZIP against a city and state is the same property. **Creation:** text naming two properties, text naming another property than the supplied address, a lookup that searched another property, or a lookup whose returned address contradicts its search, all throw `EvidenceIdentityError`. A supplied address never overrides the evidence's own; a vague supplied address takes the text's full identity. **Insert:** `assertSnapshotIdentity` refuses a snapshot with any capture for another property, or an item or conflict pointing at a capture the snapshot doesn't hold. **Replacement and merge:** `mergeListingImport(stored, incoming, { address })` checks a newer snapshot against the address being saved. **Append:** strict key on both sides, and every item of the entry must belong to its capture. **Address change:** earlier captures stay on the home (never lost); `evidenceForAddress` reads only the captures that fit the current address. Later readers (5b+) use it |
| 3. One 256 KB rule | `assertEvidenceFits` is called by the insert, the Edit Home update, the Home Facts autosave and the append. Each refuses the whole write, so the stored snapshot and the facts stay exactly as they were. Add / Edit Home shows `evidenceRefusalMessage` ("…so nothing was saved"); the autosave shows its usual failed state with Retry |
| 4. Attribution-only snapshots | `fieldProvenanceTag` now shows a recorded author on a home added by hand ("Added by you" / "Added by a member"); with no record nothing is claimed, as before. It is never "From listing", never welcomed as an import, and the dev preview's `?added=` uses `hasImportSnapshot` |

Regression tests: `property-evidence-5a-review.test.js` (5, pure) and `property-evidence-5a-review-db.test.js` (7, real Postgres, through `saveHomePersonalAndShared`, `saveHomeSharedFields` and `appendListingEvidence`). All 7 DB tests fail against the reviewed head `f2ae8f9`.

### 12.3 Second review: property identity through merging and reading

| Review point | Correction |
|---|---|
| Merging folded one property's statements into another's | Every item and conflict records its capture's property (`property`, from `captureIdentity`). `mergeCapture` merges only the same concept, value and source **about the same property**; conflicts merge by concept and property. Each quote keeps the capture that stated it (`quotesByCapture`). `evidenceForAddress` rebuilds `quote` and `quotes` from the captures that fit, so a line from another property's listing is never read as this one's. Same-property repeats still merge, including entries stored before this change (their property is read from their first capture). Nothing stored is dropped |
| A supplied address could discard a stated unit | `identityAddress` keeps the fuller compatible identity: when the evidence states a unit, suffix or direction that the supplied address lacks, the capture is recorded under the evidence's address. A street-only stated address ("412 Birch Ave Unit 2") is kept as `statedAddress`, and a capture contradicts an address if either of its addresses does. Unit 2 evidence fits Unit 2 and the unit-less building address it was saved under, and never Unit 3 |

Regression tests: 3 pure tests and 2 tests on real Postgres. All 5 fail against `02416f7`.

### 12.4 Package 5b as built (draft PR)

| Area | What changed |
|---|---|
| `src/lib/evidenceConflicts.js` (new, pure) | **Frozen allowlist** per source (`APPLIED_FROM_PROPERTY_RECORD`, `APPLIED_FROM_TEXT`): exactly what `main` filled; text garage spaces stay a Home Facts suggestion, as they were. `applyImportPatch` / `applyPastedFields` / `applyRecordFields`: everything goes through `mergeImportFields` (empty fields only), but a conflictable field (price, beds, baths, sqft, lot, year built, days on market, property type) that the other source states differently **fills from neither**, and an import-filled value nobody changed goes back to Unknown (`cleared`). A person's value is never touched. Lot sizes compare in acres (unit and rounding), so 3% apart is a conflict. `draftConflicts` (Add Home) and `savedConflicts` (saved home, from stored evidence through `evidenceForAddress`) are computed from each source's own statements, so the order the sources arrived in never matters. `sharedFactOffers`: No HOA from listing text (conflict instead when any fee above $0 is stated for this property), and stories → layout from the property record (1 → Ranch / Single Story, 2 → Two Story; never Split Level) |
| `listingTextHomeFacts.js` `combineImportResults` | No silent pick: each source's own allowlisted statements are kept apart as `sourceFields` (in memory; the snapshot's evidence keeps both captures), and a disputed field is in neither's place in `fields` |
| `propertyEvidence.js` | `capturesFromImportResult` builds the text and record captures from `sourceFields` when present. A legacy snapshot's two captures (pasted text and property record) no longer share one id; before, the record's items were filed under the text capture (found by the 5b legacy test) |
| `listingTextAnswers.js` | `recordPresenceAnswers`: garage presence (record lists a garage, no readable spaces or type, offered only to a member whose garage preference is Any) and First-Floor Primary (record lists 1 story, floor Unknown), each a suggestion on that member's own criterion row, never written until they answer. `recordListingAnswers` reads only a record for this home's address |
| `importSnapshot.js`, `homeProvenance.js` | `importAttributionActions(…, chosen)` records `chose_in_conflict`. Provenance: "Chosen by you / by a member"; a member's typed value the listing agrees with is theirs, "Listing says the same" (§6 "Planned in 5b"); legacy without records stays "From listing" |
| `supabase/collaboration.js` | `saveHomeSharedFields(…, { unchanged })`: a choice or confirmation names the values the member saw. If any changed meanwhile, nothing is written and `SharedFactChangedError` carries the current values (same `updated_at`-guarded read-check-write loop) |
| `HomeModal.jsx` | `runAutofill`, the lookup and Remove carried values go through the helpers above. A Foundation `ConflictChoice` per disagreement, with `EvidenceBadge` source and date and nothing preselected, in the found card above Save and in Key details. Keep → the field, recorded as `chose_in_conflict`; Decide later → stays Unknown (or the buyer's own value) |
| `PropertyEvidenceReview.jsx` (new), `HomeFacts.jsx`, `HomeOverlay.jsx` | Home Facts shows this home's disagreements (`ConflictChoice`), the No HOA / HOA-fee disagreement, and offered facts (`ConfirmCard`, source, date, quote). Yes writes through `editor.chooseShared` (immediate, recorded action, `unchanged` guard); No and Not sure write nothing (hidden for the visit; remembering is 5c). Read-only viewers (a realtor) see every item without controls. Match Criteria's record hint carries its capture date |
| `foundation/Foundation.jsx` | `ConflictChoice` takes an optional `lead`; `ListingSaysNote` an optional `note` (defaults unchanged) |

**Tests:** `property-evidence-5b.test.js` (17, pure: allowlist golden against `main`'s merge over text and RentCast fixtures, both orders, kept values, lot units, Keep / Decide later, stored conflicts with sources and dates, identity, legacy, No HOA, layout, garage presence, First-Floor Primary, I-1, provenance, wiring). `property-evidence-5b-db.test.js` (9, real Postgres): the Add Home save journey, Decide later then a co-buyer's choice and a refused stale choice, two members choosing at once (exactly one lands), shared confirmations in both scorers for both members, the HOA disagreement settled both ways, AC-P4 garage presence in JS and SQL with the co-buyer unchanged, a legacy snapshot confirmed without rewriting, the address changed to another property, and an outsider refused. Browser QA: `scripts/visual/property-evidence-5b.mjs` (fixtures, no RentCast request) at 390 px and 1440 px; screenshots in `docs/property-evidence-screenshots/5b/`.

**Known limits, left for later packages:** a "No" or "Not sure" is not remembered across visits (5c, device-local); ordering by tier and impact is 5c. Snapshots saved by 5a that hold a text value the record silently overrode now show that disagreement on Home Facts as "kept".

**Independent review corrections (5b):**
1. *Property identity at confirmation time.* Every choice or confirmation on Home Facts sends its `basis`: the address the member's view showed, and the claim it rests on (`{ type: 'conflict', field, value }`, `{ type: 'offer', id }` or `{ type: 'hoa', key }`). `saveHomeSharedFields` checks it against the row as read, inside the same `updated_at`-guarded loop. If the home's address now names another property (`sameProperty`), or this property's stored evidence no longer makes that claim (`evidenceSupports`), nothing is written. It throws `EvidenceBasisChangedError` (`FLH_EVIDENCE_BASIS_CHANGED`, reason `property` or `evidence`), and the view is refreshed. This closes the gap where a co-buyer's stale view could confirm the old property's evidence on a new one.
2. *Pasted evidence survives every lookup.* Add Home keeps the pasted text's own import result apart (`pastedResultRef`) and never reads it back out of a combined result. `importAfterLookup` decides what stands after a lookup. A found answer is shown beside the text. An answer that finds nothing or fails keeps the text, plus the earlier answer when it was for the same property. So the text's evidence and every open disagreement are still shown and saved, and a repeat lookup never fills a disputed field. Another property's answer is never kept.
3. *Explicit choices are always recorded.* `chose_in_conflict` and `confirmed_from_listing` are recorded even when the value kept is the one already saved, so the conflict reads "chosen" and names who chose. A plain save of an unchanged value still records nothing.
4. *HOA disagreement neutral in Match.* When this property's listing text states No HOA and the record states a fee above $0, the fee fills nothing. A fee the import filled earlier goes back to Unknown, and the snapshot's `fields` carries neither side. Match reads HOA as Unknown in both scorers until a member chooses on Home Facts. Keeping the HOA writes the held-back fee with `hasHoa: true`; keeping No HOA clears it. A fee a person typed, an HOA status already confirmed (Yes), and a fee-only import (no No HOA statement) behave exactly as before. A cleared field goes back to a new home's own empty value (`null` for the fee and property type).

Tests: `property-evidence-5b-review.test.js` (10, pure) and `property-evidence-5b-review-db.test.js` (7, real Postgres). The DB tests cover:
- a stale view refused after a co-buyer moved the home to another property
- the same property written differently, still accepted
- changed evidence refused
- an address change racing a confirmation
- failed and empty repeat lookups saved through Add Home
- a same-value choice recorded, and a stale one refused
- fee-only, typed-fee and late No HOA imports, in both scorers

**Re-review corrections (5b):**
- *Saved suggestions read this property's own evidence.* `savedListingAnswers` (pasted features, e.g. "Fireplace: Yes") and `recordListingAnswers` (county-record fireplace and pool) now read through `evidenceForAddress`, with the home's current address. HomeOverlay passes that address.
  - A pasted feature is suggested only when a capture for this address holds the same concept with the same quote.
  - Each record fact is read on its own, from a property-record capture for this address. One property's fireplace is never read beside another property's pool.
  - Historical captures are kept. A legacy snapshot is read through its own legacy captures, including after it has gained only attribution, so same-property suggestions are unchanged.
- *HOA card wording.* When a fee above $0 is saved on the home (typed, or kept), the HOA disagreement says that Match counts No HOA as not met until someone chooses. Only a held-back fee is described as Unknown.

Browser QA adds a `moved` journey: a co-buyer moved the home to another property before this member's Yes landed. The write carried its basis and was refused (screenshot `7-choice-refused-property-changed-*`).

Not in 5b: ordering and dismissals (5c), RentCast changes (5d), Packages 6 and 7. No migration, scorer, route, RentCast request, flag or native change.

Not in 5a: conflicts and confirm-only UI (5b), ordering and dismissals (5c), RentCast changes (5d). No Match, scorer, route, RentCast, SQL, flag or native change.

### 12.5 Package 5c as built (draft PR)

**Ordering (§7).** `src/lib/confirmationOrder.js` (new; kept out of `propertyEvidence.js` so the save path does not pull `computeMatch` into its bundle) is pure and per member. Nothing about the order is stored.
- `confirmationItems(home, { rental, listingAnswers })` builds one list for this property only (`evidenceForAddress`):
  - unresolved disagreements (5b) and the No HOA / fee disagreement;
  - offered shared facts (No HOA, layout);
  - Home Facts the pasted listing offered when the home was added that nobody added yet. Each needs its own statement for this property (see Review corrections below);
  - the member's own suggestions (pasted text, property record, garage presence, First-Floor Primary), exactly as HomeOverlay reads them;
  - "More we found" evidence that asks nothing. Listing metadata (status, dates, MLS ids) and lines a card already quotes are left out;
  - the listing's subjective claims, kept apart.
- `orderConfirmations({ home, priorities, items, info, claims, dismissed, setAside, target = 3 })`:
  - **Tier.** Each item gets the highest tier among the selected criteria it can change. A disagreement takes the tier of the criterion it affects; an item that changes none goes to More we found.
  - **Impact.** The largest change in the member's exact Match score (the same weights, read from `computeMatch` rows) over every possible answer, each applied to a copy of the home.
  - **Ties.** A possible must-have change first, then catalogue order (`computeMatch`'s order), then kind, then key.
  - **Output.** Every item comes out exactly once, in next (3), Review more, More we found or Dismissed. Items set aside this visit (Not sure, Decide later) go to the end of Review more.
  - Answered criteria and settled disagreements are never asked again.
- It recomputes every render, so a change to priorities, facts, evidence or answers re-orders it.

**One queue, no duplicate confirmations.** Home Facts shows one queue per member (`PropertyEvidenceReview`, Design Foundation only):
- the next three cards (`ConflictChoice` with nothing preselected, `ConfirmCard` with tier chip, source and date, plus `ListingSaysNote` quotes);
- then buttons that open the shared `Sheet` for Review more (n), More we found (n), "The listing describes it as…" (n) and Dismissed (n). Home Facts keeps the founder decision of no inline fold-outs.

The earlier separate row "From the listing · N details not added yet" and its sheet are retired: each offered fact is now a card in this queue. Yes goes through the guarded 5b confirmation (see Review corrections below), only into an empty field, with a value that still fits.

Match Criteria keeps its small "Listing suggests / County records suggest" note on each unanswered row. It is the row's evidence, not a second card. Answering in either place writes the same `checks`, and both then disappear.

**Answers versus dismissals.**
- A personal card's Yes or No is the member's own explicit Match answer (their checks only, the same path as Match Criteria). Not sure sets the card aside.
- A shared offer's or fact's No declines the suggestion. It is dismissed on this device and never writes a negative fact.
- "Dismiss suggestion" on any card declines it. The criterion stays Unknown, and the message says so.

**Private dismissals (§8, F-2).** `src/lib/evidenceDismissals.js` (new).
- **Storage.** `localStorage` key `flh:evidence-dismissals:v1:<userId>:<homeId>`, value `{ [itemKey]: { at, captureId, address } }`. A disagreement's key includes its values, so a new disagreement is asked again.
- **Property identity.** An entry applies only while the home's address names the same property (`sameProperty`): an explicit unit is a different property, and the same property written differently still matches.
- **Failure handling.** Unavailable, full or corrupt storage dismisses nothing and never throws. The item is set aside for the visit and stays listed, with a message.
- **Accounts.** Sign-out leaves the keys under that user id. Another account on the device reads its own key.
- **Read-only views** (realtors) cannot dismiss.
- **Add Home** keeps draft dismissals of disagreements in memory (`createDraftDismissals`):
  - Only after `onSave` resolves are they written under the saved home id, and only those for the property saved.
  - A failed save keeps them in memory.
  - Letting go of the listing material, or starting a fresh draft, clears them.
- **No network.** Imports only `lookupSession.js` (no network). A static test pins that it, and everything it imports, reaches no network, Supabase, API route or analytics, and that no scorer, save path or snapshot code names it.
- `lookupSession.js` is unchanged. `sameProperty` was already there.

**Review corrections (PR #229 review).**
- **Offered facts need their own provenance.** `src/lib/offeredFactEvidence.js` (new), `offeredFactsHere(home)`:
  - With stored evidence, an offered fact is shown only if an evidence item on a pasted-text capture for this address has the same concept (its field) and value, and that capture's quote is the offer's sentence.
  - Its source, date and capture come from that capture (the latest one that states it). Before, any pasted capture for the current address was enough, and its source and date were borrowed. So Property A's "Laundry: Basement" came back after the home moved to Property B and B's own text (Fireplace only) was appended, shown with B's capture and date.
  - Historical evidence stays stored, so the same home naming A again offers it again from A's capture. A same-property restatement gives one card.
  - Legacy snapshots, and attribution-only ones (stored evidence holding only attribution), are read through their legacy captures, as `savedListingAnswers` reads them: kept for their own property, never offered on another one.
- **Offered facts use the guarded confirmation.** Yes calls `chooseShared` (`saveHomeSharedFields`) with:
  - `actions: { [field]: 'confirmed_from_listing' }`;
  - `unchanged: { [field]: <as seen> }`;
  - `basis: { address, claim: { type: 'fact', field, value } }`.

  At save time, on the row read inside the `updated_at`-guarded loop, the server-side helper checks three things:
  - the same property (refusal reason `property`);
  - the fact still offered from this property's evidence, via `evidenceBasisHolds` (reason `evidence`);
  - the field unchanged (`FLH_SHARED_FACT_CHANGED`).

  The confirming member's action is recorded in the attribution. "Saved. Match uses it now." shows only after the save resolves, and a refusal saves nothing and shows why. The ordinary-save `onAddFact` path is removed.
- **Tests.**
  - Four unit regressions: the reviewer's A → B reproduction; concept, value and quote matching plus same-property dedupe; legacy and attribution-only snapshots; the guarded wiring.
  - Four Postgres journeys: a confirmation recorded for the confirming member; a concurrent address change refused (property, then evidence); a concurrent field change refused; the A → B reproduction on the database.
  - Two browser journeys: `fact`, confirmed with its basis and action; `fact-moved`, refused after a concurrent move, with no success message.

**Safeguards kept.** 5a and 5b paths are unchanged:
- Every shared write still goes through `chooseShared` with `unchanged` and `basis`.
- Attribution actions are unchanged.
- The allowlist is frozen and `EXTRACTED_FACTS_AUTO_APPLY === false`.
- Legacy snapshots read through their legacy captures.
- No migration, scorer, route, RentCast request, flag or native change.

**Tests.**
- `test/property-evidence-5c.test.js`: 24 tests.
- `test/property-evidence-5c-db.test.js`: 8 tests on Postgres. Two members sharing a search; a dismissal leaves rows, JS Match and the SQL Compare projection byte-identical; personal and shared answers from the queue; draft dismissals under the saved home only for the property saved.
- Updated pins: `property-evidence-5b.test.js` (No now dismisses; four member writes), `property-evidence-5b-review.test.js` (four claims; `evidenceBasisHolds`) and `add-home-offered-facts.test.js` (offered facts in the queue, through the guarded save).

**Browser QA.** `scripts/visual/property-evidence-5c.mjs` runs 9 journeys at 320, 375, 390 and 1440 px, 36 of 36 passing. Screenshots are in `docs/property-evidence-screenshots/5c/`. `property-evidence-5b.mjs` is updated to find a card in the next three or under Review more, and still passes 10 of 10.

**Known limitations.**
- The A-U3 median is from a 9-home local fixture corpus (documented RentCast shapes and listing text). There are no live captures.
- The Supabase-backed QA script `scripts/qa/add-home-listing-review-e2e.mjs` is updated for the queue but was not run here (it needs the local Supabase stack).
- With browser storage fully blocked, the existing `InstallPrompt` reads `localStorage` unguarded and the app does not render. That predates 5c and is outside it. The 5c QA therefore blocks only this module's keys.

Not in 5c: RentCast changes (5d), Packages 6 and 7.

### 12.6 Package 5d as built (draft PR)

Base: Production `main` at `224f02a` (5c merged). Fixtures only: no live RentCast request was made while building or testing.

**Eligibility per endpoint (§5.1).** `src/lib/rentcastEnrichment.js` (new, pure) holds `enrichmentPlan`. It decides the property record and the listing separately, for one established address.
- **Property record.** Skipped when any of these holds:
  - this session already holds it;
  - this property's evidence answered it within 180 days, a no-record answer included;
  - a saved home in the search has a record for the same address key (`savedHomeWithRecord`);
  - nothing relevant is missing.

  "Relevant" is the card essentials plus stories, garage, or HOA and tax, as the **requesting member's own** priorities select them (`relevantRecordNeeds`). A co-buyer's priorities are never an input.
- **Listing.** Asked when price or status is missing or older than 7 days, for a link with no listing text, or for "Check for the latest" (supported by the plan; no control ships). Skipped when the session holds it, or when any non-error listing answer is under 7 days old.
- **Plan output.** `{ parts, reasons, missing }`. Every reason is named and tested.

**Address established (§4, F-5).**
- A listing link fills in Add Home but makes **no request**. The Find button names the address the link reads ("Look up 51613 Sass Rd"), with "From the link: …" beneath it. Pressing it is the buyer's confirmation and the one lookup.
- The share entry (`/homes?url=`) opens the same way. It still opens a home the search already holds straight away, which needs no request.
- An address FLH cannot identify strictly (`propertyAddressKey`), or one in conflict, makes no request. The buyer is asked for the full address and can add the home by address.

**Route and limits (§5.2).**
- `POST /api/import-listing` accepts `parts`: a valid, non-empty subset of `['property', 'listing']`, defaulting to both. Anything else is a 400.
- `lookupRentCast` asks only those parts.
- The per-user limiter counts **requests**: 40 per 10 minutes, the same as 20 two-request lookups. A request takes `parts.length` units, all or none. `IMPORT_LOOKUP_USER_LIMIT` still names lookups.
- The Add Home session limit is **16 requests** (`SESSION_REQUEST_LIMIT`, checked by `sessionGate`).
- The session cache is per endpoint (`kind|addr|part`). A no-record answer is kept, so the same 404 is not paid for twice.
- One pure composer, `src/lib/rentcastParts.js` `lookupResponse`, builds the response from whichever parts exist. The route uses it for what it fetched, and Add Home uses it to combine a part fetched now with one it already holds. A split lookup therefore gives exactly what one lookup gives (tested with `deepEqual`). The response also carries each part's record, limited to the documented keys the normaliser reads.

**Requests never exceed `main` (AC-R4).** A seeded property test runs 400 random Add Home sessions of 14 import actions each. Each action uses one of 4 addresses, pasted text (none, partial, rich or complete), links, and endpoint answers (ok, no record or error), under the same rules as `main`. After every action it asserts that cumulative 5d requests are at most `main`'s.
- The test found one way to exceed `main`. 5d asks one endpoint, that request fails, and 5d retries it on every later lookup of the property. `main` gets a 200 from its other endpoint, keeps the whole answer, and never retries.
- Fix (`rememberFailure`): a failed request for only some parts is kept for the session, just as `main` keeps a partial answer. A failure of every part is still never kept, so it can be retried as before.
- Disabling the fix makes the test fail at the same step.
- The busy cooldown is the same rule in both and only removes requests, so the model leaves it out.

**Historical listings (§5.4).** A listing is history only when it is Inactive, or Active but last seen more than 7 days before the request. `rentCastListingIsHistorical` and `normalizeRentCastFields(…, { now })` handle this.
- No current price, days on market or status comes from it. The status fact reads "Not current (last seen over a week ago)", and the last price is shown as "not a current asking price".
- It supplies no applied field at all, and its capture is marked `historicalListing`, so it never counts as a current status for §5.1 (see Review fixes below).
- Add Home says plainly "There's no current listing on file for this address." and offers **Paste the listing**, which opens the paste box and focuses it. It does the same when no listing is on file at all.

**Budget guard (§5.3, F-1).** `src/lib/rentcastBudget.js`.
- `budgetDecision({ used, allowance })` returns ok, alert (≥ 80%) or stop (≥ 100%).
- `currentRentCastUsage()` is `{ used: null, allowance: null, enforced: false }`, so the decision is always ok. **The guard is unenforced**, and the code, the route and this spec say so.
- The route calls it before the limiter and before any request. A stop answers 503 `{ reason: 'budget' }` and Add Home shows the manual path.

**Saved-home check (§5.6): logic only, not activated.** `savedHomeLookupPlan({ home, canEdit, priorities, now })`:
- reads the saved address as established;
- reuses the property record (a no-record answer included) for **180 days** (F-3) and the listing for 7;
- applies only to decision-makers;
- builds the button text ("Checked 3 days ago", "Property record checked on Dec 2; listing will be checked") and the disabled reason.

No component calls it, and there is no "Check property records" control. A static test pins three things:
- `HomeModal.jsx` is the only caller of `/api/import-listing`;
- nothing outside Add Home imports `rentcastEnrichment`;
- Home Facts, the overlay and the queue make no request.

**Safeguards kept.**
- `EXTRACTED_FACTS_AUTO_APPLY === false`.
- A lookup in parts becomes evidence through the same capture path, one capture per endpoint that answered (see Review fixes below).
- 5a–5c identity, attribution, confirmation, dismissal and Match paths are unchanged.
- No scorer change, migration, flag or native change.

**Tests.**
- `test/property-evidence-5d.test.js`: 17 tests covering AC-R1–R6.
- `test/property-evidence-5d-db.test.js`: 3 tests on Postgres:
  - a property-only lookup saved and read back by owner, co-buyer and realtor;
  - a historical listing saved as history for both members;
  - a co-buyer edit keeping the record checks.
- Pins updated for the intended changes: route and Add Home lookup order, session limit in requests, the share entry, a fresh draft on Find, and the composer's failure count.
- The documented-fixture lookups in `rentcast-import-accuracy.test.js` now run at the fixtures' own date, because their listing was last seen on 2026-10-18.

**Browser QA.** `scripts/visual/property-evidence-5d.mjs` runs 8 journeys at 320, 390 and 1440 px: link, history, stale, paste, complete, unclear, budget and saved. All 24 pass. Screenshots are in `docs/property-evidence-screenshots/5d/`. The 5b and 5c visual runs still pass (10/10 and 36/36), with 5b now pressing "Look up". The full-stack fixture `scripts/qa/rentcast-fixture.mjs` sees its listing yesterday by default, and `QA_RENTCAST_LISTING_LAST_SEEN` sets the date for history.

**Known limitations.**
- **The share entry needs one tap.** Opening Add Home from a shared link now needs the press that names the address (F-5); it no longer looks up on open.
- **Short addresses.** An address without a city and state or a ZIP is no longer looked up (§4).
- **Paste reading.** The paste reader does not read lot sizes written with a thousands separator ("12,632 sq ft"), so such text still leaves the lot size to the record. Extraction is unchanged here.

**Review fixes (independent review of PR #230 at `db92639`).** Two defects were reproduced and are fixed within 5d.

1. **A historical listing supplied applied fields.** An Inactive listing, or an Active one last seen over 7 days before the request, filled bedrooms, bathrooms, square footage, lot size, property type, HOA fee, MLS number, address and map point.
   - Now only a **current** listing (Active and seen within 7 days) supplies any applied field (`normalizeRentCastFields`). A listing with no reported status supplies none either.
   - County-record values stay exactly as the record states them. A gap in the record stays Unknown and is never filled from history.
   - The historical listing stays as dated context: status, last listed price ("not a current asking price"), dates and MLS number, as `listingFacts` that Match never reads.
   - Saved-home Listing Context shows a stale listing as "Not current (last seen …)", with no days on market and never "Active" (`listingSnapshotContext`). Add Home's found card treats it as no longer listed.
   - Tested: Match on a home with a county record and a historical listing equals Match on the county record alone.
2. **Endpoints were not persisted separately, and no-record answers were lost.**
   - Each endpoint that answered is now saved as its own capture, `rentcast_property` or `rentcast_listing`. It is dated when that endpoint was **requested** (`capturedAt`), not when the home was saved. It holds only its own statements: `fieldSources` says which endpoint supplied each field, and listing facts go to the listing.
   - `rentcastParts.endpointChecks` gives each part's answer: a record (ok), a record for another address (mismatch), or no record (empty). An error is never a check and is never saved.
   - The route now sends each part's outcome with a failure too. From a failed response Add Home keeps only the parts that answered, never an error, and an error never hides an answer the session already holds.
   - Add Home keeps the draft's checks for its property, and Save joins them to the snapshot (`withEndpointChecks`). As a result, a lookup where **both** endpoints found no record, or **one** found no record while the other **failed**, leaves its no-record captures (`noRecord: true`) on the saved home. With nothing found and nothing pasted, the snapshot holds only the checks.
   - Checks are joined only for the draft's own property, and identity is checked as for every capture.
   - Legacy snapshots, and results without endpoint checks (every snapshot saved before), are read exactly as before as one combined capture. Existing evidence is merged, never replaced.
   - Request counts are unchanged. The AC-R4 property test now follows the route's real response rule in both arms (an empty answer beside an error is a failure, for `main` too) and keeps no-record answers from failed responses in 5d. It passes. Removing the one-part failure rule still makes it fail at the same step.
   - Tests:
     - `test/property-evidence-5d-review.test.js`: 12 tests, all failing at `db92639`, all passing now;
     - `test/property-evidence-5d-db.test.js`: now 8 tests, all through the Add Home save path, with save and reopen for owner, co-buyer and realtor.

Not in 5d: Packages 6 and 7, activating the saved-home check, a durable usage counter.

**Effort:** 3–4 days for 5a–5c and 2–3 days for 5d, per delivery-sequence. These are estimates.

**Not in this package:** migrations, SQL function, policy or comment changes, new routes, realtime, flags or environment variables, Package 6 destinations, OCR, native code, AI, the `property_evidence` table, attached/detached garage.

## 13. Acceptance criteria

**Evidence and persistence**
Criteria marked ✅ are met by 5a and named by test; the rest are kept unchanged for 5b–5d.

- [x] **AC-E1 ✅:** a paste produces one capture whose items carry kind, strength, source, `capturedAt` and quote. The raw text is absent from the stored JSON (sentinel test).
- [ ] **AC-E2:** the four kinds are mapped per §2.1. A test covers each prose rule's kind, and an item is never upgraded.
- [x] **AC-E3 ✅:** evidence appended by A survives B saving an edit from an older copy. Two concurrent appends both land. *(5a DB tests: "a co-buyer saving an edit from an older copy…", "two evidence writes racing both land…"; removing the `updated_at` guard makes the race test fail.)*
- [x] **AC-E4 ✅:** a capture for another `addressKey` is refused, and nothing is written, on creation, insert, replacement, merge and append; mixed snapshots and address changes are covered (§12.2). A realtor cannot append.
- [x] **AC-E5 ✅ (store; the visible message lands with the first UI caller):** nothing is dropped to fit: repeats merge, the 10-capture fixture stays under 128 KB, and the 256 KB path refuses visibly.
- [x] **AC-E6 ✅:** every legacy snapshot fixture gives the same provenance as `main` unless attribution exists. A legacy snapshot is never lost or rewritten by an edit, and a newer import keeps its evidence *(5a DB test "a legacy snapshot is never lost…")*.

**Applied basics and confirm-only (point 7)**
- [x] **AC-A1 ✅ (5b):** allowlisted basics fill empty fields exactly as on `main`, checked by a golden test over the existing import fixtures. The only differences are the two tightenings in §3.2.
- [x] **AC-A2 ✅ (5b):** a disagreement on a filled field keeps the value and shows both. On an empty field it stays Unknown **whatever the sources' strengths** (revision 3).
- [x] **AC-A4 ✅ (5b):** no automatic path overwrites a value that carries a member's attribution record; disagreeing evidence is shown beside it.
- [x] **AC-A3 ✅ (5b):** no non-allowlisted item changes any member's Match without a buyer action, and `EXTRACTED_FACTS_AUTO_APPLY === false` *(the constant is pinned in 5a; the rest lands in 5b)*.

**RentCast (§R7)**
- [x] **AC-R1 ✅ (5d):** a decision-table test gives: a single URL before the import action = 0, and = 2 once the import action naming its address is pressed (F-5); rich text with address, price and status within 7 days = 0–1 (property record only when a relevant field is missing); low-confidence or conflicting address = 0.
- [x] **AC-R2 ✅ (5d):** the property and listing endpoints are decided independently. A test covers each skip reason, including dedup against a saved home and a cached `no_record`.
- [x] **AC-R3 ✅ (5d):** Inactive, or `lastSeenDate` older than 7 days, means history only. No current price or status comes from it, and "Paste the listing" is offered.
- [x] **AC-R4 ✅ (5d; seeded property test, 400 sessions):** a property test shows requests ≤ `main` for every import input. The limits count requests (40 per 10 min per user, 16 per session).
- [x] **AC-R5 ✅ (5d):** `budgetDecision` gives alert at ≥ 80% and stop at ≥ 100%. A stop makes zero requests and leads to the manual path. With `used = null` it is inert, and the code and docs call it unenforced (F-1).
- [x] **AC-R6 ✅ (5d; static test: one caller of the route, no saved-home control):** "Check property records" on a saved home obeys the same rules, and **no control for it ships** until a budget guard is approved (F-1); a test asserts there is no such caller. Opening a home or Home Facts, a co-buyer viewing, or a realtor makes no request. No test or QA script sends a live RentCast request.

**Ordering (§R10)**
- [x] **AC-O1 ✅ (5c):** the ordering is Must Have, Important, Nice to Have, then decision impact, with deterministic ties *("AC-O1: …" tests: different priorities give different orders for the same home; tier; impact on copies; ties independent of input order)*.
- [x] **AC-O2 ✅ (5c):** every unresolved item stays reachable (next cards + Review more + More we found + Dismissed); a test counts items in against items out. Median confirmations on the fixture corpus are reported *(9 local fixtures: [0, 3, 4, 2, 1, 1, 4, 0, 1], median 1)*.

**Privacy, attribution and independence**
- [x] **AC-P1 ✅ (5c):** a dismissal is written only to device-local storage under the member's and home's key, and to nothing on the server (static test). Another account on the same device, a co-buyer and a realtor cannot see it. Neither scorer reads it, and it never carries to another home's draft *(unit, Postgres and browser: the database rows, JS Match and SQL projection are byte-identical after dismissing everything)*.
- [x] **AC-P2 ✅ (names deferred, §6):** attribution is written in the same update as the field. An author shows only when the attributed value equals the current value; otherwise none is named. A matching captured value never produces an author *(5a tests "attribution follows recorded writes only…", "the Edit Home tag names an author only from a recorded action")*.
- [x] **AC-P3 ✅ (I-1, I-2, I-4; 5c):** the Unknown property test passes; a two-member test shows independence in both JS and SQL; existing Match tests pass unedited *(no Match, scorer or Match test file changed in 5c)*.
- [x] **AC-P4 ✅ (5b, `property-evidence-5b-db.test.js`):** garage presence confirmed by A gives the same JS and SQL result for A and leaves B unchanged.

**Release hygiene**
- [x] **AC-H1 ✅ (5d):** `npm test` passes. With 5d: 2317 tests, 1889 pass, 0 fail, 428 skipped without Postgres; with Postgres 2293 pass, 0 fail, 24 skipped (PostgREST-only); `next build` passes. With 5c: 2289 tests, 1868 pass, 0 fail, 421 skipped without Postgres; with Postgres 2265 pass, 0 fail, 24 skipped (PostgREST-only); `next build` passes. Earlier: On `main` at `4ea4394`: 2182 tests, 1795 pass, 0 fail, 387 skipped without Postgres. With 5a after the second review: 2218 tests, 1817 pass, 0 fail, 401 skipped; with Postgres 2194 pass, 0 fail, 24 skipped (PostgREST-only). The DB-backed suite passes with Postgres, and `next build` passes.
- [x] **AC-H2 ✅ (5b–5d; 5d: 8 journeys × 320/390/1440 px, 24/24, including a historical listing, a stale one and no "Check property records" control, F-1):** browser QA with fixtures at 390 px and on desktop: paste → confirmations ordered by tier, a conflict choice, a historical listing, "Check property records", and two-member independence. Screenshots go in `docs/property-evidence-screenshots/`.
- [x] **AC-H3 ✅ (5d):** the diff contains no file under `supabase/`, nothing under `ios/`, and no flag or environment change; a script checks this. *(5c and 5d: `git diff --name-only` against the base lists no `supabase/`, `ios/`, `.env*` or flag file, and no scorer.)*
