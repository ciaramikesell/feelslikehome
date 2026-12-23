# Home Discovery — three steps

**Status:** draft, in founder visual acceptance testing, second round (30 features, step shell). Founder decisions are in §3. Not approved to merge or deploy. Behind `FLH_HOME_DISCOVERY_V9` (unchanged). Stacked on the visual identity pass (PR #232).

It replaces the six-step onboarding ([spec](./spec-v9.0.md), revision 3). No migration, flag, scoring rule, permission or native code changes.

## 1. The flow

| Screen | URL | What it asks |
|---|---|---|
| Introduction | `/discovery` | Buy or rent; Discover my preferences, or Save a home first |
| Step 1, The Basics | `?step=1` | Buy or rent, budget, bedrooms and bathrooms. Folded sections: size, land and garage; places that matter; the search team |
| Step 2, What Matters | `?step=2` | One gallery of 30 standard features in seven categories, and "Add your own" |
| Step 3, Rank Priorities | `?step=3` | Which of these are dealbreakers? |
| | `?step=3&part=bonuses` | Which of the remaining features would simply be nice to have? |
| | `?step=3&part=review` | All three levels, to adjust and confirm |

**Shell.** From 960px, a rail with the FLH logo and the three named steps stays in place while the page scrolls. A step already reached is a button; going back saves first and changes nothing. Below 960px the rail is replaced by one compact progress line. Step 1 is narrow; the gallery uses up to 1240px.

**Step 1.** Beds, baths and garage have minus and plus buttons around a field that can still be typed in. Baths and garage step by a half; a typed quarter bath is kept. Minus at the smallest amount clears the answer. Nothing is required: Continue works with everything blank, so there is no Skip. Choosing to rent offers the existing rental setup and keeps the draft. A place that is only half filled in opens its section again instead of being lost.

**Step 2.** Six cards to a row from 1120px, in five rows; three on tablets and small desktops; two on phones. A live count sits beside Continue.

**Location & Neighborhood** features are ordinary preferences, selected, ranked, saved and confirmed like the rest. No new evidence rule, provider or API was added: they stay Unknown until the buyer answers for a home. The one exception already existed. A shared Home Fact confirming there is, or is not, an HOA answers *No HOA*; missing HOA information and a $0 fee stay Unknown.

**Install prompt.** The "Add to your home screen" banner stays away from `/discovery` and `/onboarding` only. The browser's offer is still captured there, so the banner can appear afterwards.

Old links to steps 4 to 6 open the step that now holds those questions. A draft saved under either earlier numbering resumes at the same question; one left on the old final review opens Step 3 at its first question, which that buyer has not been asked before.

## 2. Compatibility findings

**What stays exactly as it was**

- **Levels.** The three choices map to the existing Match tiers: dealbreaker = `must`, bonus = `nice`, unmarked = `important`. The fourth existing level, `dontcare`, means *stored but not counted*; Discovery never assigns it.
- **Numbers are preferences, not filters.** Every number has always been a scored criterion with partial credit. My Homes' filters are separate and never read them.
- **Confirmed preferences.** Walking all three steps and confirming without a change writes the same document. Levels, features that are no longer standard, the buyer's own features, location criteria, settings and amenities are kept, and listed on Step 2 or in the review.
- **Active Match.** Results use only the confirmed document. The draft stays private until "Reveal my Home Profile".
- **Unknown.** An unanswered feature or missing listing fact is still left out of the score, never counted as a miss.
- **Drafts.** The draft functions check only size and shape, so the new fields (`tier` on a number, `lotSizeUnit`, `progress.part`) need no migration.
- **Units.** Lot size is stored in acres, as before. The unit a buyer picks is remembered separately and changing it never changes the stored size. Both scorers already compare fractional bathrooms and garage spaces.

**What changes** (founder decisions are in §3)

1. **New numbers default to Important.** This is what the brief asks for, but it changes weights for new entries: an unmarked bathroom, square footage, garage or lot size used to start at Nice to Have. Confirmed levels do not move. An unfinished six-step draft whose new number was unmarked or Flexible will also confirm as Important. So will a new number typed over one that was stored but never counted (`dontcare`), which previously stayed uncounted.
2. **Places are not ranked.** Match counts a private place with a maximum drive as Important, and that is fixed in both scorers. Offering it as a dealbreaker or bonus would need a scoring change, so it is shown in the review but not in the two passes.
3. **Renters stay in their current setup.** Home Discovery is Home to Buy from end to end: confirmation refuses a rental search, rental features have different identities, and the Home Profile is for buyers. Choosing to rent therefore continues to the existing rental setup, which already starts with monthly rent.
4. **Architectural character** is a new identity (`features:Architectural Character`), not a rename of *Original architectural details*, which some buyers may have confirmed with a narrower meaning. No Home Fact or listing text answers it, so it stays Unknown until the buyer does.
5. **Accessibility features** keeps the identity `features:ADA Accessibility`, so existing choices still count; only the label is broader. Nothing infers it.

**Drive times.** "Driving-time checks aren't available yet" was out of date. Since Package 6, once preferences are confirmed, FLH estimates the drive from a saved home with an established address and compares it with the buyer's maximum; a drive that can't be estimated is never a miss. Onboarding itself looks up no address and requests no route.

## 3. Founder decisions

| # | Topic | Decision |
|---|---|---|
| 1 | New numbers | **Approved: they default to Important.** Confirmed levels are preserved. Buyers can promote or demote any of the six numbers in Step 3. Scoring rules do not change. |
| 2 | Renters | **Keep the current rental flow.** A dedicated renter Discovery is deferred. |
| 3 | Private places | **Keep them at Important for now.** No wider commute scoring and no change to Package 6 behavior. |
| 4 | Architectural character | **Keep it separate** from the earlier *Original architectural details*. Past selections are not reinterpreted. |
| 5 | Photography | **Illustrations are acceptable for draft review only.** The photographs are outstanding (below). |
| 6 | Catalogue | **30 features in seven categories**, Location & Neighborhood included. No separate neighborhood or amenity questions. |

This PR and #232 both stay in draft and unmerged during visual acceptance testing.

### Outstanding founder photography

Eight photographs are still required. The illustrations are temporary, marked `approved: false` in the catalog and noted as unapproved in each file.

| Standard feature | Temporary illustration (`public/images/discovery/`) | Note |
|---|---|---|
| Single-floor living | `single-floor-living.svg` | |
| Accessibility features | `accessibility-features.svg` | |
| Full basement | `full-basement.svg` | |
| Walk-in closet | `walk-in-closet.svg` | |
| Walkable neighborhood | `walkable-neighborhood.svg` | The approved `sidewalks` photograph might serve; founder decision |
| No HOA | `no-hoa.svg` | |
| Public transportation access | `public-transportation.svg` | |
| Privacy | `privacy.svg` | `privacy-fence` was not used: it would suggest fencing means privacy |

Cul-de-sac and Low-traffic street already have approved photographs.

### Identities for the six location features

| Feature | Identity | Status |
|---|---|---|
| Cul-de-sac, Walkable neighborhood, Low-traffic street, No HOA | `location:Cul-de-Sac`, `location:Walkable Neighborhood`, `location:Low-Traffic Street`, `location:No HOA` | Reused as they are |
| Public transportation access | `location:Public Transportation Access` | New. Separate from the unscored amenity `public_transit`, which is kept and not reinterpreted |
| Privacy | `location:Privacy` | New. Separate from the retired tour rating `homeFeel:Privacy`, the yard rating `exterior:Privacy` and `exterior:Privacy Fencing` |

Both new ones are plain Yes / No preferences, which both scorers already read. There is no schema, permission or scoring change.

**Earlier drafts and profiles.** An unfinished draft that answered one of these four as a neighborhood setting shows it as a selected card at the same level. Confirmed ones simply appear as selected. Other settings and amenities a buyer saved before stay in the Home Profile, still editable there. If a buyer had already typed a feature in the same words as a new card, their own entry is what the card shows, so nothing is counted twice.

**No HOA and listing records.** Before this PR, a buyer who selected No HOA already made the HOA fact one that the existing property-record import tries to fill in. That is unchanged, but more buyers may now select it.

## 4. Rolling back with unfinished drafts

**Who is affected.** Only a buyer with an unfinished draft, and only if the code is then rolled back. Confirmed preferences, Match results and Home Profiles are never affected.

**What is kept.** The numbers themselves, every feature with its level, and the buyer's own features. This was checked by reading three-step drafts with the six-step code.

**What is lost: the level set on a number in Step 3.** The six-step code does not know that field. It uses its own rules instead:

| In the three-step draft | The six-step code would confirm |
|---|---|
| New budget or bedrooms, any level | Important |
| New baths, square footage, garage or lot size, any level | Nice to Have |
| A level changed on an already confirmed number | The level confirmed before |

So a dealbreaker on a new number becomes Important or Nice to Have. The loss is permanent once the six-step version saves the draft; until then, returning to the three-step version restores it.

**Also lost: newly chosen Location & Neighborhood features.** Neither earlier version, the first three-step one included, keeps them in an unfinished draft. Checked by reading this draft with both: new choices are dropped, and a new level on one confirmed earlier goes back to the confirmed level. Once the older code saves the draft, returning to this version does not bring them back. Everything else in the draft is kept, and **confirmed preferences keep all of them**, unchanged.

**The resume point also shifts.** Step 2 reopens on Neighborhood, and Step 3 (its review included) reopens on the first feature screen. Nothing is lost by this.

**Mitigations that need no migration**

1. **Turn the feature flag off instead of rolling the code back (preferred).** With `FLH_HOME_DISCOVERY_V9` off, Discovery and the Home Profile are unavailable, nothing reads or rewrites the drafts, and they resume intact when it is turned back on. While it is off, buyers use the existing onboarding and My Search, and private places are left out of commute results. This needs no code, but changing the setting needs founder approval.
2. **Fix forward,** or keep the three-step draft reader (`homeDiscoveryDraft.js`) in any rollback build.
3. **Save the older markers beside the new level (not implemented).** The six-step code already understands `firm` (Must Have) and `relaxed` (a confirmed Must Have lowered to Important). Writing them alongside `tier` would carry every number dealbreaker, and those lowered ones, through a rollback. In a trial, the six-step code read them correctly and the three-step code ignored them. It cannot carry the rest: new baths, square footage, garage or lot size at Important would still become Nice to Have, and budget or bedrooms at Nice to Have would still become Important. It is a small code change with its own tests, so it is left for a founder decision.

**Recommendation:** use option 1 if something goes wrong after release. Add option 3 only if a code rollback must also be safe for unfinished drafts.

## 5. Known limitations

- The eight photographs in §3 are outstanding.
- A code rollback loses number levels and newly chosen location features in unfinished drafts (§4).
- `/dev/discovery` and `/dev/profile` exist in development only. On a Preview, use `/discovery`, signed in.
- The two people questions record an answer only. Inviting someone still happens in the Home Profile.

## 6. Checks

- `test/home-discovery-three-steps.test.js`, plus the existing Discovery and Home Profile tests, with PostgreSQL for persistence and permissions.
- `scripts/qa/home-discovery-three-steps-e2e.mjs`: the real `/discovery` and `/profile` routes, signed in as owner, co-buyer and Realtor, against a throwaway PostgreSQL.
- `scripts/visual/discovery-e2e.mjs`, `discovery-journey-e2e.mjs` and `profile-e2e.mjs` in a browser. `discovery-review-screens.mjs` takes the review set in `screenshots/refinement/` (before and after, at 1440, 390 and 320).
