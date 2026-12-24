// Home Discovery V9.0 — the founder-approved preset catalog (Home to Buy).
//
// Source of truth for the buyer-facing presets, and for the 24 of them that
// Step 2's gallery offers (HOME_DISCOVERY_GALLERY; docs/home-discovery-v9/
// three-step-onboarding.md). Presets that are no longer offered stay here, so
// a buyer who chose one keeps it, with its wording and its identity. Pure data
// plus read-only helpers: nothing here writes a priority or changes Match.
// Reached only behind FLH_HOME_DISCOVERY_V9 (src/lib/featureFlags.js).
//
// Each preset records:
//   • `label`       the V9 buyer-facing wording. It is presentation only: the
//                   app's existing display labels (criterionDisplayLabel) are
//                   not changed by this catalog.
//   • `identity`    the stored scoring identity ({ categoryKey, label }, i.e.
//                   the `category:label` key Match reads). Existing identities
//                   are reused exactly as stored, never renamed. No identity is
//                   one Match silently ignores (RETIRED_PURCHASE_BUILT_IN_KEYS)
//                   or a legacy alias that folds onto another key.
//   • `qualifier`   only for Attached / Detached garage: the one exterior:Garage
//                   criterion plus its existing qualifier (garagePreference).
//   • `identityStatus`
//       catalog          offered in today's Home to Buy catalog
//       active_unoffered scored by both Match scorers today, but not offered in
//                        today's Home to Buy catalog (re-offering it is a later,
//                        separate change)
//       existing_custom  created today as a buyer's own Yes / No priority by
//                        Mobile Priority Onboarding V3 (source: 'custom')
//       new              a new canonical identity V9 introduces. Selecting one
//                        is already scored like any buyer-answered Yes / No
//                        priority; it is not yet offered anywhere.
//   • `evidence`    what can answer it today. Every preset is a Yes / No the
//                   buyer can answer per home. `homeFact` = a shared Home Fact
//                   answers it exactly (homeFactCriteria.js); `listingText` = a
//                   pasted-listing concept can SUGGEST an answer the buyer then
//                   confirms (listingTextAnswers.js). Anything else stays
//                   Unknown until the buyer answers — never inferred.
//   • `needs`       follow-up support that would let FLH verify it (documented
//                   in docs/home-discovery-v9/catalog.md; none is built here).
//   • `image`       a founder photo key in ONBOARDING_PHOTOS (`awaiting` names
//                   the file still expected for the card, if any); or `needed` with an icon (presets the gallery doesn't show).
//   • `availability` `available`, or `gated` with the reason (Mudroom stays
//                   gated until its Production scoring migration is verified).
//   • `relationships` overlap semantics, all presentation / documentation only:
//       alternative  shares one criterion; choosing both means either is fine
//       overlaps     related but independent: each is its own priority and
//                    neither is ever inferred from the other
//       distinct_from an existing identity this preset deliberately does not use

export const HOME_DISCOVERY_SPEC_VERSION = '9.0';

// V9.0 applies to Home to Buy only. Renter onboarding is unchanged.
export const HOME_DISCOVERY_EXPERIENCES = Object.freeze(['home_buy']);
export function homeDiscoveryAppliesTo(experienceKey) {
  return HOME_DISCOVERY_EXPERIENCES.includes(experienceKey);
}

// Home Discovery is three steps (docs/home-discovery-v9/three-step-onboarding.md),
// then the permanent Home Profile, which is not a step. The introduction (what
// the buyer is looking for, and Discover my preferences / Save a home first)
// opens Step 1 on the same page and is not counted. `label` is the short name
// the progress indicator shows. Drafts saved under the earlier six- and
// seven-screen numbering are mapped onto these numbers when they are read
// (homeDiscoveryDraft.js, LEGACY_STEP_NUMBERS).
export const HOME_DISCOVERY_STEPS = Object.freeze([
  Object.freeze({ number: 1, key: 'basics', label: 'The Basics', title: 'What the buyer is looking for, search essentials, who is searching, and places that matter' }),
  Object.freeze({ number: 2, key: 'features', label: 'What Matters', title: 'The feature gallery' }),
  Object.freeze({ number: 3, key: 'priorities', label: 'Rank Priorities', title: 'Dealbreakers, nice to have, and the final review' }),
]);
export const HOME_PROFILE_DESTINATION = Object.freeze({ key: 'home_profile', title: 'Personalized, permanently editable Home Profile' });

// The original catalog sections. They are only the first half of each preset's
// stable id now; what a buyer sees is HOME_DISCOVERY_GALLERY (below).
export const HOME_DISCOVERY_SECTIONS = Object.freeze(['kitchen', 'lifestyle', 'additional', 'functionality', 'outdoor', 'architectural', 'location']);

export const IDENTITY_STATUS = Object.freeze({
  CATALOG: 'catalog', ACTIVE_UNOFFERED: 'active_unoffered', EXISTING_CUSTOM: 'existing_custom', NEW: 'new',
});

export const RELATIONSHIP_TYPES = Object.freeze(['alternative', 'overlaps', 'distinct_from']);

// The Home Collection (spec §3): the draft's private list of features. A new
// pick is stored as a Fresh Pick, meaning "not classified yet": Step 2 never
// shows the levels, Step 3 lets the buyer name dealbreakers and bonuses, and
// anything still unclassified at confirmation becomes Important. Nothing in it
// affects Match until then.
// Tier keys are the existing ones (TIER_META).
export const HOME_COLLECTION_BUCKETS = Object.freeze([
  Object.freeze({ key: 'fresh_picks', title: 'Fresh Picks', tier: null }),
  Object.freeze({ key: 'must', title: 'Must Have', tier: 'must' }),
  Object.freeze({ key: 'important', title: 'Important', tier: 'important' }),
  Object.freeze({ key: 'nice', title: 'Nice to Have', tier: 'nice' }),
]);

export const HOME_COLLECTION_POLICY = Object.freeze({
  storage: 'private_draft',
  affectsMatchBeforeConfirmation: false,
  newPickBucket: 'fresh_picks',
  unsortedAtConfirmation: 'important',
  firmNumericRequirement: 'must',
  prioritizeDuringOnboarding: Object.freeze(['must', 'important', 'nice']),
  finalReviewRequiresReranking: false,
  preserveExistingManualTiers: true,
  interactions: Object.freeze({ desktop: 'drag_and_drop_with_accessible_alternative', mobile: 'tap_to_move' }),
});

const identity = (categoryKey, label) => Object.freeze({ categoryKey, label });
const photo = (art) => Object.freeze({ status: 'photo', art, icon: null });
const needed = (icon) => Object.freeze({ status: 'needed', art: null, icon });
// In the gallery with an earlier founder photograph of the same thing, until
// the file made for this card arrives (listed in OUTSTANDING_PHOTOGRAPHY).
const interim = (art, awaiting) => Object.freeze({ status: 'photo', art, icon: null, awaiting });
const rel = (type, target, note) => Object.freeze({ type, target, note });

function preset(section, slug, label, id, options = {}) {
  return Object.freeze({
    id: `${section}.${slug}`,
    section,
    label,
    identity: id,
    qualifier: options.qualifier || null,
    identityStatus: options.status || IDENTITY_STATUS.CATALOG,
    evidence: Object.freeze({
      buyerAnswer: true,
      homeFact: options.homeFact || null,
      listingText: options.listingText || null,
    }),
    needs: Object.freeze(options.needs || []),
    availability: options.gate ? Object.freeze({ status: 'gated', reason: options.gate }) : Object.freeze({ status: 'available', reason: null }),
    image: options.image,
    relationships: Object.freeze(options.relationships || []),
  });
}

const { CATALOG, ACTIVE_UNOFFERED, EXISTING_CUSTOM, NEW } = IDENTITY_STATUS;

// Wording earlier revisions used for the same identities. Typing it still
// selects the preset instead of adding a duplicate.
export const FORMER_PRESET_LABELS = Object.freeze({
  'kitchen.peninsula-island': Object.freeze(['Peninsula / island', 'Island / peninsula']),
  'kitchen.eat-in-kitchen': Object.freeze(['Eat-in kitchen or nook']),
  'kitchen.designated-dining-room': Object.freeze(['Designated dining room']),
  'functionality.main-floor-bedroom': Object.freeze(['Main floor bedroom']),
  'functionality.ada-accessibility': Object.freeze(['ADA accessibility']),
  'outdoor.patio-deck': Object.freeze(['Patio or deck', 'Patio / deck', 'Deck / patio']),
  'outdoor.swimming-pool': Object.freeze(['Pool']),
  'outdoor.privacy-fence': Object.freeze(['Privacy fencing']),
  'outdoor.unfenced-yard': Object.freeze(['Unfenced']),
  // The wording of the unscored nearby amenity Discovery used to ask about.
  'location.public-transportation': Object.freeze(['Public transportation', 'Public transit']),
  'location.parks-trails': Object.freeze(['Parks nearby', 'Nearby parks', 'Parks and trails', 'Parks & trails', 'Parks and walking trails']),
});

export const HOME_DISCOVERY_PRESETS = Object.freeze([
  // Kitchen
  preset('kitchen', 'countertop-seating', 'Countertop seating', identity('features', 'Countertop Seating'), {
    status: EXISTING_CUSTOM, image: photo('countertop-seating'),
    relationships: [rel('overlaps', 'kitchen.peninsula-island', 'Seating is often at an island or peninsula; each is answered on its own.')],
  }),
  preset('kitchen', 'peninsula-island', 'Island/Peninsula', identity('features', 'Kitchen Island'), {
    image: photo('kitchen-island'),
    relationships: [rel('overlaps', 'kitchen.countertop-seating', 'Independent priorities; neither implies the other.')],
  }),
  preset('kitchen', 'walk-in-pantry', 'Walk-in pantry', identity('features', 'Walk-in Pantry'), {
    listingText: 'walkInPantry', image: photo('walk-in-pantry'),
    relationships: [rel('distinct_from', 'features:Pantry', 'Retired purchase identity (Match ignores it); not reused.')],
  }),
  preset('kitchen', 'windows-overlooking-yard', 'Windows overlooking the yard', identity('features', 'Windows Overlooking the Yard'), {
    status: NEW, image: needed('AppWindow'),
    relationships: [rel('overlaps', 'architectural.large-windows', 'Different questions: where the kitchen looks, and how large the windows are.')],
  }),
  preset('kitchen', 'eat-in-kitchen', 'Eat-in kitchen', identity('features', 'Eat-in Kitchen'), {
    image: photo('eat-in-kitchen'),
    relationships: [rel('overlaps', 'kitchen.designated-dining-room', 'A kitchen eating area and a separate dining room are answered separately.')],
  }),
  preset('kitchen', 'designated-dining-room', 'Dedicated dining room', identity('features', 'Formal Dining Room'), {
    image: photo('formal-dining'),
    relationships: [rel('overlaps', 'kitchen.eat-in-kitchen', 'Independent priorities.')],
  }),

  // Lifestyle spaces
  preset('lifestyle', 'guest-bedroom', 'Guest bedroom', identity('features', 'Guest Bedroom'), {
    status: ACTIVE_UNOFFERED, listingText: 'guestBedroom', image: photo('extra-bedroom'),
    relationships: [rel('distinct_from', 'features:Guest / In-Law Suite', 'A separate, existing identity; not folded together.')],
  }),
  preset('lifestyle', 'home-office', 'Home office', identity('features', 'Home office'), {
    listingText: 'homeOffice', image: photo('home-office'),
  }),
  preset('lifestyle', 'playroom', 'Playroom', identity('features', 'Playroom'), {
    status: NEW, image: needed('Sofa'),
  }),
  preset('lifestyle', 'mudroom', 'Mudroom', identity('features', 'Mudroom'), {
    status: ACTIVE_UNOFFERED, listingText: 'mudroom', image: needed('Shirt'),
    gate: 'Offered only after the 2026-10-15 Mudroom scoring parity migration is verified in Production.',
  }),
  preset('lifestyle', 'private-primary-bathroom', 'Private primary bathroom', identity('features', 'Primary ensuite'), {
    listingText: 'primaryEnsuite', image: photo('primary-ensuite'),
  }),
  preset('lifestyle', 'walk-in-closet', 'Walk-in closet', identity('features', 'Walk-in Closets'), {
    status: NEW, image: photo('walk-in-closet'),
    needs: ['A listing-text concept for this identity (the existing walkInCloset reading maps only the retired label).'],
    relationships: [rel('distinct_from', 'features:Walk-In Closet', 'Retired purchase identity (Match ignores it); a new identity is used instead.')],
  }),

  preset('lifestyle', 'laundry-room', 'Laundry room', identity('features', 'Laundry Room'), {
    status: NEW, image: photo('first-floor-laundry'),
    needs: ['A Home Fact for a dedicated laundry room. Laundry Location says where the laundry is, not that it has its own room.'],
    relationships: [
      rel('distinct_from', 'features:First-floor laundry', 'Main Floor Laundry is about the floor, not a dedicated room; neither is inferred.'),
      rel('distinct_from', 'features:In-Unit Laundry', 'A rental fact; not reused.'),
    ],
  }),

  // Additional features
  // "None" in The Basics: wanting a home without one. Not the same as having no
  // preference, which is stored as nothing at all.
  preset('additional', 'no-garage', 'No garage', identity('exterior', 'No Garage'), {
    status: NEW, homeFact: 'noGarage', image: needed('Ban'),
    relationships: [rel('distinct_from', 'exterior:Garage', 'Never chosen together with a garage or a minimum capacity. Met only by a confirmed absence; a missing garage fact stays Unknown.')],
  }),
  preset('additional', 'no-basement', 'No basement', identity('features', 'No Basement'), {
    status: NEW, homeFact: 'noBasement', image: needed('Ban'),
    relationships: [
      rel('distinct_from', 'features:Basement', 'Retired purchase identity (Match ignores it); not reused.'),
      rel('distinct_from', 'features:Full Basement', 'Never chosen together with Full, Finished or Walkout. Met only by a confirmed absence; a missing basement fact stays Unknown.'),
    ],
  }),
  preset('additional', 'full-basement', 'Full basement', identity('features', 'Full Basement'), {
    status: NEW, image: needed('Layers'),
    needs: ['A Home Facts basement extent (full / partial / none) before a fact can answer it.'],
    relationships: [
      rel('distinct_from', 'features:Basement', 'Retired purchase identity (Match ignores it); not reused.'),
      rel('overlaps', 'additional.finished-basement', 'Finish and extent are separate questions; neither is inferred.'),
      rel('overlaps', 'additional.walkout-basement', 'Independent priorities.'),
    ],
  }),
  preset('additional', 'finished-basement', 'Finished basement', identity('features', 'Finished basement'), {
    homeFact: 'finishedBasement', listingText: 'finishedBasement', image: photo('finished-basement'),
    relationships: [rel('overlaps', 'additional.walkout-basement', 'Independent priorities, each answered by its own Home Fact.')],
  }),
  preset('additional', 'walkout-basement', 'Walkout basement', identity('features', 'Walkout basement'), {
    homeFact: 'walkoutBasement', listingText: 'walkoutBasement', image: photo('walkout-basement'),
    relationships: [rel('overlaps', 'additional.finished-basement', 'Independent priorities.')],
  }),
  preset('additional', 'attached-garage', 'Attached garage', identity('exterior', 'Garage'), {
    qualifier: Object.freeze({ field: 'exterior.garagePreference', value: 'attached' }),
    homeFact: 'garage', image: photo('garage-attached'),
    relationships: [
      rel('alternative', 'additional.detached-garage', 'One Garage criterion. Choosing both garage types means either is fine (qualifier Any).'),
      rel('distinct_from', 'exterior:Attached garage', 'Discontinued identity no Home Fact answers; not reused.'),
    ],
  }),
  preset('additional', 'detached-garage', 'Detached garage', identity('exterior', 'Garage'), {
    qualifier: Object.freeze({ field: 'exterior.garagePreference', value: 'detached' }),
    homeFact: 'garage', image: photo('garage-detached'),
    relationships: [
      rel('alternative', 'additional.attached-garage', 'One Garage criterion. Choosing both garage types means either is fine (qualifier Any).'),
      rel('distinct_from', 'exterior:Detached garage', 'Discontinued identity no Home Fact answers; not reused.'),
    ],
  }),
  preset('additional', 'workshop', 'Workshop', identity('exterior', 'Workshop Space'), {
    image: photo('workbench'),
    relationships: [rel('distinct_from', 'exterior:Workbench', 'V3 custom garage detail; a buyer who chose it keeps it separately.')],
  }),

  // Functionality
  preset('functionality', 'single-floor-living', 'Single-floor living', identity('features', 'Single-Floor Living'), {
    status: NEW, image: photo('single-floor-living'),
    needs: ['A Home Facts reading (stories / Ranch layout) before a fact can answer it. The removed Home Layout question is not reintroduced.'],
    relationships: [
      rel('overlaps', 'functionality.main-floor-bedroom', 'Single-floor living implies a main-floor bedroom only in the buyer’s own answers; nothing is inferred.'),
      rel('distinct_from', 'homeLayout', 'Not written into the Home Layout preference.'),
    ],
  }),
  preset('functionality', 'main-floor-bedroom', 'Main-floor bedroom', identity('features', 'First-Floor Bedroom'), {
    listingText: 'firstFloorBedroom', image: photo('first-floor-bedroom'),
    relationships: [rel('distinct_from', 'features:First-Floor Primary', 'A primary bedroom on the main floor is a separate, existing identity; neither is inferred.')],
  }),
  preset('functionality', 'ada-accessibility', 'Accessibility features', identity('features', 'ADA Accessibility'), {
    status: NEW, image: photo('accessibility-features'),
    needs: ['No listing or Home Facts source; buyer-answered only. Never inferred from a ramp, a wide door or single-floor living.'],
  }),

  // Outdoor features
  preset('outdoor', 'open-lawn', 'A spacious open lawn', identity('exterior', 'Open Lawn'), {
    status: NEW, image: needed('TreeDeciduous'),
    relationships: [
      rel('distinct_from', 'exterior:Large backyard', 'A discontinued, different idea; not reused.'),
      rel('distinct_from', 'exterior:Yard', 'Retired tour rating; not reused.'),
      rel('distinct_from', 'lotSizeTarget', 'Lot size stays its own numeric requirement.'),
    ],
  }),
  preset('outdoor', 'fenced-yard', 'Fenced yard', identity('exterior', 'Fenced yard'), {
    listingText: 'fencedYard', image: photo('fenced-yard'),
    relationships: [rel('distinct_from', 'exterior:Privacy Fencing', 'Privacy Fence is a separate existing priority; neither is inferred.')],
  }),
  preset('outdoor', 'privacy-fence', 'Privacy fence', identity('exterior', 'Privacy Fencing'), {
    listingText: 'privacyFence', image: photo('privacy-fence'),
    relationships: [
      rel('overlaps', 'outdoor.fenced-yard', 'A buyer may want both; neither answers the other.'),
      rel('distinct_from', 'location:Privacy', 'A fence is a fact about the yard, never evidence of privacy.'),
    ],
  }),
  // The affirmative opposite of a fenced yard. "Yes" is the buyer's own answer
  // that the yard is unfenced; a home with no fencing information is Unknown.
  preset('outdoor', 'unfenced-yard', 'Unfenced yard', identity('exterior', 'Unfenced Yard'), {
    listingText: 'fencedYard', image: needed('TreeDeciduous'),
    relationships: [rel('distinct_from', 'exterior:Fenced yard', 'Never chosen together, and never read from a missing or negative Fenced yard answer.')],
  }),
  preset('outdoor', 'waterfront', 'A waterfront setting', identity('location', 'Waterfront'), {
    status: NEW, image: needed('Waves'),
    relationships: [rel('distinct_from', 'location:Near waterfront', 'Existing "Near Water" means near, not on, the water; buyers who chose it keep it.')],
  }),
  preset('outdoor', 'gardening-space', 'Space for gardening', identity('exterior', 'Garden Space'), {
    image: photo('garden'),
  }),
  preset('outdoor', 'patio-deck', 'Patio/Deck', identity('exterior', 'Patio / deck'), {
    listingText: 'patioDeck', image: photo('deck-patio'),
  }),
  preset('outdoor', 'swimming-pool', 'Swimming pool', identity('exterior', 'Pool'), {
    listingText: 'pool', image: photo('pool'),
  }),

  preset('outdoor', 'front-porch', 'Front porch', identity('exterior', 'Front porch'), {
    image: photo('front-porch'),
  }),

  // Architectural features
  preset('architectural', 'architectural-character', 'Architectural character', identity('features', 'Architectural Character'), {
    status: NEW, image: photo('built-in-shelving'),
    needs: ['Aspirational: only the buyer answers it for a home. No listing text or Home Fact may confirm it.'],
    relationships: [
      rel('overlaps', 'architectural.original-details', 'Character is broader than original details; a buyer who chose Original architectural details keeps exactly that.'),
      rel('distinct_from', 'homeFeel:Character / Charm', 'Retired tour rating (Match ignores it); not reused.'),
    ],
  }),
  preset('architectural', 'original-details', 'Original architectural details', identity('features', 'Original Architectural Details'), {
    status: NEW, image: needed('Library'),
    relationships: [rel('distinct_from', 'homeFeel:Character / Charm', 'Retired tour rating; not reused.')],
  }),
  preset('architectural', 'high-ceilings', 'High ceilings', identity('features', 'High Ceilings'), {
    image: photo('high-ceilings'),
    relationships: [rel('distinct_from', 'homeFeel:Openness / Ceiling Height', 'Retired tour rating; not reused.')],
  }),
  preset('architectural', 'large-windows', 'Large windows', identity('features', 'Large Windows'), {
    status: EXISTING_CUSTOM, image: photo('large-windows'),
    relationships: [rel('distinct_from', 'homeFeel:Natural Light', 'Retired tour rating; not reused.')],
  }),
  preset('architectural', 'hardwood-floors', 'Hardwood floors', identity('features', 'Hardwood Flooring'), {
    status: NEW, image: needed('Layers'),
    needs: ['A listing-text concept; the import already records “hardwood floors” description evidence for review only.'],
    relationships: [rel('distinct_from', 'features:Hardwood Floors', 'Retired purchase identity (Match ignores it); a new identity is used instead.')],
  }),
  preset('architectural', 'fireplace', 'Fireplace', identity('features', 'Fireplace'), {
    listingText: 'fireplace', image: photo('fireplace'),
  }),
  preset('architectural', 'exposed-brick-beams', 'Exposed brick or beams', identity('features', 'Exposed Brick or Beams'), {
    status: NEW, image: needed('Warehouse'),
  }),

  // Location & Neighborhood: ordinary preferences, chosen, ranked and confirmed
  // like any other feature. The first four are existing Home to Buy criteria,
  // reused exactly as stored. Nothing here is ever worked out from an address,
  // a street name or type, a city, a lot size, a fence or a photo: only the
  // buyer's own answer for a home (and, for No HOA, the existing confirmed HOA
  // Home Fact) counts, and until then it is Unknown.
  preset('location', 'cul-de-sac', 'Cul-de-sac', identity('location', 'Cul-de-Sac'), {
    image: photo('cul-de-sac'),
    needs: ['Buyer-answered only. A street name ("Court", "Circle") is not evidence.'],
  }),
  preset('location', 'walkable-neighborhood', 'Walkable neighborhood', identity('location', 'Walkable Neighborhood'), {
    image: photo('sidewalks'),
    needs: ['Buyer-answered only. Never assumed from a municipality or an address; no walkability score is used.'],
    relationships: [
      rel('distinct_from', 'location:Walkable to Town', 'An earlier, narrower choice; buyers who chose it keep it.'),
      rel('distinct_from', 'location:Walkability', 'Retired tour rating (Match ignores it); not reused.'),
    ],
  }),
  preset('location', 'low-traffic-street', 'Low-traffic street', identity('location', 'Low-Traffic Street'), {
    image: photo('low-traffic-street'),
    needs: ['Buyer-answered only. A street classification alone is not evidence.'],
    relationships: [rel('distinct_from', 'location:Quiet street', 'An earlier choice about noise; buyers who chose it keep it.')],
  }),
  preset('location', 'no-hoa', 'No HOA', identity('location', 'No HOA'), {
    homeFact: 'noHoa', image: photo('no-hoa'),
    needs: ['Yes only from a confirmed "no HOA" (the existing Home Fact) or the buyer. Missing HOA information, or a $0 fee, is Unknown.'],
  }),
  preset('location', 'public-transportation', 'Public transportation access', identity('location', 'Public Transportation Access'), {
    status: NEW, image: photo('public-transportation-access'),
    needs: ['Buyer-answered only. Never assumed from a city or region.'],
    relationships: [rel('distinct_from', 'discoveryContext.nearbyAmenities:public_transit', 'An unscored answer some buyers saved earlier. It is kept as it is and never turned into a priority.')],
  }),
  // The existing "Parks Nearby" criterion, reused exactly as stored: still scored
  // by both Match scorers, no longer offered in My Search's catalog.
  preset('location', 'parks-trails', 'Nearby Parks & Trails', identity('location', 'Parks nearby'), {
    status: ACTIVE_UNOFFERED, image: interim('parks-nearby', 'nearby-parks-and-trails.jpg'),
    needs: ['Buyer-answered only. Never worked out from an address, a municipality, a photo or a distance; no places or routing request is made for it.'],
    relationships: [
      rel('distinct_from', 'discoveryContext.nearbyAmenities:parks_trails', 'An unscored answer some buyers saved earlier. It is kept as it is and never turned into a priority.'),
      rel('distinct_from', 'location:Dog Parks Nearby', 'Retired purchase identity (Match ignores it); not reused.'),
    ],
  }),
  preset('location', 'privacy', 'Privacy', identity('location', 'Privacy'), {
    status: NEW, image: needed('Trees'),
    needs: ['Buyer-answered only. Never inferred from lot size, fencing, a rural location or listing photos.'],
    relationships: [
      rel('distinct_from', 'homeFeel:Privacy', 'Retired tour rating (Match ignores it); not reused.'),
      rel('distinct_from', 'exterior:Privacy', 'Retired tour rating (Match ignores it); not reused.'),
      rel('distinct_from', 'exterior:Privacy Fencing', 'A fence is a fact about the yard; neither is inferred from the other.'),
    ],
  }),
]);

/* --------------------------------- helpers -------------------------------- */

export const presetIdentityKey = (entry) => `${entry.identity.categoryKey}:${entry.identity.label}`;

export function homeDiscoveryPreset(id) {
  return HOME_DISCOVERY_PRESETS.find((entry) => entry.id === id) || null;
}

/* ---------------------------- the Step 2 gallery ---------------------------- */

// Exactly the 24 standard features Step 2 offers, in six categories
// (founder-approved). Garage, basement and yard are asked in The Basics
// (BASICS_FEATURES, below), never twice. How a room feels (natural light,
// layout) still belongs to the after-tour reflection and is never here.
// Six-card groups fill a row on desktop; three-card groups sit two to a row,
// so the order pairs them: four balanced rows.
const group = (key, title, presets) => Object.freeze({ key, title, presets: Object.freeze(presets) });
export const HOME_DISCOVERY_GALLERY = Object.freeze([
  group('functionality', 'Functionality', ['functionality.single-floor-living', 'functionality.main-floor-bedroom', 'functionality.ada-accessibility']),
  group('kitchen', 'Kitchen', ['kitchen.walk-in-pantry', 'kitchen.peninsula-island', 'kitchen.eat-in-kitchen']),
  group('living', 'Living Spaces', [
    'lifestyle.home-office', 'lifestyle.guest-bedroom', 'lifestyle.private-primary-bathroom',
    'lifestyle.walk-in-closet', 'lifestyle.laundry-room', 'kitchen.designated-dining-room',
  ]),
  group('outdoor', 'Outdoor Living', ['outdoor.patio-deck', 'outdoor.swimming-pool', 'outdoor.front-porch']),
  group('details', 'Architectural Details', ['architectural.high-ceilings', 'architectural.fireplace', 'architectural.architectural-character']),
  group('location', 'Location & Neighborhood', [
    'location.cul-de-sac', 'location.walkable-neighborhood', 'location.low-traffic-street',
    'location.no-hoa', 'location.public-transportation', 'location.parks-trails',
  ]),
]);

// The garage, basement and yard preferences The Basics asks for, as the same
// ordinary priorities they always were (docs/home-discovery-v9/
// three-step-onboarding.md). None is a preference of its own ("wants no garage",
// "wants no basement"), answered by the same Home Facts in both Match scorers
// (docs/no-garage-no-basement-match.md); no preference is stored as nothing.
export const BASICS_FEATURES = Object.freeze({
  garage: Object.freeze({ none: 'additional.no-garage' }),
  garageTypes: Object.freeze({ attached: 'additional.attached-garage', detached: 'additional.detached-garage' }),
  basement: Object.freeze({ none: 'additional.no-basement', full: 'additional.full-basement', finished: 'additional.finished-basement', walkout: 'additional.walkout-basement' }),
  yard: Object.freeze({ unfenced: 'outdoor.unfenced-yard', fenced: 'outdoor.fenced-yard', privacy: 'outdoor.privacy-fence' }),
});
export const BASICS_FEATURE_IDS = Object.freeze(Object.values(BASICS_FEATURES).flatMap((entries) => Object.values(entries)));
export const isBasicsPreset = (id) => BASICS_FEATURE_IDS.includes(id);

export const HOME_DISCOVERY_GALLERY_IDS = Object.freeze(HOME_DISCOVERY_GALLERY.flatMap((entry) => entry.presets));
export const isGalleryPreset = (id) => HOME_DISCOVERY_GALLERY_IDS.includes(id);
// Gallery features whose own photograph has not been delivered: `standIn` is
// the picture shown until it is, `awaiting` the file expected.
export const OUTSTANDING_PHOTOGRAPHY = Object.freeze(HOME_DISCOVERY_GALLERY_IDS.map((id) => HOME_DISCOVERY_PRESETS.find((entry) => entry.id === id))
  .filter((entry) => entry.image.status !== 'photo' || entry.image.awaiting)
  .map((entry) => Object.freeze({ id: entry.id, label: entry.label, standIn: entry.image.art, awaiting: entry.image.awaiting || null })));

// Presets that need a new canonical identity, or follow-up Home Facts /
// listing support (docs/home-discovery-v9/catalog.md §3).
export function presetsNeedingNewIdentity() {
  return HOME_DISCOVERY_PRESETS.filter((entry) => entry.identityStatus === NEW);
}
export function gatedPresets() {
  return HOME_DISCOVERY_PRESETS.filter((entry) => entry.availability.status === 'gated');
}
export function presetsNeedingSupport() {
  return HOME_DISCOVERY_PRESETS.filter((entry) => entry.needs.length > 0);
}

/* ------------------------------ neighborhood context ----------------------------- */

// No longer asked by Discovery (three-step onboarding). Kept so that what a
// buyer already saved is still shown, still editable in their Home Profile and
// never dropped.

// The kinds of place a buyer could see themselves living. Stored as unscored context (priorities.discoveryContext
// .neighborhoodSettings), never as Match criteria: a buyer may pick several,
// and scoring each one as its own requirement would count every home as
// missing all but one of them. Nothing answers them on a home today, and no
// setting is ever inferred. "Lakeside / waterfront" is context too, distinct
// from the scored preset "A waterfront setting" (location:Waterfront), so nothing is counted twice. Photography is not delivered yet: each
// setting has an icon fallback (docs/home-discovery-v9/design-system.md §4).
export const NEIGHBORHOOD_SETTINGS = Object.freeze([
  Object.freeze({ key: 'small_town', label: 'Small town', icon: 'Store' }),
  Object.freeze({ key: 'suburban', label: 'Suburban', icon: 'House' }),
  Object.freeze({ key: 'urban', label: 'Urban', icon: 'Building2' }),
  Object.freeze({ key: 'rural', label: 'Rural', icon: 'Tractor' }),
  Object.freeze({ key: 'lakeside', label: 'Lakeside / waterfront', icon: 'Waves' }),
]);
export const neighborhoodSetting = (key) => NEIGHBORHOOD_SETTINGS.find((entry) => entry.key === key) || null;

// What a buyer would love to have nearby: general categories, stored as
// unscored context (priorities.discoveryContext.nearbyAmenities, spec §5
// decision 11). `shortLabel` is the approved phone wording; both name the same
// key. A buyer's own amenity is kept as typed under a `custom:` key.
export const NEARBY_AMENITIES = Object.freeze([
  Object.freeze({ key: 'dining_nightlife', label: 'Restaurants and nightlife', shortLabel: 'Dining & nightlife' }),
  Object.freeze({ key: 'markets_events', label: 'Farmers markets and community events', shortLabel: 'Markets & events' }),
  Object.freeze({ key: 'parks_trails', label: 'Parks and walking trails', shortLabel: 'Parks & trails' }),
  Object.freeze({ key: 'water', label: 'Lakes, rivers and beaches', shortLabel: 'Lakes, rivers & beaches' }),
  Object.freeze({ key: 'groceries_errands', label: 'Groceries and everyday errands', shortLabel: 'Groceries & errands' }),
  Object.freeze({ key: 'libraries_culture', label: 'Libraries and cultural spaces', shortLabel: 'Libraries & culture' }),
  Object.freeze({ key: 'public_transit', label: 'Public transportation', shortLabel: 'Public transit' }),
  Object.freeze({ key: 'playgrounds_family', label: 'Playgrounds and family activities', shortLabel: 'Playgrounds & family' }),
  Object.freeze({ key: 'dog_parks_pets', label: 'Dog parks and pet-friendly spaces', shortLabel: 'Dog parks & pet spaces' }),
]);
export const CUSTOM_AMENITY_PREFIX = 'custom:';
export const nearbyAmenity = (key) => NEARBY_AMENITIES.find((entry) => entry.key === key) || null;
