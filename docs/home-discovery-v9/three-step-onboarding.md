# Home Discovery — three steps

**Status:** draft, for founder review. Behind `FLH_HOME_DISCOVERY_V9` (unchanged). Stacked on the visual identity pass (PR #232).

It replaces the six-step onboarding ([spec](./spec-v9.0.md), revision 3). No migration, flag, scoring rule, permission or native code changes.

## 1. The flow

| Screen | URL | What it asks |
|---|---|---|
| Introduction | `/discovery` | Buy or rent; Discover my preferences, or Save a home first |
| Step 1, The basics | `?step=1` | Opens beneath the introduction (which folds away on phones). Six optional numbers, two Yes / No questions, the places that matter |
| Step 2, Your features | `?step=2` | One gallery of 24 standard features, and "Add something that's missing" |
| Step 3, What matters most? | `?step=3` | Which are dealbreakers |
| | `?step=3&part=bonuses` | Which would be nice bonuses |
| | `?step=3&part=review` | The Home Profile, grouped by level, to adjust and confirm |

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

**What changes, and needs the founder's eye**

1. **New numbers default to Important.** This is what the brief asks for, but it changes weights for new entries: an unmarked bathroom, square footage, garage or lot size used to start at Nice to Have. Confirmed levels do not move. An unfinished six-step draft whose new number was unmarked or Flexible will also confirm as Important. So will a new number typed over one that was stored but never counted (`dontcare`), which previously stayed uncounted.
2. **Places are not ranked.** Match counts a private place with a maximum drive as Important, and that is fixed in both scorers. Offering it as a dealbreaker or bonus would need a scoring change, so it is shown in the review but not in the two passes.
3. **Renters stay in their current setup.** Home Discovery is Home to Buy from end to end: confirmation refuses a rental search, rental features have different identities, and the Home Profile is for buyers. Choosing to rent therefore continues to the existing rental setup, which already starts with monthly rent.
4. **Architectural character** is a new identity (`features:Architectural Character`), not a rename of *Original architectural details*, which some buyers may have confirmed with a narrower meaning. No Home Fact or listing text answers it, so it stays Unknown until the buyer does.
5. **Accessibility features** keeps the identity `features:ADA Accessibility`, so existing choices still count; only the label is broader. Nothing infers it.

**Drive times.** "Driving-time checks aren't available yet" was out of date. Since Package 6, once preferences are confirmed, FLH estimates the drive from a saved home with an established address and compares it with the buyer's maximum; a drive that can't be estimated is never a miss. Onboarding itself looks up no address and requests no route.

## 3. Known limitations

- Four standard features show an FLH illustration until a photograph is delivered: walk-in closet, full basement, single-floor living, accessibility features.
- If this version were rolled back, the old code would read a draft saved here with the six-step numbering and ignore levels given to numbers. Confirmed profiles would be unaffected.
- The two people questions record an answer only. Inviting someone still happens in the Home Profile.

## 4. Checks

- `test/home-discovery-three-steps.test.js`, plus the existing Discovery and Home Profile tests, with PostgreSQL for persistence and permissions.
- `scripts/qa/home-discovery-three-steps-e2e.mjs`: the real `/discovery` and `/profile` routes, signed in as owner, co-buyer and Realtor, against a throwaway PostgreSQL.
- `scripts/visual/discovery-e2e.mjs`, `discovery-journey-e2e.mjs` and `profile-e2e.mjs` in a browser. `discovery-screens.mjs` takes the screenshots in `screenshots/three-steps/`.
