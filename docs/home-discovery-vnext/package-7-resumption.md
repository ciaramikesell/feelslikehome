# Package 7: resuming it

29 December 2026. A plan only. Nothing starts until VNext is released or deliberately set aside.

## What the repository calls Package 7

"Evidence & Match" was **Package 5**, and it is live ([#227](https://github.com/ciaramikesell/feelslikehome/pull/227), [#228](https://github.com/ciaramikesell/feelslikehome/pull/228), [#229](https://github.com/ciaramikesell/feelslikehome/pull/229), [#230](https://github.com/ciaramikesell/feelslikehome/pull/230)). **Package 7 is "Unified acquisition + native OCR"**, also called Share Once: one way to add a home from a link, text, a typed address or screenshots, with one review before anything is saved.

Its documents are on the unmerged branch `claude/adoring-meitner-ywmw55` (`docs/property-intelligence/delivery-sequence.md` and `share-once-implementation-plan.md`, sections R1 to R4 and R11). They mark it "Ready for approval". No record of the approval itself, and no written scope for further work on evidence completeness or Match, was found. **The founder needs to confirm which is meant.**

| Half | What | Needs first |
| --- | --- | --- |
| Web | One Add Home review screen, clear fallbacks, adding screenshots without reading them | Packages 2, 4 and 5, which are merged |
| Native | iPhone share sheet with several images, text read on the device | Results of the phone test, Apple signing, approval of the App Group capability |

## Order

1. **Re-check the plan against main after VNext.** It was written on 15 December, before the VNext feature list, None, Home Profile and the new look. Update it, and move the documents to main.
2. **Agree the rules that touch Match.** Every fact is confirmed by the buyer first. Unknown is never No. A listing that does not mention a garage does not prove there is none. "Energy-efficient" as a marketing word is not evidence. The scoring method does not change.
3. **Build the web half** behind its own flag, tested on `flh-preview` with invented listings and no paid keys.
4. **Founder acceptance**, then its own release.
5. **Native half**, once the phone test and Apple approval exist.

## Approvals it will need

- Confirmation of the scope above.
- Whether explicit facts may ever be applied without confirmation. The default is no.
- An enforced limit on paid property lookups before any more are turned on.
- Legal review of storing listing text and screenshots, before release.
- The App Group capability, for the native half.

If the founder means a deeper evidence and Match redesign instead, that needs a short written scope first. It could change scores, so it should be reviewed as a scoring change.
