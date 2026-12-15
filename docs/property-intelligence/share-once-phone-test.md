# Share Once phone test (founder-operated)

**Goal:** find out exactly what the Zillow, Realtor.com, Redfin and Homes.com apps, and Safari, hand to FLH's share extension, without guessing. About **20 minutes** on one iPhone.

## Why a diagnostic build is needed

The current Share Extension **cannot report what it receives** [code: `ios/App/ShareExtension/ShareViewController.swift`]:
- It logs only "Share Extension loaded", "Usable URL extracted" / "No usable web URL extracted" and whether the handoff was accepted. It never logs item types.
- Its activation rule accepts only a URL or text, so **FLH doesn't appear in the share sheet for screenshots at all**.

Reading Console logs would therefore not answer the question.

## The diagnostic mechanism (to be built after approval; about half a day)

- A **Debug-only build setting**, `FLH_SHARE_DIAGNOSTICS`, which the Release configuration never sets.
- With it on, the extension:
  1. uses a diagnostics `Info.plist` whose activation rule accepts everything (`TRUEPREDICATE`, allowed in development builds; a test keeps it out of Release);
  2. **does not open FLH**. It shows a one-screen report and a **Copy report** button.
- **The report holds metadata only: no listing text, no URL paths, no images.**

```
FLH share diagnostics v1 · 2026-12-16 21:04 · iOS 26.2 · iPhone 15
items: 1 · attachments: 3 · attributedContentText: 38 chars
#1 public.url · host=www.example-portal.com · path segments=4 · query=yes
#2 public.plain-text · 112 chars · 2 lines · URLs inside: 1
#3 public.png (also public.image) · file · 1179×2556 · 1.9 MB
```

- The source app isn't known to the extension (iOS doesn't say), so you label each report as you paste it.
- Implementation outline: enumerate `inputItems` → `attachments` → `registeredTypeIdentifiers`. For URLs record only scheme, host and counts. For text record only lengths and counts. For images read only size and dimensions via ImageIO properties (no decoding). Then a `UITextView` plus a copy button.

## What you need
- Your Mac with Xcode, with the Apple Developer Team selected for **App** and **ShareExtension**. This is the signing step `docs/ios-share-extension.md` already lists.
- Your iPhone connected once to install the Debug build (**Product → Run** with the "App (Share Diagnostics)" scheme we'll add).
- The four portal apps installed, and Notes.

## Steps (copy each report into one Notes note under a heading)

For each of **Zillow, Realtor.com, Redfin, Homes.com**:
1. **Share the listing.** Open any active listing → **Share** → **Feels Like Home** → **Copy report** → paste under "<App>: share button".
2. **Share from Photos.** In that listing, take **3 screenshots** (description, facts, header). Open **Photos**, select those 3 → **Share** → **Feels Like Home** → **Copy report** → paste under "<App>: Photos ×3".
3. **Screenshot editor (one app is enough).** Take 2 screenshots, tap the thumbnail, tap **Share** → **Feels Like Home** → **Copy report** → paste under "Screenshot editor".
4. **Selected text (optional).** Try to select part of the description. If the app allows it, tap **Share** → **Feels Like Home** → **Copy report**.

For **Safari**:
5. Open the same listing on **two** of the portal websites in Safari → **Share** → **Feels Like Home** → **Copy report** each time.

Then paste the whole note into our chat. That's it: **about 13 shares**.

## What it settles
- Whether each app shares a URL only, a URL plus title or message, or more.
- Whether Photos and the screenshot editor deliver all selected screenshots in one share, and in what format (PNG or HEIC, file or data).
- Whether any app shares selectable description text.
- Whether Safari delivers a web page item (the precondition for any later Safari page capture).

## Privacy
- Reports contain no listing content, no full URLs and no images.
- The diagnostics build is never submitted to TestFlight or the App Store. A test asserts that the Release configuration excludes it.
