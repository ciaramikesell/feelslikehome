# Home Discovery VNext: the screens

The Basics, Your Life, Selections, Rank Priorities, the Home Personality reveal
and Home Profile, built from the approved Figma frames on the VNext engine
(`engine.md`). They are at `/discovery` and `/profile` while
`FLH_HOME_DISCOVERY_VNEXT` is on, which it is not in Production. If the private
storage is missing, those pages stay as they are without the flag.

## Looking at them

`npx next dev -p 3111`, then:

- `/dev/discovery-vnext?state=new` (also `cobuyer`, `quick`, `full`, `sparse`, `conflict`)
- add `&stage=lifestyle`, `selections` or `rank` to open a step
- `/dev/discovery-vnext?screen=profile&state=profile` (or `quick-profile`)

Answers there are samples kept in memory; reloading starts again. The browser
check is `node scripts/visual/vnext-e2e.mjs`. Signed in, with saving:
`scripts/visual/vnext-live-e2e.mjs`. On Vercel: `preview.md`.

## How they join the app

- Finishing goes to My Homes, where Match follows the confirmed preferences.
- **Places Important to Me never count in Match** for a Home to Buy search.
  Drive times and limits still show on the cards. Without VNext, a place with a
  limit does count, as before; rentals and investments are unchanged.
- After Explore First, a co-buyer sees the shared homes with no Match, one
  banner to start Discovery, and no Match filters or sorts, until they have
  preferences of their own.
- **Home Profile replaces My Search** for these buyers (`src/lib/supabase/vnextBuyer.js`):
  priorities, vision, places, and Search Team, which reuses My Search's people
  controls and the same permissions. Old `/search` links land on the matching
  section. Rentals and investments keep My Search.
- **One look.** `src/styles/vnext-look.css` gives the existing signed-in screens
  the Discovery colours and type while a page carries `data-flh-look="vnext"`:
  these buyers, Realtors, and invitations, only with the flag on. The logo and
  Match colours are pinned. Every other page falls back to its old values.
- **What is shared** is worded once, in `src/lib/collaborationPrivacy.js`.
- **Realtor views** score each buyer separately, from that buyer's own priorities
  and answers (`src/lib/realtorPerspectives.js`). This is not behind the flag.
- Choosing to rent leaves for the existing rental setup.

## Still a placeholder

- **Cottage:** `CottagePlaceholder.jsx` is a stand-in with the five approved
  stages, until the original artwork and layers are exported. The export replaces
  that one file.

The illustrated icons are approved as they are.

## Where the frames differ

- The phone reveal frame shows "05 / 05 · Home Personality"; the other phone
  frames show the named steps. The screens use the named steps throughout.
- One Home Profile frame says "Personal destinations" on phones and "Places
  Important to Me" on desktop. The screens always say "Places Important to Me".
- The Full Discovery rank frame lists four steps. The screens list the approved five.

## Before customers can use them

1. The founder's acceptance on the Preview (`preview.md`).
2. The None and private-storage migrations in Production (`foundations.md`).
3. The cottage artwork.
