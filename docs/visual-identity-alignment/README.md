# Visual identity alignment

One brand across the public site, onboarding and the signed-in app. Styling only: no change to scoring, Match meaning, permissions, flags, schema, API contracts, native code or the structure of onboarding.

Before/after pairs are in [`screenshots/`](screenshots) (local build, sample data; map tiles need a Google key, so the Map pair shows its empty state).

## Tokens

`src/styles/foundation.css` stays the only palette. The app tokens in `globals.css` are now aliases of it.

| Colour | Role |
|---|---|
| Cream `#FAF5EA` | Page background |
| Forest `#183F33` | Text, primary buttons, links, active tabs (`--accent`) |
| Powder blue `#D7E7F3` | Selected state (`--selected`), complementary panels |
| Honey `#F0C681` | Highlights, Nice to have, "still unanswered" |
| Brick red `#AD392C` | Hearts, favourites, hero emphasis |

`--brick` did several jobs at once. It is now split by role: `--accent` (actions), `--negative` (errors, misses, cons, delete) and `--flh-color-tomato` (hearts, emphasis). `--peach` and `--blue` are gone.

Headings use Bricolage Grotesque; body and interface use Figtree, both self-hosted.

## Shared components

- `BrandLogo` (new, in `ui.jsx`): the existing mark plus the existing wordmark. Home Discovery and Home Profile use it in place of plain text.
- The signed-in header now shows the mark beside its wordmark.
- `matching.js` and `constants.js`: display colours only. Weights and logic are untouched.
- Homepage: three compact sections. 1440 px height 2,575 → 1,877; 390 px 2,353 → about 2,060. Copy and markup are unchanged.
- One wording change: the Home Facts legend says "Amber outlines" instead of "Terracotta outlines", to match the new colour.
- The offline page and browser theme colour match. The service-worker cache name moved to `v2`, so installed copies pick up the new offline page.

## Kept as it was, for founder review

1. **Wordmark faces.** Three exist today: Cormorant Garamond (app header), Fraunces (sign-in, onboarding, Discovery, iPhone) and Source Serif 4 (homepage, Realtor page).
2. **Logo colour.** The logo is terracotta `#B95332`; app icons use `#C1592F`; brand brick is `#AD392C`. On cream, "Home" in the wordmark measures 4.44:1 (logos are exempt from the contrast rule).
3. **Property address faces.** Source Serif 4, DM Sans (My Homes cards) and Fraunces (Home Detail).
4. **Touring's four local `--tx-*` values** (decision D1a).
5. **iPhone rounded corners and the share-tutorial mock**, which imitate iOS.
6. **Scores and labels baked into the marketing photos.**

Google Fonts is still loaded, only for items 1 and 3.
