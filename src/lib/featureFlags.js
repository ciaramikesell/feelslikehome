// Server-side release flags. Each one is read from the server environment at
// request time and defaults OFF: unset, empty or any unrecognised value is off,
// so a deployment without the variable behaves exactly as before the feature.
// Pages read the flag and pass the result down as a prop; client components
// never read process.env for these.
//
//   FLH_FLOOR_PLANS=on   Floor Plans on My Homes / Realtor home cards
//                        (docs/floor-plans-ui.md). On Vercel, set it per
//                        environment (Preview first) and redeploy.
const ON_VALUES = new Set(['on', 'true', '1']);

export function isFlagOn(value) {
  return ON_VALUES.has(String(value ?? '').trim().toLowerCase());
}

export function floorPlansEnabled(env = process.env) {
  return isFlagOn(env.FLH_FLOOR_PLANS);
}

//   FLH_ONBOARDING_V3=on Mobile Priority Onboarding V3 (flow version 4,
//                        docs/mobile-priority-onboarding-v3.md) for NEW and
//                        in-progress onboarding sessions. Off: the live flow is
//                        unchanged. Completed accounts are never re-routed.
export function onboardingV3Enabled(env = process.env) {
  return isFlagOn(env.FLH_ONBOARDING_V3);
}

//   FLH_HOME_DISCOVERY_V9=on  Home Discovery V9 (docs/home-discovery-v9/).
//                        On: /discovery (Welcome and the six steps) opens, and
//                        account onboarding for Home to Buy starts there. Off:
//                        /discovery is a 404 and onboarding is unchanged.
//                        Keep it off in Production; Preview only, and only
//                        once a work package says so.
export function homeDiscoveryV9Enabled(env = process.env) {
  return isFlagOn(env.FLH_HOME_DISCOVERY_V9);
}

//   FLH_HOME_DISCOVERY_VNEXT=on  Home Discovery VNext
//                        (docs/home-discovery-vnext/). On: /discovery and
//                        /profile show VNext, for Home to Buy only, and Places
//                        Important to Me stop counting in Match. It takes
//                        precedence over FLH_HOME_DISCOVERY_V9, and falls back
//                        to V9 where its storage is missing. Never set it in
//                        Production without the founder's approval; what it
//                        depends on is listed in foundations.md.
export function homeDiscoveryVNextEnabled(env = process.env) {
  return isFlagOn(env.FLH_HOME_DISCOVERY_VNEXT);
}

// Either Discovery: onboarding starts there, and buyers have a Home Profile.
export const homeDiscoveryEnabled = (env = process.env) => homeDiscoveryV9Enabled(env) || homeDiscoveryVNextEnabled(env);

//   FLH_TOURING_EXPERIENCE=on  The Touring Experience
//                        (docs/touring-experience/). On, for Home to Buy owners
//                        and co-buyers: Saved Homes filters and card strips,
//                        Before Your Visit (/tour/[homeId]), start / cancel tour
//                        and the Home Profile section. Off: every existing
//                        route, component and mutation behaves exactly as
//                        before, and nothing reads the touring table. Keep it
//                        off in Production until the founder approves
//                        activation.
export function touringExperienceEnabled(env = process.env) {
  return isFlagOn(env.FLH_TOURING_EXPERIENCE);
}

//   FLH_TOUR_REFLECTIONS=on  Touring Experience D2: post-tour reflections
//                        (docs/touring-experience/d2-implementation.md).
//                        Requires FLH_TOURING_EXPERIENCE as well: Reflections
//                        on with Touring off exposes nothing. Touring on with
//                        Reflections off is the released D1 experience,
//                        unchanged. Off by default; keep it off in Production
//                        until the founder approves activation.
export function tourReflectionsEnabled(env = process.env) {
  return touringExperienceEnabled(env) && isFlagOn(env.FLH_TOUR_REFLECTIONS);
}
