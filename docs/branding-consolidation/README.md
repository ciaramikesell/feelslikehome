# Branding consolidation

The founder's choices for PR #232. Nothing here is built yet, and #232 stays unmerged.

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
