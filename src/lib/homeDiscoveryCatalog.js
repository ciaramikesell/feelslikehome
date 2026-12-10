// Home Discovery V9.0 — the founder-approved preset catalog (Home to Buy).
//
// Source of truth for the 33 buyer-facing presets in
// docs/home-discovery-v9/spec-v9.0.md. Pure data plus read-only helpers:
// only the dormant Discovery foundations (homeDiscoveryDraft.js) import it,
// and nothing here writes a priority, changes Match or changes onboarding.
// Activation comes in later PRs, behind FLH_HOME_DISCOVERY_V9
// (src/lib/featureFlags.js), which is off.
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
//   • `image`       a founder photo key in ONBOARDING_PHOTOS, or `needed` with
//                   an existing card icon as the fallback.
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

// One unified Home Discovery onboarding (spec §2, revision 2): six numbered
// question screens, then the permanent Home Profile, which is not a question
// screen. The Welcome (what the buyer is looking for, and Discover my
// preferences / Save a home first) comes before them, outside the numbered
// progress. Revision 2 combined the former Outdoor features and Architectural
// details screens into Step 5; the catalog, its identities and the scoring
// rules are unchanged. `label` is the short name the progress indicator shows.
// Drafts saved under the earlier seven-screen numbering are mapped onto these
// numbers when they are read (homeDiscoveryDraft.js, LEGACY_STEP_NUMBERS).
export const HOME_DISCOVERY_STEPS = Object.freeze([
  Object.freeze({ number: 1, key: 'search_essentials', label: 'Search essentials', title: 'Search essentials, co-buyer participation and Realtor involvement' }),
  Object.freeze({ number: 2, key: 'neighborhood', label: 'Neighborhood', title: 'Neighborhood settings, nearby amenities and important destinations' }),
  Object.freeze({ number: 3, key: 'kitchen_lifestyle', label: 'Kitchen & lifestyle', title: 'Kitchen and lifestyle spaces' }),
  Object.freeze({ number: 4, key: 'extra_features', label: 'Extra features & functionality', title: 'Additional property features and functionality' }),
  Object.freeze({ number: 5, key: 'character_outdoor', label: 'Character & outdoor living', title: 'Outdoor spaces and architectural details' }),
  Object.freeze({ number: 6, key: 'final_review', label: 'Final review', title: 'Final review: confirm choices and organize what remains' }),
]);
export const HOME_PROFILE_DESTINATION = Object.freeze({ key: 'home_profile', title: 'Personalized, permanently editable Home Profile' });

export const HOME_DISCOVERY_SECTIONS = Object.freeze([
  Object.freeze({ key: 'kitchen', step: 3, title: 'Kitchen' }),
  Object.freeze({ key: 'lifestyle', step: 3, title: 'Lifestyle spaces' }),
  Object.freeze({ key: 'additional', step: 4, title: 'Additional features' }),
  Object.freeze({ key: 'functionality', step: 4, title: 'Functionality' }),
  Object.freeze({ key: 'outdoor', step: 5, title: 'Outdoor features' }),
  Object.freeze({ key: 'architectural', step: 5, title: 'Architectural features' }),
]);

export const IDENTITY_STATUS = Object.freeze({
  CATALOG: 'catalog', ACTIVE_UNOFFERED: 'active_unoffered', EXISTING_CUSTOM: 'existing_custom', NEW: 'new',
});

export const RELATIONSHIP_TYPES = Object.freeze(['alternative', 'overlaps', 'distinct_from']);

// The Home Collection (spec §3): a private draft shown beneath every question
// screen. A new pick lands in Fresh Picks; the buyer may move it to Must Have,
// Important or Nice to Have at any time (drag-and-drop with an accessible
// alternative on desktop, tap-to-move on mobile). Nothing in it affects Match
// until final confirmation, when anything still in Fresh Picks becomes
// Important. Read by the dormant Discovery foundations (homeDiscoveryDraft.js).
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
const rel = (type, target, note) => Object.freeze({ type, target, note });

function preset(section, slug, label, id, options = {}) {
  const sectionDef = HOME_DISCOVERY_SECTIONS.find((entry) => entry.key === section);
  return Object.freeze({
    id: `${section}.${slug}`,
    section,
    step: sectionDef.step,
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

export const HOME_DISCOVERY_PRESETS = Object.freeze([
  // Screen 3 — Kitchen
  preset('kitchen', 'countertop-seating', 'Countertop seating', identity('features', 'Countertop Seating'), {
    status: EXISTING_CUSTOM, image: photo('countertop-seating'),
    relationships: [rel('overlaps', 'kitchen.peninsula-island', 'Seating is often at an island or peninsula; each is answered on its own.')],
  }),
  preset('kitchen', 'peninsula-island', 'Peninsula / island', identity('features', 'Kitchen Island'), {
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
  preset('kitchen', 'eat-in-kitchen', 'Eat-in kitchen or nook', identity('features', 'Eat-in Kitchen'), {
    image: photo('eat-in-kitchen'),
    relationships: [rel('overlaps', 'kitchen.designated-dining-room', 'A kitchen eating area and a separate dining room are answered separately.')],
  }),
  preset('kitchen', 'designated-dining-room', 'Designated dining room', identity('features', 'Formal Dining Room'), {
    image: photo('formal-dining'),
    relationships: [rel('overlaps', 'kitchen.eat-in-kitchen', 'Independent priorities.')],
  }),

  // Screen 3 — Lifestyle spaces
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
    status: NEW, image: needed('Shirt'),
    needs: ['A listing-text concept for this identity (the existing walkInCloset reading maps only the retired label).'],
    relationships: [rel('distinct_from', 'features:Walk-In Closet', 'Retired purchase identity (Match ignores it); a new identity is used instead.')],
  }),

  // Screen 4 — Additional features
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

  // Screen 4 — Functionality
  preset('functionality', 'single-floor-living', 'Single-floor living', identity('features', 'Single-Floor Living'), {
    status: NEW, image: needed('Footprints'),
    needs: ['A Home Facts reading (stories / Ranch layout) before a fact can answer it. The removed Home Layout question is not reintroduced.'],
    relationships: [
      rel('overlaps', 'functionality.main-floor-bedroom', 'Single-floor living implies a main-floor bedroom only in the buyer’s own answers; nothing is inferred.'),
      rel('distinct_from', 'homeLayout', 'Not written into the Home Layout preference.'),
    ],
  }),
  preset('functionality', 'main-floor-bedroom', 'Main floor bedroom', identity('features', 'First-Floor Bedroom'), {
    listingText: 'firstFloorBedroom', image: photo('first-floor-bedroom'),
    relationships: [rel('distinct_from', 'features:First-Floor Primary', 'A primary bedroom on the main floor is a separate, existing identity; neither is inferred.')],
  }),
  preset('functionality', 'ada-accessibility', 'ADA accessibility', identity('features', 'ADA Accessibility'), {
    status: NEW, image: needed('DoorOpen'),
    needs: ['No listing or Home Facts source; buyer-answered only.'],
  }),

  // Screen 5 — Outdoor features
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
  preset('outdoor', 'waterfront', 'A waterfront setting', identity('location', 'Waterfront'), {
    status: NEW, image: needed('Waves'),
    relationships: [rel('distinct_from', 'location:Near waterfront', 'Existing "Near Water" means near, not on, the water; buyers who chose it keep it.')],
  }),
  preset('outdoor', 'gardening-space', 'Space for gardening', identity('exterior', 'Garden Space'), {
    image: photo('garden'),
  }),
  preset('outdoor', 'patio-deck', 'Patio or deck', identity('exterior', 'Patio / deck'), {
    listingText: 'patioDeck', image: photo('deck-patio'),
  }),
  preset('outdoor', 'swimming-pool', 'Swimming pool', identity('exterior', 'Pool'), {
    listingText: 'pool', image: photo('pool'),
  }),

  // Screen 5 — Architectural features (with Outdoor features since revision 2)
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
]);

/* --------------------------------- helpers -------------------------------- */

export const presetIdentityKey = (entry) => `${entry.identity.categoryKey}:${entry.identity.label}`;

export function homeDiscoveryPreset(id) {
  return HOME_DISCOVERY_PRESETS.find((entry) => entry.id === id) || null;
}

export function homeDiscoveryPresetsForStep(step) {
  return HOME_DISCOVERY_PRESETS.filter((entry) => entry.step === step);
}

export function homeDiscoveryPresetsForSection(section) {
  return HOME_DISCOVERY_PRESETS.filter((entry) => entry.section === section);
}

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

/* ------------------------------ Step 2: Neighborhood ----------------------------- */

// The kinds of place a buyer could see themselves living (the approved Step 2
// grid). Stored as unscored context (priorities.discoveryContext
// .neighborhoodSettings), never as Match criteria: a buyer may pick several,
// and scoring each one as its own requirement would count every home as
// missing all but one of them. Nothing answers them on a home today, and no
// setting is ever inferred. "Lakeside / waterfront" is context too, distinct
// from the scored preset "A waterfront setting" (location:Waterfront) on
// Step 5, so nothing is counted twice. Photography is not delivered yet: each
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
