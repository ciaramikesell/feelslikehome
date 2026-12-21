# Package 5: Property Evidence & Match integration (technical specification, revision 2)

**Status:** documentation only, for founder review. Nothing here is built.
**Base:** `main` at `4ea4394` (Extraction V2 #224 and import reliability #211 both merged).
**Authoritative sources:** read from branch `claude/adoring-meitner-ywmw55` (commit `b2e2c1a`, not merged):
- `docs/property-intelligence/share-once-implementation-plan.md` (the **plan**): §R7 conditional RentCast enrichment, §R8 Property Evidence integration, §R9 destination intelligence, §R10 minimising confirmations;
- `PI-0-criterion-intelligence-audit.md` (**PI-0**), especially §4.1, §7.1 and §13 (the live RentCast capture);
- `founder-decisions.md` (D3, D9, D10, D11 and the approved directions);
- `delivery-sequence.md` (Package 5 = §R8 + §R10, plus §R7 enrichment; §4 usability target).

Where this spec and those documents differ, the documents win. §11 lists every place where this spec has to *interpret* them.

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

## 1. What revision 1 got wrong, now corrected

| Revision 1 | Corrected to |
|---|---|
| Labelled R7 = persistence, R10 = RentCast | R7 = conditional RentCast, R8 = Property Evidence, R9 = destinations (deferred), R10 = minimise confirmations |
| One combined RentCast condition | Separate eligibility for `/v1/properties` and the listing endpoint, the established-address rule, the 7-day freshness window (D9), stale listings as history only, the 80% / 100% budget guard (D10) (§5) |
| Two evidence kinds | All four plan kinds: reported fact, inferred suggestion, subjective claim, personal observation (§2) |
| "Top 3, rest behind a link"; item caps that dropped evidence | Must Have → Important → Nice to Have, then decision impact. Three is a target, not a cap. Nothing is dropped to meet it or to save space (§7) |
| Dismissals in the shared snapshot | Dismissals stay in the member's own `home_member_state` row, which co-buyers cannot read (§8) |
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
- **Stale copies can no longer erase evidence.** An update through `saveHomePersonalAndShared` stops sending `listing_import`. Today it sends the editor's copy (`collaboration.js:1220`), which would erase evidence appended since. Only the insert path and the two guarded helpers write it.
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

Rules kept: empty fields only; never overwrite; Unknown stays Unknown.

### 3.2 Two tightenings, both of which can only *reduce* automatic application

- **A disagreement is shown, not settled silently.**
  - When two captures disagree on an allowlisted field, both values are shown (plan §R7 "visible conflict, not a silent overwrite").
  - If the field is already filled, it **keeps its value** until the buyer chooses: today's behaviour, now visible.
  - If two sources arrive in the same import and disagree on an empty field, the field stays empty and Unknown. This follows plan §R8: a conflict at equal strength is Unknown. Across strengths (RentCast is `authoritative`, text is `explicit`), today's order is kept: the provider fills first, and the disagreement is shown with nothing preselected in the choice.
  - Example from PI-0 §13: county baths 1 against listing baths 1.5, used silently today, now shown.
- **A stale listing is never current.** A RentCast listing that is Inactive, or Active but `lastSeenDate` older than 7 days (D9), no longer supplies price, rent, status or days on market (§5.4).

### 3.3 Everything else is confirm-only

This covers Extraction V2's feature and Home Facts findings, `hasHoa`, stories and layout, garage presence, and every inferred suggestion. These are offered, and they change Match only after a member taps **Use** or **Confirm**, or chooses in a conflict.

`EXTRACTED_FACTS_AUTO_APPLY = false` is a code constant in `propertyEvidence.js`, pinned by a test; it is not a runtime flag. Turning it on is a separate change that requires both:
- **G-1:** founder-consented real-device transcripts measured against the 34-case checklist and plan A-E2 (explicit precision ≥ 0.98, candidates ≥ 0.90, zero negatives from silence) and A-E3; and
- **D3 = (a)** (founder-decisions.md): explicit reported facts only, objective criteria only, with source, date and one-tap undo. Inferred suggestions stay confirm-only even then.

---

## 4. Address established (shared helper for 5 and 6)

`isAddressEstablished(draftOrHome)` in `src/lib/propertyEvidence.js`, following plan §R9. The address is established when:
1. **the buyer confirmed it:** chosen from Places Autocomplete, or confirmed with "This is the address" in Add Home. A saved home's address counts as confirmed; **or**
2. **it is high-confidence:** two independent sources agree (`sameListedAddress`: text address and URL path, or either one and the Autocomplete choice), **or** it is a structured high-confidence URL parse (Redfin, Realtor.com: `confidence: 'high'`) with no contradicting text address. This single-source rule is an interpretation (§11 F-5).

Never established:
- a low-confidence URL parse (Zillow, Homes.com flat paths, generic);
- an address in conflict;
- text naming two homes;
- text that `pastedTextFits` rejects.

The 250 m rule is unchanged. It applies when a RentCast result is accepted (`normalizeRentCastFields` address match and coordinate agreement). Package 6 also uses it for destinations.

**Behaviour change:** a low-confidence URL alone now makes **0** requests until the buyer confirms the address with one tap. Today it makes 2. This is plan A-R1.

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

**Invariant, enforced by a property test:** for every import input, requests under Package 5 ≤ requests on `main`. The test enumerates the decision table (§12 AC-R1…R4). The only path that can add requests relative to today is the manual saved-home check (§5.6). It is explicitly initiated, uses the same limits and caches, and is bounded to at most 1 listing request per home per 7 days and 1 property request per home per re-check interval.

### 5.3 Budget guard (D10: 80% alert, 100% stop)

- **What exists:**
  - No durable request counter anywhere. The only limiter is per serverless instance, in memory.
  - RentCast returns no usage or rate-limit headers (PI-0 §13.2).
  - RentCast has **no hard cap**, so overage is billed (PI-0 §13).
- **What can be built without a migration or a new service:** the guard's logic and its hook point.
  - `budgetDecision({ used, allowance })` returns `ok`, `alert` (≥ 80%) or `stop` (≥ 100%).
  - It is called in the route before any request, with `stop` returning `{ reason: 'budget' }`; Add Home then continues by address with the manual path, as for `user_limit`.
- **What cannot be built:** a reliable `used` count shared across instances. That needs a durable store (a one-table migration) or an external service (a subscription), and both are outside this package. → **Founder decision F-1** (§11).
  - Until then, the hook gets `used = null` and the guard is inert.
  - The founder's dashboard check stays the meter, as in PI-0 §13.
  - Package 5 lowers usage (§5.2), so the exposure doesn't grow.

### 5.4 Stale listings are history only (PI-0 §13)

- A listing capture is **historical** when RentCast's status is Inactive, **or** `lastSeenDate` is older than 7 days at request time.
- A historical capture fills nothing, is never the current price, rent or status, and doesn't count as "fresh" for §5.1. It appears in Listing context as history ("Last listed at $X, seen 2.4 years ago"), as `listingSnapshotContext` does today.
- When the result is **no record** or **historical only**, the buyer sees plainly "There's no current listing on file for this address", with **Paste the listing** (PI-0 §7.1 step 6). The live sample shows this is the common case: 4 of 5 advertised homes had no record or a stale listing.

### 5.5 Results become evidence

Each response becomes a `rentcast_property` or `rentcast_listing` capture, and both go through §3: allowlisted basics fill empty fields, disagreements are shown, and everything else is confirm-only. A `no_record` result is cached as a capture, so the same 404 is never paid for twice. An `error` is not cached.

### 5.6 Manual saved-home property-record lookup (point 6)

**"Check property records"** sits on Home Facts for a saved home, available to decision-makers only (the existing `homes` update policy). It is the same code path: `isAddressEstablished` (the saved address), `enrichmentPlan` (with `trigger: 'manual'`), the same `parts`, limits, budget guard, caching and identity refusal.

Opening a home, opening Home Facts, a co-buyer viewing, or a realtor never triggers a request.

The button shows what it would do: "Checked 3 days ago", or "Property record checked on 2 Dec; listing will be checked". It is disabled with a reason when nothing is eligible.

**Re-check interval for the county record:** a saved `rentcast_property` capture (including `no_record`) is reused for **180 days**, then may be re-checked manually (founder decision F-3).

---

## 6. Provenance and attribution (point 5)

**Problem on main:** `fieldProvenance` labels any filled value that differs from the snapshot "Added by you", even when a co-buyer entered it. It also cannot tell who confirmed a listing value. A value equal to a captured value says only that the value *matches* the listing, not who put it there.

**Rule:** authorship is **recorded when the value is written** and never inferred.
- Every shared-field write through the client helpers (`saveHomePersonalAndShared` insert and update, `saveHomeSharedFields`, conflict choices, confirmations) records `evidence.attribution[field] = { userId, at, action, value }`.
  - `action` is one of `entered`, `confirmed_from_listing`, `chose_in_conflict` or `filled_from_listing` (allowlisted basics at Add Home).
  - It is written **in the same UPDATE** as the field, with the `updated_at` guard, so a field and its attribution can never diverge through these paths.
- **Display:**
  - The name is shown ("Added by Sam", "Confirmed by you from the listing · 12 Dec") **only** when the attribution's `value` equals the field's current value.
  - Otherwise, for example after a write by an older path or by a database function such as accepting a realtor suggestion (`schema.sql:2330`), the label is **"Added by a member"**, with no name. It is never a guessed name.
- **"From listing"** now needs both: the value equals an evidence item, **and** the attribution action is `filled_from_listing`, `confirmed_from_listing` or `chose_in_conflict`, or there is no attribution at all (a legacy snapshot, which keeps today's behaviour).
  - A member who types the same value the listing states is "Added by <member>". The value is still shown as agreeing with the listing: "Listing says the same".
- Captures record `addedBy`, so "Property record checked by Sam on 2 Dec" is exact.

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

## 8. Personal dismissals stay private (point 4)

**Can existing private storage hold them without a migration? Yes:** the caller's own `home_member_state` row.
- **Its RLS:**
  - SELECT allows only `auth.uid() = user_id` or the search's realtor (`hms_participant_or_realtor_select`);
  - INSERT and UPDATE are own-row and decision-makers only.
- **Co-buyers cannot read another member's row.** The co-buyer Compare RPC reads `checks` only by criterion key.

**Storage:** a reserved key, `checks._flhEvidenceReviews = { [concept]: { at, captureId } }`.
- The key has no `:`, so it can never equal a criterion key. Criterion keys are always `category:label`, and the SQL scorer builds them as `category || ':' || label`, so it can never read this key and no SQL change is needed.
- **JS call sites that enumerate `checks` must skip it:**
  - `trueCheckLabels` (`matching.js:26`). Without the guard, an object value would show as a "feature";
  - `lookupSession.js:76` (draft "answers" detection) and `:186` (carry-over to another property), where dismissals must never move to a different home;
  - `foldLegacyCheckAliases` (`constants.js:462`).

  One `answerEntries(checks)` helper replaces those direct enumerations, and a test greps `src/` for any other `Object.entries|keys|values(…checks)`.
- **Realtor pages:** the realtor pages (`app/(app)/people/[searchId]/…`) pass `checks` to `computeMatch`, which reads it only by criterion key, so the reserved key has no effect there. The guard test covers them too.
- **What a dismissal is and isn't:** a dismissal is never an answer. `resolveCriterionAnswer` and `computeMatch` ignore the key, a dismissed concept stays Unknown, and a test checks the key with both scorers.

**Visible to the search's realtor**, exactly as that member's answers already are. → **Founder decision F-2** if dismissals should be hidden from realtors too; the alternative is device-local storage, which doesn't sync.

---

## 9. Co-buyer independence and Match invariants

| Destination | Stored | Who | Effect on the co-buyer |
|---|---|---|---|
| Shared property fact (beds, `hasHoa`, `homeLayout`, rental booleans…) | `homes` column + `evidence.attribution` | Any decision-maker | Both members' Match read the fact against their **own** priorities. This is today's semantics, now with attribution |
| Personal criterion answer (`features:*`, `exterior:Garage` presence) | The confirming member's `home_member_state.checks` | Each member separately | None. Each gets their own suggestion; an answer is never copied |
| Dismissal | Own `checks._flhEvidenceReviews` | That member | None |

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

## 11. Genuine founder decisions remaining

| # | Decision | Options | Recommendation (default until decided) |
|---|---|---|---|
| **F-1** | D10's budget guard needs a reliable monthly request count, and none exists without a database table or an outside service | (a) Package 5 ships the guard logic and hook, inert. A later, separately approved one-table migration (counter + `security definer` increment) turns it on. The founder supplies the monthly allowance in that PR · (b) hold Package 5's RentCast changes until the counter exists | **(a)**: Package 5 only lowers usage, and the dashboard stays the meter meanwhile |
| **F-2** | Personal dismissals are hidden from co-buyers, but the search's realtor can read them, as they already read that member's answers | (a) accept · (b) device-local only (not synced across devices) | **(a)** |
| **F-3** | Re-check interval for a saved home's county record | 90 · **180** · 365 days | **180 days** (county data changes rarely; `no_record` is included) |
| **F-4** | D3 itself is unchanged: explicit reported facts applied automatically, with undo | — | Already open in `founder-decisions.md`. Package 5 builds the confirm-first default (b) and does not need it decided |
| **F-5** | Interpretation to confirm: a single **structured** high-confidence URL (Redfin, Realtor.com) counts as an established address, so that plan A-R1 ("URL-only import = 2") and §R9 agree. Low-confidence URLs need one tap first | confirm · require a second source for all URLs (then URL-only = 0 until confirmed) | **Confirm** |

Already settled by the documents and not reopened: D9 (7 days), D10 thresholds (80% / 100%), D11 (snapshot JSON until after release QA), and the usability target.

---

## 12. Implementation scope (four PRs, each mergeable on its own)

| PR | Contents | Main files |
|---|---|---|
| **5a: Evidence store and attribution** | `propertyEvidence.js` (`captureFromExtraction`, `captureFromRentCast`, `mergeEvidence`, `evidenceView`, kind mapping, `isAddressEstablished`); `appendListingEvidence`; remove `listing_import` from update writes; attribution recorded in the same guarded UPDATE; `factProvenance` | `src/lib/propertyEvidence.js` (new), `importSnapshot.js`, `homeProvenance.js`, `supabase/collaboration.js` |
| **5b: Conflicts, the allowlist and confirm-only** | Frozen allowlist; shown conflicts (replaces the silent pick in `combineImportResults`); `ConflictChoice`; `EXTRACTED_FACTS_AUTO_APPLY`; `hasHoa`, stories and layout, and garage presence offered | `listingTextHomeFacts.js`, `listingTextAnswers.js`, `HomeModal.jsx`, `HomeFacts.jsx` |
| **5c: Ordering and private dismissals** | `orderConfirmations`; next cards + Review more + More we found; `checks._flhEvidenceReviews`; `answerEntries` guard | `propertyEvidence.js`, `matching.js` (helper only), `lookupSession.js`, `constants.js`, `HomeFacts.jsx`, `HomeOverlay.jsx` |
| **5d: Conditional RentCast** | `enrichmentPlan`; `parts` in the route and `lookupRentCast`; request-unit limits; historical listings; inert `budgetDecision` hook; "Check property records" on saved homes | `api/import-listing/route.js`, `rentcastLookup.js`, `lookupRateLimit.js`, `lookupSession.js`, `HomeModal.jsx`, `HomeFacts.jsx` |

**Effort:** 3–4 days for 5a–5c and 2–3 days for 5d, per delivery-sequence. These are estimates.

**Not in this package:** migrations, SQL function, policy or comment changes, new routes, realtime, flags or environment variables, Package 6 destinations, OCR, native code, AI, the `property_evidence` table, attached/detached garage.

## 13. Acceptance criteria

**Evidence and persistence**
- [ ] **AC-E1:** a paste produces one capture whose items carry kind, strength, source, `capturedAt` and quote. The raw text is absent from the stored JSON (sentinel test).
- [ ] **AC-E2:** the four kinds are mapped per §2.1. A test covers each prose rule's kind, and an item is never upgraded.
- [ ] **AC-E3:** evidence appended by A survives B saving an edit from an older copy. Two concurrent appends both land.
- [ ] **AC-E4:** a capture for another `addressKey` is refused, and nothing is written.
- [ ] **AC-E5:** nothing is dropped to fit: repeats merge, the 10-capture fixture stays under 128 KB, and the 256 KB path refuses visibly.
- [ ] **AC-E6:** every legacy snapshot fixture gives the same provenance as `main` unless attribution exists.

**Applied basics and confirm-only (point 7)**
- [ ] **AC-A1:** allowlisted basics fill empty fields exactly as on `main`, checked by a golden test over the existing import fixtures. The only differences are the two tightenings in §3.2.
- [ ] **AC-A2:** a disagreement on a filled field keeps the value and shows both. On an empty field, from equal-strength sources, it stays Unknown.
- [ ] **AC-A3:** no non-allowlisted item changes any member's Match without a buyer action, and `EXTRACTED_FACTS_AUTO_APPLY === false`.

**RentCast (§R7)**
- [ ] **AC-R1:** a decision-table test gives: URL-only with an established address = 2; rich text with address, price and status within 7 days = 0–1 (property record only when a relevant field is missing); low-confidence or conflicting address = 0.
- [ ] **AC-R2:** the property and listing endpoints are decided independently. A test covers each skip reason, including dedup against a saved home and a cached `no_record`.
- [ ] **AC-R3:** Inactive, or `lastSeenDate` older than 7 days, means history only. No current price or status comes from it, and "Paste the listing" is offered.
- [ ] **AC-R4:** a property test shows requests ≤ `main` for every import input. The limits count requests (40 per 10 min per user, 16 per session).
- [ ] **AC-R5:** `budgetDecision` gives alert at ≥ 80% and stop at ≥ 100%. A stop makes zero requests and leads to the manual path. With `used = null` it is inert.
- [ ] **AC-R6:** "Check property records" on a saved home obeys the same rules. Opening a home or Home Facts, a co-buyer viewing, or a realtor makes no request. No test or QA script sends a live RentCast request.

**Ordering (§R10)**
- [ ] **AC-O1:** the ordering is Must Have, Important, Nice to Have, then decision impact, with deterministic ties.
- [ ] **AC-O2:** every unresolved item stays reachable (next cards + Review more + More we found + Dismissed); a test counts items in against items out. Median confirmations on the fixture corpus are reported.

**Privacy, attribution and independence**
- [ ] **AC-P1:** a dismissal is written only to the dismissing member's row. Read as the co-buyer, it is not visible (RLS test on real Postgres). Neither scorer reads it, and it never carries to another home's draft.
- [ ] **AC-P2:** attribution is written in the same update as the field. A name shows only when the attributed value equals the current value, otherwise "Added by a member". A matching captured value never produces a name.
- [ ] **AC-P3 (I-1, I-2, I-4):** the Unknown property test passes; a two-member test shows independence in both JS and SQL; existing Match tests pass unedited.
- [ ] **AC-P4:** garage presence confirmed by A gives the same JS and SQL result for A and leaves B unchanged.

**Release hygiene**
- [ ] **AC-H1:** `npm test` passes. On `main` today: 2182 tests, 1795 pass, 0 fail, 387 skipped without Postgres. The DB-backed suite passes with Postgres, and `next build` passes.
- [ ] **AC-H2:** browser QA with fixtures at 390 px and on desktop: paste → confirmations ordered by tier, a conflict choice, a historical listing, "Check property records", and two-member independence. Screenshots go in `docs/property-evidence-screenshots/`.
- [ ] **AC-H3:** the diff contains no file under `supabase/`, nothing under `ios/`, and no flag or environment change; a script checks this.
