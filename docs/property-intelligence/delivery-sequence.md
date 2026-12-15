# Property Intelligence and Share Once: delivery sequence

**Status:** 2026-12-15.
- **Authorised and built:** package 1 (debug-only diagnostic).
- **Prepared for separate approval:** packages 2–7.
- **Principle:** web-based property intelligence never waits for native signing or device testing.

## 1. Packages and dependencies

```
Track W (web, starts now)                          Track N (native, starts when signing works)
2 Design Foundation ─────────────┐                 1 Diagnostic (built) ──► phone test results
3 PR #211 review & merge ──┐     │                         │
4 Deterministic extraction ┼─► 5 Evidence + Match ─┬──────────┴──► 7 Unified acquisition + native OCR
                           │                       ├─► 6 Destination intelligence
                           └──── conditional RentCast enrichment (inside 5/7) ─┘
```

| # | Package | Status | Hard dependencies | Can run in parallel with | Effort **[estimate]** | Blocks |
|---|---|---|---|---|---|---|
| **1** | Debug-only Share Extension diagnostic | **Built** on `claude/adoring-meitner-ywmw55`, off by default | Your Xcode signing (S1–S6 in `share-once-phone-test.md`) only to *run* it | Everything | done | The capture design in 7 (types, formats), not its web parts |
| **2** | Design Foundation | Ready for approval (`design-foundation-package.md`) | None | 3, 4, 5, 6, 1 | 3–4 days | The UI of 7 |
| **3** | PR #211 import reliability | Open **draft**, mergeable, last updated 2026-12-08; not modified here | Your review; re-verify on current `main` | 2, 4 | 0.5–1 day (re-verify, review fixes, merge, Production check) | 5's RentCast steps and 7's import flow, which both build on `HomeModal` lookup generations |
| **4** | Deterministic extraction v2 | Ready for approval (plan §R5) | None (pure JS) | 2, 3 | 5–7 days | 5, 7 |
| **5** | Property Evidence + Match integration | Ready for approval (plan §R8, §R10) | 4; 3 merged before its RentCast and lookup changes land; D3 | 2, 6 (partly) | 3–4 days, plus 2–3 days for the conditional RentCast enrichment (§R7) | 7 |
| **6** | Personalised destination intelligence | Ready for approval (PI-0 Package 1 step 1, plan §R9) | Address-established rule from 5 (a small shared helper; can be written first inside 6) | 2, 3, 4 | 2 days | — |
| **7** | Unified acquisition + native OCR | Ready for approval (plan §R1–R4, §R11) | **Web part:** 2, 4, 5. **Native part:** phone test results, App Group capability approval (a new signing capability → separate approval), 1's signing working | — | 10–14 days (web 5–7, native 5–7) | Release |

## 2. Suggested order of approvals (fastest path)

1. **Now, in parallel:** approve **2 (Design Foundation)** and **4 (Extraction v2)**. Re-verify and review **3 (PR #211)**.
2. **When 4 lands:** approve **5 (Evidence + Match, with conditional RentCast)** and **6 (Destinations)**.
3. **When the phone test results arrive:** approve the native half of **7**, including the App Group capability.
4. **When 2 and 5 land:** build the web half of **7** (review screen, fallbacks, Add screenshots on the web without OCR).
5. **Device QA**, counsel sign-off (plan §R12), then release.

Web packages 2–6 deliver value to buyers on their own: better pasted-text and URL imports, fewer Unknowns, destination times. They don't wait for native work.

## 3. Package 3: PR #211 review and resolution plan

PR #211 fixes issue #162: one property's lookup data could be saved on another. Draft, `claude/busy-bardeen-eoz9u2` → `main`, 21 files, mergeable at last check.
1. Update its branch from current `main` and re-run `npm test` and `npm run build`. If anything conflicts, it's fixed **on that PR's branch**, after your go-ahead.
2. Re-run its two QA scripts (cross-property 12/12, lookup efficiency 16/16) against the updated head.
3. You review the "Bring them along / Start fresh / Keep A" wording and the held-save copy.
4. Mark it ready, merge, verify Production, then close #162.

Not modified in this session (no unrelated PR changes).

## 4. Usability target clarified

**"Three or fewer confirmations per property" is a usability goal, not a cap.** Unresolved questions are ordered by the buyer's preferences:
- **Must Have** first, then **Important**, then **Nice to Have**.
- In each tier, criteria that change the Match result most come first.
- Questions that touch no selected criterion come last, under "More we found".

**No useful evidence is ever discarded or hidden to meet the number.** Everything found stays available under "Review more", keeps its source and date, and can be answered later from the home's page.

## 5. Approved product directions recorded
- **Conditional RentCast enrichment** (plan §R7): both endpoints remain. Each request is made only when its result can fill a missing, relevant or stale field.
- **Design Foundation direction** (fonts, self-hosting, V9 palette, one token system, accessible components, incremental migration).
