# The Neighborhood Desk — Home Discovery V9 design system

The approved visual direction for Home Discovery V9: an independent interiors magazine meets a neighborhood bookstore. These are the implementation notes for the reusable components; the attached Figma is the visual source of truth.

**Status:** Work package A (design system, Discovery shell, Welcome and Step 1). Released behind `FLH_HOME_DISCOVERY_V9`, which stays **off** in Production.

## 1. Where it lives

| Path | What |
|---|---|
| `src/components/neighborhood-desk/neighborhood-desk.css` | Tokens and every style. All selectors start at `.nd` / `.nd-*`; tokens are custom properties on `.nd`, never `:root`. `test/home-discovery-v9-shell.test.js` enforces this. |
| `src/components/neighborhood-desk/NeighborhoodDesk.jsx` | The components (below). No product rules: values in, choices out. |
| `src/components/discovery/` | The Discovery screens and the draft hook. |
| `src/lib/homeDiscoveryFlow.js` | Pure navigation and Step 1 presentation rules (step URLs, progress, Welcome routing, number parsing, Firm/Flexible display). |
| `src/app/discovery/page.js` | The route. A 404 while the flag is off, before anything else runs. |
| `src/app/dev/discovery/page.js` | Development-only preview with fixtures and an in-memory draft (404 in production builds). |

`globals.css` is not changed. The two typefaces are requested only by `<NdRoot>`, so no existing screen loads them.

## 2. Tokens

| Token | Value | Use |
|---|---|---|
| `--nd-cream` | `#FAF5EA` | Canvas |
| `--nd-forest` | `#183F33` | Ink, primary action, current progress |
| `--nd-powder` | `#D7E7F3` | Selection, Fresh Picks |
| `--nd-honey` | `#F0C681` | Accent; `--nd-honey-soft` `#F7E7C8` for Nice to Have |
| `--nd-tomato` | `#AD392C` | The wordmark's period only |
| `--nd-ink-soft` / `--nd-ink-muted` | `#4F5E56` / `#5C6861` | Leads, helper text (at least 4.5:1 on cream, powder, surfaces and fields) |
| `--nd-paper` | `#FFFDF8` | Field and choice faces |
| `--nd-surface` / `--nd-surface-strong` | `#F1ECE0` / `#E8E2D3` | Quiet buttons, notes, skeletons |
| `--nd-line` / `--nd-line-strong` | `#DDD6C6` / `#B9B2A2` | Rules / control borders |
| `--nd-sage` / `--nd-oat` | `#DEE7DE` / `#ECE8DE` | Must Have / Important chips |
| `--nd-error` | `#A3352A` | Field errors |

Type: **Bricolage Grotesque** (700/600) for the wordmark, titles and section headings; **Figtree** for everything else. Titles scale with the viewport (`clamp(26px, 6.4vw, 40px)`; the Welcome headline up to 60px). Field text never drops below 16px on phones (iOS focus zoom), via the app's existing `--flh-field-font-floor`.

Shape: 4px corners (6px for grouped surfaces), 1px borders, no shadows, no gradients, no decorative icons. The Welcome photograph uses the arched top on desktop only.

Breakpoints: phone < 600px, tablet 600–959px, desktop ≥ 960px. Fields are two columns on phones and three from 720px.

## 3. Components

| Component | Notes |
|---|---|
| `NdRoot` | Scoped root: tokens, canvas, fonts. |
| `Wordmark`, `Masthead` | "Feels Like Home." with the tomato period; context label on the right; safe-area top inset. |
| `DiscoveryProgress` | Step label, "Step N of 3", three segments (done / current / upcoming). An ordered list with `aria-current="step"`. |
| `QuestionShell` | Progress, focusable `h1` (`h2` for the basics, beneath the introduction's `h1`) (focus moves here on every screen change), lead, content, footer. |
| `NdButton` (`primary`, `secondary`, `quiet`), `TextButton` | 44px minimum; busy state with a spinner (static under reduced motion). |
| `ChoiceGroup` | Single choice as native radios styled as buttons: arrow keys, Tab and screen readers work as for any radio group. Nothing selected until chosen; ✓ on the selected face. Error and hint wiring. |
| `NumericField` | Label, unit (or a unit select) inside the field, inline error or hint. |
| `HomeCollection` | Preferences grouped by Must Have, Important and Nice to Have, in Step 3's final review and the Home Profile. Chips are buttons that open an in-place menu (Move to … / Remove / Cancel; Escape returns focus); drag and drop on desktop; removal with Undo; polite announcements; levels fold on phones. |
| `SelectCard` | A selectable photograph with its label; a native checkbox. |
| `SegmentedControl` | One choice, or several, across the full width of its panel: equal segments, one height, thin dividers, powder blue when chosen. Native radios or checkboxes. Long labels wrap to two columns on phones. |
| `FeatureGallery`, `.nd-cards[data-layout="gallery"]` | Step 2: 4:3 cards, six to a row on desktop (two three-card groups share a row), three on tablets, two on phones. |
| `Places` | The buyer's private places: four shortcuts, one small form at a time. Used by Step 1 and the Home Profile. |
| `PriorityPass` (`.nd-pick`) | Step 3's two passes over one list: checkbox tiles with a thumbnail where there is one. |
| `ToggleChip` | A compact, wrapping chip (a checkbox): visible pill 32px, target 44px; the approved short wording below 600px, and the full wording kept as its accessible name. |
| `AddInline` | "+ Add something that's missing": a text button that opens one field with Add and Cancel; Escape closes it and returns focus; errors keep it open. |
| `ConflictChoice`, `ConfirmedScreen` (in `FinalReviewScreen.jsx`) | The approved "Choose which change to keep" card (nothing preselected), and the post-confirmation screen. |
| `StepShell` | The onboarding shell. From 960px: a rail that stays in place, with the FLH logo and the three named steps (current, completed, upcoming; a step already reached is a button). Below that: the masthead and compact progress. |
| `Disclosure` | A section of Step 1 that opens where it is and says what it holds while closed. |
| `NavFooter`, `SaveStatus` | Back · Skip (Step 3's two questions only) · Continue; a live count, staying in reach under long lists; a polite live save status with Try again. |
| `.nd-save-blocked` (in `HomeDiscovery`) | The alert shown when a step change was held because the draft could not be saved: the buyer stays on the step, with Try again (save, then continue in the chosen direction). |
| `Notice`, `LoadingFields` | Error / info / warm notices; skeleton while the draft opens. |

## 4. Photography

Every photograph is inspiration, never evidence: no image implies that a home has a feature, or that accessibility or functionality is verified.

| Use | Asset | Status |
|---|---|---|
| Welcome | `public/images/Warm Cottage.png` (existing FLH welcome photograph, also on the public landing and native welcome) | **Temporary, approved by the founder as the temporary Welcome image** (PR #215 review). The approved design shows a brick house in an arch; that photograph has not been delivered as a file, and this PR does not wait for it. No screenshot-extracted or unlicensed photograph is used. Served through `next/image`, so phones download a small rendition of the 3 MB PNG. |
| Home Profile hero | `public/images/Warm Cottage.png` (the same existing licensed photograph) | **Temporary (Work package C).** The Figma hero (a living room) has not been delivered as a file; nothing was extracted. Captioned “For inspiration, not a listing”. A delivered licensed photograph, or one per theme, is a prelaunch requirement. |
| Neighborhood settings (6) | Line icons on oat tiles | **Temporary fallback, approved (PR #216 review); licensed photography is a prelaunch requirement.** Not delivered as files; the Figma photographs are screenshot exports. A delivered photo replaces an icon without code changes beyond the catalog entry. |
| 24 standard features | Founder photographs in `public/images/onboarding` (`ONBOARDING_PHOTOS`) | **One photograph needed:** `nearby-parks-and-trails.jpg`; an earlier founder photograph stands in. See `three-step-onboarding.md` §3. |

**Prelaunch requirement (founder decision, PR #216 review):** licensed photography replaces every icon placeholder before V9 is activated. Superseded for cards: only the 24 standard features are shown as pictures. Presets listed then: Windows overlooking the yard, Playroom, Mudroom (gated), Walk-in closet, Full basement, Single-floor living, ADA accessibility, A spacious open lawn, A waterfront setting, Original architectural details, Hardwood floors, Exposed brick or beams.

## 5. Checking it

```bash
npx next dev -p 3000
node scripts/visual/discovery-screens.mjs http://localhost:3000 docs/home-discovery-v9/screenshots
node scripts/visual/discovery-e2e.mjs http://localhost:3000
node scripts/visual/discovery-journey-e2e.mjs http://localhost:3000
```

The screenshot script captures 320, 375, 390, 430, 768 and 1280px and fails on horizontal overflow or any target under 44px. Set `PLAYWRIGHT_CHROMIUM` to a local Chromium when the pinned Playwright's own build is not installed.
