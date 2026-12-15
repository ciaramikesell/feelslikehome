# Design Foundation: implementation package (for approval)

**Status:** direction approved by the founder on 2026-12-15. This package is prepared for separate implementation approval. It is **web-only** and does not depend on native signing, device testing or the phone test.

**Confirmed direction:**
- Bricolage Grotesque for headings; Figtree for body and interface type.
- Self-hosted fonts.
- The V9 palette: forest, cream, powder blue, honey, tomato.
- One shared token system replacing the duplicated V9 (`--nd-*`) and Touring (`--tx-*`) definitions.
- Reusable accessible components for the import experience.
- Existing functionality preserved; older screens migrated incrementally.

## 1. Current state [read in code]

| Item | Where | Note |
|---|---|---|
| V9 tokens `--nd-*` | `src/components/neighborhood-desk/neighborhood-desk.css` (scoped to `.nd`) | Cream `#FAF5EA`, forest `#183F33`, powder `#D7E7F3`, honey `#F0C681`, tomato `#AD392C`, inks, lines, surfaces, sage/oat chips, error |
| Touring tokens `--tx-*` | `src/components/touring/touring.css` | Same core values, partly different names (`--tx-muted`, `--tx-border`) |
| Font loading | `NeighborhoodDesk.jsx`, `BeforeYourVisit.jsx` inject `fonts.googleapis.com` links at runtime | Not self-hosted |
| App-wide styles | `src/app/globals.css` | `@import` of Fraunces, Source Serif 4, Plus Jakarta Sans, Cormorant Garamond and DM Sans from Google; brick palette `--ink`, `--paper`, `--brick`… |
| Tests | `test/home-discovery-v9-shell.test.js` enforces `.nd` scoping | Must keep passing |

## 2. Scope

| # | Deliverable | Detail |
|---|---|---|
| F1 | **Self-hosted fonts** | `next/font/local` with **committed WOFF2 files**: Bricolage Grotesque variable (opsz 12–96, wght 500–700) and Figtree variable (400–700), Latin subset, `display: swap`, plus their **SIL OFL 1.1 licence files** in `src/fonts/`. Builds stay deterministic and offline; no font request leaves FLH's domain. Exposed as `--flh-font-display` / `--flh-font-body` on `<html>` from `src/app/layout.js` |
| F2 | **One token source** | `src/styles/foundation.css`, imported once from the root layout, with `:root` tokens prefixed `--flh-*`: colour (core palette, inks, lines, surfaces, tier chips must/important/nice, status positive/negative/unknown/warning, focus), type scale (display clamp, title, body 15–16 px, small, field floor via the existing `--flh-field-font-floor`), space (4-px scale), radius 4/6 px, borders, motion (respects reduced motion) |
| F3 | **De-duplication** | `--nd-*` and `--tx-*` become aliases (`--nd-forest: var(--flh-forest)`). Visual output is unchanged, pinned by snapshots. `NdRoot` and `BeforeYourVisit` stop injecting Google Fonts links |
| F4 | **Opt-in scope for new UI** | `.flh-foundation` root class applies base type and colour. Existing screens keep `globals.css` until migrated; the legacy `--ink`/`--brick` tokens are untouched in this package |
| F5 | **Components** (`src/components/foundation/`) | `Button` (primary/secondary/quiet; 44 px targets; busy state), `TextField`, `Chip`/`ToggleChip`, `Notice` (info/warn/error, live-region aware), `Sheet` (focus trap, Escape, returns focus), `ProgressSteps`, `EvidenceBadge` (source · date, e.g. "From your screenshots · Dec 15"), `ConfirmCard` (Yes / No / Not sure, nothing preselected; shows the buyer's tier), `ConflictChoice` (moved from V9 `FinalReviewScreen`, nothing preselected), `ListingSaysNote` (subjective claims, never Match), `UnknownBadge` |
| F6 | **Dev gallery** | `src/app/dev/foundation/page.js`, 404 in production builds like `src/app/dev/discovery`. Every component in every state at 320 / 390 / 768 / 1280 |
| F7 | **Migration plan** | A short doc listing older screens in suggested order (Add Home → Home Facts → My Homes cards → Match → rest). Each migration is its own PR, none in this package |

**Out of scope:** restyling existing screens, logo or wordmark changes, native extension styling (system UI with brand accent only), and photography.

## 3. Tests and acceptance

| ID | Criterion |
|---|---|
| DF-1 | No request to `fonts.googleapis.com` or `fonts.gstatic.com` from foundation, V9 or Touring screens (Playwright network log on the dev gallery and V9 dev preview) |
| DF-2 | `--nd-*` and `--tx-*` resolve to the same computed values as before. V9 and Touring screenshots are pixel-equal or within an anti-aliasing tolerance, at 390 and 1280 |
| DF-3 | Contrast: every documented text/background pair ≥ 4.5:1 (body) or ≥ 3:1 (large text, UI boundaries), by a token contrast test |
| DF-4 | Components: keyboard operable, visible focus, 44 px targets, screen-reader names and states (axe check in the gallery), reduced-motion respected |
| DF-5 | `ConfirmCard` and `ConflictChoice` never render a preselected answer (unit test) |
| DF-6 | Font licence files present; WOFF2 sizes recorded; the build works offline |
| DF-7 | Existing test suite unchanged in pass/fail (the 9 known native/database failures remain unrelated); `home-discovery-v9-shell` scoping test still passes |

## 4. Effort, cost, dependencies
- **Effort:** 3–4 engineering days **[estimate]**.
- **Cost:** $0. Both fonts are free under the SIL Open Font License.
- **Dependencies:** none. It can start as soon as it is approved, in parallel with everything else. The import UI (U1) depends on it.
- **Risk:** small visual drift where V9 and Touring used slightly different values (`--tx-ink #26352E` vs the V9 ink). The package records each difference and keeps each screen's current look unless you choose otherwise (decision D1a).
