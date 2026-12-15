# Share Once phone test (founder-operated)

**Goal:** find out exactly what the Zillow, Realtor.com, Redfin and Homes.com apps, and Safari, hand to FLH's Share Extension. No guessing. About **20 minutes** on one iPhone, after a one-time Xcode install.

**Status:** the diagnostic is built on branch `claude/adoring-meitner-ywmw55` (approved 2026-12-15). It is **Debug-only and off by default**. It has not been compiled here: this environment has no Xcode or Swift toolchain. Your first Xcode build is its first compile.

---

## 1. Why a diagnostic is needed

The shipped Share Extension can't report what it receives (`ios/App/ShareExtension/ShareViewController.swift`):
- It logs only "loaded", "URL extracted / not extracted" and whether the handoff was accepted. It records no item types.
- Its activation rule accepts only a URL or text, so it isn't even offered for screenshots.

## 2. What the diagnostic does, and doesn't do

| | |
|---|---|
| **Shows** | A one-screen report per share: item and attachment counts; every attachment's **type identifiers**; for links, **scheme and domain only** plus path-segment count and whether a query or fragment exists; for text, **character, line and link counts** and the **domains** of links inside it; for images, **representation (file/data), pixel size and file size**; title and message text lengths; date, iOS version and "iPhone" |
| **Never** | Full links, paths, listing text, images, file names, device identifiers, or anything about you |
| **Does not** | Open FLH, make network requests, write files, use settings storage, log, or keep any history. The report exists only on screen; **Copy report** puts it on the clipboard only when you tap it |
| **Where it exists** | Only in a **Debug** build of the ShareExtension with the local switch on. Release and App Store builds can't compile it (tests pin this). The share sheet shows it as **"FLH Share Test"**, so you can tell it's on |

Files: `ios/App/ShareExtension/Diagnostics/` (report logic, screen, switch, diagnostics `Info.plist`). Tests: `test/ios-share-diagnostics.test.js` (Node) and `ios/App/ShareExtension/Tests/ShareDiagnosticsReportTests.swift` (Swift, runs on your Mac).

Example report:
```
FLH share diagnostics v1 · 2026-12-16 02:04 UTC · iOS 26.2 · iPhone
items: 1 · attachments: 2
item 1 · title: none · message text: 41 chars
  #1 types: public.url
     url · https · host www.example-portal.com · 3 path segments · query: yes · fragment: no
  #2 types: public.plain-text
     text · 41 chars · 1 lines · web URL hosts inside: www.example-portal.com · other links: 0
Metadata only: no listing text, full links, images or personal details.
```

## 3. Signing: possible blockers (identified, nothing changed)

The diagnostic adds **no capability, entitlement, App Group, bundle ID or signing setting**. The project already commits automatic signing with Team `QCQYKZVAC8` for both targets. The blockers below are the ones `docs/native-device-qa.md` already anticipates.

| # | Possible blocker | How you'd see it | What to do (needs your separate approval if it changes signing) |
|---|---|---|---|
| S1 | Your Xcode Apple ID isn't in team `QCQYKZVAC8`, or lacks permission to register App IDs and devices (Account Holder/Admin, or "Access to Certificates, Identifiers & Profiles") | "No account for team" / "not permitted to register" | Sign in with the right account in **Xcode → Settings → Accounts**; don't switch teams |
| S2 | Explicit App ID `app.feelslikehome.mobile.share` was never registered (the earlier runbook still owes this) | "Failed to register bundle identifier" or a provisioning error on **ShareExtension** | Let automatic signing register it, or register it in the Developer portal. **Stop and tell me if the ID is "not available"**; don't rename it |
| S3 | Associated Domains capability on `app.feelslikehome.mobile` (main app) | A provisioning error on **App** | Automatic signing enables it on a paid team. The diagnostic doesn't need Universal Links, but the app still signs with them |
| S4 | iPhone not registered to the team | "Device not registered" | Automatic signing registers it when you Run |
| S5 | Developer Mode off (iOS 16+) | Xcode says the device needs Developer Mode | iPhone **Settings → Privacy & Security → Developer Mode → On**, then restart |
| S6 | Untrusted developer on first launch | "Untrusted Developer" | iPhone **Settings → General → VPN & Device Management** → trust the developer app |

If anything else appears, take a screenshot of the Xcode error and stop.

## 4. Install (one time, about 15 minutes)

On your Mac, in Terminal:
```bash
cd ~/path/to/feelslikehome
```
```bash
git fetch origin claude/adoring-meitner-ywmw55 && git checkout claude/adoring-meitner-ywmw55
```
```bash
npm ci
```
```bash
npx cap sync ios
```
**Turn the diagnostic ON.** This creates one git-ignored file; nothing tracked changes:
```bash
printf 'FLH_SHARE_DIAGNOSTICS = YES\n' > ios/App/ShareExtension/Diagnostics/ShareDiagnostics.local.xcconfig
```
Then:
1. Open `ios/App/App.xcodeproj` in Xcode and wait for packages to finish resolving.
2. Connect and unlock the iPhone, trust the Mac, and select the iPhone as the run destination with the **App** scheme.
3. **Product → Clean Build Folder**, then **Product → Run**. Fix any S1–S6 item if it appears.
4. On the iPhone, open any web page in Safari → **Share** → scroll the app row to **More** → **Edit** → turn on **FLH Share Test** (and move it near the front).

*(Optional, on the Mac: `cd ios/App/ShareExtension && swift test` runs the report's privacy unit tests.)*

## 5. The test (about 13 shares)

Open **Notes**, start one note, and paste each report under a heading you type.

For each of **Zillow, Realtor.com, Redfin, Homes.com**:
1. **Share button.** Open any active listing → **Share** → **FLH Share Test** → **Copy report** → **Done**. Paste under "*App*: share button".
2. **Photos, 3 screenshots.** In that listing take 3 screenshots (header, description, facts). In **Photos**, tap **Select**, pick those 3 → **Share** → **FLH Share Test** → **Copy report** → **Done**. Paste under "*App*: Photos ×3".
3. **Selected text (if the app allows it).** Press on the description to select text → **Share** → **FLH Share Test** → copy and paste. If you can't select text, write "can't select".

Once, in any app:

4. **Screenshot editor.** Take 2 screenshots quickly, tap the thumbnail, then **Share** (top right) → **FLH Share Test** → copy and paste under "Screenshot editor".

In **Safari**:

5. Open a listing on **two** of the four sites → **Share** → **FLH Share Test** → copy and paste under "Safari: *site*".

Then paste the whole note into our chat.

## 6. Turn it OFF afterwards (required)

```bash
rm ios/App/ShareExtension/Diagnostics/ShareDiagnostics.local.xcconfig
```
In Xcode: **Product → Clean Build Folder**, then **Product → Run** once more. The share sheet shows **Feels Like Home** again, and sharing a link opens FLH as before.

**Full removal (after the test, separate change):** delete `ios/App/ShareExtension/Diagnostics/`, `test/ios-share-diagnostics.test.js` and `Tests/ShareDiagnosticsReportTests.swift`. Then restore three ShareExtension Debug settings in `project.pbxproj` (`baseConfigurationReference`, `INFOPLIST_FILE = ShareExtension/Info.plist`, `SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG`) and remove the Diagnostics group and build-file lines. A single `git revert` of the diagnostic commit does all of this.

## 7. What it settles
- Whether each portal app shares a URL only, URL plus title or message, or more.
- Whether Photos and the screenshot editor deliver all screenshots in one share, and as files or data, PNG or HEIC.
- Whether any app shares selectable description text.
- Whether Safari delivers a web-page item: the precondition for any later Safari page capture.
