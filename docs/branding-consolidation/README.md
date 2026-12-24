# Branding consolidation

Five founder choices for PR #232. Proposed: nothing here is built, and #232 waits for the founder's review of the comparisons.

"Now" is #232's code on local sample data. "Proposed" is the same page with the change previewed in the browser.

| Choice | Rule | Change needed in #232 |
| --- | --- | --- |
| Logo | The house mark plus one wordmark, on every surface | App header and public pages switch to the shared wordmark |
| Logo red | Used only by the logo; never replaced by the interface colour | One value everywhere, once confirmed below |
| Brick `#AD392C` | Hearts, favourites and emphasis in the interface; never the logo | None |
| Addresses | Figtree everywhere | Three address typefaces become one |
| App header | Keeps the compact house mark | None; #232 already has it |
| Headings | Bricolage Grotesque | None |

![Logo: now and proposed](logo.jpg)
![Addresses: now and proposed](addresses.jpg)
![Logo red and interface brick](reds.jpg)

## To confirm

1. **The original artwork.** The repository has no original logo file, only versions drawn in code. The wordmark appears in Fraunces, Source Serif 4 and Cormorant Garamond. Fraunces is proposed because sign-in, onboarding, Discovery and iPhone already use it. The founder's original file settles it.
2. **The original red.** Inside the app the logo is `#B95332`; the app icon and browser tab use `#C1592F`. The check badge also differs: `#68795F` and `#74804F`. Changing the iPhone icon needs an App Store release.

## Notes

- Fraunces is wider than the current header typeface, so the preview sets the header wordmark at 38 px instead of 48 (30 instead of 39 on phones). No page scrolled sideways at 1440 or 390 px.
- Once settled, Fraunces can be self-hosted and the Google Fonts request removed.
- `test/my-homes-visual-refresh.test.js` pins the current header typeface and changes with it.
