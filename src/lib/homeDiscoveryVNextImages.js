// Home Discovery VNext: which founder photo belongs to each catalog entry.
//
// Exact file names in public/images/onboarding/, never renamed or overwritten.
// `format` is what the file really contains, read from its bytes: many names end
// in .webp or .jpg but hold something else (test/home-discovery-vnext-images.test.js
// checks each one, and its size). Screens show the 4:3 card copies
// (vnextCardImage): the live onboarding's where it has one, else those made by
// scripts/visual/vnext-card-images.mjs.
//
//   note   something for the founder to look at; the photo can still be used.
//   hold   the photo must not be shown until its note is settled.
//   shave  trims this many pixels off the sides and top/bottom of the CARD copy.
//
// The cottage artwork is not here: the founder is exporting it from Figma.

import { CARD_WIDTHS, ONBOARDING_PHOTOS } from './onboardingImages.js';

export const VNEXT_PHOTO_DIRECTORY = '/images/onboarding/';
export const VNEXT_CARD_DIRECTORY = '/images/onboarding/vnext-cards/';
export const VNEXT_PHOTO_MIN_WIDTH = 800;

const photo = (file, format, width, height, alt, note = null, hold = false) => Object.freeze({ file, format, width, height, alt, note, hold });

export const VNEXT_FEATURE_PHOTOS = Object.freeze({
  'single-floor-living': photo('single-floor-living.jpg', 'avif', 1200, 800, 'A one-story home with a front lawn and a two-car garage'),
  'accessibility-features': photo('accessibility-features.jpg', 'jpeg', 980, 551, 'Wide double front doors opening onto a level stone path', 'Shows a wide entry but no other accessibility feature.'),
  'dedicated-home-office': photo('home-office.webp', 'jpeg', 1280, 960, 'A home office with a built-in desk, shelves and a window'),
  'flexible-bonus-room': photo('flexible-bonus-room.webp', 'webp', 2560, 1440, 'A bonus room with a sofa, a television and guitars on the wall'),
  'formal-entryway-foyer': photo('formal-entryway-foyer.jpg', 'jpeg', 1500, 1125, 'A foyer with a wood front door, a chandelier and a patterned rug'),
  'dedicated-laundry-room': photo('first-floor-laundry.webp', 'jpeg', 5216, 3477, 'A laundry room with a washer, dryer, sink and folding counter'),
  'private-primary-bath': photo('primary-ensuite.webp', 'jpeg', 547, 365, 'A white marble bathroom with a freestanding tub and a long vanity'),
  'walk-in-closet': photo('walk-in-closet.jpg', 'jpeg', 736, 736, 'A walk-in closet with shelves, hanging clothes and a window seat'),
  'separate-tub-shower': photo('separate-shower-tub.webp', 'jpeg', 800, 532, 'A freestanding tub beside a glass-walled shower'),
  'guest-bedroom-private-bathroom': photo('guest-bedroom-private-bathroom.avif', 'avif', 1200, 675, 'A guest suite with a bed, a sitting area and tall glass doors', 'Does not clearly show a private bathroom.'),
  'main-floor-bedroom': photo('first-floor-bedroom.webp', 'jpeg', 1200, 802, 'A bedroom with a large bed, a bench and wide windows'),
  'jack-and-jill-bathroom': photo('jack-and-jill-bathroom.webp', 'webp', 1536, 1024, 'A bathroom seen from above, with doors to a bedroom on each side'),
  'kitchen-island-peninsula': photo('kitchen-island.webp', 'jpeg', 547, 365, 'A cream kitchen with a stone-topped island and pendant lights'),
  'walk-in-pantry': photo('walk-in-pantry.webp', 'jpeg', 1024, 1024, 'A walk-in pantry lined with jars and baskets'),
  'dedicated-dining-room': photo('formal-dining-room.webp', 'jpeg', 1024, 683, 'A dining room with a long table, upholstered chairs and arched windows'),
  'eat-in-kitchen': photo('eat-in-kitchen.webp', 'jpeg', 2500, 1664, 'A kitchen with a table and a window-side breakfast nook'),
  'kitchen-overlooking-backyard': photo('kitchen-overlooking-backyard.jpg', 'jpeg', 800, 592, 'A kitchen sink below a wide window full of green trees'),
  'ample-kitchen-cabinetry': photo('ample-kitchen-cabinetry.webp', 'webp', 3547, 2500, 'A kitchen with light wood cabinets from floor to ceiling'),
  sunroom: photo('sunroom.jpg', 'jpeg', 1920, 1536, 'A sunroom with wicker seating and windows along two sides'),
  'fenced-yard': photo('fenced-yard.webp', 'webp', 1920, 1080, 'A white picket fence around a green lawn'),
  'garden-space': photo('garden-space.webp', 'jpeg', 531, 376, 'A raised garden bed with young plants'),
  'patio-or-deck': photo('deck-patio.webp', 'jpeg', 750, 409, 'A wood deck with seating beside a stone patio'),
  'covered-front-porch': photo('front-porch.webp', 'jpeg', 548, 364, 'A covered front porch with columns along an older home'),
  'swimming-pool': photo('pool.webp', 'jpeg', 640, 480, 'A backyard swimming pool behind a two-story home'),
  fireplace: photo('fireplace.webp', 'jpeg', 547, 365, 'A living room with a white fireplace'),
  'high-ceilings': photo('high-ceiling.webp', 'jpeg', 548, 364, 'A living room with a vaulted, beamed ceiling'),
  'large-windows': photo('large-windows.webp', 'jpeg', 1980, 1114, 'A two-story living room with tall windows'),
  'central-air-conditioning': photo('central-air-conditioning.webp', 'webp', 1620, 942, 'Two outdoor air conditioning units beside a home'),
  'energy-efficient-home': photo('energy-efficient-home.jpg', 'jpeg', 1575, 1125, 'An illustration of a house inside a light bulb on grass', 'A computer-made picture; every other feature is a photograph.'),
  'crown-molding-detailed-trim': photo('crown-molding-detailed-trim.jpg', 'jpeg', 2048, 1365, 'A sitting room with wood trim, ceiling beams and a carved fireplace'),
  'walkable-neighborhood': photo('sidewalks.webp', 'jpeg', 1200, 675, 'A tree-lined street with a sidewalk'),
  'low-traffic-street': photo('low-traffic-street.webp', 'jpeg', 547, 365, 'A quiet street with a row of homes'),
  'generous-distance-between-homes': photo('generous-distance-between-homes.jpg', 'jpeg', 547, 365, 'A white home set far back on open land'),
  'no-hoa': photo('no-hoa.jpg', 'jpeg', 1600, 900, 'A row of older homes, each a different style and color'),
  'cul-de-sac': photo('cul-de-sac.webp', 'jpeg', 678, 452, 'A cul-de-sac seen from above'),
  'nearby-lakes-or-rivers': photo('nearby-lakes-and-rivers.jpeg', 'jpeg', 1200, 800, 'Chairs on a lawn beside a lake with mountains behind'),
});

export const VNEXT_LIFESTYLE_PHOTOS = Object.freeze({
  'working-from-home': photo('lifestyle-working-from-home.jpg', 'jpeg', 745, 412, 'A person working on a laptop on the floor, with papers and a cat beside them'),
  'life-with-pets': photo('lifestyle-life-with-pets.jpeg', 'jpeg', 1639, 1092, 'A small white dog running through grass beside its owner'),
  'time-together-at-home': photo('lifestyle-time-together-at-home.jpg', 'jpeg', 1024, 683, 'A family sharing a meal at a table'),
  'enjoying-time-alone': photo('lifestyle-enjoying-time-alone.webp', 'webp', 1500, 1001, 'A person reading a book on a sofa'),
  'home-improvement': photo('lifestyle-home-improvement.jpg', 'jpeg', 750, 421, 'A person measuring a floor tile while another watches from the steps'),
  'crafting-making': photo('lifestyle-crafting-making.jpg', 'jpeg', 678, 452, 'Hands working on a craft project at a table'),
  gardening: photo('lifestyle-gardening.jpeg', 'jpeg', 1200, 800, 'A person watering a vegetable bed'),
  'wildlife-nature': photo('lifestyle-wildlife-nature.jpg', 'jpeg', 547, 365, 'A person walking a wooded trail'),
  'raising-a-family': photo('lifestyle-raising-a-family.jpg', 'jpeg', 1000, 667, 'A wooden playset in a fenced backyard'),
  'multigenerational-living': photo('lifestyle-multigenerational-living.jpg', 'jpeg', 1024, 691, 'Grandparents, parents and children together in a kitchen'),
  'aging-in-place': photo('lifestyle-aging-in-place.jpg', 'jpeg', 950, 633, 'An older couple holding a small model house'),
  'preparing-for-empty-nest': Object.freeze({ ...photo('lifestyle-preparing-for-empty-nest.jpg', 'jpeg', 640, 480, 'A couple relaxing together on a sofa', 'Has black bars at the top and bottom.'), shave: '0x62' }),
  'outdoor-get-togethers': photo('lifestyle-outdoor-get-togethers.jpg', 'jpeg', 1500, 1000, 'A long table set for a meal under trees, with bunting above'),
  'weekend-guests': photo('lifestyle-weekend-guests.jpg', 'jpeg', 1900, 1267, 'White suitcases waiting by an open door'),
  'holidays-parties': photo('lifestyle-holidays-parties.jpeg', 'jpeg', 1920, 1280, 'People raising glasses over a table full of food'),
  'peaceful-retreat': photo('lifestyle-peaceful-retreat.jpg', 'jpeg', 1440, 1080, 'A window seat with a view over water'),
  'connected-community': photo('lifestyle-connected-community.png', 'png', 420, 290, 'Neighbors talking at an outdoor gathering'),
  'quiet-secluded': photo('lifestyle-quiet-secluded.jpg', 'jpeg', 1536, 1152, 'A log cabin surrounded by forest', 'Has a Northwest Multiple Listing Service watermark: replace it, or confirm the right to use it, before any screen shows it.', true),
  'active-downtown': photo('lifestyle-active-downtown.jpg', 'jpeg', 2000, 1200, 'People walking along a busy downtown street'),
  'walking-local-businesses': photo('lifestyle-walking-local-businesses.avif', 'avif', 1200, 636, 'A main street with shops lit up at dusk'),
});

// { src, srcSet, alt } for a card, or null: no photo, or one on hold.
const LIVE_CARD_BY_FILE = new Map(Object.entries(ONBOARDING_PHOTOS).map(([key, entry]) => [entry.file, key]));
export function vnextCardImage(id) {
  const entry = VNEXT_FEATURE_PHOTOS[id] || VNEXT_LIFESTYLE_PHOTOS[id];
  if (!entry || entry.hold) return null;
  const live = LIVE_CARD_BY_FILE.get(entry.file);
  const base = live ? `${VNEXT_PHOTO_DIRECTORY}cards/${live}` : `${VNEXT_CARD_DIRECTORY}${id}`;
  return { src: `${base}-400.webp`, srcSet: CARD_WIDTHS.map((width) => `${base}-${width}.webp ${width}w`).join(', '), alt: entry.alt };
}
