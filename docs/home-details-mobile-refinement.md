# UX: Home Details — mobile-first refinement (native iPhone)

Less interface. More home. This builds on PR #205 (Simplify Home Details & Home Facts). It follows the scope
boundary that Native My Homes (#206) set.

## Integration

PR #205 was `dirty` (not mergeable). It conflicted with main after #206 in two places, and both conflicts were additive:

- `src/app/globals.css`: #205's Home Details block and #206's Native My Homes block were appended at the
  same place. Both are kept.
- `scripts/qa/saved-experience-support.mjs`: both branches added this file. Main's version is a superset
  (`scale`/`height` options, a project-derived auth cookie, optional local fonts), so main's version is used.
  #205's QA runner still works with it.

Main was merged into the branch with no force-push, no rebase and no reset. That merge alone (`ba3dc7f`) was verified
with the full PostgreSQL-backed suite (**1,678 passed, 0 failed, 2 skipped**) and pushed as a fast-forward
before the design work started.

## Scope boundary

The compact Home Details renders only when `useNativePhone()` is true. That needs both of these:

- the Capacitor bridge, or the first-paint `<html data-flh-native>` flag
- a width of 700px or less

These are the same checks Native My Homes uses. The user agent is never read. The website, mobile Safari,
desktop and the native iPad layout keep #205's layout. Browser QA confirms this with pixel comparisons against
the baseline at 375, 390 (mobile Safari), 1440 (desktop) and 1024 (native, iPad width).

Turning the compact layout on for mobile Safari later is one line: the hook's condition. That is a
separate founder decision.

The Realtor read-only Home Detail (`HomeDetail.jsx`) does not use the overlay and is unchanged.

## Audit of the existing phone experience (#205 at 390px)

- **Header:** a text "Close" button competed with the native back gesture. "Saved" sat next to it all the
  time.
- **Photo:** five photo controls (Change, URL, Position, Remove) sat directly under the photo. They pushed the
  address below the first screen.
- **Price, address and specs:** these were tap-to-edit inputs, with "3 beds · 2 baths" spaced like a form.
- **Your Match:** "Unknown never counts as No" appeared on the summary, again in the Home Facts legend, and
  again in the Match Breakdown lead.
- **Home Facts:** every field was expanded as an input inside a bordered group with an uppercase header. There
  was a two-line explanation and a legend paragraph before any facts.
- **Pros & Cons:** these were empty textareas with placeholder copy, at the very bottom.
- **Match Breakdown:** it was in the same scroll, so the overview ran to roughly 6 screens.
- **Actions:** "Tour feedback & notes" was a footer button at the end. "View listing" and the edit pencil were
  inline.
- **Overflow:** at 320px the sparse home overflowed horizontally (a baseline finding, recorded in
  `results.json`). The new layout has none.

## Design

1. **Header:** one compact row. It has a Back arrow (to My Homes, or to Home Details from a sub-view), the view
   title, and a ⋯ menu. Save status appears as a quiet subtitle only after a change ("Saving…" / "Saved").
   A failed save shows one alert bar with Retry.
2. **Photo:** full width, the visual focus. A missing photo becomes a slim band with "No photo yet" and
   **Add photo**. A photo that fails to load says so.
3. **Identity:** address (serif), locality, price and `3 bd · 2 ba · 1,780 sqft`. A missing price reads
   "Price not added", the same wording as My Homes cards. Values come only from the saved home. Nothing is
   inferred.
4. **Your Match:** one card with the buyer's own `computeMatch` %, then "Based on N known priorities ·
   M unanswered" (from `matchProgress`). A Must-Have line appears only when one is unconfirmed or missed. There
   is one action: **Explore your Match**. With no %, it says "No % yet". With no priorities, the action links
   to the priorities walkthrough (or My Search when the flag is off).
5. **Home Facts:** two-column cards (one column at large text). Cards appear in this order: Garage, Basement,
   Laundry, Schools, then cost (Est. payment, HOA, Taxes), then the property (Year built, Lot, Secondary
   bedrooms). Rental facts come first for rentals.
   - Only facts with values become cards.
   - A fact tied to one of this buyer's open priorities shows as a warm **Unknown** card, never No.
   - The other empty facts are named once ("Not added yet: …"), and that line opens the editor.
   - **Edit** and each editable card open a **Home Facts sheet**. The sheet holds the same controls #205 uses:
     property basics, listing link, Basic Details, Schools, Garage, Basement and Laundry. It uses the same ids,
     parsers and shared writer, and focuses the tapped field.
   - "From the listing · N details" and the dated listing/county context stay as one line each.
6. **My Thoughts:** Pros, Cons and any existing Notes are shown as short lists (3 each, then "+N more").
   - When empty, it shows one warm invitation: "What you love, what gives you pause, and anything worth
     remembering." It is not a questionnaire.
   - Editing opens a sheet with the existing note fields.
   - In a shared search it says "Pros, cons and notes are shared with this search."
   - **Tour feedback** is a row here and in the menu.
7. **Match Breakdown:** its own view, with title "Match Breakdown" and Back to Home Details.
   - It contains everything #205 had: lead, Fill in next, co-buyer %, Type/Layout/Condition editors and the
     criteria.
   - `?section=match` deep links land on it, and the URL stays in step so a reload returns there.
   - A fact link inside it (e.g. "Price") returns to Home Details with that editor focused in the sheet.
   - Match Reveal's "see breakdown" opens it.

**⋯ menu (existing actions only):** Match Breakdown, Edit Home Facts, Tour feedback, Add/Change photo (Upload,
Photo URL, Position, Remove — the existing control), More details (apartments/rentals, as before) and View
original listing. No Share action was added, because none exists today.

**Visual language:** cream paper, a white raised card, terracotta for the score and for priority-unknown, and
Fraunces for headings with DM Sans for the UI. Rows and controls are at least 44px. Sizes are in rem, so
larger text scales. Sheets reuse the shared `Sheet`. The only motion is the existing sheet slide and a spinner,
and both are removed under Reduce Motion. Safe areas come from the existing overlay rules and the sheet's
bottom inset.

## Preserved functionality

- [x] Every Home Facts value and its shared-field write. The editors are the same components with the same
      writers, rendered in a sheet.
- [x] School District and Notes. Legacy elementary/middle/high names stay stored, unedited and unread.
- [x] Garage type and spaces (`garagePatch`). Basement description over style/condition, including the earlier
      note offer. Laundry location. Monthly HOA (`0` = $0/mo) with the HOA-conflict note. Estimated payment.
- [x] Imported but hidden fields (cooling, heating, tax, year, HOA status, type/layout/condition, listing
      import) are unchanged by every edit. Browser QA asserts this.
- [x] Type/Layout/Condition editing in the Match Breakdown. Personal Yes/No answers stay per buyer. Browser QA
      checks that the owner's Fireplace answer leaves the co-buyer's state untouched.
- [x] Unknown is never No. Known/unanswered counts and Must-Have semantics come from `computeMatch`,
      `matchProgress` and `mustHaveStatus`, unchanged. There is no household score.
- [x] Shared notes conflict handling (Keep mine / Use theirs), autosave, close-settles-first and Retry.
- [x] Photo upload / URL / positioning / removal, the listing link, offered listing facts and listing/county
      context.
- [x] Tour Feedback view, Archive/Restore/Want to Tour/post-tour flows (inside Tour Feedback, unchanged).
- [x] Apartments and rentals: "More details" still opens the full editor.
- [x] Realtor: the read-only Home Detail is unchanged.
- [x] No schema, mapping, RLS, migration, import, scoring, signing, paywall, onboarding or Floor Plans changes.

### Editing limitations (documented, no new editors invented)

- Year built, property taxes and, for rentals, Available on / Pets / Utilities / In-unit laundry are read-only
  cards. They had no Home Facts editor before. Rentals still edit theirs through More details.
- Heating, cooling and HOA status remain stored and imported, with no control here. This is #205's decision.

## Verification

- **Production build:** `npm run build` passed (Next 15.5.29).
- **Full suite:** `npm test` with real local PostgreSQL 16 gave **1,684 passed, 0 failed, 2 skipped** (the
  optional live RentCast fixtures). This includes the new `test/home-details-mobile.test.js`, which covers the
  scope boundary, the shared editors, the deep link and the CSS scoping. One existing Match Reveal assertion was
  widened: it still requires the reveal in `nestedOpen`, which now also includes the new sheets and menu.
- **Browser QA:** `scripts/qa/home-details-mobile.mjs`, with **67 passed, 0 failed**. It runs a real Chromium
  inside the real Capacitor bridge script, against the production builds of this branch and the baseline. Data
  goes through the local Supabase stand-in on real Postgres, with RLS, grants and triggers. It covers:
  - populated and sparse homes (missing photo, missing price, no % yet) at 320/375/390/430
  - profile order, no inline inputs, 44px targets and no horizontal overflow
  - editing and persisting each field through the sheets, with reloads:
    - text fields: price, beds, baths, sqft, lot, estimated payment, HOA, district, school notes, basement
    - selects: garage type, garage spaces, laundry
    - listing link, Pros and Cons
  - hidden-field preservation
  - the menu contents, and the photo sheet
  - Explore → Match view, Back, and the `?section=match` deep link
  - a breakdown fact link opening the sheet focused on its field
  - Condition editing in the breakdown
  - per-buyer answers
  - the co-buyer view and edit
  - the Realtor view staying read-only
  - My Homes → search → open → Back (search kept)
  - keyboard Tab order and Escape
  - 320px at 150% text
  - pixel comparisons for mobile Safari, desktop and native iPad width
- **Screenshots:** [index](home-details-mobile-screenshots/README.md).

QA data is disposable local data. The photo is the existing FLH "Warm Cottage" asset. No Production
service was contacted.

## Physical iPhone / TestFlight (not done here — founder checks)

The browser run uses the real bridge script, not a device. On a TestFlight build, check:

- [ ] Back arrow vs. the swipe-back gesture, and the safe areas (notch and home indicator) on Home Details and
      each sheet.
- [ ] Keyboard in the Home Facts sheet: the focused field stays visible, Done/Return commits, and numeric
      keypads appear for price, payment and HOA.
- [ ] Dynamic Type at the largest accessibility sizes. VoiceOver reading order (header, photo, address, Match,
      facts, thoughts).
- [ ] Reduce Motion. Tapping a card while a save is in flight.
- [ ] Opening from My Homes after search/filter, and returning. Also an iPad and iPhone landscape (wider than
      700px gets the #205 layout).

## Known open issue

Issue #208 (the save/refresh navigation race) is **not** addressed by this change and remains open. Back still
uses the existing `close()`, which settles saves and then refreshes.
