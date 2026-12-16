# Design Foundation (delivery package 2)

This package is web only. It changes no database, feature flag, native project, logo or existing screen design.

## What it adds

| # | Deliverable | Where |
|---|---|---|
| F1 | Self-hosted **Bricolage Grotesque** (headings; variable, optical size, weight 500–700) and **Figtree** (body and interface; weight 400–700). Latin-subset WOFF2 files: 77,836 and 20,156 bytes. SIL OFL 1.1 licence files sit beside them. Loaded with `next/font/local`, `display: swap`, with no preload, so screens that don't use them download nothing new | `src/fonts/`, `src/app/fonts.js`, `src/app/layout.js` |
| F2 | One token source: `--flh-color-*`, `--flh-font-*`, `--flh-text-*`, `--flh-space-*`, `--flh-radius-sm/md`, `--flh-border-*`, `--flh-motion-*`, `--flh-target-min`. These namespaces are used nowhere else; a test enforces it, because `globals.css` already has unrelated `--flh-*` tokens | `src/styles/foundation.css` |
| F3 | The V9 `--nd-*` tokens and the matching Touring `--tx-*` tokens are now aliases of the shared tokens. V9 and Touring no longer inject Google Fonts links | `neighborhood-desk.css`, `touring.css`, `NeighborhoodDesk.jsx`, `BeforeYourVisit.jsx` |
| F4 | `.flh-foundation`: the opt-in root for new UI (base type and colour only) | `foundation.css` |
| F5 | Components: `Button` (primary / secondary / quiet, busy), `TextField`, `Chip`, `TierChip`, `ToggleChip`, `Notice` (live-region aware), `Sheet` (focus trap, Escape, returns focus), `ProgressSteps`, `EvidenceBadge`, `UnknownBadge`, `ListingSaysNote`, `ConfirmCard` (Yes / No / Not sure, nothing preselected, shows the buyer's tier) and `ConflictChoice` (nothing preselected, Keep disabled until a choice) | `src/components/foundation/` |
| F6 | Dev gallery: every component in every state. Answers 404 in production | `/dev/foundation` |
| F7 | Migration order for older screens | `docs/design-foundation-migration.md` |

## How to use it in new UI

```jsx
import { Button, ConfirmCard, EvidenceBadge } from '@/components/foundation/Foundation';

<div className="flh-foundation">
  <ConfirmCard question="Does it have a finished basement?" tier="must"
    evidence={<EvidenceBadge source="From your screenshots" date={capturedAt} />}
    onAnswer={(answer) => /* 'yes' | 'no' | 'unsure' */ null} />
</div>
```

Use `--flh-*` tokens only. Never use hex values or the legacy `--ink` / `--brick` tokens in new UI.

## Differences kept on purpose (decision D1a)

Touring uses four values that differ from V9: `--tx-ink #26352E` (the V9 ink is `#183F33`), `--tx-muted #516057`, `--tx-border #758276` and `--tx-line`. Each screen keeps its current look, so these four stay local in `touring.css` until you decide.

The Touring strips on the My Homes board name Figtree and Bricolage, but those fonts were never loaded on that page, so the strips render in the system font. That is unchanged here, and the board's own migration PR decides it.

`ConflictChoice` in `FinalReviewScreen` (V9) is unchanged. The foundation version is a separate, generic component, and V9 can adopt it when it migrates.

## Evidence

| Check | Result |
|---|---|
| DF-1: no Google request for Bricolage or Figtree on V9, Touring or the gallery | **Met** (`scripts/visual/foundation-parity.mjs`, `foundation-gallery.mjs`). The legacy `globals.css` `@import` (Fraunces, Source Serif 4, Plus Jakarta Sans, Cormorant Garamond, DM Sans) still requests Google Fonts on every page. Removing it changes older screens, so it is left to the migration PRs |
| DF-2: V9 and Touring look the same | **Met.** Six screens (V9 welcome, essentials, kitchen, review; Touring board and visit) at 390 and 1280 px are pixel-identical before and after. The only differing pixels (at most 58) are the Next.js dev-mode badge in the bottom-left corner. Every `--nd-*` and `--tx-*` value is pinned by a test |
| DF-3: contrast | **Met.** 22 text pairs ≥ 4.5:1 and 6 boundary pairs ≥ 3:1, checked in a test |
| DF-4: keyboard, focus, 44 px targets, names, reduced motion | **Met** in the gallery browser check (16 checks). No axe-core run: it is not a project dependency, and adding one needs approval |
| DF-5: nothing preselected | **Met** (unit test and browser check) |
| DF-6: licences, file sizes, offline build | **Met.** The licences are committed. The build needs no font download |
| DF-7: existing suite | 1705 pass, 0 fail. Two existing tests were updated for the alias form: the V9 scoping test and the layout `<html>` regex |
