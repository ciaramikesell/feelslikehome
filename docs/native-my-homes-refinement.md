# UX: Simplify Native My Homes (final design)

Less interface, more homes. This is the iPhone-shell My Homes only. The public website, mobile Safari,
desktop and the native iPad layout are unchanged.

## Scope boundary

Every new rule needs three things together: `<html data-flh-native>`, the `/homes` route
(`.hh-homes-route`) and a width of 700px or less. The native flag is set before first paint by the
Capacitor bridge check in `platform.js`. It never uses the viewport or the user agent. New native
elements default to `display:none`, so ordinary browsers keep them out of the layout, the keyboard
order and the accessibility tree. The Add a Home copy and the Filter & sort sheet use the same
`isNativeApp()` check. The sheet also needs the phone width. Nothing changes routing, data, Match,
schema, RLS, signing, bundle IDs, the paywall, Realtor permissions, onboarding or Floor Plans code.

## What the native screen is now

- **Header (one row):** the FLH wordmark, a Help icon (How it works) and a search-context icon. The
  icon shows one person when searching alone and two people when searching together. Its accessible
  name is "Searching alone/together. Search and account options". It opens **Your search**, which
  holds:
  - the context and which search this is
  - **Switch search**, using the same `setActiveSearch` path as the web switcher (now shared through
    `SearchSwitchOptions`)
  - invite someone (owner, solo) or People in this search (together)
  - Archived homes
  - Realtor Home and My Clients, where they apply
  - Account & Settings
  - Sign out

  The My Search, Account, collaboration pill, invite line and top tabs are hidden. Bottom navigation
  is untouched.
- **Title:** "My Homes" and "N saved homes", the real active count for the active search.
- **Actions:** Search (square icon), Filter & sort (square icon, with a count badge while filters are
  on) and **+ Add Home**, which fills the remaining width. All are at least 44px, with 10px between
  them.
- **Search:** tap to reveal a focused field, with Clear, Cancel and Enter (which dismisses the
  keyboard). Cancel or Escape clears the query, closes the field and returns focus to Search. It uses
  the existing query pipeline.
- **Filter & sort sheet:** Sort comes first, with all six existing keys. Then the quick filters
  (90%+, No Must-Haves Missing, Want to Tour), which were previously chips. Then every existing home
  filter, and Clear and Show at the bottom. Sort and quick filters apply together with the filters.
  Sorting only reorders the list. An "N filters on · X of Y · Clear" line appears only while
  something is on.
- **Cards:** the photo, then address, personal Match pill, locality · price, and beds · baths · sqft.
  A ⋯ button (44px) opens the card's actions: Want to Tour / Remove, Edit my thoughts, Original
  listing, Floor plans (when that flag is on), Edit and Archive. All of them call the existing
  handlers. A missing photo gets a slimmer placeholder. A missing price reads "Price not added". With
  no Match, no number is shown. Tapping the card opens Home Details as before.
- **Empty, first time:** "0 saved homes", then "Start with a home you found." and "Paste a listing
  link to begin." with exactly one **+ Add a Home**, a "How Match works" link (a short sheet), and
  "Archived (N)" when archived homes exist. The search and filter row and the "How Match Scores Work"
  band are not shown.
- **No results:** "No matching homes", with Clear search and/or Clear filters (and Show possible
  when applicable). This is distinct from the first-time empty state.
- **Archived:** a quiet link below the list when archived homes exist, and always available in
  Your search.
- **Add a Home (native copy):** "Add a Home", "Bring in a home you found.", Listing URL with "Paste
  a listing link or address.", and **Find home**. Source-accuracy detail sits behind "About sources".
  The Share callout reads "Share from a listing app: Tap Share → Feels Like Home. Not listed? Copy
  the link and paste it above." The fallback reads "No link? Paste listing details". All input
  modes, validation, import, errors and safeguards are unchanged. Closing returns focus to the Add
  button.
- **Feedback and motion:** a subtle press scale on the controls (none with Reduce Motion), a short
  fade when the search field appears (none with Reduce Motion), and the existing Haptics selection
  tick on Want to Tour and on applying Filter & sort. No new plugin was added; an older install
  without Haptics stays silent. Type uses rem, so larger text scales.

## Feedback, price sort, and the dropped-tap report

- **Feedback (native iPhone only):** the floating Feedback tab is hidden under the native flag at
  phone width. Account & Settings → Help → **Send feedback** opens the same `BetaFeedback` drawer
  through a window event (`openBetaFeedback`), so the same insert goes into `beta_feedback`. Focus
  returns to the button. The page's bottom clearance reserved for the tab is dropped there too. The
  website, mobile Safari and native iPad keep the tab, and the Account row does not appear there.
- **Price sort:** homes with no usable price (blank, no digits, or 0, the same rule as the card's
  "Price not added") now come after every priced home in **both** price directions, in their
  existing order. No price is treated as $0 or any other value. The fix is in `sortContenders`, so
  the website's price sort gets the same correction. Covered by
  `test/price-sort-missing-last.test.js`.
- **Dropped card tap after a save:** reproduced on `main`'s website card as well, so it predates
  this PR. A save ends in `router.refresh()`. A card tap while that refresh is in flight navigates
  from the prefetch cache, and the refresh landing afterwards leaves the buyer on My Homes. A
  `useTransition` deferral prototype was not reliable. Tracked separately in
  ciaramikesell/feelslikehome#208, with measurements, a trace and fix directions. Not changed here.
  (Fixed later for #208: card saves no longer refresh; see `docs/home-nav-refresh-race.md`.)
- **QA stand-in:** a bare `.insert()` without `return=representation` now writes without
  `RETURNING`, matching PostgREST, so an insert-only grant (`beta_feedback`) works locally as it
  does in production.

## Verification

- `next build`: passed.
- `npm test` with local PostgreSQL 16: 1,677 passed, 0 failed, 2 skipped (the optional live
  RentCast fixtures).
- `scripts/qa/native-homes-refinement.mjs`: **40/40** against the production build, in the real
  Capacitor bridge script and on real Postgres. It covers 320, 375, 390 and 430px:
  - header and controls: the count, exactly three controls, 44px targets, 8–12px spacing, no
    duplicate navigation, no overflow
  - Search: focus, Clear, Enter, no results, and Cancel restoring focus
  - Filter & sort: Sort first, focus trap, Escape restoring focus, sort order, zero-result filter,
    indicator, clear, quick filters
  - Add: Find visible without scrolling, and focus restored on close
  - both search-context states, invite, switching search
  - card actions writing Want to Tour to the database and back
  - Home Details and Close, then archive and restore
  - every home archived, keeping the Archived link
  - text at 150%, keyboard order, accessible names
  - Account, Archived and all five bottom destinations
- Website before (main) and after at 390 and 1440px: **0 differing UI pixels**.
- Screenshots: [gallery](native-homes-refinement-screenshots/README.md).

The QA run also covers:
- Feedback submitted from Account & Settings and written to `beta_feedback`
- the floating tab still showing on native iPad (820px) and on the website (390 and 1440px)
- unpriced homes sorting last in both price directions

## Founder / TestFlight QA

- [ ] The header icons, Your search sheet, switching search and inviting, on device.
- [ ] Search with the real keyboard: Search key, Clear, Cancel.
- [ ] Filter & sort: each sort, quick filters, Clear.
- [ ] Add a Home from a pasted URL and from the Share Extension.
- [ ] Larger accessibility text, safe areas, and Reduce Motion.
- [ ] Safari and desktop still show the original website.

Physical WKWebView keyboard, safe-area insets, haptics and the Share Extension handoff need
TestFlight/Xcode. Linux Chromium bridge emulation does not establish those results.
