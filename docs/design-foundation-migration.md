# Design Foundation: migration order for older screens (F7)

Each migration is its own PR, reviewed with before/after screenshots at 390 and 1280 px. Every one:
- wraps the screen in `.flh-foundation`;
- replaces legacy tokens (`--ink`, `--paper`, `--accent`…, now aliases of the `--flh-*` tokens) and hard-coded colours with `--flh-*`;
- swaps local buttons, fields, chips and notices for `src/components/foundation`;
- keeps the logo and wordmark as they are.

Functionality must not change.

| Order | Screen | Why this order | Notes |
|---|---|---|---|
| 1 | **Add Home / Share Once import** (`HomeModal`, the new import review) | The first screen built on the foundation (package 7, U1). It needs `ConfirmCard`, `ConflictChoice`, `EvidenceBadge`, `ListingSaysNote` | Coordinate with PR #211, which changes `HomeModal` |
| 2 | **Home Facts** | Shares fields and evidence display with the import review | |
| 3 | **My Homes cards and board** | The most-seen screen. It also settles how the Touring strips render there (they name Figtree today without loading it) | Decide D1a first |
| 4 | **Match** (summary, criteria detail) | Tier chips and the Unknown state | Unknown must stay visibly distinct from a miss |
| 5 | **Touring** | Remove the four local `--tx-*` differences once D1a is decided | Small |
| 6 | Onboarding, Profile, Account, Settings | Lower traffic | |
| 7 | Remove the remaining Google Fonts `@import` and the app token aliases from `globals.css` | Only once the founder has chosen one wordmark face and one address face (see `visual-identity-alignment`); nothing else uses those fonts now | Completes DF-1 for every page |
