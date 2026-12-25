# Home Discovery VNext: the screens

The Basics, Your Life, Selections, Rank Priorities, the Home Personality reveal
and Home Profile, built from the approved Figma frames on the VNext engine
(`engine.md`). **Nobody using the app can reach them.** Only a development
preview shows them; production builds, Vercel previews included, answer 404.

## Looking at them

`npx next dev -p 3111`, then:

- `/dev/discovery-vnext?state=new` (also `cobuyer`, `quick`, `full`, `sparse`, `conflict`)
- add `&stage=lifestyle`, `selections` or `rank` to open a step
- `/dev/discovery-vnext?screen=profile&state=profile` (or `quick-profile`)

Answers are samples kept in memory; reloading starts again. The browser check is
`node scripts/visual/vnext-e2e.mjs`.

## Still placeholders

- **Cottage:** `CottagePlaceholder.jsx` is a stand-in with the five approved
  stages. The Figma export replaces that one file.
- **Icons:** line icons with a honey fill, until the Figma icons are exported.
- **Living somewhere quiet & secluded:** a drawing, not a photo. The
  watermarked photo stays on hold.

## Where the frames differ

- The phone reveal frame shows "05 / 05 · Home Personality"; the other phone
  frames show the named steps. The screens use the named steps throughout.
- One Home Profile frame says "Personal destinations" on phones and "Places
  Important to Me" on desktop. The screens always say "Places Important to Me".
- The Full Discovery rank frame lists four steps. The screens list the approved five.

## Before anyone can use them

1. The None and private-storage migrations (`foundations.md`), first on the
   founder's Preview database.
2. A `/discovery` route behind `FLH_HOME_DISCOVERY_VNEXT` with the real services
   in place of the preview's, including saving Places Important to Me,
   finishing onboarding, and the invited co-buyer's route.
3. The cottage and icon exports, and the replacement photo.
