# Home Discovery V9 — Work package A: design system and Discovery shell

Scope: the six-step reconciliation, the scoped *Neighborhood Desk* components ([design-system.md](./design-system.md)), the responsive Discovery shell, the Welcome, Step 1 (Search essentials), navigation, progress and private-draft integration. Everything is behind `FLH_HOME_DISCOVERY_V9`, which stays **off** in Production. No migration, scoring change or catalog change.

## 1. Six steps

[spec-v9.0.md](./spec-v9.0.md) §2 (revision 2) records the founder-approved sequence: a Welcome outside the numbered progress, then Search essentials · Neighborhood · Kitchen & lifestyle · Extra features & functionality · Character & outdoor living · Final review. The Home Profile is a destination, not Step 7.

| What changed | Where |
|---|---|
| `HOME_DISCOVERY_STEPS`: six steps with approved progress labels | `src/lib/homeDiscoveryCatalog.js` |
| Architectural details moved to Step 5, with Outdoor | same (`HOME_DISCOVERY_SECTIONS`); preset ids, labels and identities unchanged |
| Draft version 2; version 1 progress mapped (5→5, 6→5, 7→6) when read | `LEGACY_STEP_NUMBERS`, `normalizeHomeDiscoveryDraft` |
| Step URLs, progress, Back/Forward rules | `src/lib/homeDiscoveryFlow.js` |

No drafts exist in Production (nothing called the save function before this package), but the mapping means a draft saved under the old numbering, by a Preview tester for example, resumes on the same screen. `HOME_DISCOVERY_SPEC_VERSION` stays `9.0`: it versions the data model, which is unchanged.

## 2. Routes and flag isolation

| Flag | `/discovery` | `/onboarding` | `/dev/discovery` |
|---|---|---|---|
| Off (Production) | 404 before anything runs | Unchanged | 404 in every production build |
| On | Welcome and steps | Account onboarding for Home to Buy (or no kind of search yet) redirects to `/discovery`. A rental search, shared-search setup, and `?from=discovery` (renters from the Welcome) continue exactly as today | Development only |

- **What "404" means here.** Verified on a production build: with the flag off, `/discovery` renders Next's not-found page (noindex) and none of the Discovery screens. The HTTP status is 200, not 404, because the root `src/app/loading.js` starts streaming before `notFound()` runs. Every route that calls `notFound()` behaves this way today (for example `/homes/<unknown id>`). A real 404 status would need a middleware gate; that is a separate, app-wide change.
- **Welcome.** *Buy a home* leads to *Discover my preferences* (opens or resumes the private draft at its saved step) or *Save a home first*. *Save a home first* records the existing quick-start answers (`searchType: home_buy`, `setupPath: as_i_go`), marks account onboarding complete exactly as the existing quick start does, and opens Add Home. It writes no preferences. *Rent a home* and *Rent an apartment* go to `/onboarding?from=discovery`: today's renter onboarding, unchanged.
- **Invited co-buyer** (new account). Their Discovery is on the shared search, with their own draft. The Welcome does not ask the kind of search, and Step 1 does not ask the co-buyer question; it names who they are searching with.
- **Returning buyer.** Their confirmed values and priorities show already set (Firm for a confirmed Must Have, Flexible otherwise); nothing changes until confirmation.
- **Who sees it.** The route resolves the decision-making search with `resolveOnboardingSearch`, as onboarding does. The draft functions refuse Realtors and outsiders (unchanged).

## 3. Private-draft integration

The screens add no state model or persistence. `useDiscoveryDraft` applies the existing pure draft operations at once on screen and saves them about 600 ms later with `updateHomeDiscoveryDraft`. That function re-reads the stored draft, re-applies the operations and uses the existing revision compare-and-swap, so another device's change is never overwritten. Pending changes are saved before every navigation, when the page is hidden, and on `pagehide`. A failed save keeps the change and offers *Try again*; "Saved" shows only after the save succeeds.

**When a save fails, the buyer stays put.** Back, Skip for now and Continue each save first (`goTo`). If `flush()` reports failure, the step does not change: the answers stay on screen, and an alert says the change wasn't saved, that they are still on this step, and offers *Try again*, which saves and then carries on in the direction they chose. If a later save succeeds (another edit, or the status line's *Try again*), the alert clears and navigation works as usual. While a change is unsaved after a failure, closing or reloading the tab asks first. Browser Back/Forward between steps keeps the same page, so pending changes stay in memory and the failure status stays visible. The preview's `state=savefail` fixture simulates an outage for review and for the browser tests. Nothing writes `search_member_priorities`, so Match is unchanged until confirmation (Work package B).

Step 1 uses only `setSearchEssential`, `relaxFirmRequirement`, `setDiscoveryAnswers` and `setDiscoveryStep`:

- Blank fields create nothing, and no answer is preselected for a new buyer.
- Firm / Flexible appears only once a number is valid. Firm becomes a Must Have at confirmation. Flexible keeps the existing level, and a confirmed Must Have becomes Important only when the buyer chooses Flexible. The one addition: a new buyer's Flexible lot size (no earlier lot size or level) becomes Nice to Have, so it counts in Match ([drafts-and-collection.md §3.1](drafts-and-collection.md)).
- The helper copy reads: "Once you enter a number, choose Firm or Flexible. Firm means a home needs to meet it, so it becomes a Must Have. Flexible means you’d still consider a home that falls a little short."
- Invalid input (`2.5` bedrooms, `650k`) is explained and never saved.
- Lot size is typed in square feet (the approved default) and stored in acres, the unit Match's lot-size target already reads (`SQFT_PER_ACRE`).
- Garage capacity uses `garageSpacesMin` (PR #214).
- Co-buyer and Realtor answers are presentation only: never preferences, never invitations.

## 4. Tests

| File | What |
|---|---|
| `test/home-discovery-v9-shell.test.js` | Navigation, progress, Welcome routing, essentials parsing and lot-size conversion, Firm/Flexible display, blank/firm/flexible outcomes, the lot-size rule (new, returning, Must Have never demoted), garage capacity, participation answers, the save-before-navigate pin, the helper copy, flag gating of both pages, isolation of the screens, and CSS scoping |
| `test/home-discovery-v9-shell-db.test.js` (real Postgres) | Step 1 through the real persistence for a new, returning and invited co-buyer; lot size Firm/Flexible/blank for new buyers and kept levels for returning buyers, through confirmation; nothing confirmed before confirmation; seven-step draft restoration |
| `test/home-discovery-v9-catalog.test.js`, `-drafts.test.js`, `garage-capacity-match.test.js` | Updated for six steps; the dormancy pins now allow exactly the flag-gated route, its preview and the onboarding redirect |
| `scripts/visual/discovery-e2e.mjs` (browser) | Keyboard and touch, Back/Forward, validation, Firm/Flexible, renter handoff, co-buyer, draft restoration, draft failure, failed saves (Back/Skip/Continue held, retry while failing, recovery then navigation, background recovery, leave prompt), 320px touch |
| `scripts/visual/discovery-screens.mjs` (browser) | Screenshots at 320/375/390/430/768/1280; fails on overflow or any target under 44px |

## 5. Discrepancies and decisions

**Founder decisions, resolved in review:**

1. **Flexible lot size counts as Nice to Have for a new buyer** (approved). Firm stays Must Have, blank creates nothing, returning buyers keep their levels, and a confirmed Must Have is never silently demoted. Implemented in `essentialOutcome` (`ESSENTIAL_FLEXIBLE_NEW_TIER`), with pure and real-Postgres tests.
2. **Welcome photograph** (approved). The existing FLH cottage photo stays as the temporary Welcome image (§design-system 4); this PR does not wait for the original Figma photograph. No screenshot-extracted or unlicensed photograph is used. When the original arrives with its licence, it replaces `WELCOME_PHOTO` in one place.

**Routine engineering decisions taken:**

- Steps 2–6 open in the real shell, with progress and navigation, and a plain "being built" note (flag on only), so navigation and progress can be tested end to end now.
- The compact Home Collection expands in place, read-only. Moving, removing and the mobile sheet arrive with the feature screens.
- A renter's kind of search is chosen again in the existing onboarding rather than carried over from the Welcome. Carrying it over would have changed the live renter flow.
- `/onboarding?redirect=…` (from the app gate) is not carried into Discovery: an unfinished buyer lands on the Welcome.
- *Save a home first* for a brand-new buyer leaves `priorities.searchType` unset, as the existing quick start does when no preference was saved. Discovery confirmation sets it to `purchase`.

## 6. Next: Work package B

Neighborhood (with the compact amenity chips and destination editor), Kitchen & lifestyle, Extra features & functionality, Character & outdoor living (photo cards, custom entry), the interactive Home Collection (desktop drag-and-drop with a keyboard alternative, mobile tap-to-move sheet, removal and undo), the Final review with conflict resolution, and confirmation. Already-onboarded co-buyers in shared-search setup still use today's flow until confirmation exists.
