# PI-0 extension: Listing acquisition and mobile import feasibility

**Status:** read-only feasibility audit for founder review (2026-12-15). No application code, database, flags, deployments, subscriptions or paid API calls. It builds on the PI-0 audit (`PI-0-criterion-intelligence-audit.md`, especially §13 live RentCast results) and keeps its revised structured-data recommendations.

**Evidence labels used throughout**
- **[verified-code]**: read in this repository.
- **[verified-test]**: run here (no network, synthetic input).
- **[verified-doc]**: read on the provider's or Apple's own pages, or in primary legal text.
- **[secondary]**: third-party summary; wording not confirmed at the source.
- **[assumption]**: not verified; needs the device test in §9.

---

## 1. Summary

**The problem, in one line.** A buyer who shares a listing to FLH today hands over **one URL**. FLH turns it into an address and asks RentCast. RentCast had a *current* listing for **1 of 5** advertised homes in the live capture, and it never returns description text. So most of the buyer's priorities stay Unknown unless they go back to the portal, copy text and paste it. That is exactly the back-and-forth beta testers object to.

**What the repo does today [verified-code]**
- The iOS Share Extension accepts **one web URL, or plain text containing exactly one URL**.
- **Text without a URL is rejected.** Text with a URL is **discarded**: only the URL is kept.
- **Images, screenshots, files and multiple attachments are not accepted at all** (§2).

**Recommended release path: "Share once, read everything you shared."**
1. **Widen the Share Extension** to accept, in a single share, **a URL, text and up to ~10 images** (screenshots), and keep all of it as one import for one property.
2. **Read screenshots on the device** with Apple's Vision text recognition. It is free, private, works offline and is available from iOS 13, inside FLH's iOS 15 target.
3. **Feed the recognised text into the existing deterministic pipeline** (`parseListingText`, listing-text suggestions, Home Fact suggestions). Add a **"Label: Value" facts-list reader**, because portal fact lists are structured. AI interpretation stays an optional, later, measured layer.
4. **Call RentCast only to enrich**, and only for fields still missing after the buyer's own evidence. Use the property record only (the listing endpoint was stale or empty for 4 of 5 live targets). This cuts paid calls by at least half.
5. **Keep manual paste** as the fallback.

**What this delivers.** The buyer is in the portal app and swipes through the listing's description and "facts & features". They take 2–4 screenshots and share them once. FLH builds the home, matches it, and asks the buyer to confirm what it found. No return trip to the portal.

**Coverage.** On a synthetic three-screenshot transcript, today's pipeline reached **14 of 72** of an all-criteria buyer's priorities after confirmation, against 7 of 72 for RentCast's best live home. The PI-0 Package 1 text concepts plus a facts-list reader should take the same input to **roughly 25 of 72 [estimate]** (§6.3).

**What it does not solve**
- Location criteria (P1 location intelligence) and the human-judgment criteria.
- **Current price and status are only as fresh as the buyer's screenshot.** That is still fresher than RentCast for advertised homes.

**Strategic track (founder decision, not release-blocking).** Licensed MLS data is the only route to automatic, current, full-detail listing data without buyer effort. Every route found requires **per-MLS approval**, and display rules tie it to a **participating broker** (IDX) or a **consumer–broker relationship** (VOW). FLH is not a brokerage. This is a business-model decision, a brokerage partnership, before it is an engineering one (§5).

---

## 2. Existing iOS Share Extension [verified-code]

Files: `ios/App/ShareExtension/Info.plist`, `ShareViewController.swift`, `ShareURL.swift`, docs `docs/ios-share-extension.md`, `docs/share-intake-contract.md`.

| Question | Today | Evidence |
|---|---|---|
| Activation rule | `NSExtensionActivationSupportsText = true`, `…WebPageWithMaxCount = 1`, `…WebURLWithMaxCount = 1` | `Info.plist` |
| Accepts URLs | **Yes**, one; `http`/`https` with a host | `ShareURL.defensibleWebURL` |
| Accepts plain text | **Only as a URL carrier.** Accepted if the whole text is a URL or contains exactly one URL token. Text with 0 or 2+ URLs fails ("We couldn't find a web link to open.") | `ShareURL.fromText` |
| Keeps the text | **No.** The title or description around the URL is dropped | `handOffFirstUsableURL` |
| Accepts images / screenshots | **No.** No image or file activation key, so FLH does not appear in the share sheet for a screenshot | `Info.plist` |
| Multiple attachments | **No.** It returns the first usable URL | `loadSharedURL` |
| Safari page content | **No.** There is no `NSExtensionJavaScriptPreprocessingFile` | `Info.plist` |
| Handoff to the app | Universal Link `https://feelslikehome.app/homes?url=<encoded>` via `extensionContext.open` | `ShareURL.intakeURL` |
| Shared storage | **None:** no App Group, no entitlements on the extension | `docs/ios-share-extension.md` |
| What the app does with the URL | `extractAddressFromListingUrl` parses an address **from the URL path only** (Redfin, Realtor.com, Zillow, Homes.com patterns; never fetches the page). Then it runs the RentCast lookup. Apartment URLs give a name and ask for the street | `src/lib/listingUrl.js`, `share-intake-contract.md` |
| Duplicates | Exact `listingUrl` match routes to the existing home. Address key matching (`findHomeByAddress` / `propertyAddressKey`) runs in the import flow | `listingUrl.js`, `rentcast.js` |
| Device-verified | **Not yet.** The doc's step 5 (exercise Safari, Zillow, Realtor.com, Redfin… and record `NSItemProvider` shapes) is still owed | `docs/ios-share-extension.md` |

**Architectural constraint.** The main app is Capacitor in **remote-hosted** mode (`capacitor.config.js`): the WebView loads the live site, and there are **no native plugins** yet. A URL query string is the only channel from the extension to the web app. Passing text or images needs one of two things:
- **(a)** an **App Group** container plus a small native Capacitor plugin that hands items to the web layer; or
- **(b)** the extension uploading the payload itself, which requires shared auth (keychain group) and is a bigger security surface.

Option (a) is the smaller change. Universal Link URLs must not carry listing text: there are length limits, and the text would land in logs and history.

---

## 3. What the portals share and permit

### 3.1 Native app and browser sharing behaviour

| Source | What FLH would receive | Status |
|---|---|---|
| **Safari** (any portal's mobile site) | URL and page title. If FLH adds a **JavaScript preprocessing file**, Safari runs it in the page the buyer is viewing and returns what it collects (e.g. the visible description and facts text) to the extension | Mechanism **[verified-doc]** (Apple: the key names a JS file Safari runs and returns results to the extension). **Safari only**: in-app browsers and portal apps will not run it **[assumption, consistent with Apple's description]** |
| **Zillow app** | Very likely a URL, possibly with a short title or message as text. Zillow also has in-app messaging and an iMessage extension that shares photos and facts *inside Messages*, which third-party extensions don't receive | URL **[assumption]**. iMessage and in-app messaging features **[secondary]** (Zillow press releases). Exact share-sheet payload **unverified** |
| **Realtor.com app** | Likely URL plus title | **[assumption]** |
| **Redfin app** | Likely URL plus title | **[assumption]** |
| **Homes.com app** | Likely URL plus title | **[assumption]** |
| **Any app: screenshots** | Image files from the Photos multi-select share, or from the screenshot editor | Photos multi-select delivers multiple image attachments **[verified-doc pattern; FLH not yet configured]**. Whether the screenshot editor shares *all* stacked screenshots at once **[assumption]** |
| **Any app: selected text → Share** | Plain text of the selection | **[assumption]**: portal apps often block text selection in listing views |

**Bottom line.** No portal is known to share a description, facts or photos through the standard share sheet. Treat "URL plus title" as the realistic ceiling for native-app sharing until the device test (§9) records the actual `NSItemProvider` types. That test costs nothing.

### 3.2 Terms of use (automated access)

| Portal | Automated access / scraping | Status |
|---|---|---|
| Zillow | Prohibits automated queries, scrapers, crawlers; listing data available to approved licensees only (via Bridge, per-MLS approval) | **[secondary]** (conductatlas summaries, citing a 2025-10-28 terms revision) |
| Redfin | Terms of Use (updated 2025-09-29) contain a "No Scrubbing or Scraping" section; summaries say automated access requires written permission | Section title **[verified-doc snippet]**; wording **[secondary]** |
| Realtor.com (Move) | Restrictive robots and terms; actively blocks bots | **[secondary]** |
| Homes.com (CoStar) | A Homes.com agreement bars data-mining tools, robots and spiders; consumer terms not read | **[secondary]** (partial) |

The portal terms pages are not reachable from this environment's network, so no wording is quoted as verified. **Conclusion:** server-side fetching of portal pages, headless rendering, and an FLH in-app browser that reads portal pages are all **out**. This repeats `docs/listing-import-automation-feasibility.md` §2 and `import-enrichment-v1-…` §7, and legal review is still required before any change.

### 3.3 Permitted ways to get descriptions, specifications and photos

| Method | Description | Specs | Photos | Licensing posture |
|---|---|---|---|---|
| Buyer's own screenshots, read on their device | ✔ (as captured) | ✔ (as captured) | Captured inside screenshots | **Lowest risk among automatic options.** A buyer's personal capture for personal use. FLH extracts text and should **not retain the screenshot images** by default: listing photos are third-party copyrighted works (VHT v. Zillow, 9th Cir. 2019/2023 **[verified-doc: court summaries]**). Needs counsel sign-off and a privacy note |
| Buyer's copy/paste (exists) | ✔ | ✔ | — | Lowest; already the documented path |
| Safari JS preprocessing (buyer-initiated, the page they're viewing) | ✔ | ✔ | Image URLs possible but **should not be fetched or stored** | Medium. It runs code on the portal page; counsel must review it against each portal's terms. Safari only |
| Licensed MLS/IDX/VOW feed | ✔ (`PublicRemarks`) | ✔ (RESO fields) | ✔ under display rules | Clear under contract; per-MLS approval and broker requirements (§5) |
| RentCast (existing) | ✗ | Partial (county) | ✗ | Licensed; API License §1(iv) permits redistribution **[verified-doc]** |
| Server fetch / scraping / in-app portal browsing | — | — | — | **Not permitted** in practice (§3.2) |

**Photos policy recommendation.** Keep FLH's existing "never fetch listing photos" rule. A buyer can choose their own cover photo, and a buyer-uploaded screenshot may be cropped into one at the buyer's explicit choice. FLH should not keep screenshots as a photo gallery. Photo-based criteria (PI-0 PH source) should use photos the buyer takes at a tour, or MLS photos under licence.

---

## 4. Screenshot extraction

### 4.1 On-device OCR: Apple Vision [verified-doc]
- **`VNRecognizeTextRequest`** (iOS 13+) runs **entirely on device**. It has fast and accurate modes, language correction and custom words (e.g. "walkout", "HOA", "en suite"). It fits FLH's iOS 15 deployment target.
- **`RecognizeDocumentsRequest`** (iOS 26+, WWDC25) returns **document structure**: paragraphs, lists and **tables**. It suits portal "facts & features" lists, as an enhancement on iOS 26+ devices.
- Accuracy on clean UI screenshots is typically very high. One developer forum post reports a regression in the accurate model on a newer iOS **[secondary, anecdotal]**, so FLH needs a screenshot fixture set and a regression check per iOS release.
- **Cost:** $0 per import. **Privacy:** no image leaves the device; only the recognised text goes to FLH's existing pipeline, which already runs client-side.
- **Where it runs:** in the **main app**, after an App Group handoff. Share extensions have a tight memory ceiling (~100–120 MB reported **[secondary]**), so the extension should only copy downsampled image files into the shared container.

### 4.2 Optional AI interpretation
| Option | Cost | Strengths | Limits |
|---|---|---|---|
| **Deterministic rules on OCR text** (existing + new concepts + facts-list reader) | $0 | Tested, explainable, guards against negation and hedging, runs client-side | Misses unusual phrasing |
| **Apple Foundation Models** (on-device LLM, iOS 26, `@Generable` guided generation) **[verified-doc]** | $0 | Private; structured output guaranteed to match a Swift type | Only on Apple Intelligence-capable devices. Context reportedly ~4K tokens **[secondary]**. Quality unmeasured; needs an eval set |
| **Server LLM on OCR text** (e.g. a Haiku-class model) | ≈ $0.001 per import **[estimate from repo's earlier audit]** | Highest flexibility; one place to evaluate | Listing text leaves the device (privacy notice); new vendor processing; requires founder approval |
| Server vision model on screenshots | ≈ $0.002–0.03 per import **[estimate, earlier audit]** | Reads layout directly | Sends images that contain copyrighted photos; no advantage over on-device OCR text |

**Recommendation:** release with deterministic rules only. Collect consented OCR transcripts, measure what the rules miss, then evaluate Foundation Models (free and private) before any server LLM. AI output stays **confirm-only** with quoted evidence, as PI-0 requires.

### 4.3 Multiple screenshots for one property
- **One share = one import.** iOS delivers every selected image in one extension request. FLH treats that set as **one evidence bundle for one property**. This is the natural, unambiguous association **[design; activation key `NSExtensionActivationSupportsImageWithMaxCount` verified-doc]**.
- **Address anchor.** Read the address from the bundle (the header screenshot) and cross-check it against a URL if one was shared alongside. If two different addresses appear, stop and ask; never merge.
- **Later additions.** A second share that resolves to the same address key offers "Add to *123 Example Ln*?" rather than creating a new home. Use the existing `propertyAddressKey`; the exact-match rules in `share-intake-contract.md` §4 still apply.
- **Order and duplicates.** Keep attachment order. Drop byte-identical images. Overlapping OCR lines from scrolling screenshots are de-duplicated by line hash before parsing.

---

## 5. Licensed listing data providers

| Provider / route | What it is | Coverage | Freshness | Pricing (reported) | Commercial / display restrictions | Status |
|---|---|---|---|---|---|---|
| **Direct MLS feeds** (RESO Web API) | Each MLS licenses its own data | One market per MLS (500+ US MLSs) | Near real-time | Per MLS, e.g. setup $50–$500 + $6–$250/month per licence or feed (Canopy, OneKey, PAAR, REcolorado examples) | **IDX:** display controlled by an MLS *participant* (broker). **VOW:** only to consumers with an established consumer–broker relationship; registrant's personal, non-commercial use | Policy **[verified-doc: NAR handbook]**; prices **[secondary]** |
| **MLS Grid** | Aggregated delivery for member MLSs | Member MLSs only | Near real-time | Pays only the MLS's licence fee | Same MLS approval and rules | **[secondary]** |
| **Bridge Interactive** (Zillow Group) | RESO Web API platform | Partner MLSs | Near real-time | Bridge itself reportedly free to vendors; MLS fees apply; Zillow Group datasets "by approval" | Per-dataset approval | **[secondary]** |
| **Trestle** (Cotality) | MLS data platform | Partner MLSs | Near real-time | ~$30–$175 per feed / tier **[secondary]** | MLS approval | **[secondary]** |
| **Repliers** | Normalised MLS API (US/Canada) | Per MLS authorised | Near real-time | Free preview; ~$199–$399/month per MLS **[secondary]** | MLS authorisation still required | **[secondary]** |
| **SimplyRETS** | IDX-oriented API | Per MLS | Near real-time | ~$49–$199/month + $99 per feed **[secondary]** | IDX rules | **[secondary]** |
| **ATTOM** | Property records + reported MLS listing data | Claims 158M properties, ~20M MLS listings | Unknown | ~$95/month entry to $1,000+/month production **[secondary]**; trial available | Unknown whether remarks and features may be shown to consumers; **must be confirmed in contract** | **[secondary]** |
| **Datafiniti / HouseCanary** | Property datasets / valuation | National records | Varies | Custom / credits | HouseCanary: no clear active-listing product | **[secondary]** |
| **Unofficial "Zillow / Realtor APIs"** (resold scrapes) | Scraped portal data | — | — | Cheap | **Not licensed**; inherits portal terms violations | Reject |
| **RentCast** (existing) | Records + listings | National records; listings sparse/stale for advertised homes (live: 1 of 5 current) | Variable | Developer: 50 free/month, $0.20 overage **[founder-verified]**; no hard caps **[verified-doc]** | Redistribution permitted **[verified-doc]** | Live-verified |

**Assessment.** No licensed source gives FLH, as a non-brokerage consumer app, national current listings with descriptions without a broker relationship and per-MLS approval. The realistic options are:
- **(i)** partner with a brokerage that sponsors FLH as its technology vendor, then add MLSs market by market through an aggregator (Repliers, SimplyRETS, Trestle, MLS Grid or Bridge); or
- **(ii)** run an **ATTOM evaluation** under a free trial, *after* the founder authorises it, to see whether its listing product includes remarks and permits consumer display.

Neither should block the release. Screenshot import works in every market from day one.

---

## 6. How the inputs feed the import and the future Property Evidence architecture

### 6.1 Proposed evidence envelope (design only; no schema change proposed now)
Every input becomes **findings** in the shape `import-enrichment-v1` §6 and `importDomain.js` already use:
```
finding = { field | criterion, value, evidence (quoted line or field name),
            source: 'share_url' | 'share_text' | 'screenshot_ocr' | 'safari_page' | 'pasted_text' | 'rentcast_property' | 'rentcast_listing' | 'buyer',
            capturedAt, confidence: 'stated' | 'candidate', bundleId }
```
- `homes.listing_import` already stores `sources`, `pastedFacts`, `descriptionFeatures`, `importedAt`. Screenshot findings fit that snapshot as a new source value. **OCR text itself should not be stored**, matching the current "discard raw pasted text" rule; only the findings and short evidence quotes are kept.
- The resolver (`resolveFindings`) keeps its current rules: conflict → no value; the buyer always wins; shared property facts vs personal suggestions as today.

### 6.2 Precedence, conflicts, freshness, attribution
| Topic | Rule |
|---|---|
| **Precedence** | Buyer > buyer's listing evidence (screenshot, Safari page, pasted text, *capturedAt today*) > county record (RentCast property) > RentCast listing (often stale) |
| **Conflicts** | Different values from sources at the same level → Unknown with both shown ("Listing says 2.5 baths; county record says 1"). The live capture already found such a conflict (1.5 vs 1) |
| **Freshness** | Every listing-derived value carries `capturedAt`. Price and status display "as of *date shared*". RentCast listings older than *N* days are shown as history, never as current (founder Q21). Re-sharing updates price and status |
| **Attribution** | Show the source on each fact ("From your screenshots, Dec 15", "County record"). Never brand a fact as the portal's, and use no portal logos |
| **Duplicates** | (1) exact `listingUrl` (exists); (2) `propertyAddressKey` from OCR or URL address (exists in the import flow) → "Add to existing home?"; (3) never merge on fuzzy similarity |

### 6.3 What the existing pipeline extracts from screenshot text [verified-test]
A synthetic three-screenshot transcript was run through the real functions, with no network. It was written for this test, modelled on a generic header, description and "facts & features" list, and copied from no portal.

| Step | Result |
|---|---|
| `parseListingText` | price, est. monthly payment, beds, baths, sqft, lot, garage spaces, year built. **Bug:** it took the stats line ("4 bd 2.5 ba 2,140 sqft") as the address, because OCR places the address on its own line |
| Listing-text suggestions | 7: Fireplace, Central Air, Home office, First-floor laundry, Finished basement, Patio/deck, Fenced yard |
| Home Fact suggestions | basement condition, laundry location, garage type, garage spaces |
| **Missed although stated** | `Stories: 2`, `Has HOA: No`, `Basement: … Walk-Out Access`, `Flooring: Hardwood`, Kitchen Island, Stainless, Eat-in, Double Vanity, Walk-in Closet, Cul-de-sac, property type (colonial) |
| Match for the all-criteria buyer | 7 of 72 from fields → **14 of 72** after confirming suggestions |

**Implication.** Two deterministic additions turn screenshots into the richest source FLH has:
- PI-0 Package 1 step 4 (16 text concepts plus the "No HOA" reader);
- a **"Label: Value" facts-list reader** (`Stories`, `Basement`, `Flooring`, `Laundry`, `Cooling`, `Has HOA`, `Garage spaces`, `Parking features`, `Lot features`), with an OCR-aware address finder.

Estimated reach on the same input: **~25 of 72 [estimate]**, most of it confirm-first.

---

## 7. Reducing paid RentCast calls

The live capture showed the **listing endpoint** was current for 1 of 5 advertised homes. The **property record** still added county-only facts (stories, garage flag, tax, zoning).

| Rule | Effect |
|---|---|
| Don't call `/v1/listings/*` when the buyer's share already supplied price, status and the basics | −1 request per import (−50%) |
| Call `/v1/properties` only when a field the record *can* supply is still missing (stories, year built, lot, garage, tax) and the address is confirmed | Often 0 requests for rich screenshot imports |
| Never call on low-confidence addresses (already a rule in `import-enrichment-v1` §7) | Avoids wasted 404s |
| Reuse the session cache (exists) and, later, a per-property server cache within RentCast's storage permissions (§1(vi) allows storing) | Repeat shares cost nothing |
| Ask founder Q20 (whether 404s are billed) to size the saving | — |

---

## 8. Approaches compared

Scale: ★ = poor, ★★★ = good, from FLH's point of view (low friction, high coverage and so on are good).

| Approach | Mobile friction | Data coverage | Reliability | Effort | Operating cost | Licensing | Verdict |
|---|---|---|---|---|---|---|---|
| A. URL share → URL-path address → RentCast (today) | ★★★ one share | ★ (live: 3/72 avg) | ★★ | done | $0.20/import beyond free tier | ★★★ | Keep as baseline and enrichment |
| B. Keep shared text (title/description) alongside the URL | ★★★ | ★ (portal apps likely send only a title) | ★★★ | Low | $0 | ★★★ | Do it: cheap, and harmless if sparse |
| **C. Multi-screenshot share + on-device OCR + rules** | ★★ (2–4 screenshots, one share, no return trip) | ★★★ (whatever the buyer captured) | ★★ → ★★★ with facts-list reader | Medium (App Group, plugin, OCR, review UI) | $0 | ★★ (needs counsel; discard images) | **Recommended release path** |
| D. Safari JS preprocessing | ★★★ (one share from Safari) | ★★★ in Safari, ✗ in apps | ★★ (page structure drift) | Medium | $0 | ★★ (counsel review) | Phase 2, after legal |
| E. AI on OCR text (on-device FM / server) | ★★★ | +10–20% over rules **[estimate]** | ★★ (needs eval) | Low–medium | $0 / ~$0.001 | ★★★ / ★★ | After eval |
| F. Licensed MLS via aggregator + broker partner | ★★★ (zero effort) | ★★★ in licensed markets | ★★★ | High (business + per-MLS) | $50–$500 setup + $6–$400/month per MLS | ★★★ under contract | Strategic track |
| G. ATTOM-type national listings | ★★★ | Unknown | Unknown | Medium | $95–$1,000+/month | Unknown | Trial only after authorisation |
| H. Server fetch / headless / in-app portal browser | ★★★ | ★★ | ★ (blocked) | High | Low | ★ (terms) | **Reject** |
| I. Manual paste (exists) | ★ (return trip) | ★★★ | ★★★ | done | $0 | ★★★ | Fallback |

---

## 9. Device verification (free, founder-run, before any build decision)

A **diagnostic build of the Share Extension** that records only metadata (UTType identifiers, attachment count, text length, whether a URL is present), with no content and no URLs:
1. Share a listing from the Zillow, Realtor.com, Redfin and Homes.com apps and from Safari on each site.
2. Share 3 screenshots from Photos (multi-select) and from the screenshot editor's stack.
3. Try selecting description text in each app and sharing it.
4. Record the results in `docs/ios-share-extension.md` step 5, which is already owed.

This settles every **[assumption]** in §3.1. It needs the Xcode signing setup the founder already owes for the extension.

---

## 10. Recommendations and sequencing

| Order | Package | Depends on | Notes |
|---|---|---|---|
| 0 | Device diagnostic (§9) | Founder's Mac and phone | Free; settles §3.1 |
| 0 | Counsel review: screenshot import (personal capture, text-only retention), Safari preprocessing, privacy notice | — | Blocks C and D shipping |
| 1 | **Share once: multi-input Share Extension** (URL + text + ≤10 images, App Group, native handoff plugin) | 0 | Release-critical |
| 1 | **On-device OCR** (Vision accurate + custom words; RecognizeDocuments on iOS 26) | 1 | — |
| 1 | **Text pipeline upgrades:** PI-0 Package 1 text concepts, "No HOA", facts-list reader, OCR-aware address finder, address-line bug fix | — | Pure JS, testable now |
| 1 | **Evidence bundle + review screen** ("We found 18 things. Confirm?") with source and date on each fact | 1 | Confirm-first |
| 1 | **RentCast as enrichment only** (§7) | — | Saves money immediately |
| 1 | PI-0 revised structured-data package (destinations, floorCount, `features.garage`, stale-listing prompt) | PR #211 | Unchanged from PI-0 §7.1 |
| 2 | Safari JS preprocessing | Counsel | Safari users get one-tap full capture |
| 2 | Foundation Models eval → optional on-device AI | Consented transcripts | $0 |
| 3 | Licensed MLS pilot in one launch market via broker partner + aggregator | Founder business decision | Strategic |

**Release experience target:** the buyer opens a listing in any portal app, swipes through it taking screenshots, taps Share → Feels Like Home once, and sees a matched home with "confirm what we found". Manual paste stays one tap away.

---

## 11. Founder questions

1. **Screenshot import:** may FLH read buyer-shared screenshots on the device, keeping only the extracted facts and short evidence quotes, never the images? (Counsel review requested.)
2. **Safari page capture:** pursue Safari JS preprocessing after counsel review?
3. **AI:** order of evaluation: on-device Foundation Models first (free, private), server LLM only if needed?
4. **Brokerage partnership:** is a broker-sponsored MLS route acceptable for FLH's model, and in which launch market?
5. **ATTOM trial:** authorise a free-trial evaluation, with no paid calls, to check remarks, freshness and display rights?
6. **Device diagnostic:** can you run the §9 diagnostic build when Xcode signing is set up?
7. **RentCast policy:** adopt "enrichment only, property record only, only for missing fields"?
8. **Freshness window:** after how many days is a shared price or status labelled possibly out of date?
9. **Minimum iOS:** keep iOS 15 (Vision text OCR works) and treat iOS 26 document structure as an enhancement?

---

## 12. Sources consulted (2026-12-15)

Primary or official:
- RentCast API License: https://www.rentcast.io/terms-api · Billing and pricing: https://developers.rentcast.io/reference/billing-and-pricing (read directly)
- Apple `NSExtensionJavaScriptPreprocessingFile`: https://developer.apple.com/documentation/bundleresources/information-property-list/nsextension/nsextensionattributes/nsextensionjavascriptpreprocessingfile
- Apple `RecognizeDocumentsRequest`: https://developer.apple.com/documentation/vision/recognizedocumentsrequest · WWDC25 "Read documents using the Vision framework": https://developer.apple.com/videos/play/wwdc2025/272/
- Apple Foundation Models: https://developer.apple.com/documentation/foundationmodels · Guided generation: https://developer.apple.com/documentation/foundationmodels/generating-swift-data-structures-with-guided-generation
- NAR IDX policy: https://www.nar.realtor/handbook-on-multiple-listing-policy/policies/policies-data/advertising-print-and-electronic-section-1-internet-data-exchange-idx-policy · VOW policy: https://www.nar.realtor/handbook-on-multiple-listing-policy/virtual-office-websites-policy-governing-use-of-mls-data-in-connection-with-internet-brokerage
- VHT v. Zillow (9th Cir. 2019): https://law.justia.com/cases/federal/appellate-courts/ca9/17-35587/17-35587-2019-03-15.html · (9th Cir. 2023): https://law.justia.com/cases/federal/appellate-courts/ca9/22-35147/22-35147-2023-06-07.html
- Redfin Terms of Use: https://www.redfin.com/about/terms-of-use (section heading only seen)
- Zillow Group MLS listings (Bridge): https://zillowgroup.com/developers/api/mls-broker-data/mls-listings

Secondary (wording and prices unconfirmed at source):
- Zillow terms summaries: https://conductatlas.com/platform/zillow/zillow-terms-of-use/prohibition-on-automated-data-collection-and-scraping/
- Redfin terms summaries: https://conductatlas.com/platform/redfin/redfin-terms-of-use/prohibition-on-automated-data-access-anti-scraping/
- Realtor.com anti-scraping (2012): https://inman.com/2012/04/20/realtorcom-details-anti-scraping-efforts
- MLS fee examples: https://go.canopymls.com/data/ · https://support.onekeymls.com/hc/en-us/articles/27251536794644-Data-Delivery-Resources · https://paar.org/data-licensing/ · https://recolorado.com/data/ · https://peregrine-it.com/blog/mls-idx-integration-cost
- Bridge pricing summary: https://apis.io/plans/bridge-interactive/bridge-interactive-plans-pricing/
- Aggregator pricing comparisons: https://www.ficstar.com/mls-data-providers · https://repliers.com/top-8-property-data-apis-with-real-time-mls-listings/ · https://help.repliers.com/en/article/guide-to-vendor-approvals-and-mls-access-1bu6n3a/
- ATTOM: https://www.attomdata.com/solutions/api/ · https://batchdata.io/blog/real-estate-apis-pricing-data
- Share extension memory limits: https://developer.apple.com/forums/thread/115259 · https://jira.atlassian.com/browse/TRELLO-12
- Zillow iMessage / messaging: https://www.constructiondive.com/news/zillow-adds-imessage-function-to-its-real-estate-app/432922/ · https://s25.q4cdn.com/975009107/files/doc_news/Zillow-launches-messaging-a-new-way-for-home-shoppers-to-collaborate-within-the-Zillow-app-2025.pdf
- Foundation Models context size (forum): https://developer.apple.com/forums/thread/833642
