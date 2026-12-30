# Branding consolidation

The founder's choices for PR #232, and what is left to build.

**29 December 2026:** [#241](https://github.com/ciaramikesell/feelslikehome/pull/241) applies these to Home Discovery and, with VNext on, to the signed-in Home to Buy, Realtor and invitation screens. The rest is listed under "Still to build". #232 itself should not be merged: it conflicts with main and restyles the same screens a second way.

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

Building this in #232 still needs a go-ahead.

## Notes

- Fraunces is wider than the current header typeface, so the preview sets the header wordmark at 38 px instead of 48 (30 instead of 39 on phones). No page scrolled sideways at 1440 or 390 px.
- Once settled, Fraunces can be self-hosted and the Google Fonts request removed.
- `test/my-homes-visual-refresh.test.js` pins the current header typeface and changes with it.

## Still to build

From #232 (`5c92f98`), not in main or #241. Best done as one new, small change from main after VNext, copying from that commit. It stays readable at `refs/pull/232/head` after the PR is closed.

| Surface | What is outstanding | Where in #232 |
| --- | --- | --- |
| Homepage and Realtor page | Palette, Bricolage and Figtree, three compact homepage sections. The wordmark must become Fraunces, which #232 does not do | `globals.css`, `test/public-landing.test.js`, `test/realtor-public-landing.test.js` |
| Sign-in, sign-up, password pages | Palette and headings. The wordmark is already Fraunces | `auth/AuthShell.jsx`, `auth/AuthHelpers.jsx` |
| App header | The compact house mark beside the wordmark. VNext's header has the Fraunces wordmark and no mark, and was approved that way on the Preview, so confirm before changing it | `AppShell.jsx`, `ui.jsx` |
| Signed-in screens without VNext: rentals, investments | Fraunces wordmark, Figtree addresses, and the old terracotta split by role: forest for actions, negative red for errors, brick for hearts | `globals.css`, `ui.jsx`, `constants.js`, `matching.js` (colours only) |
| Installed app | Manifest and theme colours, offline page, and the service worker cache moved to `v2` so installed copies update. The app icon does not change | `manifest.webmanifest`, `offline.html`, `sw.js`, `layout.js` |
| Older Discovery and rental onboarding | Logo and headings | `neighborhood-desk/` |
| Wording | "Amber outlines" instead of "Terracotta outlines" in Home Facts, with its colour | `HomeFacts.jsx` |
| Fonts | Self-host Fraunces and drop the Google Fonts request | Not in #232 |
| Tests | Palette, font, logo and contrast checks | `test/visual-identity-alignment.test.js` |

From #233, two small items that VNext does not replace:

- **Homepage examples** should be features Discovery offers. #233 swaps Soaking Tub for Eat-in Kitchen and Mature Trees for Home Office. VNext offers all four, two of them under More options, so this is optional.
- **The install banner** stayed away from all onboarding. #241 does this for VNext. The rental setup still shows it.
