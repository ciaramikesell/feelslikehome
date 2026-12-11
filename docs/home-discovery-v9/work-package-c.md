# Home Discovery V9 — Work package C: the permanent Home Profile

The Home Profile (`/profile`) is where a buyer's confirmed preferences live after Home Discovery. It is not onboarding. It shows one participant's own confirmed preferences for the selected search. Each section is edited in place, and Discovery stays optional. Like the rest of V9 it sits behind `FLH_HOME_DISCOVERY_V9`; with the flag off, nothing here is reachable and every existing screen is unchanged.

## 1. Destination and access

| Who | What happens |
|---|---|
| Flag off | `/profile` renders the app's not-found page; no nav entry appears; `/dev/profile` is 404 in production. |
| Buyer, onboarding unfinished | Redirected to `/onboarding`, as every V9 route does. |
| Buyer, purchase search | Their own Home Profile for the **active search** (`resolveActiveSearch`). Switching searches switches the profile; nothing is shared between searches. |
| Invited co-buyer | Their own Home Profile on the shared search: their own row in `search_member_priorities`, their own private destinations. Intent comes from the owner's search, as in Discovery. |
| Realtor, or anyone not owner/co-buyer | Redirected to `/homes`. Realtors never see or edit buyer preferences here. |
| Renter (non-purchase intent) | Redirected to `/search`; the profile is purchase-only, as Discovery is. |
| No search | Redirected to `/homes`. |

**Entry points (flag on, buyer workspace, purchase intent only):**
- A "Home Profile" link in the desktop utility nav, after My Search.
- "My Home Profile" in the native search-context sheet.
- A Home Profile card at the top of My Search.

The nav is not otherwise redesigned.

**After Discovery:** `DISCOVERY_COMPLETION` now points to `/profile?reveal=1`. Once confirmation succeeds and onboarding is finished, Discovery hands off to the reveal on its own, and the "See my Home Profile" button stays as a fallback. WPB's recovery, idempotency and conflict handling are unchanged. The confirmed screen is still what a lost-response recovery lands on.

**Never forced:**
- **"Save a home first" buyers** get an empty profile with a neutral name, "Discover my preferences" (optional), and an "Add feature" button.
- **Returning buyers** can walk through Discovery again voluntarily.
- **An unfinished Discovery draft** shows a "Continue Discovery" banner. It stays private and is never overwritten.

## 2. The personalized reveal

The hero has:
- the name;
- a one-line description;
- one inspirational photo, captioned "A little inspiration for your search. This home is not a listing.";
- **Save a home** (`/homes?add=1`) as the primary action;
- "My touring guide", labelled *Coming later* (a span, not a button).

With `?reveal=1`, a dismissible notice also explains that Match now uses the choices, and that Unknown never counts against a home.

**The rule** (`homeProfilePersonalization`, `src/lib/homeProfile.js`) is deterministic and transparent:
- Every approved preset belongs to exactly one theme.
- A theme scores the sum of its features' level weights: Must Have 3, Important 2, Nice to Have 1.
- Custom features, essentials and location are ignored.
- The top theme gives the name. The top three themes give the description: "A home with room to X, Y and Z."
- Ties keep table order.
- With fewer than 3 themed features the neutral fallback is used: **"A home that’s taking shape"**.

The rule never produces:
- percentages or scores;
- AI text;
- inferred demographic, household or financial traits;
- any effect on Match.

"Why this name?" shows the rule and the features behind it.

| Name | Phrase | Features |
|---|---|---|
| The everyday retreat | unwind | Private primary bathroom, Walk-in closet, Fireplace, Swimming pool, A waterfront setting |
| The gathering place | gather | Countertop seating, Peninsula / island, Eat-in kitchen, Designated dining room, Guest bedroom |
| The home that works | work | Home office, Workshop |
| The open-air home | enjoy the outdoors | Windows overlooking the yard, Open lawn, Fenced yard, Space for gardening, Patio or deck |
| The character home | savor the details | Original details, High ceilings, Large windows, Hardwood floors, Exposed brick or beams |
| The easy-living home | live easily | Walk-in pantry, Mudroom, Garage (attached or detached), Single-floor living, Main floor bedroom, ADA accessibility |
| The flexible home | spread out | Playroom, Full / Finished / Walkout basement |

The Figma's "The everyday retreat" was illustrative. The preview fixture, a buyer weighted toward kitchen and dining features, deterministically reads "The gathering place".

**Photo (temporary):** `public/images/Warm Cottage.png`, the existing licensed FLH welcome photograph and the founder-approved temporary Welcome image. It is used here unchanged as the temporary Home Profile hero. The Figma hero (a living room) has not been delivered as a file, so nothing was extracted. One photo is shown for every profile; there is no per-theme photography yet (see §8).

## 3. Editing and saving

Each section has its own **Edit**, and one section is edited at a time: the other Edit buttons step aside, and an attempt to change another section is refused with a message rather than silently dropped.

**The save boundary:**
- Nothing changes until **Save**. **Cancel** discards the edit.
- A save is never claimed before it succeeds.
- Leaving with unsaved changes triggers the browser's warning.

| Section | Editor | Rules |
|---|---|---|
| Search essentials | `SearchEssentialsFields`, extracted from Discovery Step 1 and shared | Firm = Must Have, Flexible = Important. Lot size and garage capacity follow the existing flexible behavior. Blank = no requirement. |
| Location | Discovery's `NeighborhoodScreen`, reused | Settings and amenities are unscored context. Confirmed scored location criteria are kept and listed. Destinations are private; driving times are not checked; no geocoding or routing. On desktop the editor takes the full width while open. |
| Home Collection | `HomeCollection` panel (Must Have / Important / Nice to Have) plus "Add feature" | Desktop drag and drop, keyboard menu, phone tap-to-move. Catalog and custom features join Important. Removal is undoable and becomes "don't care", never a dislike. Discovery's dedupe, garage alternatives, the Mudroom gate and custom wording apply unchanged. There is no permanent Fresh Picks tier. On a phone, a collection over 12 features opens with Important and Nice to Have folded, and a sticky save bar appears while editing. |

### How a save works (no new table, no migration)

Edits apply Discovery's pure draft operations to an in-memory draft built from the confirmed document (`startProfileEdit`). Discovery's own planner (`planHomeDiscoveryConfirmation`) then produces the document to save. Match and Compare therefore read exactly what Discovery would have written, and parity is tested.

- **Essentials, location settings and the collection:** a compare-and-swap on the participant's own `search_member_priorities` row (`writeConfirmedPrioritiesIfUnchanged`). The `UPDATE … WHERE updated_at = <read value>` relies on the existing `smp_set_updated_at` trigger. With no row yet, the write is an `INSERT`, and a unique violation counts as a miss. RLS limits writes to the participant's own row.
- **Destinations:** the existing private path, `save_home_discovery_draft` followed by the atomic `confirm_home_discovery_draft` from WPB, which writes the document and `home_discovery_private_context` together. If the buyer has an unfinished Discovery of their own, which also holds destinations, this path is refused with an explanation and a **Continue Discovery** button, and the draft is never replaced. Other sections still save.

**Integrity:**
- **Concurrent edits:** if the row changed since it was read (another tab, My Search, Discovery), the save plans again on top of the latest document. A change to a *different* preference is merged. A change to the *same* preference opens the shared conflict chooser ("Saved elsewhere" vs "Your edit"). Nothing is written until the buyer chooses and saves.
- **Failures:** a failed save writes nothing and keeps the edit on screen. The message says Match still uses the previous preferences.
- **Lost response:**
  - The next round reads what is stored. If the change is already there, it reports "Already saved" without writing again.
  - If the connection stays down, the buyer sees "We couldn’t hear back, so your changes may already be saved", and a retry never saves twice.
  - Lost destination confirmations are recovered through the existing confirmation status check.
- **Unknown ≠ mismatch, and drafts don't affect Match:** Match reads only confirmed documents, so nothing about Match changes.
- **Known nuance (as in Discovery):** if the same feature's level changed elsewhere and the buyer resolves the conflict with "Your edit", the merge keeps the level they chose. With no conflict, untouched features keep the latest stored level.

## 4. Search Team

The team section is built on the existing participant data (`getSearchPeople`, `listRealtorInvitations`) and existing actions (`YourPeople`'s people sheet and co-buyer invite) through a new optional `renderSummary` prop. It shows:
- the co-buyer: invite, or names with **Manage**;
- the Realtor: joined (with "suggests homes; can’t change your preferences"), invitation pending, or join requests;
- the line "Co-buyers have their own Home Profiles and Match results."

There are no blended scores, no new permissions, no billing and no invented participants. Preview fixtures label their people "(sample)".

## 5. Sharing and the touring guide

Both stay in their Figma positions, labelled *Coming later*, and neither is a button. Sharing uses the outlined secondary treatment. Its note says destinations, addresses and private notes will never be included. There is no public URL.

## 6. Reusable pieces

- `SearchEssentialsFields` (Discovery Step 1 and the profile).
- `ConflictChoice` now takes an optional `copy` prop.
- `HomeCollection` gains `actions` and `hint` props.
- `Masthead` accepts `children` (profile nav).
- `YourPeople` accepts `renderSummary`.
- Pure model: `src/lib/homeProfile.js`. Data access: `src/lib/supabase/homeProfile.js`. Client services: `src/components/profile/profileServices.js`.

## 7. Verification

| Check | Command |
|---|---|
| Unit (all) | `npm test` |
| Profile rules | `node --test test/home-profile.test.js` |
| Real PostgreSQL | `FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node --test test/home-profile-db.test.js` |
| Browser, the profile | `node scripts/visual/profile-e2e.mjs <base>` |
| Browser, Discovery (regressions) | `node scripts/visual/discovery-e2e.mjs <base>` and `discovery-journey-e2e.mjs <base>` |
| Screenshots and target / overflow audit | `node scripts/visual/profile-screens.mjs <base> docs/home-discovery-v9/screenshots [width]` |

The preview (`/dev/profile`, 404 in production) uses an in-memory compare-and-swap store with the same rules.

**Fixtures (`state=…`):**
- `revealed`
- `returning`
- `empty`
- `few`
- `draft`
- `cobuyer`
- `team`
- `large`

**Trouble switches (`<html>` attributes):**
- `data-nd-preview-save-fails`
- `data-nd-preview-save-response-lost`
- `data-nd-preview-offline-after-loss`
- `data-nd-preview-edit-elsewhere`
- `data-nd-preview-other-edit-elsewhere`

**Screenshots:** `docs/home-discovery-v9/screenshots/profile-*.png`. These are 15 states at 320/375/390/430/768/1280. 375 and 1280 are stored at 2×; the other widths at 1× to keep the repository small.

## 8. Prelaunch checklist (additions in bold)

- Licensed photography for the six neighborhood settings and the 12 presets still on icons (WPB decision).
- **A delivered, licensed Home Profile hero photograph, or one per theme, to replace the temporary Warm Cottage image.**
- **Touring guide and Home Profile sharing: designs and scope; until then both stay "Coming later".**
- **Driving-time checks for important destinations: still "not checked yet"; no routing or geocoding exists.**
- Production migrations for drafts and garage capacity were applied in earlier packages. **Work package C needs no migration.**
- Activate `FLH_HOME_DISCOVERY_V9` only after the above, by founder decision.

## 9. Not in this package

- Billing and subscription enforcement.
- New collaboration permissions.
- Location intelligence: scoring, routing, geocoding.
- Redesigns of Saved Homes, Home Facts, Match or Compare.
- The touring guide and sharing themselves.
- Any change to #166, #198, #210, #211 or Floor Plans.
