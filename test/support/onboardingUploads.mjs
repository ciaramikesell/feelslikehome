// Founder photos on main that no manifest maps yet, by exact file name. Test
// inventory only: nothing in src reads this file. A new upload fails the photo
// test in mobile-priority-onboarding-v3.test.js until it is listed here, mapped
// to a card (src/lib/onboardingImages.js) or mapped to a VNext catalog entry
// (src/lib/homeDiscoveryVNextImages.js). Never rename an upload to fit; remove
// its line here when a manifest maps it.
export const HELD_UPLOADS = Object.freeze({
  'lifestyle-multigenerational-living.avif': 'Lifestyle · Multigenerational living (second file: shows moving boxes; the .jpg is used)',
  'nearby-parks-and-trails.jpg': 'Feature · Nearby Parks & Trails (More options)',
  'public-transportation-access.jpg': 'Feature · Public Transportation Access (More options)',
});
