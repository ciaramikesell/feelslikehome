# Home Discovery VNext: approved decisions and technical plan

24 December 2026. Companion to the [specification](specification.md). Where the two differ, the decisions in Part 1 apply. Based on main `7c68faf`, [PR #232](https://github.com/ciaramikesell/feelslikehome/pull/232) at `5c92f98` and [PR #233](https://github.com/ciaramikesell/feelslikehome/pull/233) at `a06bde3`.

**Status, 31 December 2026.** VNext is officially released on the web; the founder's Production acceptance review passed.

| Stage | State |
| --- | --- |
| 0. Places privacy ([#234](https://github.com/ciaramikesell/feelslikehome/pull/234)) | Live. Migration applied and verified; do not run it again |
| Draft version guard ([#237](https://github.com/ciaramikesell/feelslikehome/pull/237)) | Live. Migration applied and verified; do not run it again |
| 1. Preview database | In use ([preview-database.md](preview-database.md)) |
| 2 and 4. Criteria, photos, private storage, None scoring ([#236](https://github.com/ciaramikesell/feelslikehome/pull/236)) | Live. Both migrations applied and verified in Production |
| 5. Engine ([#239](https://github.com/ciaramikesell/feelslikehome/pull/239)) | Live |
| 3 (places only), 6 and 7. Screens, board, Home Profile ([#241](https://github.com/ciaramikesell/feelslikehome/pull/241)) | Live. Accepted by the founder on the Preview and in Production |
| 3 (older Commute rating) | Live ([#242](https://github.com/ciaramikesell/feelslikehome/pull/242), [home-to-buy-commute.md](../home-to-buy-commute.md)). Migration applied and verified |
| 8. Explore First | Built in #239 and #241 |
| 8. Starting suggestions from the organizer | Not built. Needs a migration and its own approval |
| 9. Release | [release.md](release.md) |

Every merge, migration and flag change still needs its own approval. Package 7 stays paused.

**What changed while building**

- **Places Important to Me** stop counting in Match with VNext on, in the app only. The database scorer never read them. Without VNext they count as before.
- **More options** are 38 text choices under the 36 photo cards. Defined Living Spaces and Open-Concept Living can both be chosen.
- **Home Personality** uses the twelve approved names and rules.
- **Search Team** no longer offers "With family". Answers already stored are kept.
- **Home Profile replaces My Search** for VNext buyers and holds the Search Team controls, with the same permissions. Rentals and investments keep My Search.
- **Realtor views** show each buyer's own Match, named, instead of one percentage for the organizer. The scoring method is unchanged. This is not behind the flag.
- **Invitations** no longer say personal places are shared. They never are. This is not behind the flag either.
- **The cottage** is one original drawing with five states. No exportable artwork existed.

**Approved design refinements**

1. Show the three-column board with realistic preferences and accessible tap-to-move on phones.
2. Make the first Full Discovery personality reveal more prominent and rewarding.
3. Make selected and unselected photo cards unmistakable.
4. Hide unset essentials from the default Home Profile summary where appropriate, with full edit access.
5. Use one set of ranking colors and the name "Places Important to Me" throughout.
6. Preserve navigation and features outside Discovery.
7. Show all five stages in Full Discovery progress.

---

## Part 1. Approved decisions

| # | Decision | What it means in the build |
| --- | --- | --- |
| 1 | Older personal Places are private to the person who entered them | Separate security PR, ahead of VNext |
| 2 | The older Commute criterion leaves Match with VNext scoring; travel times become informational | Stage 3 |
| 3 | The private drive-time filter stays in My Homes, independent of Match | Stage 3 keeps and separates it |
| 4 | Lifestyle answers and Home Personality are private by default | Own-row storage, never in shared priorities |
| 5 | A co-buyer may get the organizer's selections as optional, unconfirmed suggestions, with the organizer's knowledge and permission; never places or lifestyle answers | Stage 8 |
| 6 | Kitchen Overlooking the Backyard is its own criterion | New identity |
| 7 | Covered Front Porch must mean covered; Nearby Lakes or Rivers reuses a criterion only if the meaning matches | See "Two meaning checks" |
| 8 | Unfenced Yard and Privacy Fence stay under More Options, without contradictions | Reuse the existing conflict rule |
| 9 | Preparing for an Empty Nest suggests Single-Floor Living and Flexible Bonus Room, in neutral wording | Suggestion table; copy never mentions downsizing |
| 10 | Buying and rental drafts stay separate when switching search type | Stage 5 |
| 11 | Search Team sits under My Priorities and is informational; touring content stays in Touring | Stage 7 |
| 12 | VNext has its own feature flag | `FLH_HOME_DISCOVERY_VNEXT`, off by default |
| 13 | Natural light, updated kitchens and bathrooms, and renovation potential may return under More Options, not in the featured 36 | New identities where the old one is retired |
| 14 | Rental Discovery is a separate package; the current rental experience is preserved | No rental changes here |
| 15 | An isolated Preview database. Done: a separate free project | [Preview database](preview-database.md) |
| 16 | Destination and older Commute scoring leave Match in a separate, reviewed package, with an explanation to buyers | Stage 3 |
| 17 | Commute scoring is preserved for rental and investment searches until their redesigns | Stage 3 applies to Home to Buy only |
| 18 | Home Personality results are saved, and refreshed only when the person asks | Stage 4 |
| 19 | Starting suggestions may contain features, never the organizer's rankings, private destinations or lifestyle answers; the organizer's permission is still required | Stage 8 |
| 20 | Energy-Efficient Home needs credible documented efficiency characteristics or the buyer's explicit confirmation | "Energy-Efficient Home" below |
| 21 | None is offered for garage capacity and basement, with the approved absence rules | "None" below |
| 22 | The specification and this plan live in the repository | This folder |

**In force throughout:** no production migrations, flag changes, merges, paid API requests or deployments without approval. PR #232 stays separate. PR #233 stays unmerged as a reference. Photo uploads are never renamed or overwritten.

---

## Part 2. Technical plan

### Order of work

| Stage | Contents | Needs first | Database change | Visible to buyers |
| --- | --- | --- | --- | --- |
| 0 | Places privacy fix | Review | Yes, after its code | Co-buyer places leave the map and My Search |
| 1 | Separate Preview database | Founder approval of option and cost | New project only | No |
| 2 | Criteria, photo manifest, VNext flag | – | No | No |
| 3 | Remove destinations and Commute from Match | Stage 1; buyer wording | Yes, with its code | **Yes: some Match scores change** |
| 4 | Private lifestyle and personality storage | Stages 0 and 1 | Yes, before its code | No |
| 5 | Discovery engine: Quick and Full paths, drafts | Stages 2 and 4 | With stage 4 | No (flag) |
| 6 | Discovery screens and ranking board | Figma; PR #232 decisions; photos | No | No (flag) |
| 7 | My Vision and My Priorities | Figma; stage 5 | No | No (flag) |
| 8 | Co-buyer Explore First and starting suggestions | Stages 5 to 7 | Yes, before its code | No (flag) |
| 9 | Preview acceptance, then release | All above | – | Yes |

Stages 2 to 5 need no Figma designs and can begin once approved. PR #232 is needed only from stage 6.

### 1. Reuse from PRs #232 and #233

New branches start from main and copy named pieces across, so PR #233 is never merged.

- **Reuse:** the draft engine, catalog format, search essentials screen, Places, step shell, select card, inline add, card image pipeline, atomic confirmation with its conflict screen, and the three-column board (drag, tap, keyboard, undo).
- **Reuse separately:** "None" for garage and basement (approved). It brings its own migration (now `2026-12-25-no-garage-no-basement-match.sql`, Home to Buy only), which must be applied before its code.
- **Do not carry over:** the Welcome page, yard choices in Basics, the 24-feature gallery, the priority pass, the final review flow, the organizer's "Save a home first", and endings that go to `/profile?reveal=1`.
- **From PR #232:** the brand system only, after its open choices are settled.
- **Likely conflict:** both the privacy PR and PR #233 regenerate `production-function-fingerprints.sql`. Regenerate it; do not merge it by hand.

### 2. Criteria, aliases and evidence

**Featured 36.** 24 reuse existing identities as stored. 12 are new. (An earlier count of 25 and 11 treated Dedicated Laundry Room as existing; only PR #233 has it.)

- Flexible Bonus Room
- Formal Entryway or Foyer
- Guest Bedroom with Private Bathroom
- Jack-and-Jill Bathroom
- Kitchen Overlooking the Backyard
- Ample Kitchen Cabinetry
- Covered Front Porch
- Sunroom
- Energy-Efficient Home
- Crown Molding & Detailed Trim
- Generous Distance Between Homes
- Dedicated Laundry Room, separate from First-floor laundry

**Two meaning checks (decision 7)**

- **Covered Front Porch needs a new identity.** The stored "Front porch" says "covered" in one description, but its label and tour prompt do not. Buyers may have answered Yes for an uncovered porch. The old identity stays for those who chose it.
- **Nearby Lakes or Rivers can reuse "Near Water"** (`location:Near waterfront`). The catalog already defines it as near, not on, the water, and Waterfront is separate. The display label becomes "Nearby Lakes or Rivers". Its wording must not mention ponds, pools, views or ownership.

**Rules**

- Never rename a stored label. Change display text only.
- Add no alias that turns an older, looser choice into a stricter new one.
- Do not reuse `Additional Living Space`, `Guest Bedroom`, `Guest / In-Law Suite` or `Windows Overlooking the Yard` for the new items.
- Returning features: `Renovation Potential` still counts and can be offered again. `Natural Light`, `Updated Kitchen` and `Updated Bathrooms` are ignored by both scorers, so they need new identities. Un-retiring the old ones would change existing buyers' scores.

**Evidence.** All new criteria start as Yes / No / Unknown answered by the buyer. Unknown never counts as No. Shared facts answer only Central Air and No HOA today. Listing text may suggest an answer, which the buyer confirms.

**Energy-Efficient Home (decision 20)**

| Evidence | Result |
| --- | --- |
| The buyer says Yes or No for that home | Their answer counts |
| A named certification or rating with its result (for example ENERGY STAR certified home, HERS score, LEED) | Suggest Yes, quoting the source; the buyer confirms |
| A document or listing stating several specific characteristics (for example insulation values, triple-pane windows and a heat pump) | Suggest Yes, quoting them; the buyer confirms |
| One efficient appliance, one upgrade, "energy efficient" or "green" as marketing words, or a photograph | **Unknown** |
| Nothing stated | **Unknown**, never No |

FLH never answers Yes on its own. Which certifications qualify, and how many characteristics count as "several", are settled in the evidence package's review. Until then the criterion is buyer-answered only.

**None for garage and basement (decision 21)**

The rules are those already written and tested in PR #233:

- **No Garage** is met by a confirmed absence (garage type none, or 0 spaces) and missed by a confirmed garage of any type.
- **No Basement** is met when either basement fact says none, and missed by a confirmed basement of any condition or style.
- A missing fact, or two facts that contradict each other, is Unknown and is not scored.
- The buyer's own Yes or No comes first.
- None cannot be chosen together with a garage, a capacity, or any kind of basement.

New Yes / No labels need no scoring migration. Each one does need a display label, description, tour prompt, profile theme and evidence entry; one test should fail if any is missing.

### 3. Photos

Inventory on main `7d2e66b`, 24 December 2026: **33 new uploads. All 20 lifestyle choices and 12 new property features now have an image.** The founder is still adding photos, so recheck before stage 2 begins.

- **For visual review:** `energy-efficient-home.jpg` is a computer-made picture of a house in a light bulb, while every other feature is a photograph.
- **Still without its own photo:** Covered Front Porch has only the existing `front-porch.webp`; confirm that it shows a covered porch.
- **Two files for one choice:** `lifestyle-multigenerational-living.jpg` shows a family; the `.avif` of the same name shows moving boxes. The founder chooses.
- **Small originals:** `lifestyle-connected-community.png` (420 px wide), `generous-distance-between-homes.jpg` and `lifestyle-wildlife-nature.jpg` (547), `lifestyle-preparing-for-empty-nest.jpg` (640, with black bars), `lifestyle-crafting-making.jpg` (678), `lifestyle-working-from-home.jpg` (745), `lifestyle-home-improvement.jpg` (750).
- **Rights to confirm:** `lifestyle-quiet-secluded.jpg` has a visible Northwest Multiple Listing Service watermark. It stays on hold until it is replaced or the right to use it is confirmed.
- **Meaning to confirm:** `guest-bedroom-private-bathroom.avif` does not clearly show a bathroom.
- **Held by name:** `test/support/onboardingUploads.mjs`, added in PR #234, lists every upload that no screen uses yet. A test fails on any upload that is unlisted or missing. Stage 2 moves each photo from that list to its card.

- Expect the founder's exact file names in `public/images/onboarding/`; map each name in the manifest rather than renaming the file.
- States: ready, awaiting, retired. An awaiting photo shows the approved fallback, never another feature's photo.
- Check each upload: real format matches its extension, width of at least 800 px, no duplicates.
- The existing pipeline writes 4:3 WebP copies at 400 and 800 px to `cards/`. Originals are never changed.
- Known weak spots: `accessibility-features.jpg`; several older originals are only about 547 px wide.
- Cottage illustrations come from Figma and are tracked separately from photos.

### 4. Private lifestyle answers and personality

- Add columns to `home_discovery_private_context`, which already allows only the person's own row: lifestyle answers, personality key, rule version and calculated date.
- Extend the confirmation function so priorities, places and lifestyle save together or not at all. Validate keys and size; unknown keys are rejected.
- **Save the personality result** (decision 18) with its rule version and date. It never changes by itself: not when priorities change, and not when the rules change. **Refresh my result** recalculates it from the person's current answers, shows the new result, and replaces the old one only when they keep it.
- Never copy these into priorities, shared functions, logs, analytics or URLs. Extend the privacy sweep from stage 0 to cover them.
- Lifestyle answers only suggest features. They never select, rank or score one.
- Deleting answers is available to the person at any time.

### 5. Quick and Full Discovery

- One draft and one engine; the path is a saved field. Moving from Quick to Full keeps every answer.
- Completion depends on the path. Quick is complete without lifestyle answers.
- **Raise the draft version.** The current reader drops fields it does not know, so an older app version could erase VNext answers. First ship a reader that refuses newer drafts without saving over them.
- Buying and rental drafts are keyed separately. Switching type opens the other draft and changes neither.
- Existing V9 drafts resume at the nearest VNext screen with choices intact.

### 6. The ranking board

- One board: Dealbreakers, Important, Nice to Have, mapped to the existing weights 4, 2 and 1. No second ranking step.
- Every move works by drag, tap and keyboard, is announced to screen readers, and can be undone.
- Fenced Yard and Privacy Fence can be chosen together; neither can sit with Unfenced Yard. The board asks which to keep. It never removes one silently.
- Unsorted items have a visible place and are never given a rank without the buyer.

### 7. My Vision and My Priorities

- **My Vision:** personality, lifestyle answers and inspiration. Private, and labelled so.
- **My Priorities:** essentials, ranked features, places and Search Team. Places stay private inside this page.
- Search Team shows who is on the search. It has no effect on Match.
- Editing here and in Discovery uses the same save path, so there is one source of truth.
- `/profile` links keep working.

### 8. Co-buyers

- **Explore First:** today a co-buyer without priorities is sent to setup. Add a saved "exploring" state for that person and search. They may browse; Match shows an invitation to set priorities, not a score.
- **Starting suggestions:** off until the organizer turns them on after seeing exactly what is shared. They can turn it off again.
- A dedicated function returns an unordered list of feature labels only: no ranks or tiers, places, lifestyle answers, personality or notes. Suggestions are sorted by the catalog, so their order reveals no ranking.
- Suggestions are marked unconfirmed and do not count in Match until the co-buyer chooses each one.
- Turning permission off stops new suggestions. Choices already confirmed belong to the co-buyer.

### 9. Removing travel time from Match

Destinations and Commute are scored in `matching.js` and read by My Homes, Home Details, Compare, Map and Match Reveal. The database Compare function can also count an older Commute rating.

- Remove both from the app scorer and database scorer in one release, with parity tests.
- Keep saved Commute choices and ratings in the database; only stop counting them.
- Keep drive times on Home Details and the private My Homes filter, using their own code path. The filter can hide a home from that buyer's view but never changes a score.
- Remove the Compare and Map notes that say Match is incomplete because of private drive times.
- **Home to Buy only (decision 17).** Rental and investment searches keep Commute exactly as it scores today, in both scorers. Tests must prove their scores are identical before and after.
- **This cannot sit fully behind the VNext flag.** The database scorer cannot read it, so two people could see different scores for one home. Release it on its own, reviewed separately, with an explanation to buyers: what changed, why, and that their places and drive times are still there.
- Before release, compare old and new scores on test data and report who would see a change.

### 10. Preview database

Preview and Production used to share one database and the same provider keys, so testing on Preview would have written to real accounts.

Done. The options, configuration and current state are in [preview-database.md](preview-database.md).

### 11. Migration order and flag dependencies

| Order | Migration | Code order |
| --- | --- | --- |
| 1 | Personal places privacy. **Applied and verified** | Code first, then migration |
| 2 | "None" for garage and basement | Migration first |
| 3 | Private lifestyle, path and personality columns; VNext confirmation | Migration before any screen uses it |
| 4 | Draft version guard (PR #237). **Applied and verified**, before 2 and 3 | Done |
| 5 | Commute removal in the Compare scorer, Home to Buy only | Together, in one short window |
| 6 | Suggestion permission and function (the exploring state is in 3) | Migration first |

Each has a read-only check to run before and after, can be run twice safely, and is tested locally, then on the Preview database, then approved for Production.

- `FLH_HOME_DISCOVERY_VNEXT` takes precedence over `FLH_HOME_DISCOVERY_V9`, which stays **on in Production** as the way back. With VNext off, V9 behaves as before.
- VNext on without its migrations shows V9, not an error.
- Touring flags are independent. Rentals ignore the VNext flag.

### 12. Tests and rollback

**Regression coverage**

- Privacy: every table and function, read as owner, co-buyer, Realtor, former member, outsider and signed out.
- Scoring: app and database agree; new, reused, retired and conflicting criteria; Unknown is not No.
- Drafts: both paths, resume, version upgrade, two devices, buying and rental separation.
- Co-buyers: permission on, off and withdrawn; nothing private in the response.
- Screens: phone and desktop, keyboard, screen reader, reduced motion, slow images.
- Unchanged: rentals, touring, saved homes, and V9 with the flag off.

**Rollback**

- Screens: turn the VNext flag off. Confirmed priorities remain valid because identities are shared.
- Drafts: older code leaves VNext drafts untouched (section 5).
- Storage: new columns stay in place, unused. Nothing is dropped.
- Scoring: restore the previous scorer in the app and database together.
- Privacy: do not restore the old policies. Keep the privacy release or later.

---

## Part 3. Founder decisions

**Settled:** the places privacy release, the Preview database, the personality names and rules, and the Figma direction.

**Still open**

| Decision | Holds up |
| --- | --- |
| Merging #240, #239, #241 and #235, in that order | The release |
| None and private storage migrations in Production | The flag |
| Turning on `FLH_HOME_DISCOVERY_VNEXT` in Production | Customers seeing VNext |
| Removing the older Commute rating from Match for Home to Buy, and what buyers are told | Its own package |
| Whether an organizer can offer starting suggestions | Its own package |
| A go-ahead for the remaining [branding work](../branding-consolidation/README.md) | Public pages, sign-in and the installed app |
