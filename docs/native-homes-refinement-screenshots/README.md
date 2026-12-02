# Native My Homes: final design screenshots

Captured from the real app inside the real Capacitor native bridge script, against a throwaway
PostgreSQL database built from the repository's SQL (RLS, grants and triggers apply). Run with
`scripts/qa/native-homes-refinement.mjs`. Native captures are 2×. The `website-*` pairs are 1×, from
`main` (before) and this branch (after). The house photo is the founder's mockup photo, served only
during the run. Two QA-only homes were added to the throwaway database. One has no photo and no price,
so the missing-photo and missing-price handling is visible.

| State | 320 | 375 | 390 | 430 |
|---|---|---|---|---|
| Populated | ![](native-320-populated.png) | ![](native-375-populated.png) | ![](native-390-populated.png) | ![](native-430-populated.png) |
| First-time empty | ![](native-320-empty.png) | ![](native-375-empty.png) | ![](native-390-empty.png) | ![](native-430-empty.png) |
| Filter & sort | ![](native-320-filter-sort.png) | ![](native-375-filter-sort.png) | ![](native-390-filter-sort.png) | ![](native-430-filter-sort.png) |
| Add a Home | ![](native-320-add-home.png) | ![](native-375-add-home.png) | ![](native-390-add-home.png) | ![](native-430-add-home.png) |

| 390 | |
|---|---|
| Search open | ![](native-390-search-open.png) |
| No results (search) | ![](native-390-no-results-search.png) |
| No results (filter) | ![](native-390-no-results-filter.png) |
| Search context: together | ![](native-390-context-together.png) |
| Search context: alone, with Switch search | ![](native-390-context-alone.png) |
| Invite (existing flow) | ![](native-390-invite.png) |
| Card actions | ![](native-390-card-actions.png) |
| All homes archived (Archived link kept) | ![](native-390-empty-all-archived.png) |
| Text at 150% | ![](native-390-large-text.png) |
| Account & Settings → Send feedback (no floating tab on native iPhone) | ![](native-390-account-feedback.png) |
| Website 390, before / after | ![](website-390-before.png) ![](website-390-after.png) |
| Website 1440, before / after | ![](website-1440-before.png) ![](website-1440-after.png) |

`results.json` lists every check (40 passed, 0 failed). It also holds the accessible-name snapshot of
the header and toolbar.
