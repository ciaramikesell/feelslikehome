# Share Once: technical implementation plan

**Status:** plan for founder review (2026-12-15). The product direction is approved, and conditional RentCast enrichment (§R7) is approved as a direction. Only the debug-only phone-test diagnostic is implemented. The other packages await separate approval (see `delivery-sequence.md`; decisions in `founder-decisions.md`). Nothing in this document has been built. No paid API calls, database changes or deployments.
**Builds on:**
- `PI-0-criterion-intelligence-audit.md` (criteria, live RentCast results §13, Package 1);
- `PI-0-listing-acquisition-mobile-import.md` (feasibility).

**Companion:** `share-once-phone-test.md` (the founder phone test).

**Objective.** A buyer shares a property with FLH **once**, from any portal app, Safari or Photos, and gets the most complete personalised assessment FLH can honestly give. They confirm only what genuinely needs a person, and never go back to the listing platform. Manual paste and typed address remain as fallbacks.

Evidence labels: **[code]** read in this repo · **[test]** run here · **[doc]** official documentation · **[secondary]** third-party · **[estimate]** · **[assumption]** (settled by the phone test).

---

## 1. Architecture at a glance

```
 iOS share sheet / Photos / in-app "Add screenshots" / Add Home (web)
        │ URL · text · 1–10 images                     │ typed address / pasted text
        ▼                                              │
 [N1] Share Extension v2 ──copy files──► App Group inbox (bundle/<id>/manifest.json + images)
        │ Universal Link /homes?share=<id>  (no content in the URL)
        ▼
 [N2] ShareInbox native plugin (main app, Capacitor) ── Vision OCR on device ──► lines + boxes
        │                                                                        │
        ▼                                                                        ▼
 [E1] Extraction engine (pure JS, shared web/native): normalise → segment → read facts / prose / address / status
        │ ImportFindings (existing contract: authoritative · explicit · candidate · forbidden)
        ▼
 [E2] Evidence resolver + Match eligibility ──► applied facts · "please check" · listing says (never Match)
        │                       │
        │ address established   ├─► [R1] Conditional RentCast enrichment (only what is missing or stale)
        ▼                       └─► [L1] Personal location intelligence (commute, destinations; later places)
 [U1] Unified Add Home: progress → matched home → short review → done
```

Everything in E1/E2 is **pure JavaScript**, so the web, the mobile browser and the iOS app share it. Only capture (N1) and OCR (N2) are native.

---

## 2. Requirements → design

### R1. Unified acquisition (URL, text, screenshots, multiple images, typed address)

| Entry point | Today **[code]** | Share Once |
|---|---|---|
| iOS share sheet (any app, Safari) | One URL only | URL + all accompanying text + up to 10 images, as **one bundle** |
| iOS Photos (multi-select → Share) | Not offered | Same bundle path (images only) |
| In-app "Add screenshots" button | — | `PHPickerViewController` (multi-select, **no photo-library permission needed** **[doc]**) through the same native plugin |
| Add Home on the web | URL / address search / paste | Unchanged, plus "Add screenshots" (file input). OCR on the web is a founder decision (D7); release default: native only |
| Typed address | Places Autocomplete → RentCast | Unchanged; becomes one more source in the same bundle and evidence flow |

**One acquisition model.** Every entry point produces an `AcquisitionBundle`: `{ id, createdAt, url?, texts[], images[], typedAddress?, pastedText? }`. The bundle is processed by the same pipeline. A bundle is always **one property**.

### R2. Keep the text that accompanies shared URLs
- The extension stores **every** `public.plain-text` / `public.text` attachment and the `NSExtensionItem.attributedContentText` (title or message) in the bundle, not only the URL token (today's `ShareURL.fromText` discards it **[code]**).
- Multiple URLs no longer fail the share. They are kept, and the first `http(s)` URL whose host matches the other evidence becomes the listing URL. The rest stay as text.
- Text never travels in the Universal Link: it stays in the App Group inbox.

### R3. Multiple screenshots for one property (including Photos)
- **Activation rule** (Release): a `SUBQUERY` predicate allowing ≤1 web URL, text, and ≤10 images (`public.image`, which covers PNG, JPEG and HEIC). Apple supports per-type max counts **[doc]**. `TRUEPREDICATE` is used only in the diagnostics build (App Review rejects it).
- **Association:** all attachments of one share are one bundle. Order is preserved. Byte-identical images are dropped (SHA-256). Overlapping text from scrolling screenshots is de-duplicated at line level in E1.
- **Adding later:** a second share whose address key equals a saved home's offers "Add to *1234 Example Ln*?" (§R11).

### R4. Apple Vision OCR through the Capacitor architecture

**Constraints found [code]:**
- Capacitor 8, **remote-hosted** (`server.url = https://feelslikehome.app`), no native plugins.
- iOS 15 deployment target.
- The extension has no App Group or entitlements, and its handoff is a URL query.

**Decision: do the minimum in the extension; do OCR in the main app.**

| Step | Where | How | Memory / time |
|---|---|---|---|
| Receive attachments | Extension | `NSItemProvider.loadFileRepresentation` for images (file copy; **never decode** into `UIImage`) | Copying files is near-constant memory. Extensions have a ~100–120 MB ceiling **[secondary]**; decoding ten 3 MP screenshots into RGBA would be ~120 MB, which is why nothing is decoded |
| Large camera photos | Extension | Only if the long edge is > 4,096 px: ImageIO `CGImageSourceCreateThumbnailAtIndex` downsample, streamed | One image at a time |
| Write bundle | Extension | `group.app.feelslikehome.mobile/share-inbox/<uuid>/` + `manifest.json`; `isExcludedFromBackup = true`; file protection `completeUntilFirstUserAuthentication` | Target < 1 s for 10 screenshots **[estimate]** |
| Hand off | Extension | `extensionContext.open(https://feelslikehome.app/homes?share=<uuid>)`, the existing Universal Link path | Unchanged |
| OCR | **Main app**, native plugin | `VNRecognizeTextRequest` (`.accurate`, language correction on, `customWords` = real-estate vocabulary, `en-US`) on a background queue, one image at a time; on iOS 26+ add `RecognizeDocumentsRequest` for paragraphs, lists and tables **[doc]** | ~0.3–1.5 s per screenshot on recent iPhones **[estimate; measured in acceptance tests]**; results stream to the web layer per image |
| Cleanup | Main app + extension | Delete the bundle after extraction succeeds, on cancel, and in a **24 h TTL sweep** at app launch and at extension start | Nothing in iCloud backup |

**Native bridge: one local Capacitor plugin, `ShareInbox`**, registered with `bridge.registerPluginInstance` in a `CAPBridgeViewController` subclass. That is the Capacitor-supported way to add app-local plugins. No npm package is needed, and the remote-hosted page reaches it through `Capacitor.registerPlugin('ShareInbox')`.

| Method | Returns |
|---|---|
| `getBundle({ id })` | URL, texts, image count, dimensions. **No pixels** |
| `recognizeText({ id })` | Per image: lines `{text, confidence, box}`, plus blocks when iOS 26 structure is available |
| `pickImages({ max: 10 })` | Creates a bundle from `PHPicker` (in-app entry) |
| `discardBundle({ id })` | — |
| `interpretText({ text, schema })` *(optional, D6)* | Apple Foundation Models guided generation, iOS 26 + Apple Intelligence devices only **[doc]** |

The plugin only answers the app's own origin (the Capacitor bridge is bound to `server.url`). It never uploads images.

**Rejected alternatives:**
- OCR inside the extension: memory ceiling, and the extension is killed when the buyer leaves.
- The extension uploading to the server: needs shared auth and sends images off the device.
- Base64 images through the bridge: memory spikes and no benefit.

### R5. Deterministic extraction v2 (E1, pure JS)

| Stage | What it does |
|---|---|
| **OCR normaliser** | Rebuilds reading order from boxes (column clustering for two-column fact grids), joins wrapped lines, removes UI chrome (buttons, tab bars, "Contact agent", "Est. payment"), de-duplicates overlapping lines across screenshots |
| **Segmenter** | Labels blocks: *header* (price, stats, address, status) · *description* (prose) · *facts list* (`Label: Value`) · *history* (context only) · *ignore* (schools, nearby, ads, mortgage calculators) |
| **Facts-list reader (new)** | A label-synonym table mapped to canonical concepts, aligned with RESO field names (Bedrooms, Bathrooms full/half, Basement, Flooring, Laundry, Cooling, Heating, Stories/Levels, Garage spaces, Parking features, Lot size/features, Year built, Has HOA / HOA fee, Home type, Architectural style, Fireplace, Pool, View, Accessibility, Patio & porch, Fencing, Appliances, Interior features). Values split on commas. **Portal-agnostic:** it reads labelled lines, not any site's markup |
| **Prose concept reader** | The existing `listingTextAnswers` + `listingTextHomeFacts` rules, plus the PI-0 Package 1 concepts (Kitchen Island, Eat-in, Formal Dining, Double Vanity, Soaking Tub, Front/Screened Porch, High Ceilings, Hardwood, Stainless, Walk-in Closet fix, Exposed Brick/Beams, Fire Pit, Cul-de-sac, Fitness Center, Secure Entry) and the "No HOA" reader |
| **Negation and hedging** | Explicit negatives are read as negatives: `Basement: None`, `Has HOA: No`, "no garage". Hedges keep a finding a *candidate*: "potential", "could be", "possible", "buyer to verify", "approx.", "bring your ideas". Absence is never a negative (tests) |
| **Address finder (bug fix)** | Today `parseListingText` takes the first line matching `/^\d+\s+\S+/` (`src/lib/matching.js:273`), so "4 bd 2.5 ba 2,140 sqft" became the address **[test]**. New rule: a candidate needs a street number, a name and a street suffix (reusing `STREET_SUFFIXES` from `listingUrl.js`) or a `City, ST 12345` tail. Lines with `bd`, `ba`, `sqft`, `$` or `%` are rejected. Candidates are scored, agreement with the URL-path address is preferred, and two distinct addresses produce a conflict |
| **Status / freshness** | Reads Active / Pending / Under contract / Contingent / Coming soon / Sold / Off market and days on market. Every value carries `capturedAt` = bundle time |
| **Excluded on purpose** | Portal-proprietary estimates (e.g. "Zestimate", "Redfin Estimate"), agent contact details, user-specific UI text. Never extracted (§R12) |

**Fixture corpus:**
- Synthetic transcripts written by FLH, committed.
- Founder-consented real transcripts: text only, with addresses, agent names and phone numbers removed by the existing redaction rules.

Screenshots themselves are never committed.

### R6. Optional AI-assisted interpretation (evaluate only; no subscription, no paid requests)

| Use | Baseline (deterministic) | AI option |
|---|---|---|
| Complex descriptions | E1 rules | Apple **Foundation Models**: on-device, $0, `@Generable` / `DynamicGenerationSchema` guarantees the output shape **[doc]**. Server LLM only after a later founder decision |
| **Custom criteria** ("room for a piano", "south-facing yard") | Keyword match of the criterion's words → "the listing mentions…" with a quote, confirm-only | FM asked "does this text state X? quote it" |

**Guardrails:**
- Every AI finding must carry a quote that is an **exact substring** of the source text (checked in code), or it is dropped.
- AI findings are always `candidate` (confirm-first). They never answer subjective criteria, and are never negative unless the quote contains explicit negation.

**Evaluation:**
- Offline harness (the PR #166 pattern) over the fixture corpus: precision ≥ 0.95 on shown candidates, recall measured against E1.
- Foundation Models runs on the founder's own device or Mac, so the evaluation costs nothing.
- Availability: iOS 26 on Apple Intelligence-capable iPhones only, so it is always an enhancement, never a dependency.

### R7. Conditional RentCast enrichment (R1 package)

Both endpoints stay available. Each request is made only when it can add something.

| Request | Make it when **all** hold | Skip when |
|---|---|---|
| `/v1/properties` (county record) | Address **established** (§R9) · a field the record can supply is still missing **and** matters to a participant's selected criteria (stories/floorCount, garage flag, year built, lot, property type, tax) · not cached for this address | Address low-confidence or in conflict · the bundle already supplies all of those fields · duplicate of a saved home already enriched |
| `/v1/listings/sale` or `/rental/long-term` | Address established · **and** at least one of: price or status missing from the buyer's evidence; evidence older than the freshness window (D9); rental with rent missing; URL-only share (no listing text); buyer taps "Check for the latest" · not cached recently | The share supplied price **and** status captured within the freshness window |
| Either | — | Rate limiter exceeded (exists), monthly budget guard reached (new, D10), RentCast unavailable → continue without |

**Result handling (from the live capture):**
- RentCast listings whose `lastSeenDate` is older than the window are shown as **history only**, never as the current price or status.
- County values that conflict with the buyer's listing evidence produce a visible conflict, not a silent overwrite.

**Expected requests per import [estimate]:**

| Import | Requests |
|---|---|
| URL-only | 2 (as today) |
| Rich screenshots with address | 0–1 (usually the property record only) |
| Low-confidence address | 0 |

### R8. Property Evidence integration (E2)

**Evidence item** (extends the existing `ImportFinding` **[code]** `src/lib/importDomain.js`):
```
{ concept, value, polarity: 'yes'|'no'|'value',
  evidenceStrength: 'authoritative'|'explicit'|'candidate'|'forbidden',
  kind: 'reported_fact' | 'inferred_suggestion' | 'subjective_claim' | 'personal_observation',
  source: 'share_url'|'share_text'|'screenshot_ocr'|'pasted_text'|'typed_address'|'rentcast_property'|'rentcast_listing'|
          'buyer'|'cobuyer'|'tour'|'floor_plan_ai'|'on_device_ai',
  quote, capturedAt, bundleId, scope: 'shared_property'|'personal', participantId? }
```

| Kind | Example | Match eligibility |
|---|---|---|
| **Reported fact**: explicit statement in the buyer's own shared listing evidence or a licensed record | `Basement: Finished, Walk-Out` · `Has HOA: No` · `Garage spaces: 2` · RentCast beds | **Auto-applied** to objective criteria, shown with source and date, one-tap undo (founder decision D3) |
| **Inferred suggestion** | "walkout to the fenced backyard" → Walkout basement; AI output | **Confirm first**: one tap |
| **Subjective claim** | "charming", "move-in ready", "quiet street" | **Never Match.** Shown as "The listing describes it as…" |
| **Personal observation** | Tour notes and ratings, buyer answers | The participant's own Match only; co-buyers stay independent |

**Rules kept from PI-0:**
- Unknown ≠ mismatch.
- No negative from silence.
- A conflict at equal strength → Unknown, with both values shown.
- The buyer's answer wins.
- Provenance and `capturedAt` are visible on every fact.

**Persistence:**
- **Now (no migration):** evidence summaries live in the existing `homes.listing_import` JSON snapshot (`sources`, `descriptionFeatures`, `pastedFacts`).
- **Later:** a `property_evidence` table (D11, a database change, not part of this plan's first sequence).

### R9. Automatic personalised location intelligence

The address counts as **established** when the buyer has confirmed it, **or** it is high-confidence (bundle address agrees with the URL-path address or with Places Autocomplete) **and** geocodes within the existing 250 m agreement rule.

On establishment, without buyer action:
- geocode (exists);
- commute to the buyer's commute destination (exists: `useCommuteObserver`);
- **V9 important destinations with `maxDriveMinutes`** (PI-0 Package 1 step 1);
- later, P1 places and walking routes.

Details:
- Each participant's destinations stay private and run per participant.
- Never triggered on a conflicting or low-confidence address.
- Cost: Google Routes **~$0.005 per origin–destination element [estimate; verify current Google pricing]**, session-cached as today.

### R10. Minimise confirmations
- **The target of a median ≤ 3 confirmations per import is a usability goal, not a cap** (founder, 2026-12-15).
- Unresolved questions are ordered by the buyer's preferences: **Must Have → Important → Nice to Have**, then by effect on Match. Findings that touch no selected criterion go under "More we found".
- **No useful evidence is discarded or hidden to meet the number.** Everything stays available under "Review more" with source and date, and can be answered later from the home's page.
- Reported facts are applied with source, date and undo (D3). Subjective claims are informational. Nothing is preselected in a conflict.

### R11. Graceful fallbacks

| Situation | Behaviour |
|---|---|
| OCR finds no text, or confidence is low | "We couldn't read these screenshots." Offer: try again (accurate mode), add the address, or paste text. Images are deleted either way |
| No address found | Places Autocomplete, prefilled with the best partial (city, ZIP, street name) |
| Two different addresses in one bundle | "These look like two homes. Which one is this?" Nothing preselected; no merge |
| Duplicate (same URL or address key as a saved home) | Open the saved home and offer "Add what's new" (new evidence goes through the same review). Never a second home |
| Incomplete import | Save what is known; Unknowns stay Unknown; a quiet "Add more from the listing" action (share more screenshots) |
| RentCast 404 / unavailable / stale | Continue with the buyer's evidence; "No current listing on file" only where relevant |
| Google unavailable | Location shows "pending" and retries on next open; Match counts only what is evaluated |
| Signed out at share time | The bundle id survives the existing `?redirect=` auth flow; the bundle is kept for 24 h |
| Handoff to the app fails | The extension shows "Open Feels Like Home" (the existing failure copy, improved) |
| Extension memory or time pressure | Images beyond 10 are not accepted (share sheet limit); files are copied, never decoded |

### R12. Retention, privacy, copyright and licensing (review before release)

**Default:**
- Screenshots are deleted after extraction (or after 24 h).
- They are never uploaded, never stored as photos and never used as the cover image.
- OCR text is discarded after extraction. Only findings and **short evidence quotes** are kept.

**Extracting text does *not* by itself settle these questions. Counsel review list:**

| # | Question | Why it matters |
|---|---|---|
| L1 | Listing **photographs** appear inside screenshots | Photographer and agent copyright (VHT v. Zillow). Even transient processing should be confirmed acceptable |
| L2 | **Listing descriptions** are copyrighted text (agent-authored) | Are short evidence quotes stored and shown to co-buyers fair use? How long are they retained? |
| L3 | **Portal terms** bind the buyer | Could FLH be seen as inducing or facilitating systematic copying from a portal? Does guidance like "take screenshots of the listing" create risk? |
| L4 | **MLS rules** | Listing data in screenshots originates from MLS/IDX displays licensed to the portal. Is buyer-side personal use, processed by FLH for that buyer, acceptable? |
| L5 | **Portal-proprietary data** (Zestimate, Redfin Estimate, portal scores) | Recommendation: never extract. Confirm |
| L6 | **Third-party personal data** in screenshots (agent names and phones, other users' comments) | Never extracted or kept. Confirm the privacy-policy wording |
| L7 | **Map tiles** and portal branding in screenshots | Never extracted or kept; trademark use in UI copy |
| L8 | **Privacy policy / App Store privacy label** | On-device OCR, images not collected, evidence quotes stored. Update the disclosures |
| L9 | Optional **server AI** (not proposed now) | Subprocessor, data-processing terms, opt-in |
| L10 | **Co-buyer visibility** of shared evidence quotes | Shared property facts vs personal |

---

## 3. Design Foundation package (D1), before any new import UI

**Finding [code]:**
- The approved typefaces and palette already exist, but **only as scoped copies**: `.nd` tokens (`neighborhood-desk.css`, V9) and `--tx-*` tokens (`touring.css`). They share the same values (cream `#FAF5EA`, forest `#183F33`, powder `#D7E7F3`, honey `#F0C681`, tomato `#AD392C`).
- Fonts are requested at runtime from Google Fonts by two components.
- The rest of the app (`globals.css`) still uses Fraunces, Plus Jakarta Sans, Cormorant Garamond and DM Sans, loaded through a CSS `@import` of five families, with the brick palette.

| Deliverable | Detail |
|---|---|
| **One token source** | `src/styles/foundation.css` with `--flh-*` tokens: colour (the approved palette, D1 confirms it is the V9 Neighborhood Desk palette), type scale, space, radius (4/6 px), borders, focus. Contrast pairs documented (≥ 4.5:1 body, ≥ 3:1 large text and UI) |
| **Self-hosted fonts** | `next/font/google` for **Bricolage Grotesque** (variable, opsz 12–96, wght 500–700) and **Figtree** (400–700), latin subset, `display: swap`, exposed as CSS variables. No runtime Google Fonts request (better privacy and speed in the native WebView) |
| **De-duplication** | `--nd-*` and `--tx-*` become aliases of `--flh-*`; `NdRoot` and `BeforeYourVisit` stop injecting font links |
| **Opt-in scope** | Applied through a `.flh-foundation` root on new surfaces (Share Once screens, then progressively others). **Existing screens are not restyled in this package**; a separate migration plan follows |
| **Base components for import UI** | Button, field, chip, notice, sheet, progress, **EvidenceBadge** (source · date), **ConfirmCard** (one-tap yes/no/not sure), **ConflictChoice** (reuse V9's, nothing preselected), **ListingSaysNote** (subjective claims) |
| **Native surfaces** | The extension keeps system UI (`.systemBackground`, SF) with brand accent colours only. Bundling fonts into the extension adds weight for no gain |
| **Tests** | Token lint (new screens use `--flh-*` only), contrast checks, font-loading test (no `fonts.googleapis.com` request on foundation screens), visual snapshots at 320 / 390 / 768 / 1280 |

---

## 4. Implementation sequence

| # | Package | Contents | Depends on | Effort **[estimate]** | Run cost |
|---|---|---|---|---|---|
| **0a** | Phone test diagnostics | Debug-only diagnostics build (`share-once-phone-test.md`) | Founder's Xcode signing (already owed) | 0.5 day | $0 |
| **0b** | Counsel review | §R12 list | — | External | Counsel fees |
| **0c** | PR #211 merge | Lookup contamination fix | Founder review | — | $0 |
| **D1** | Design Foundation | §3 | D1 decision on the palette | 2–3 days | $0 |
| **E1** | Extraction engine v2 | §R5 + fixture corpus + address bug fix | — (pure JS, can start first) | 5–7 days | $0 |
| **E2** | Evidence resolver + Match eligibility | §R8, snapshot only (no migration) | E1, D3 | 3–4 days | $0 |
| **N1** | Share Extension v2 + App Group inbox | §R2–R4 capture, cleanup | 0a results; Apple Developer: App Group capability on both App IDs | 3–4 days | $0 |
| **N2** | `ShareInbox` plugin + Vision OCR + PHPicker | §R4 | N1 | 3–4 days | $0 |
| **U1** | Unified Add Home / Share Once UI | Progress, matched home, review, conflicts, duplicates, fallbacks | D1, E2, N2 | 5–7 days | $0 |
| **R1** | Conditional RentCast enrichment + budget guard | §R7 | 0c, E2 | 2–3 days | Fewer RentCast requests |
| **L1** | Automatic location intelligence | §R9 + PI-0 Package 1 step 1 (destinations) | E2 | 2 days | Google Routes per element |
| **P1** | Remaining PI-0 Package 1 structured steps | floorCount, `features.garage`, stale-listing prompt | 0c | 2 days | $0 |
| **A1** | AI evaluation (offline) | §R6 harness; Foundation Models on the founder's device | E1 corpus, D6 | 2–3 days | $0 |
| **Q1** | Device QA + release checklist | Acceptance tests §5 on 2+ iPhones (one non-Apple-Intelligence), App Store privacy label | All | 2–3 days | $0 |

**Critical path:** 0a → N1 → N2 → U1 → Q1. E1, D1 and 0b run in parallel from day one.
**Total:** roughly **30–40 engineering days [estimate]**, about 6–8 weeks with review cycles.
**Operating cost added:** **$0** (on-device OCR and AI). RentCast spend **falls**. Routes spend rises slightly, by about $0.005 per destination per home.
**No new subscriptions.** The Apple Developer Program is already in place.

---

## 5. Acceptance criteria

| ID | Criterion |
|---|---|
| A-N1 | FLH appears in the share sheet for: a URL, text, 1–10 images from Photos, and screenshots from the screenshot editor; it is hidden for >10 images and for video. Release build has no `TRUEPREDICATE` (test) |
| A-N2 | The extension finishes a 10-screenshot share in < 2 s with peak memory < 60 MB (Instruments, on a 3-year-old iPhone) **and** never decodes images |
| A-N3 | Bundles are deleted after extraction, on cancel and by the 24 h sweep; the inbox is excluded from backup; no image bytes are sent to any server (network log check) |
| A-N4 | OCR ≤ 1.5 s per screenshot median on an iPhone 12-class device; ≥ 98% line accuracy on facts-list fixtures (founder-captured screenshots kept locally, never committed) |
| A-E1 | Address finder: the "4 bd 2.5 ba 2,140 sqft" regression and 30+ OCR layout fixtures never return a stats line; two distinct addresses → conflict |
| A-E2 | Explicit facts precision ≥ 0.98; candidates ≥ 0.90; **zero** negatives from silence (property tests) |
| A-E3 | On the synthetic three-screenshot transcript in PI-0 extension §6.3, the all-criteria buyer reaches **≥ 25 of 72** evaluated after the default applied facts plus ≤ 5 confirmations |
| A-U1 | Share → matched home visible in ≤ 8 s for 4 screenshots on an iPhone 12-class device |
| A-U2 | Every fact shows its source and date; subjective claims never change Match (test) |
| A-U3 | Median ≤ 3 confirmations across the fixture corpus (usability goal; questions ordered Must → Important → Nice; no evidence hidden or discarded to meet it) |
| A-R1 | Requests: URL-only import = 2 · rich import with address = ≤ 1 · low-confidence address = 0 (unit tests on the decision table) |
| A-L1 | Commute and destination results appear within 5 s of the address being established; none for a conflicting address; destinations never visible to co-buyers |
| A-F1 | Every §R11 fallback has a test or a device QA script step |
| A-D1 | Foundation screens load fonts via `next/font` only; tokens from `--flh-*` only; contrast checks pass |

---

## 6. Founder decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | Is the "approved new brand palette" the V9 Neighborhood Desk palette (cream, forest, powder, honey, tomato)? | Yes, unless you have a newer file |
| D2 | Approve building the **phone test diagnostics** (debug-only, never shipped) before anything else? | Yes |
| D3 | May **explicit reported facts** from the buyer's own shared listing evidence apply automatically (with source, date and undo), instead of confirm-first? | Yes, for objective criteria only |
| D4 | Maximum images per share | 10 |
| D5 | Proceed with the counsel review list §R12 now, in parallel? | Yes |
| D6 | AI: evaluate on-device Foundation Models first (free); defer any server AI? | Yes |
| D7 | Web/desktop OCR for "Add screenshots" (e.g. a WASM OCR library) at release, or native-only? | Native-only at release |
| D8 | Keep iOS 15 as the minimum (Vision text OCR works) and use iOS 26 document structure as an enhancement? | Yes |
| D9 | Freshness window for shared price and status before RentCast is asked for the latest | 7 days |
| D10 | RentCast monthly budget guard (requests per month and alert threshold) | Alert at 80% of the plan allowance; hard stop at 100% unless overridden |
| D11 | Future `property_evidence` table (a database change), after Share Once ships? | Decide after Q1 |
| D12 | Sequence: start E1 (pure JS extraction) and D1 now, in parallel with the phone test? | Yes |
