# PI-0 — Complete Criterion Intelligence Audit

**Status:** read-only audit, delivered for founder review. No application code, database, flags, integrations or PRs were changed.
**Update (same day):** with founder approval, the existing capture tool made **10 live RentCast requests** (5 properties). Redacted results are in `test/fixtures/rentcast/`, and §13 reports what they changed. Estimates that came from documented shapes are now marked as such.
**Branch:** `claude/adoring-meitner-ywmw55` · **Date:** 2026-12-15

Companion files in this folder:

| File | What it is |
|---|---|
| `criterion-inventory.json` / `.csv` | One row per canonical criterion (155 rows), every audit field, machine-readable |
| `coverage-summary.md` | Counts by class, by search type and by category (generated from the JSON) |
| `source-coverage-matrix.md` | Source × criterion matrix (which evidence source can speak to which criterion) |
| this report | Narrative, method, verified capabilities, buyer model, roadmap, first package, reconsider list, founder questions |
| `PI-0-listing-acquisition-mobile-import.md` | Extension: listing acquisition and mobile import feasibility (Share Extension, portals, screenshots/OCR, licensed providers) |

The per-criterion table in §8 is generated from the JSON, so the report and the inventory cannot drift.

---

## 1. Executive summary

**The question.** A buyer selects every criterion FLH offers, imports one property, and answers nothing. What can FLH establish on its own?

**Today's answer: very little beyond the basics.**

- An all-criteria **Home to Buy** buyer has **72–73 scored criteria** (72 selectable in the live Home to Buy experience; 73 counting `garageSpacesMin`, which only V9 Step 1 offers).
- **Live data (§13):** across the four sale properties captured, Match evaluated **7, 5, 0 and 0 of 72**, an average of **3 of 72 (4.2%)**. The best case is a current Active listing with a full county record: 7 of 72 (9.7%). Two of five addresses had **no RentCast record at all**. Two more had only **old inactive listings** (last seen about 2.4 and 4.8 years ago) although they are currently advertised.
- The earlier estimate from **documentation-derived shapes** was 9 of 72 (12.5%) for a typical import and 5 of 72 (6.9%) for a sparse one. It was optimistic: live records omit `garageSpaces`, and they report cooling as `"Commercial"`, so Garage and Central Air stay Unknown. Everything else is Unknown too, correctly, since Unknown is never a mismatch.
- If the buyer **pastes a listing description** and confirms every suggestion FLH already makes, coverage reaches **20 of 72 (27.8%)** — but every one of those extra answers needs a person to confirm it.
- **No AI, vision, places, school, parcel or open-geodata source is used anywhere in the app.** The only external sources are RentCast (2 requests per lookup) and Google Places Autocomplete / Geocoding / Routes (drive time only).

**Classification of the 73 Home to Buy criteria (one primary class each):**

| Class | Meaning | Count | Share |
|---|---|---:|---:|
| A | Automated today | 10 | 13.7% |
| B | Existing data, not fully used | 2 | 2.7% |
| C | Needs new logic or a new integration (can be fully automatic) | 7 | 9.6% |
| D | Assisted discovery — evidence can be found, a person confirms | 45 | 61.6% |
| E | Human assessment only | 9 | 12.3% |

Across **all 137 unique scored-capable criteria** (every search type and legacy): A 14 (10.2%), B 6 (4.4%), C 17 (12.4%), D 63 (46.0%), E 37 (27.0%) *(after the live capture moved Basement from B to D)*. A further 18 pieces of buyer input are **collected but never scored** (V9 neighborhood settings, nearby amenities, important destinations, search areas).

**What this means.** FLH's ceiling for *fully automatic, trustworthy* answers is roughly **25–30%** of a maximal buyer's criteria (A + B + C). The large middle (D, ~60% for Buy) is where FLH's real product value lies: finding the evidence and asking the buyer to confirm it, quickly. Roughly an eighth (E) should stay human by design.

**Most important findings**

1. **Data FLH already pays for is under-used.** RentCast `floorCount`, `architectureType` and `foundationType` are stored in the import snapshot but never reach Match; V9 important destinations (with a buyer's maximum drive minutes) are stored but never scored even though `/api/commute` already computes drive time; legacy Attached/Detached garage identities ignore `homes.garage_type`.
2. **Text extraction is the cheapest lever and is half-built.** 29 criteria already get confirm-only suggestions from pasted text; ~36 more could with deterministic phrase concepts (Kitchen Island, Hardwood, High Ceilings, Front Porch, "No HOA"…). No AI is needed for these.
3. **Five Apartment criteria can never be answered.** Apartment to Rent offers Walkability, Parks Nearby, Dog Parks Nearby, Groceries Nearby and Restaurants / Coffee / Shopping Nearby as rating-kind criteria; nothing (buyer or system) fills a rating for them before a tour. They inflate the selectable list and can never count. (§9)
4. **RentCast coverage and freshness are the real constraint (live, §13).** Only 1 of 5 currently advertised properties had a current listing in RentCast. RentCast never returns description text, so pasted listing text, not more RentCast fields, is the main path to the D-class middle.
5. **Catalog drift.** Mobile V3 (`priorityCategories.js`) still offers `location:Tree-lined street` for Buy although `constants.js` marks it retired for purchase; several overlapping identities exist (Walkability ×3, Lakeside/Waterfront/Near Water, Guest Bedroom/Extra Bedroom/Guest Suite). (§9)

**Recommended first package (§7, revised after the live capture):** *"Use what we already have, and make pasting the listing easy."*
1. Score V9 destinations through the existing commute route.
2. Promote RentCast `floorCount` into layout, single-floor and main-floor-primary facts.
3. Count `features.garage: true` as Garage = Yes for buyers whose garage preference is "any".
4. Add about 16 deterministic text concepts and a "No HOA" reader.
5. When RentCast returns no record or only a stale listing, ask the buyer to paste the listing.

The foundation→basement and architecture steps are **dropped**: the live data doesn't support them. On the live sample, the best-case home rises from **7 to about 11 of 72**. There are no new subscriptions.

---

## 2. Method and scope

### 2.1 What was examined
Every place a criterion can be defined, offered, stored, scored or suggested:

- **Catalogs:** `src/lib/constants.js` (built-ins, retired/discontinued sets, purchase aliases, `criterionMetadata`), `homeDiscoveryCatalog.js` (V9, 33 presets), `homeDiscoveryDraft.js` (V9 essentials, destinations, custom features), `priorityCategories.js` (Mobile V3 cards incl. custom-source cards), `whatMattersCatalog.js`, `homePreferences.js`, `searchProfile.js` (`offeredCriteriaGroups`, `basicsFieldsFor`), `tourReflectionFlow.js` (after-tour criteria), `searchAreas.js`, `rentalPets.js`, `matchCriteria.js`.
- **Scoring:** `matching.js` (`computeMatch`, `parseListingText`, rental shared facts), `homeFactCriteria.js`, the SQL co-buyer scorer `resolve_cobuyer_compare_perspectives` (parity only).
- **Evidence & import:** `rentcast.js`, `rentcastLookup.js`, `listingContext.js`, `importSnapshot.js`, `importDomain.js`, `lookupSession.js`, `listingTextAnswers.js`, `listingTextHomeFacts.js`, `homeFacts.js`, `listingUrl.js`, `/api/import-listing`.
- **Location:** `commute.js`, `/api/commute`, `useCommuteObserver.js`, `googleMaps.js`, `areaSearchProvider.js`.
- **Media:** `homeFloorPlans.js`; open draft PR #166 (floor-plan analysis harness, read via `gh api`, not checked out or run).
- **Docs/tests:** `docs/rentcast-import-accuracy.md`, `test/rentcast-real-fixtures.test.js`, `test/support/rentcastDocumentedShapes.js`; open PR #211 (lookup contamination fix) and #198 (onboarding) for context only.

A no-network script enumerated **134 distinct raw criterion identities** across all catalogs; these reconcile to **155 canonical rows** once structured preferences, V9 context fields, after-tour criteria and custom-source cards are added and aliases folded.

### 2.2 Classification rule
Each criterion gets **one primary class**, the *most automated level that is realistically reliable* using sources FLH has or can reasonably obtain (free/public data, or services FLH already pays for or plausibly would: RentCast, Google Maps Platform, an LLM/vision provider). A secondary class is recorded where a second path matters. MLS/IDX feeds are treated as a strategic option (noted as secondary), **not assumed**, because FLH has no MLS access.

- **A — Automated today:** Match can answer it now, without the buyer, from evidence that is reliable enough to count.
- **B — Existing data not fully used:** the evidence is already fetched or stored; only mapping/scoring logic is missing.
- **C — New logic or integration:** fully automatic is achievable, but needs a new data source or new computation.
- **D — Assisted discovery:** evidence (text, photos, floor plans, county records) can *suggest* an answer, but a person must confirm before Match uses it — either because the source is unreliable or because silence can never prove absence.
- **E — Human assessment:** subjective, experiential or personal; FLH can prompt and record, not detect.

### 2.3 Rules applied throughout
- **Silence is never absence.** A listing that does not mention a pool proves nothing. Most D-class criteria can be established *positive* from evidence; few can be established *negative*.
- **No visual guesses about structure, safety or inspection matters as fact** (condition, foundation, roof, systems age).
- **Facts vs inferences vs personal answers stay separate**, with provenance (`homes.listing_import` already models this).
- **Unknown ≠ mismatch; intelligence coverage ≠ Match %.** Raising coverage changes how many criteria count, not the score's meaning.
- **No paid calls.** All per-listing numbers come from documented response shapes and synthetic fixtures.

---

## 3. Inventory reconciliation

### 3.1 Sources of criteria
| Source | What it contributes | Scored? |
|---|---|---|
| Structured preferences (`homePreferences`, V9 Step 1) | budget, beds, baths, sqft, lot, garage spaces, property types, layout, condition, primary/secondary bedroom location | Yes (bucketed) |
| Built-in catalog (`constants.js`) | `location:*`, `features:*`, `exterior:*`, `homeFeel:*` identities per search type | Yes, by tier |
| V9 Home Discovery (flag off) | 33 presets (catalog / active-unoffered / existing-custom / new), Step 2 location criteria, 5 neighborhood settings, 9+ nearby amenities, important destinations | Presets + location criteria yes; settings, amenities, destinations **no** |
| Mobile V3 cards (`priorityCategories.js`) | Same identities plus custom-source cards (Countertop Seating, Built-in Shelving, Large Windows, Separate Shower / Tub, Linen Closet, Private Toilet, Workbench, Garage Extension, Door to Backyard, Extra Bedroom, Private Garage) | Yes, but excluded from text suggestions (`source:'custom'`) |
| Rental shared facts | pets allowed, utilities included, in-unit laundry | Yes (shared fact field) |
| Home Facts (`homeFactCriteria.js`) | Garage, Finished/Walkout basement, first/second-floor laundry, First-Floor Primary, No HOA, Central Air | Yes, answered from shared facts |
| After-tour (`TOUR_CRITERIA`) | 17 experiential criteria (layout flow, light, curb appeal…) | Yes, only after a tour response |
| Investment (legacy search type) | property condition, rental income potential, owner occupancy, unit configuration | Legacy support only |
| Buyer custom criteria | free text | Yes, buyer-answered only |

### 3.2 Aliases, duplicates and overlaps found
- `PURCHASE_LEGACY_LABEL_ALIASES` folds old purchase labels into current ones; these were merged into a single canonical row (stored identities listed in the JSON `stored_identities`).
- **Dual identities for the same concept:** Hardwood (features vs homeFeel), Walk-in Closet (features vs custom card), Sidewalks (location check vs neighborhood setting), Parks Nearby (rating vs check).
- **Overlapping concepts kept as separate rows** (different buyer wording, may be rationalised later): Walkability / Walkable Neighborhood / Walkable to Town; Lakeside setting / Waterfront / Near Water; Mature Trees / Wooded / Tree-lined; Quiet Street / Low-Traffic / Noise Level / Bustling; Guest Bedroom / Extra Bedroom / Guest Suite; Kitchen Island / Countertop Seating / "Peninsula / island" wording.
- **Retired vs discontinued:** `RETIRED_PURCHASE_BUILT_INS` are ignored for purchase Match (kept as rows marked `purchase_match_ignores`); `DISCONTINUED_PURCHASE_OFFERINGS` and `BUY_CATALOG_RETIRED_OFFERINGS` are no longer offered but still score for buyers who chose them (rows marked legacy).

### 3.3 Collected but never scored (18 rows, PI-039, PI-139 – PI-154)
V9 neighborhood settings (small town, suburban, urban, rural, lakeside), nearby amenities (9 + custom), important destinations with max drive minutes, search areas. These are captured in private participant context and shown back to the buyer but have **zero Match effect**. Destinations are the only one with an existing computation path (Routes).

### 3.4 Purchase vs rental differences
- Rental adds terms (pets, utilities, in-unit laundry, separate utilities, on-site management) and building items (elevator, fitness, secure entry, building amenities, private garage). Rental shared facts auto-fill from pasted text — rentals already get **more** automatic coverage (Home to Rent A = 23.9% vs Buy 13.7%).
- Purchase adds HOA, basements, garage capacity/type, lot size, single-floor living.
- Apartment to Rent carries the heaviest rating-kind location list, including the five unanswerable ratings (§9), so its E share is highest (28.3%).
- Investment is legacy-only: no onboarding path offers it, but existing searches still score.

---

## 4. Verified existing capabilities

Everything below was verified by reading code; nothing was assumed from provider documentation unless stated.

### 4.1 RentCast (`src/lib/rentcast.js`, `rentcastLookup.js`)
- **2 paid requests per lookup:** `/v1/properties` (county record) + `/v1/listings/sale` or `/v1/listings/rental/long-term`. AVM/value/rent-estimate endpoints are **not** called.
- **Mapped to home fields:** price (Active listings only), bedrooms, bathrooms, square footage, lot size, year built, property type, garage spaces, heating type, cooling type, exterior type, roof type, garage type (only when unambiguous), MLS number, days on market, coordinates (accepted only when address-matched and within 250 m of geocode), HOA fee (monthly; `0` kept as a value), property taxes.
- **Stored as `listingFacts` context only (not scored):** stories/`floorCount`, `architectureType`, `foundationType`, subdivision, fireplace (Yes only), pool (Yes only), `viewType`, listing status/type/history.
- **Deliberately unused:** tax assessments, last sale, owner, full history.
- **Not available from RentCast:** listing description text, basement fields, laundry location, photos.
- **Feeds Match directly:** budget, beds, baths, sqft, lot, garage spaces, property type, Central Air (cooling text), Garage (garage spaces/type), No HOA *(only when fee > 0 → No; $0 never proves No HOA)*.
- **County fireplace/pool:** produce Yes-only *personal suggestions* via `recordListingAnswers` — confirm-only.
- **Live check (§13):** 5 redacted live fixtures now exist in `test/fixtures/rentcast/`. `architectureType`, `viewType`, `garageSpaces` and basement fields were absent from every record. `coolingType` was `"Commercial"`, `garageType` was `"Garage"` and `foundationType` was `"Block with Runner"`.

### 4.2 Listing import and text extraction
- `parseListingText` (`matching.js`): price, beds, baths, sqft, lot, garage spaces, year built, DOM, property type, address, URL; rental shared facts (pets, utilities, in-unit laundry) **auto-fill**.
- `listingTextAnswers.js`: `LISTING_TEXT_CONCEPTS` produce **confirm-only personal suggestions** for ~29 criteria; excluded for custom-source cards.
- `listingTextHomeFacts.js`: Home Fact suggestions — basement condition/style, laundry location, primary bedroom location, garage type/spaces, HOA fee amount, school fields. "Use" fills empty fields only. **"No HOA" phrasing is not read.**
- Provenance: `homes.listing_import` snapshot keeps fields, listingFacts, descriptionFeatures, pasted/offered facts and sources. Conflicting sources resolve to **no value**. User-entered values always win. No refresh after import.
- Safety: session lookup cache (8 entries), duplicate address detection, per-user rate limit (default 20 / 10 min). PR #211 (draft) fixes a cross-property contamination bug (issue #162) — should merge before any expansion of import-derived facts.

### 4.3 Home Facts (`homeFacts.js`, `homeFactCriteria.js`)
Shared, editable property facts. Seven criteria read them (Garage with buyer qualifier, Finished basement, Walkout basement, First-floor laundry, Second-floor laundry, First-Floor Primary, No HOA, Central Air). Laundry and primary-location answer **Yes only** from facts; the buyer's explicit answer always overrides.

### 4.4 Google Maps Platform
- Places Autocomplete (address entry, area search), Geocoding, Routes `computeRoutes` with **DRIVE, TRAFFIC_UNAWARE**, session-cached only.
- Scored use: only `location:Commute` (buyer's commute destination + threshold).
- **Not used:** Places Nearby/Text Search, walking/transit/cycling routes, Distance Matrix, elevation, Street View.

### 4.5 Neighborhood Desk
V9-scoped UI component kit only. **No intelligence**: it renders buyer-entered settings and amenities.

### 4.6 Photos
One buyer-uploaded cover photo per home. **Listing photos are never fetched** (policy). No image analysis.

### 4.7 Floor plans
- Merged: up to 4 images per home, shared, **never a Match input** (`FLH_FLOOR_PLANS`).
- Unmerged draft PR #166 (`claude/floor-plan-analysis-poc-prep`): offline analysis harness with an `fpa-2` vocabulary, evidence categories (printed label / drawn symbol / layout inferred), deterministic per-person mapper; ~$0.06 per analysis, $0.12 budget; paid runs **not authorised**. Not modified by this audit.

### 4.8 AI
**None in `src/`.** (Grep hits for "vision" were "provision/revision".)

---

## 5. Detection methods evaluated

Ordered from cheapest/most deterministic to most expensive/least certain.

| # | Method | Status | Criteria reachable* | Reliability | Incremental cost | Key limits |
|---|---|---|---:|---|---|---|
| 1 | Score already-stored RentCast fields (RCs) | Stored, unused | 17 | High for presence; enums unverified | $0 | Needs live enum capture; county data can be stale |
| 2 | Score V9 destinations with existing Routes | Code exists | 1 row (n destinations) | High | ~$0.005 per destination × home, cached | Privacy of destinations; combined vs per-destination rule |
| 3 | Deterministic text concepts (TXn) | New phrases | 36 | High for positives; never negatives | $0 | Requires the buyer to paste text (no description from RentCast) |
| 4 | Existing text suggestions (TXp/TXh) | Live | 29 / 12 | Medium–high | $0 | Confirm-only by design |
| 5 | Google Places Nearby + walking Routes (GP) | New integration | 19 | High for proximity facts | ~$0.03–0.05 per home (est.), cacheable within ToS limits | ToS caching rules; buyer thresholds needed |
| 6 | Open geodata (OSM, water bodies, parks, street class) (GEO) | New | 16 | Medium; coverage varies | $0 data, engineering cost | Street-class ≠ traffic volume; quality varies by region |
| 7 | Floor-plan analysis (FP, PR #166) | Harness only | 31 | Medium; printed labels high | ~$0.06 per plan | Only when a plan is uploaded; drawn symbols less reliable |
| 8 | Buyer-uploaded photo analysis (PH) | New | 38 | Medium–low; positives only | ~$0.01–0.03 per photo | Never for condition/structure facts; listing photo policy |
| 9 | Parcel / public records (PAR) | New vendor | ~6 | High for lot, zoning, flood | Vendor cost | Licensing; jurisdiction gaps |
| 10 | School data (SCH) | New vendor | 3 | Medium | Licensing | "Reputable" is a judgment; boundaries change |
| 11 | MLS/IDX feed | No access | most D rows | High | Brokerage/IDX agreement | Strategic, not assumed |

\*Counts from `source-coverage-matrix.md` (a criterion can appear under several sources).

**Principles for adoption:** exhaust (1)–(4) before any paid integration; prefer deterministic phrase matching to AI for text; AI/vision results are always *suggestions* with evidence snippets, never direct Match inputs; no negative answer is ever inferred from an absent mention.

---

## 6. The all-criteria buyer

### 6.1 Theoretical coverage (what *could* be known, per class)
For the 73 Home to Buy criteria:

| Ceiling | Criteria | Share |
|---|---:|---:|
| Automatic today (A) | 10 | 13.7% |
| Automatic with existing data (A+B) | 12 | 16.4% |
| Automatic with new logic/integrations (A+B+C) | 19 | 26.0% |
| Discoverable with confirmation (A+B+C+D) | 64 | 87.7% |
| Human only (E) | 9 | 12.3% |

### 6.2 Expected per-listing coverage (simulated, no network)
Synthetic all-criteria Home to Buy buyer (72 selectable scored criteria), run through the real `computeMatch`:

| Scenario | Evidence | Evaluated by Match | Share | Notes |
|---|---|---:|---:|---|
| S1 | Documented-shape RentCast: active listing + county record *(superseded by L1–L4)* | 9 | 12.5% | No HOA stays Unknown (fee $0); county Fireplace/Pool → 2 confirm-only suggestions |
| L1 | **Live**: FL home, current Active listing + full county record | 7 | 9.7% | Garage and Central Air Unknown (`"Garage"`, `"Commercial"`); No HOA = No (fee $45); Fireplace/Pool suggestions |
| L2 | **Live**: MI pre-1960 home, stale Inactive listing (~2.4 yrs) | 5 | 6.9% | No price (inactive, by design); no cooling or garage fields |
| L3–L4 | **Live**: new construction (MI), condo with unit (MI) | 0 | 0% | RentCast had no record on either endpoint |
| S2 | Sparse/inactive RentCast record | 5 | 6.9% | No price (inactive), no garage, no cooling |
| S3 | S1 + pasted description, buyer confirms every suggestion | 20 | 27.8% | 12 personal + 6 Home Fact suggestions; kitchen island, hardwood, "No HOA" missed (no concepts) |
| S4 (projected, revised) | L1 + revised Package 1 | ~11 (+1 per destination) | ~15% | stories = 1 → layout, single-floor, primary on main; `features.garage` → Garage; destinations |
| S5 (projected) | S3 + Package 1 | ~32 assisted | ~44% | +16 text concepts, "No HOA" |

### 6.3 Criteria that depend on buyer input before any system can answer
Commute and important destinations (address + max minutes); proximity criteria (Groceries/Parks/Restaurants "nearby" — need a distance threshold); Garage (buyer's attached/detached qualifier); budget/size targets; search areas. These are recorded in the JSON as `depends_on_buyer_input`.

---
## 7. Roadmap and first implementation package

### 7.1 Package 1 (P0): "Use what we already have, and make pasting easy" *(recommended first; revised after the live capture)*
This package gives the biggest gain in Match coverage from existing resources, with no new subscriptions. The steps are ordered by the value the live data supports.

| Step | Change | Criteria affected | Live evidence | Effect |
|---|---|---|---|---|
| 0 | ~~Live RentCast capture~~ **Done 2026-12-15** (§13) | all RC rows | — | Real values for the fields below are now known |
| 0b | Merge PR #211 (lookup contamination fix) first | all import rows | — | Prevents facts from the wrong property being promoted |
| 1 | Score V9 important destinations through the existing `/api/commute` (DRIVE, cached) against each destination's `maxDriveMinutes` | PI-039 | Independent of RentCast; needs only coordinates or the address | Turns a stored but ignored preference into an automatic answer for every home, including homes RentCast doesn't know |
| 2 | Promote RentCast `features.floorCount` into a provenance-labelled shared fact (stories) | PI-008 homeLayout, PI-070 Single-Floor Living, PI-010 primaryBedroomLocation (Main Floor only when 1 story) | Integer in 2 of 3 records (1, 2) | 1–3 more automatic answers when present |
| 3 | **New:** `features.garage === true` counts as Garage = Yes when the buyer's garage preference is "any" (with SQL co-buyer parity). Attached/detached preferences stay Unknown | PI-091 Garage | `garage: true` with `garageType: "Garage"` in 2 of 3 records; `garageSpaces` absent in all | Garage answered where it is Unknown today |
| 4 | Deterministic text concepts: Kitchen Island, Eat-in Kitchen, Formal Dining, Double Vanity, Soaking Tub, Front Porch, Screened Porch, High Ceilings, Hardwood Flooring, Stainless Appliances, Walk-in Closet mapping fix, Exposed Brick/Beams, Fire Pit, Cul-de-sac, Fitness Center, Secure Entry | 16 D rows | RentCast returns no description text, so text is the only route for these | More confirm-only suggestions |
| 5 | "No HOA" / "no association" phrase reader → Home Fact suggestion (`has_hoa = false`) | PI-020 | `hoa.fee` present on 1 of 3 records | Fixes the most common No HOA Unknown |
| 6 | **New:** when RentCast returns no record, or only an Inactive listing, say so plainly and invite the buyer to paste the listing text | all D rows | 4 of 5 advertised homes: no record or a stale listing | Gets the text that steps 4–5 need, in exactly the cases RentCast can't help |

**Dropped after the live capture:**
- `foundationType` → no-basement negatives. The live value `"Block with Runner"` fits no slab/crawl/basement vocabulary, and the Michigan pre-1960 home had no foundation field at all.
- `architectureType`. It was absent in every record.
- Legacy Attached/Detached from `garage_type`. Live `garageType` never says attached or detached; this is now P2.

**Expected result (live sample):** the best-case FL home rises from **7 to about 11 of 72** automatic, plus one per scored destination. Homes RentCast doesn't know gain only from destinations and pasted text. With pasted text and the buyer's confirmations, the earlier projection of about 32 confirmed answers still holds, because it depends on text, not RentCast. The only cost is Routes calls for destinations, cached per home and destination.
**Guardrails:** every promoted fact carries `source: rentcast_county` and remains overridable. If RentCast and the buyer disagree, the buyer wins. No negative is derived from absence. Cooling `"Commercial"` stays Unknown: FLH should not guess what it means (founder question 18).

### 7.2 P1 — Location intelligence
Places Nearby + walking/drive Routes + open geodata for groceries, parks, dog parks, restaurants, transit, water, downtown, walkability proxies, near-water/waterfront, cul-de-sac/street class. Converts the five unanswerable apartment ratings into answerable distance-based checks. Also lets the V9 nearby amenities and settings be scored (if the founder wants them scored). Requires: buyer thresholds, budget cap, Google ToS caching review.

### 7.3 P1 — Floor-plan analysis (PR #166)
After a capped paid smoke run (proposed ≤ $0.50), wire the harness output as **confirm-only** suggestions: bedrooms by floor, primary ensuite, walk-in closets, laundry location, office, mudroom, pantry, open layout. Never a direct Match input until accuracy is measured.

### 7.4 P2 — Photo analysis, public records, refresh
- Buyer-uploaded photo analysis for positive features only (fireplace, island, pool, porch, fenced yard) as suggestions. Never condition/structure.
- Parcel/public-records vendor for lot, zoning, flood zone, waterfront parcel.
- Listing refresh (price, status) for saved homes.
- RentCast AVM only if the founder wants estimates (separate request, labelled estimate).

### 7.5 P3 — Schools
Licensed school/boundary data for Walkable Schools and Schools; "Reputable" stays buyer-defined (thresholds on a published rating, clearly attributed).

### 7.6 Not on the roadmap (stays human)
All 17 after-tour criteria, curb appeal, condition judgments, privacy, noise feel, character/charm, room-for-entertaining, custom criteria.

---

## 8. Per-criterion table

Columns: **Offered** (Buy/Rent/Apt or Legacy/Context), **Class** (primary A–E; secondary in the JSON), **Today** (what FLH detects now), **Best path forward**, **Pri** (P0–P3). Full detail for every field is in `criterion-inventory.json` / `.csv`.

| PI | Buyer-facing label(s) | Canonical ID | Offered | Class | Today | Best path forward | Pri |
|---|---|---|---|:-:|---|---|:-:|
| PI-001 | Budget (V9) · Maximum budget (Buy) · Maximum monthly rent (Rent) | `budget` | Buy/Rent/Apt | A | Yes — RentCast Active listing price (sale or long-term rent… | RentCast AVM value / rent estimate endpoints (not called; extra paid request; an estimate… | P2 |
| PI-002 | Bedrooms (V9) · Minimum bedrooms | `bedsMin` | Buy/Rent/Apt | A | Yes — RentCast bedrooms (Active listing -> property record … |  | — |
| PI-003 | Bathrooms (V9) · Minimum bathrooms | `bathsMin` | Buy/Rent/Apt | A | Yes — RentCast bathrooms; pasted text |  | — |
| PI-004 | Square feet (V9) · Target square footage | `sqftTarget` | Buy/Rent/Apt | A | Yes — RentCast squareFootage; pasted text |  | — |
| PI-005 | Lot size (V9) · Ideal lot size (acres) | `lotSizeTarget` | Buy/Rent | A | Yes — RentCast lotSize (sq ft -> acres); pasted text | Parcel geometry (also enables yard-area estimates) | — |
| PI-006 | Garage spaces (V9 Step 1) | `garageSpacesMin` | Buy | A | Yes — RentCast features.garageSpaces; pasted text ("2-car g… |  | — |
| PI-007 | Home type: Single Family / Condominium / Multi-Family (Buy) · House /… | `preferredPropertyTypes` | Buy/Rent/Apt | A | Yes — RentCast propertyType (canonicalized); pasted "Proper… |  | — |
| PI-008 | Home Layout: Ranch / Two-Story / Split Level / Other | `homeLayout` | Buy | B (D) | No — import never writes it | RentCast floorCount (1 -> Ranch / Single Story, 2 -> Two Story) and architectureType ("Ra… | P0 |
| PI-009 | Home Condition: New Construction / Move-in Ready / Renovation Potenti… | `homeCondition` | Buy | D (B,E) | No | listingType + yearBuilt (New Construction only) | P2 |
| PI-010 | Primary bedroom: Main Floor / Upstairs | `primaryBedroomLocation` | Buy | D (B) | No | floorCount = 1 -> Main Floor (positive only) | P1 |
| PI-011 | Secondary bedrooms: Same Floor / Split Between Floors | `secondaryBedroomLocation` | Buy | D (B) | No | floorCount = 1 -> Same Floor (positive only) | P3 |
| PI-012 | Cul-de-Sac | `location:Cul-de-Sac` | Buy/Rent | C (D) | No | Stored coordinates | P2 |
| PI-013 | Sidewalks | `location:Sidewalks` | Buy | D (C) | No | OSM sidewalk tags (sparse US coverage); municipal GIS; street-level imagery review (assis… | P3 |
| PI-014 | Low-Traffic Street | `location:Low-Traffic Street` | Buy/Rent | C | No | Stored coordinates | P2 |
| PI-015 | Walkable Neighborhood | `location:Walkable Neighborhood` | Buy/Rent | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P1 |
| PI-016 | Near Water | `location:Near waterfront` | Buy/Rent | C | No | Stored coordinates | P2 |
| PI-017 | Wooded Setting | `location:Wooded Setting` | Buy | C (D) | No | Stored coordinates | P3 |
| PI-018 | Mature Trees | `location:Mature Trees` | Buy/Rent | D (C) | No | Listing photos are never fetched (policy); buyer photo is one cover image | P3 |
| PI-019 | Walkable Schools | `location:Walkable schools` | Buy/Rent | C (D) | No | Home Facts school names (when entered) + Routes API (walking mode not used; commute uses … | P2 |
| PI-020 | No HOA | `location:No HOA` | Buy | A (B) | Partial — RentCast hoa.fee > 0 resolves No; nothing can res… | Pasted text "No HOA" (deterministic, explicit); RentCast subdivision (context) | P1 |
| PI-021 | Tree-Lined Street | `location:Tree-lined street` | Buy | D (C) | No | Street-level imagery / canopy along the street segment | P3 |
| PI-022 | A waterfront setting | `location:Waterfront` | Buy | C (D) | No | RentCast viewType (weak; a view is not frontage) | P2 |
| PI-023 | Great schools (Rent onboarding chip) · Reputable Schools | `location:Reputable Schools` | Rent | C (D,E) | No | School ratings / state assessment data (licensing) + attendance boundaries | P3 |
| PI-024 | Walkable to town | `location:Walkable to Town` | Rent | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P3 |
| PI-025 | Parks Nearby | `location:Parks nearby` | Rent/Apt | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P1 |
| PI-026 | Quiet Street | `location:Quiet street` | Rent | D (E) | No | Road class, rail/airport proximity, noise maps as hints | P3 |
| PI-027 | Bustling Street | `location:Bustling Street` | Rent | D (C) | No | Road class + POI density (proxy) | P3 |
| PI-028 | Groceries Nearby | `location:Groceries Nearby` | Apt | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P1 |
| PI-029 | Dog Parks Nearby | `location:Dog Parks Nearby` | Apt | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P2 |
| PI-030 | Restaurants / Coffee / Shopping Nearby | `location:Restaurants / Coffee / Shopping Nearby` | Apt | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P2 |
| PI-031 | Walkability | `location:Walkability` | Apt | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P2 |
| PI-032 | Immediate Street / Surroundings | `location:Immediate Street / Surroundings` | Apt | E | No | Street-level imagery as a reminder only | — |
| PI-033 | Surrounding neighborhood · Neighborhood | `location:Neighborhood` | legacy | E | No |  | — |
| PI-034 | Charming Neighborhood | `location:Charming Neighborhood` | legacy | E | No |  | — |
| PI-035 | Overall Location | `location:Overall Location` | legacy | E | No |  | — |
| PI-036 | Near downtown area | `location:Near downtown area` | legacy | C | No | Google Maps Platform key already provisioned (Places Autocomplete, Geocoding, Routes) — P… | P3 |
| PI-037 | Schools | `location:Schools` | legacy | D (C) | No | School Home Facts | P3 |
| PI-038 | Commute (Places with a maximum drive time) | `location:Commute` | legacy | A | Yes — when the criterion is held and a Place has a limit | Routes supports transit/walk/bike modes and departure times (not used) | P1 |
| PI-039 | Important destinations (V9 Step 2: name, address, "Within N minutes") | `discoveryContext:importantDestinations` | Buy | B | No | Existing /api/commute (Geocoding + Routes) already computes exactly this for My Search Pl… | P0 |
| PI-040 | Proximity to Family / Friends | `location:Proximity to Family / Friends` | legacy | C | No | Places + Routes (if expressed as a destination) | — |
| PI-041 | Tenant Appeal | `location:Tenant Appeal` | legacy | E | No |  | — |
| PI-042 | Kitchen Island · Peninsula / island (V9) | `features:Kitchen Island` | Buy/Rent | D | No | New text concept ("kitchen island", "center island"); floor-plan symbol (PR #166 maps kit… | P1 |
| PI-043 | Countertop seating (V9) · Countertop Seating · Kitchen Countertop Sea… | `features:Countertop Seating` | Buy/Rent | D | No | Text ("breakfast bar", "bar seating"); photos | P3 |
| PI-044 | Stainless Steel Appliances | `features:Stainless Steel Appliances` | Buy/Rent | D | No | Text concept ("stainless"); photo analysis (visually distinctive) | P2 |
| PI-045 | Walk-in pantry (V9) · Walk-in Pantry | `features:Walk-in Pantry` | Buy | D | No | Floor-plan label | P2 |
| PI-046 | Windows overlooking the yard | `features:Windows Overlooking the Yard` | Buy | E (D) | No | Photos (weak); floor-plan orientation (weak) | P3 |
| PI-047 | Eat-in kitchen or nook (V9) · Eat-in Kitchen | `features:Eat-in Kitchen` | Buy | D | No | New text concept ("eat-in kitchen", "breakfast nook"); floor plan (often layout-inferred) | P1 |
| PI-048 | Designated dining room (V9) · Formal Dining Room | `features:Formal Dining Room` | Buy | D | No | New text concept ("formal dining"); floor-plan "Dining" label | P1 |
| PI-049 | Pantry | `features:Pantry` | Apt | D | No |  | P3 |
| PI-050 | Guest bedroom (V9) · Guest space (Rent) | `features:Guest Bedroom` | Buy/Rent | D | No | Bedroom count vs buyer minimum (meaning undefined) | P2 |
| PI-051 | Guest / In-Law Suite | `features:Guest / In-Law Suite` | legacy | D | No |  | P3 |
| PI-052 | Home office (V9) · Home Office · Home office space (Apartment) | `features:Home office` | Buy/Rent/Apt | D | No | Floor-plan label | P2 |
| PI-053 | Playroom | `features:Playroom` | Buy | E (D) | No | Text ("playroom", "bonus room"); floor-plan label | P3 |
| PI-054 | Mudroom | `features:Mudroom` | Apt | D | No | Floor-plan label | P2 |
| PI-055 | Private primary bathroom (V9) · Primary Ensuite · Primary Ensuite Bat… | `features:Primary ensuite` | Buy/Rent/Apt | D | No | Floor-plan relationship (ensuite_bath) | P2 |
| PI-056 | Walk-in closet (V9) · Walk-in closet (Apartment) | `features:Walk-in Closets` | Buy/Apt | D | No | Map concept to the V9 identity; floor-plan label | P1 |
| PI-057 | Extra Bedroom | `features:Extra Bedroom` | Rent | B | No | homes.beds vs priorities.bedsMin (both already known) | P2 |
| PI-058 | Additional Living Space | `features:Additional Living Space` | Apt | D | No |  | P3 |
| PI-059 | Double Vanity | `features:Double Vanity` | Buy | D | No | Text concept ("double vanity", "dual sinks"); floor-plan symbol; photos | P2 |
| PI-060 | Soaking Tub | `features:Soaking Tub` | Buy | D | No | Text concept ("soaking tub", "freestanding tub"); photos | P2 |
| PI-061 | Separate Shower / Tub | `features:Separate Shower / Tub` | Buy | D | No | Text; floor plan; photos | P3 |
| PI-062 | Linen Closet | `features:Linen Closet` | Buy | D | No | Floor-plan label | P3 |
| PI-063 | Private Toilet | `features:Private Toilet` | Buy | D | No | Floor plan ("WC"); photos | P3 |
| PI-064 | Full basement | `features:Full Basement` | Buy | D (B) | No | foundationType: Slab / Crawl Space -> no basement -> No (negative only); "Basement" says … | P1 |
| PI-065 | Finished basement (V9) · Finished Basement | `features:Finished basement` | Buy/Rent/Apt | D (B,C) | No (Match-wired to Home Fact basement_condition, which impo… | foundationType Slab/Crawl -> No (negative only) | P1 |
| PI-066 | Walkout basement (V9) · Walkout Basement | `features:Walkout basement` | Buy/Rent/Apt | D (B) | No (Match-wired to Home Fact basement_style) | foundationType Slab/Crawl -> No | P1 |
| PI-067 | Basement | `features:Basement` | Apt | D (C) | No | RentCast foundationType "Basement" -> Yes; "Slab"/"Crawl Space" -> No | P2 |
| PI-068 | Basement Storage | `features:Basement Storage` | Buy | D | No | Text; foundation (a basement exists) | P3 |
| PI-069 | Basement Bedroom | `features:Basement Bedroom` | legacy | D | No | Text; floor plans | — |
| PI-070 | Single-floor living | `features:Single-Floor Living` | Buy | B (D) | No | floorCount 1 -> Yes; >= 2 -> No only if "single-floor" means one story | P0 |
| PI-071 | Main floor bedroom (V9) · First-Floor Bedroom | `features:First-Floor Bedroom` | Buy/Rent | D (B) | No | floorCount = 1 and beds >= 1 -> Yes (positive only) | P1 |
| PI-072 | First-Floor Primary | `features:First-Floor Primary` | Buy/Rent | D (B) | No (Match-wired to Home Fact primary_bedroom_location, whic… | floorCount = 1 -> Main Floor (positive only) | P1 |
| PI-073 | Main Floor Laundry | `features:First-floor laundry` | Buy/Rent/Apt | D | No (Match-wired to Home Fact laundry_location; Yes only) | Floor-plan W/D symbol + floor caption | P2 |
| PI-074 | Second-Floor Laundry | `features:Second-Floor Laundry` | Buy | D | No (Match-wired to Home Fact laundry_location; Yes only) | Floor plans | P3 |
| PI-075 | ADA accessibility | `features:ADA Accessibility` | Buy | E (D) | No | Text mentions (zero-step entry, wide doorways, roll-in shower) as hints only | — |
| PI-076 | Central Air | `features:Central air` | Buy/Rent/Apt | A | Yes — RentCast features.coolingType ("Central" -> Yes; "Non… | Text concept centralAir already suggests when cooling is empty | — |
| PI-077 | Fireplace | `features:Fireplace` | Buy/Rent/Apt | D (B) | No | County fireplace flag (positive only) could pre-fill with provenance | P1 |
| PI-078 | High ceilings (V9) · High Ceilings | `features:High Ceilings` | Buy/Rent | D | No | Text concept ("vaulted", "cathedral", "9-ft ceilings"); photos | P2 |
| PI-079 | Hardwood floors (V9) · Hardwood floors (Apartment) | `features:Hardwood Flooring` | Buy/Apt | D | No | Text concept ("hardwood floors"); photo analysis (good) | P1 |
| PI-080 | Dishwasher | `features:Dishwasher` | Rent/Apt | D | No | Photos | P2 |
| PI-081 | In-Unit Laundry | `features:In-Unit Laundry` | Rent/Apt | A | Yes — when listing text is pasted: explicit statement fills… | Apartment community amenity pages | — |
| PI-082 | Pet-Friendly | `features:Pets Allowed` | Rent/Apt | A | Yes — when listing text is pasted (weight limits are not ba… | Pet policy details (breed/weight/fees) are not modelled | — |
| PI-083 | Utilities included | `features:Utilities Included` | Rent/Apt | A | Yes — when listing text is pasted ("some utilities" is not … |  | — |
| PI-084 | Updated kitchen | `features:Updated Kitchen` | Apt | E (D) | No | Text ("renovated kitchen 2023") as a hint; photos | — |
| PI-085 | Updated bathrooms | `features:Updated Bathrooms` | Apt | E (D) | No | Text / photos as hints | — |
| PI-086 | Updated interior | `features:Updated Interior` | Apt | E (D) | No | Text / photos as hints | — |
| PI-087 | Original architectural details | `features:Original Architectural Details` | Buy | E (D) | No | Text ("original millwork", "period details"); photos (judgment) | P3 |
| PI-088 | Exposed brick or beams | `features:Exposed Brick or Beams` | Buy | D | No | Text concept; photo analysis | P3 |
| PI-089 | Large windows (V9) · Large Windows | `features:Large Windows` | Buy | E (D) | No | Photos (judgment of "large") | P3 |
| PI-090 | Built-in Shelving | `features:Built-in Shelving` | Buy | D | No | Text ("built-ins"); photos | P3 |
| PI-091 | Garage · Attached garage / Detached garage (V9 presets = qualifier) ·… | `exterior:Garage` | Buy/Rent/Apt | A | Yes — RentCast garageSpaces / garageType (Any). Attached/De… | Text garage type (already a Home Fact suggestion) | — |
| PI-092 | Attached Garage · Detached Garage (legacy identities) | `exterior:Attached garage` | legacy | B | No | homes.garage_type (attached / detached) | P1 |
| PI-093 | Workshop | `exterior:Workshop Space` | Buy | E (D) | No | Text ("workshop"); photos | P3 |
| PI-094 | Workbench | `exterior:Workbench` | Buy | D | No | Text; photos | P3 |
| PI-095 | Garage Extension | `exterior:Garage Extension` | Buy | E | No |  | — |
| PI-096 | Door to Backyard | `exterior:Door to Backyard` | Buy | D | No | Floor plan; photos | P3 |
| PI-097 | Parking · Sufficient Parking (Apartment) | `exterior:Parking` | Rent/Apt | B (D) | No | homes.garage_spaces > 0 or garage_type attached/detached -> Yes (positive only) | P2 |
| PI-098 | Off-street parking | `exterior:Driveway / Off-Street Parking` | Rent/Apt | B (D) | No | Garage present -> off-street parking Yes (positive only) | P3 |
| PI-099 | Private Garage | `exterior:Private Garage` | Apt | D | No | Text ("private/attached garage" in unit listing) | P3 |
| PI-100 | Patio or deck (V9) · Deck / Patio · Private Outdoor Space / Balcony (… | `exterior:Patio / deck` | Buy/Rent/Apt | D | No | Photos; aerial imagery | P2 |
| PI-101 | Front Porch | `exterior:Front porch` | Buy/Rent | D | No | Text concept ("front porch", "covered porch"); exterior photo | P2 |
| PI-102 | Swimming pool (V9) · Pool | `exterior:Pool` | Buy/Rent/Apt | D (B,C) | No | County pool flag (positive only) | P1 |
| PI-103 | Room for Entertaining | `exterior:Room for Entertaining` | Buy | E | No |  | — |
| PI-104 | Fire Pit | `exterior:Fire Pit` | Buy | D | No | Text; photos | P3 |
| PI-105 | Space for gardening (V9) · Garden Space | `exterior:Garden Space` | Buy | E (D) | No | Lot size minus footprint; aerial imagery (hints) | P3 |
| PI-106 | Screened-in Porch | `exterior:Screened-in Porch` | Buy | D | No | Text concept; floor-plan label | P2 |
| PI-107 | Fenced yard (V9) · Fenced Yard | `exterior:Fenced yard` | Buy/Rent/Apt | D | No | Aerial / street-level imagery (assisted) | P2 |
| PI-108 | Privacy Fence | `exterior:Privacy Fencing` | Buy/Rent | D | No | Photos | P3 |
| PI-109 | Unfenced Yard | `exterior:Unfenced Yard` | Buy | D | No |  | P3 |
| PI-110 | A spacious open lawn | `exterior:Open Lawn` | Buy | D (C) | No | Parcel area minus building footprint + land-cover (lawn vs canopy) from aerial imagery | P3 |
| PI-111 | Big backyard (Rent chip) · Large Backyard | `exterior:Large backyard` | Rent | D (C) | No | Parcel geometry + footprint (yard area) | P3 |
| PI-112 | Landscaping | `exterior:Landscaping` | Rent | E | No |  | — |
| PI-113 | Elevator | `exterior:Elevator` | Apt | D | No | Building records | P3 |
| PI-114 | Fitness center | `exterior:Fitness Center` | Apt | D | No | Text concept; community amenity pages | P3 |
| PI-115 | Secure entry | `exterior:Secure Entry` | Apt | D | No | Text concept ("controlled access") | P3 |
| PI-116 | Building Amenities | `exterior:Building Amenities` | Apt | D | No | Text | — |
| PI-117 | Outdoor space | `exterior:Outdoor Space` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-118 | Yard | `exterior:Yard` | legacy | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-119 | Yard Privacy | `exterior:Privacy` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-120 | Privacy from Neighbors · Privacy (Apartment after-tour chip) | `homeFeel:Privacy` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-121 | Quiet community (Apartment chip) · Noise Level | `exterior:Noise Level` | Apt | E (C) | No | Transportation noise maps (e.g. US DOT national noise map) as a pre-tour hint | — |
| PI-122 | Curb Appeal | `exterior:Curb Appeal` | legacy | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-123 | Exterior Condition | `exterior:Exterior Condition` | legacy | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-124 | Overall Condition | `homeFeel:Overall Condition` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-125 | Layout / Flow | `homeFeel:Layout / Flow` | Apt | E | No | Floor plans help the buyer judge; no automatic answer | — |
| PI-126 | Natural Light | `homeFeel:Natural Light` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-127 | Character / Charm | `homeFeel:Character / Charm` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-128 | Room Sizes | `homeFeel:Room Sizes` | Apt | E | No | Floor-plan dimensions as a prompt | — |
| PI-129 | Openness / Ceiling Height | `homeFeel:Openness / Ceiling Height` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-130 | Storage | `features:Storage` | Apt | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-131 | Social community | `homeFeel:Social Community` | legacy | E | No |  | — |
| PI-132 | On-site management | `homeFeel:On-Site Management` | legacy | D | No | Text ("on-site management/leasing office") — factual, could be a Yes/No | — |
| PI-133 | Separate Utilities | `features:Separate Utilities` | legacy | D | No |  | — |
| PI-134 | Unit Configuration | `features:Unit Configuration` | legacy | E | No |  | — |
| PI-135 | Rental Income Potential | `homeFeel:Rental Income Potential` | legacy | C | No | RentCast rent-estimate (AVM) endpoint exists but is not called | — |
| PI-136 | Property Condition | `homeFeel:Property Condition` | legacy | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-137 | Owner-Occupancy Suitability | `homeFeel:Owner-Occupancy Suitability` | legacy | E | No | None appropriate (judged in person); evidence may prompt the tour question only | — |
| PI-138 | Add your own (any typed Yes/No feature) | `<category>:<typed label> (source: custom)` | legacy | E (D) | No | Exact printed-label match on floor plans (PR #166 design); optional text-only pass | P3 |
| PI-139 | Small town | `neighborhoodSettings:small_town` | Buy | C | No | Census urban/rural + place population | — |
| PI-140 | Suburban | `neighborhoodSettings:suburban` | Buy | C | No | Census urban-area / density classification | — |
| PI-141 | Urban | `neighborhoodSettings:urban` | Buy | C | No | Census urban-area / density classification | — |
| PI-142 | Rural | `neighborhoodSettings:rural` | Buy | C | No | Census rural classification | — |
| PI-143 | Lakeside / waterfront | `neighborhoodSettings:lakeside` | Buy | C | No | Distance to water (same as Near Water) | — |
| PI-144 | Restaurants and nightlife (Dining & nightlife) | `nearbyAmenities:dining_nightlife` | Buy | C | No | Places Nearby Search for restaurants/bars | — |
| PI-145 | Farmers markets and community events (Markets & events) | `nearbyAmenities:markets_events` | Buy | C | No | Places Nearby Search for markets (events are not reliably mapped) | — |
| PI-146 | Parks and walking trails (Parks & trails) | `nearbyAmenities:parks_trails` | Buy | C | No | Places Nearby Search for parks/trails | — |
| PI-147 | Lakes, rivers and beaches (Lakes, rivers & beaches) | `nearbyAmenities:water` | Buy | C | No | Places Nearby Search for water bodies / beaches | — |
| PI-148 | Groceries and everyday errands (Groceries & errands) | `nearbyAmenities:groceries_errands` | Buy | C | No | Places Nearby Search for supermarkets/pharmacies | — |
| PI-149 | Libraries and cultural spaces (Libraries & culture) | `nearbyAmenities:libraries_culture` | Buy | C | No | Places Nearby Search for libraries/museums | — |
| PI-150 | Public transportation (Public transit) | `nearbyAmenities:public_transit` | Buy | C | No | Places Nearby Search for transit stops (and transit Routes) | — |
| PI-151 | Playgrounds and family activities (Playgrounds & family) | `nearbyAmenities:playgrounds_family` | Buy | C | No | Places Nearby Search for playgrounds | — |
| PI-152 | Dog parks and pet-friendly spaces (Dog parks & pet spaces) | `nearbyAmenities:dog_parks_pets` | Buy | C | No | Places Nearby Search for dog parks | — |
| PI-153 | A buyer's own amenity (typed) | `nearbyAmenities:custom:*` | Buy | D | No | Places text search (uninterpreted text: weak) | — |
| PI-154 | Where are you looking? (cities, neighborhoods, ZIP codes, school dist… | `searchAreas` | Buy/Rent/Apt | C | No | Point-in-polygon of home coordinates vs area boundaries (Places place IDs give no polygon… | P3 |
| PI-155 | Investment property types · Planning to live in it? | `investmentPropertyTypes` | context | B | No | RentCast propertyType / unit count | — |

---

## 9. Criteria to reconsider

| # | Criterion / group | Issue | Suggestion |
|---|---|---|---|
| 1 | Apartment ratings: Walkability, Parks Nearby, Dog Parks Nearby, Groceries Nearby, Restaurants / Coffee / Shopping Nearby | Rating-kind, offered for Apartment to Rent, **nothing can ever answer them** before a tour | Convert to distance checks (P1) or stop offering until then |
| 2 | Walkability / Walkable Neighborhood / Walkable to Town | Three identities for one idea | Merge to one canonical + alias |
| 3 | Parks Nearby (rating vs check) | Same label, two kinds | Single check kind |
| 4 | ADA Accessibility | Wording implies compliance FLH cannot verify | Rename to "Accessible features" (step-free entry, wide doors) |
| 5 | Garage Extension | Ambiguous meaning | Clarify or retire |
| 6 | Building Amenities | Catch-all | Split into specific amenities or retire |
| 7 | Unit Configuration | Investment-legacy, vague | Retire with Investment |
| 8 | Room for Entertaining, Garden Space, Large Windows, Playroom, Windows Overlooking the Yard, Original Details | Subjective Yes/No asked before a tour | Move to after-tour |
| 9 | Home Condition | Mixes objective (year built, renovations) and judgment | Split "Renovated since…" (detectable) from "Condition feel" (human) |
| 10 | Guest Bedroom / Extra Bedroom / Guest Suite | Overlap; Extra Bedroom must never derive from bed count (founder D3) | Keep D3; consider merging Guest Bedroom + Extra Bedroom |
| 11 | "Peninsula / island" vs Kitchen Island vs Countertop Seating | Overlap, inconsistent source flag | One concept with options |
| 12 | Single-Floor Living | No definition (all living on one floor? primary on main?) | Founder definition (Q2) |
| 13 | Tree-lined street | Retired in constants, still offered in Mobile V3 for Buy | Fix catalog drift |
| 14 | Mature Trees / Wooded Setting / Tree-lined | Overlap | Consolidate |
| 15 | Sidewalks | Location check + neighborhood setting | One identity |
| 16 | Lakeside / Waterfront / Near Water | Triple overlap | Keep Waterfront (parcel fact) + Near Water (distance); drop setting duplicate |
| 17 | Schools / Reputable Schools / Walkable Schools | Trio with unclear split | Define each against data available |
| 18 | Quiet Street / Low-Traffic / Noise Level / Bustling | Overlap; "quiet" is experiential | Low-Traffic (street class) automatic; Quiet → after-tour |
| 19 | Basement Storage | Hard to distinguish from Basement | Fold into Basement |
| 20 | secondaryBedroomLocation | Rarely evidenced | Keep but expect manual |
| 21 | Unfenced Yard | Negative of Fenced Yard; silence ≠ unfenced | Derive from Fenced Yard = No only |
| 22 | Countertop Seating | custom-source flag excludes it from text suggestions | Make it catalog so text can suggest it |
| 23 | Hardwood, Walk-in Closet | Dual identities | Fold aliases |
| 24 | V9 neighborhood settings & nearby amenities | Collected, never scored | Decide: context only, or score (P1) |
| 25 | V9 important destinations | Max minutes collected, never scored | Score (Package 1) |

---

## 10. Founder questions

1. **County evidence:** may RentCast county facts (stories, foundation, fireplace, pool) answer Match automatically with a provenance label, or must they always be confirmed?
2. **Single-Floor Living:** what exactly qualifies — one-story home only, or primary bedroom + kitchen + laundry on the main floor?
3. **Destinations scoring:** one combined criterion or one per destination? Which tier by default? Are destination addresses ever visible to co-buyers?
4. **Proximity thresholds:** what does "nearby" mean (minutes, mode) for groceries/parks/etc.? Buyer-set or FLH default?
5. **Location budget:** monthly cap for Places/Routes, and acceptable cache TTL (subject to Google ToS review)?
6. **Photos:** is analysing buyer-uploaded photos acceptable? Listing photos remain off-limits?
7. **PR #166:** authorise a capped paid smoke run (≤ $0.50)?
8. **MLS/IDX:** is brokerage/IDX access on the strategic roadmap?
9. ~~**Live RentCast capture**~~: done 2026-12-15 (10 requests, §13).
10. **Extra Bedroom (D3):** reconfirm: never inferred from bed count?
11. **"No HOA" text:** may it set `has_hoa = false` as a confirm-only Home Fact?
12. **Listing refresh:** should saved homes refresh price/status, and how often?
13. **Unanswerable ratings:** retire or convert the five apartment ratings now?
14. **Show coverage to buyers?** e.g. "FLH checked 14 of your 72 priorities" — separate from Match %.
15. **Shared vs personal:** derived facts (stories → single-floor) — shared Home Facts or personal suggestions?
16. **Schools data:** acceptable licensing/vendor and attribution?
17. **Parcel data:** acceptable vendor for lot/zoning/flood/waterfront?
18. **Cooling "Commercial":** ask RentCast support what `coolingType: "Commercial"` means for a single-family home? Until then it stays Unknown for Central Air.
19. **Garage from `features.garage`:** may a county "has a garage" flag answer Garage = Yes for buyers whose preference is "any"? (Package 1 step 3)
20. **RentCast usage check:** does the dashboard now show **14** used (404s not counted; RentCast says only *successful* requests count) or **18**? This settles how no-record lookups are billed.
21. **Stale listings:** when RentCast's latest listing is years old, should FLH show it at all, or only say "RentCast has no current listing"?
22. **Property tax year:** the import takes the latest tax year, which for one live home was an outlier ($650 in 2025 vs $3,420 in 2024). Keep "latest year", or prefer the latest *complete-looking* year? (Not a Match criterion; import accuracy only.)

---

## 11. Principles compliance check

| Principle | How this audit and roadmap respect it |
|---|---|
| Unknown ≠ mismatch | All projections count *evaluated* criteria; Unknown stays excluded from Match |
| Lack of evidence ≠ absence | Negatives only from positive facts (e.g. slab foundation → no basement), never from silence |
| Coverage ≠ Match % | Coverage reported separately; no change to Match formula proposed |
| Facts / inferences / personal answers distinct | Every proposal labels source and keeps suggestions confirm-only |
| Provenance, uncertainty, conflicts preserved | Builds on `listing_import` snapshot; conflicts resolve to no value |
| Never silently change priorities or share private answers | Destinations stay private; no tier changes proposed without founder decision |
| Co-buyers independent | Personal suggestions remain per person; shared facts only for property facts |
| Only reliable evidence auto-influences Match | Only A/B/C rows can be automatic; D always confirm-first |

---

## 12. Limitations of this audit

- **Small live sample.** 5 addresses produced 3 county records and 1 current listing, all in MI and FL. Field fill rates in §13 are indicative, not statistical. S1–S5 remain simulations; L1–L4 use real (redacted) responses.
- **Cost figures for Google Places/Routes and AI are estimates** from public list pricing, not measured; Google caching terms need a legal/ToS check before P1.
- **PR #166 was read, not run.** Its accuracy is unknown.
- **Fill rates vary by market.** County records are sparse in some regions (L2 shows the low end).
- **Classification is judgment.** The rule in §2.2 is applied consistently, and each row's notes explain borderline calls; the founder may move individual rows.

---

## 13. Live RentCast capture: results (2026-12-15)

**What was run:** the repository's existing founder-gated tool (`scripts/ops/rentcast-capture`), with no changes to it.
- **Requests:** 10, the cap: 5 founder-chosen, publicly advertised properties × (`/v1/properties` + the listing endpoint). These are the same two endpoints the app uses. No search or discovery requests, no retries after a RentCast response.
- **One resend:** the first attempt failed inside this container, before reaching RentCast (Node `fetch` ignored the HTTPS proxy; DNS failed locally). The founder authorised resending it within the same 10-request cap.
- **Pre-flight:** Developer plan, 42 remaining when the founder checked the dashboard. RentCast has **no hard usage caps** (its billing page says so). The tool's "no overage" condition was met only because 10 requests fit well inside the 42 remaining, **not** because RentCast blocks overage.
- **Raw responses** stay in git-ignored `.rentcast-capture/`. Only the redacted fixtures in `test/fixtures/rentcast/` are committed, and they passed the tool's leak check.
- **Licensing:** the RentCast API License (www.rentcast.io/terms-api) §1(iv) allows customers to "sublicense, disclose, display, resell and distribute the API Data to third parties, including through publicly accessible… websites", and §4 states that no attribution is required. §3 notes that some data is third-party data under its own terms. That is the reason for the redaction: listing agent, office, MLS number, owner, address and IDs are replaced.

### 13.1 Outcome per target

| Target | Property record | Listing | Listing freshness | Buy Match evaluated (of 72) |
|---|---|---|---|---:|
| New construction, MI | 404 no record | 404 no record | — | 0 |
| Fireplace & pool, FL | 200 | 200 Active | Current (seen within a day) | 7 |
| Condo with HOA and unit, MI | 404 no record | 404 no record | — | 0 |
| Older two-story, MI | 200 | 200 Inactive | Last seen ~2.4 years ago | 5 |
| Long-term rental, MI | 200 | 200 Inactive | Last seen ~4.8 years ago | (rental) |

### 13.2 Field availability (county property records, n = 3)

| Field | Seen | Values | Assumption it tests | Verdict |
|---|---:|---|---|---|
| bedrooms / bathrooms / squareFootage / lotSize / yearBuilt / propertyType | 3/3 | `"Single Family"` | Essentials automated | **Confirmed** |
| `features.floorCount` | 2/3 | `1`, `2` (integers) | Stories → layout / single-floor | **Confirmed**: Package 1 step 2 |
| `features.architectureType` | 0/3 | — | Ranch/single-level hint | **Not seen**: dropped from Package 1 |
| `features.foundationType` | 1/3 | `"Block with Runner"` | Slab/crawl → no basement | **Not supported**: non-standard value, absent on the MI pre-1960 home |
| basement fields | 0/3 | — | — | **Confirmed absent** (as documented) |
| `features.garage` | 2/3 | `true` | — | **New opportunity**: Package 1 step 3 |
| `features.garageType` | 2/3 | `"Garage"` | attached/detached | **Weaker than assumed**: never says which |
| `features.garageSpaces` | 0/3 | — | Garage spaces criterion | **Not seen**: Garage Spaces and Garage stay Unknown |
| `features.cooling` / `coolingType` | 2/3 | `true` / `"Commercial"` | Central Air from cooling text | **Discrepancy**: reader correctly returns Unknown; documented shapes predicted Yes |
| `features.heatingType` | 3/3 | `"Forced Air"` | Context only | Confirmed |
| `features.fireplace` / `fireplaceType` | 1/3 / 0/3 | `true` | Yes-only suggestion | Confirmed (boolean) |
| `features.pool` / `poolType` | 1/3 | `true` / `"Reinforced Concrete"` | Yes-only suggestion | Confirmed |
| `features.viewType` | 0/3 | — | Waterfront hint | Not seen |
| `hoa.fee` | 1/3 (also on the listing) | `45` | Monthly fee; fee > 0 → No HOA = No | Consistent on both sources; period not independently verified |
| `subdivision` | 3/3 | names (redacted) | No placeholder values | Confirmed |
| `zoning` | 2/3 | `"R1"`, `"AG"` | Unused | Possible future use for setting / lot criteria |
| `propertyTaxes` (latest year) | 3/3 | — | Latest year = annual tax | **Discrepancy**: one home's latest year was an outlier (founder Q22) |
| `exteriorType` / `roofType` | 1/3 | `"Siding"` / `"Asphalt"` | Context | Confirmed |

**Listings (n = 3):**
- They carry only basics: price, beds, baths, sqft, lot, year, status, dates, HOA, MLS and agent. There are **no feature fields and no description**.
- `listingType` was `"Standard"`, and `history` held 2 periods; both fit the phase 3 assumptions.
- On one home, listing and county disagreed on bathrooms (1.5 vs 1) and lot size (~3%). The app used the county value.
- Responses carried no usage or rate-limit headers, so the dashboard remains the only usage meter.

### 13.3 What changed in this audit
- **Per-listing coverage:** the documented-shape estimate of 9 of 72 (12.5%) becomes a live **3 of 72 on average (4.2%)** across the four sale targets, and **7 of 72 (9.7%)** in the best case.
- **Classification:** Basement (PI-067) moves from B to D. All 21 affected rows carry a `live_capture_2026_12` note in the inventory.
- **Package 1:**
  - Kept and confirmed: destinations, `floorCount`.
  - Added: `features.garage` for buyers whose preference is "any", and a no-record / stale-listing prompt to paste the listing text.
  - Dropped: foundation and architecture.
- **Strategic implication:** RentCast's coverage of *currently advertised* homes is the binding constraint, more than its field list. Only 1 of 5 here had a current listing. Text the buyer pastes (and later floor plans and photos) is where most criterion evidence will come from. Any MLS/IDX decision (Q8) matters more than this audit first assumed.
- **Test fix:** the never-run live-fixture test in `test/rentcast-real-fixtures.test.js` passed the import snapshot where the listing context was expected. It now calls `listingSnapshotContext` first, and all 16 tests pass. No application code changed.

---

## 14. Listing acquisition (extension)

The live capture showed that RentCast cannot be FLH's primary source of current listing intelligence. A separate feasibility audit, `PI-0-listing-acquisition-mobile-import.md`, covers how listing evidence should reach FLH instead.

**Recommendation:** "share once" import. The iOS Share Extension accepts a URL, text and several screenshots in one share. Screenshots are read on the device (Apple Vision), and the deterministic text pipeline is extended (Package 1 text concepts plus a "Label: Value" facts-list reader). RentCast becomes enrichment only.

This **raises the priority of Package 1 step 4** (text concepts and the "No HOA" reader). Screenshots will feed the same pipeline, so those steps now serve the primary import path, not only the paste fallback. The structured-data steps in §7.1 are unchanged.

