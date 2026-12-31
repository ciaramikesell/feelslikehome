# Branding consolidation

The founder's choices for PR #232, and what is left to build.

**30 December 2026:** all of it is built. [#241](https://github.com/ciaramikesell/feelslikehome/pull/241) applied these choices to Home Discovery, and the branding follow-up gave every other surface the same look (`src/styles/look.css`). #232 was not merged: it conflicted with main and restyled the same screens a second way.

"Now" is #232's code on local sample data. "Proposed" is the same page with the change previewed in the browser.

| Choice | Rule | Change needed in #232 |
| --- | --- | --- |
| Logo | The house mark plus one wordmark, on every surface | App header and public pages switch to the sign-in wordmark |
| Logo red `#B95332` | Used only by the logo; never replaced by the interface colour | None |
| App icon | Kept exactly as it is | None |
| Brick `#AD392C` | Hearts, favourites and emphasis in the interface; never the logo | None |
| Addresses | Figtree everywhere | Three address typefaces become one |
| App header | Keeps the compact house mark | None; #232 already has it |
| Headings | Bricolage Grotesque | None |

![Logo: now and proposed](logo.jpg)
![Addresses: now and proposed](addresses.jpg)
![Logo red and interface brick](reds.jpg)

## Decided

- **Wordmark:** Fraunces, as sign-in already shows it, in `#B95332`. This is the one wordmark on every surface.
- **App icon:** unchanged. It and the browser tab icon keep `#C1592F`, so they stay slightly different from the logo in the app.
- **House mark, brick, Figtree and Bricolage Grotesque:** as in the table.

## Notes

- Fraunces is wider than the current header typeface, so the preview sets the header wordmark at 38 px instead of 48 (30 instead of 39 on phones). No page scrolled sideways at 1440 or 390 px.
- Fraunces is self-hosted, and nothing requests Google Fonts any more.

## Where #232's work went

From `5c92f98`, which stays readable at `refs/pull/232/head`.

| Surface | Result |
| --- | --- |
| Homepage and Realtor page | #232's palette, type and three compact homepage sections, with the wordmark in Fraunces |
| Sign-in, sign-up, password pages | Palette and headings |
| App header | The house mark beside the Fraunces wordmark. The approved Home Discovery VNext header keeps the wordmark alone |
| Rentals, investments, and every signed-in screen without VNext | The same look as VNext: forest for actions, negative red for errors, brick for hearts, Figtree addresses |
| Older Discovery and rental onboarding | Logo, headings and palette |
| Installed app | Manifest and theme colours, offline page, and shell cache `v2` so installed copies update. The app icon does not change |
| Wording | "Amber outlines" in Home Facts |
| Tests | `test/visual-identity-alignment.test.js` |

Left out: #232's Match tints and its colours for the logo's names. The approved VNext values stand.

## Where #233's work went

VNext replaced its onboarding. Two small items were left, neither about branding:

- **Homepage examples:** VNext offers all four features the homepage shows, so nothing needs to change.
- **The install banner** stays away from VNext onboarding (#241). The rental setup still shows it.
