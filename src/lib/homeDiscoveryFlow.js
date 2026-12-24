// Home Discovery V9 — navigation and presentation rules for the three-step
// onboarding (docs/home-discovery-v9/three-step-onboarding.md).
//
// Pure and framework-free, so the server page, the client screens and the
// tests share one definition. Nothing here reads or writes a draft or a
// preference: the draft rules stay in homeDiscoveryDraft.js and persistence in
// supabase/homeDiscoveryDrafts.js. Only the flag-gated /discovery route and
// its development preview import this module.
//
//   • The introduction, then five screens in order: The Basics (Step 1), What
//     Matters (Step 2), and Rank Priorities (Step 3) in three parts:
//     dealbreakers, nice to have ('bonuses') and the final review. The Home
//     Profile follows them and is not a step.
//   • The URL carries the screen (/discovery?step=3&part=review), so browser
//     Back and Forward move between screens and a refresh reopens the same one.
//   • Back from Step 1 returns to the introduction. Every answer is optional:
//     Continue never requires one, and both questions of Step 3 can be skipped.

import { CUSTOM_AMENITY_PREFIX, HOME_DISCOVERY_STEPS, NEARBY_AMENITIES, neighborhoodSetting } from './homeDiscoveryCatalog.js';
import { LEGACY_STEP_NUMBERS, PRIORITY_PARTS } from './homeDiscoveryDraft.js';
import { SQFT_PER_ACRE } from './lotSize.js';
import { stepDown, stepUp } from './onboardingBasics.js';

export const DISCOVERY_PATH = '/discovery';
export const WELCOME = 'welcome';
export const DISCOVERY_STEP_COUNT = HOME_DISCOVERY_STEPS.length;

// Every screen after the introduction, in order. A screen is named by its key.
export const DISCOVERY_SCREENS = Object.freeze([
  Object.freeze({ key: 'basics', step: 1, part: null }),
  Object.freeze({ key: 'features', step: 2, part: null }),
  Object.freeze({ key: 'dealbreakers', step: 3, part: 'dealbreakers' }),
  Object.freeze({ key: 'bonuses', step: 3, part: 'bonuses' }),
  Object.freeze({ key: 'review', step: 3, part: 'review' }),
]);
export const discoveryScreen = (key) => DISCOVERY_SCREENS.find((entry) => entry.key === key) || null;
const screenIndex = (key) => DISCOVERY_SCREENS.findIndex((entry) => entry.key === key);

const first = (param) => (Array.isArray(param) ? param[0] : param);

// ?step=…&part=… → a screen key, or the introduction for anything else
// (missing, malformed, out of range). Never throws: a hand-edited URL cannot
// trap anyone. Links from the six-step version still work: its Steps 4 to 6
// open the step that holds the same questions now.
export function parseDiscoveryScreen(stepParam, partParam) {
  const text = first(stepParam);
  if (typeof text !== 'string' || !/^\d{1,2}$/.test(text)) return WELCOME;
  const number = Number(text);
  const step = number > DISCOVERY_STEP_COUNT ? LEGACY_STEP_NUMBERS[2][number] : number;
  if (step === 3) return PRIORITY_PARTS.includes(first(partParam)) ? first(partParam) : 'dealbreakers';
  return DISCOVERY_SCREENS.find((entry) => entry.step === step)?.key || WELCOME;
}

export function discoveryHref(key, basePath = DISCOVERY_PATH) {
  const screen = discoveryScreen(key);
  if (!screen) return basePath;
  return `${basePath}?step=${screen.step}${screen.part && screen.part !== PRIORITY_PARTS[0] ? `&part=${screen.part}` : ''}`;
}

// Where a saved draft resumes.
export function resumeScreen(progress) {
  if (progress?.step === 3) return PRIORITY_PARTS.includes(progress.part) ? progress.part : 'dealbreakers';
  return DISCOVERY_SCREENS.find((entry) => entry.step === progress?.step)?.key || 'basics';
}

export function nextDiscoveryScreen(key) {
  if (key === WELCOME) return DISCOVERY_SCREENS[0].key;
  const index = screenIndex(key);
  return index < 0 ? null : DISCOVERY_SCREENS[index + 1]?.key || null;
}

export function previousDiscoveryScreen(key) {
  const index = screenIndex(key);
  return index <= 0 ? WELCOME : DISCOVERY_SCREENS[index - 1].key;
}

export const isDiscoveryScreenBefore = (key, other) => (key === WELCOME ? other !== WELCOME : screenIndex(key) < screenIndex(other));

// The step navigation: "The Basics … Step 1 of 3", with each segment done,
// current or upcoming. Visited steps the buyer has left are shown as done
// (skipping counts: every step is optional).
export function discoveryProgress(key, visited = []) {
  const step = discoveryScreen(key)?.step;
  if (!step) return null;
  const current = HOME_DISCOVERY_STEPS.find((entry) => entry.number === step);
  return {
    number: step,
    total: DISCOVERY_STEP_COUNT,
    label: current.label,
    caption: `Step ${step} of ${DISCOVERY_STEP_COUNT}`,
    segments: HOME_DISCOVERY_STEPS.map((entry) => ({
      number: entry.number,
      label: entry.label,
      state: entry.number === step ? 'current' : entry.number < step || visited.includes(entry.number) ? 'done' : 'upcoming',
      screen: DISCOVERY_SCREENS.find((candidate) => candidate.step === entry.number).key,
    })),
  };
}

/* ---------------------------------- Welcome --------------------------------- */

// What the buyer is looking for. Only Home to Buy enters Discovery (V9 is
// Home to Buy only); renters continue in the existing renter onboarding.
export const WELCOME_SEARCH_CHOICES = Object.freeze([
  Object.freeze({ key: 'home_buy', label: 'Buy a home' }),
  Object.freeze({ key: 'home_rent', label: 'Rent a home' }),
  Object.freeze({ key: 'apartment_rent', label: 'Rent an apartment' }),
]);
export const RENTAL_EXPERIENCES = Object.freeze(['home_rent', 'apartment_rent']);

export const WELCOME_PATHS = Object.freeze({ DISCOVER: 'discover', SAVE_FIRST: 'save_first' });

// /onboarding opened from Discovery: the existing onboarding, exactly as it is
// today (renters choose their kind of search there, as now), never sent back
// to Discovery (src/app/onboarding/page.js).
export const DISCOVERY_HANDOFF_PATH = '/onboarding?from=discovery';
export const isDiscoveryHandoff = (param) => (Array.isArray(param) ? param[0] : param) === 'discovery';

// Where a Welcome choice leads. Nothing is chosen for the buyer: with no
// answer to "What are you looking for?" there is no destination yet.
export function welcomeDestination(searchChoice, path) {
  if (RENTAL_EXPERIENCES.includes(searchChoice)) return { type: 'renter_onboarding', href: DISCOVERY_HANDOFF_PATH };
  if (searchChoice !== 'home_buy') return null;
  if (path === WELCOME_PATHS.SAVE_FIRST) return { type: 'save_first', href: '/homes?add=1' };
  if (path === WELCOME_PATHS.DISCOVER) return { type: 'discovery' };
  return null;
}

/* ----------------------------- Step 1 essentials ---------------------------- */

// The six numeric essentials, in the approved order and wording. `field` is
// the draft's SEARCH_ESSENTIALS key (existing storage, scored as today).
// Lot size is typed in acres or square feet and always stored in acres, the
// unit Match's lot-size target already uses (lotSize.js).
export const ESSENTIAL_FIELDS = Object.freeze([
  Object.freeze({ field: 'budget', label: 'Maximum budget', unit: '$', unitLabel: 'dollars', placeholder: 'Any', kind: 'money' }),
  Object.freeze({ field: 'bedsMin', label: 'Minimum bedrooms', unit: 'beds', unitLabel: 'bedrooms', placeholder: 'Any', kind: 'count' }),
  Object.freeze({ field: 'bathsMin', label: 'Minimum bathrooms', unit: 'baths', unitLabel: 'bathrooms', placeholder: 'Any', kind: 'baths' }),
  Object.freeze({ field: 'sqftTarget', label: 'Minimum home square footage', unit: 'sq ft', unitLabel: 'square feet', placeholder: 'Any', kind: 'area' }),
  Object.freeze({ field: 'lotSizeTarget', label: 'Minimum lot size', unit: 'sq ft', unitLabel: 'square feet', placeholder: 'Any', kind: 'lot' }),
  Object.freeze({ field: 'garageSpacesMin', label: 'Minimum garage capacity', unit: 'cars', unitLabel: 'cars', placeholder: 'Any', kind: 'garage' }),
]);
export const essentialField = (field) => ESSENTIAL_FIELDS.find((entry) => entry.field === field) || null;

export const LOT_UNITS = Object.freeze([
  Object.freeze({ key: 'acres', label: 'acres' }),
  Object.freeze({ key: 'sqft', label: 'sq ft' }),
]);
export const isLotUnit = (unit) => LOT_UNITS.some((entry) => entry.key === unit);

// The unit a stored lot size reads best in, when the buyer hasn't chosen one:
// a round number of acres (0.25, 2) in acres, anything else in square feet.
export function lotUnitFor(value, chosen = null) {
  if (isLotUnit(chosen)) return chosen;
  const acres = Number(value);
  if (!value || !Number.isFinite(acres)) return 'acres';
  return Math.abs(acres * 100 - Math.round(acres * 100)) < 1e-6 ? 'acres' : 'sqft';
}

const ESSENTIAL_ERRORS = Object.freeze({
  money: 'Enter a whole dollar amount, like 650,000.',
  count: 'Enter a whole number, like 3.',
  baths: 'Enter a number, like 2 or 2.5.',
  garage: 'Enter a number, like 2 or 2.5.',
  area: 'Enter a whole number of square feet, like 1,500.',
  acres: 'Enter a number of acres, like 0.25 or 2.',
  sqft: 'Enter a whole number of square feet, like 8,000.',
});
// The smallest step a fraction may have: quarter baths, half garage spaces.
const FRACTION_STEPS = Object.freeze({ baths: 4, garage: 2 });

const trimDecimals = (number, places) => String(Number(number.toFixed(places)));

// Typed text → the value the draft stores ('' clears it), or an error the
// field shows. Thousands separators, a $ sign and spaces are allowed; nothing
// else is guessed at. A refused value is never saved. `lotUnit` says what a
// lot size was typed in.
export function parseEssentialInput(field, text, { lotUnit = 'sqft' } = {}) {
  const spec = essentialField(field);
  if (!spec) return { error: 'Unknown field' };
  const raw = String(text ?? '').replace(/[\s,$]/g, '');
  if (raw === '') return { value: '' };
  const number = Number(raw);
  const error = { error: ESSENTIAL_ERRORS[spec.kind === 'lot' ? lotUnit : spec.kind] };
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(raw) || !(number > 0)) return error;
  const step = FRACTION_STEPS[spec.kind];
  if (step) return Number.isInteger(number * step) ? { value: String(number) } : error;
  if (spec.kind === 'lot' && lotUnit === 'acres') {
    const value = trimDecimals(number, 6);
    return Number(value) > 0 ? { value } : error;
  }
  if (!Number.isInteger(number)) return error;
  if (spec.kind === 'lot') return { value: trimDecimals(number / SQFT_PER_ACRE, 6) };
  return { value: String(number) };
}

const withSeparators = (number, places = 2) => number.toLocaleString('en-US', { maximumFractionDigits: places });

// The stored value → what the field shows. A lot size keeps its stored value
// whichever unit shows it.
export function formatEssentialValue(field, value, { lotUnit = null } = {}) {
  const text = String(value ?? '');
  if (text === '') return '';
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  const spec = essentialField(field);
  if (spec?.kind === 'lot') {
    return lotUnitFor(value, lotUnit) === 'acres'
      ? withSeparators(number, 4)
      : withSeparators(Math.round(number * SQFT_PER_ACRE));
  }
  if (spec?.kind === 'money' || spec?.kind === 'area') return withSeparators(number);
  return text;
}

// "= 10,890 sq ft" beneath a lot size typed in acres, and the other way round.
export function lotSizeEquivalent(value, lotUnit) {
  if (!value) return null;
  return lotUnit === 'acres'
    ? `= ${formatEssentialValue('lotSizeTarget', value, { lotUnit: 'sqft' })} sq ft`
    : `= ${formatEssentialValue('lotSizeTarget', value, { lotUnit: 'acres' })} acres`;
}

// Step 1's two questions about who is searching. Presentation only: stored in
// the draft's answers under their existing keys, never written to preferences,
// and never an invitation. "No" to a Realtor is a complete answer.
export const PARTICIPATION_CHOICES = Object.freeze([
  Object.freeze({ key: 'with_co_buyer', label: 'Yes' }),
  Object.freeze({ key: 'on_my_own', label: 'No' }),
]);
export const REALTOR_CHOICES = Object.freeze([
  Object.freeze({ key: 'working_with_one', label: 'Yes' }),
  Object.freeze({ key: 'not_yet', label: 'No' }),
]);

// How many features a collection view holds ("24 features"), or the empty
// state.
export function collectionSummary(view) {
  const total = view.reduce((sum, bucket) => sum + bucket.items.length, 0);
  const fresh = view.find((bucket) => bucket.key === 'fresh_picks')?.items.length || 0;
  if (!total) return { total, fresh, text: '0 features' };
  return { total, fresh, text: `${total} ${total === 1 ? 'feature' : 'features'}` };
}

/* ----------------------------- plus / minus controls ----------------------------- */

// Beds step by one, baths and garage spaces by a half. A blank is a real
// state: the first + sets the smallest amount, and − at the smallest clears the
// answer. An amount between steps (2.25 baths) is kept until it is stepped.
export const ESSENTIAL_STEPS = Object.freeze({
  bedsMin: Object.freeze({ min: 1, step: 1, max: 20 }),
  bathsMin: Object.freeze({ min: 1, step: 0.5, max: 20 }),
  garageSpacesMin: Object.freeze({ min: 1, step: 0.5, max: 20 }),
});
export function stepEssential(field, value, direction) {
  const rule = ESSENTIAL_STEPS[field];
  if (!rule) return String(value ?? '');
  return direction > 0 ? stepUp(value, rule) : stepDown(value, rule);
}

// The Basics' garage, basement and yard choices, in order. "Any" (and Either)
// is no preference and is stored as nothing at all; None is a preference for a
// home without one. Garage capacity is the same
// minimum number Match already reads (garageSpacesMin); 3+ is a minimum of 3.
export const ANY_CHOICE = Object.freeze({ key: 'any', label: 'Any', name: 'Any, no preference' });
export const GARAGE_CAPACITY_CHOICES = Object.freeze([
  ANY_CHOICE,
  Object.freeze({ key: 'none', label: 'None', name: 'None, no garage' }),
  ...[['1', '1 car'], ['1.5', '1.5 cars'], ['2', '2 cars'], ['2.5', '2.5 cars']].map(([key, name]) => Object.freeze({ key, label: key, name: `At least ${name}` })),
  Object.freeze({ key: '3', label: '3+', name: '3 or more cars' }),
]);
export const GARAGE_TYPE_CHOICES = Object.freeze([
  Object.freeze({ key: 'any', label: 'Either', name: 'Either, no preference' }),
  Object.freeze({ key: 'attached', label: 'Attached' }),
  Object.freeze({ key: 'detached', label: 'Detached' }),
]);
export const BASEMENT_CHOICES = Object.freeze([
  ANY_CHOICE, Object.freeze({ key: 'none', label: 'None', name: 'None, no basement' }), Object.freeze({ key: 'full', label: 'Full' }), Object.freeze({ key: 'finished', label: 'Finished' }), Object.freeze({ key: 'walkout', label: 'Walkout' }),
]);
export const YARD_CHOICES = Object.freeze([
  ANY_CHOICE, Object.freeze({ key: 'unfenced', label: 'Unfenced' }), Object.freeze({ key: 'fenced', label: 'Fenced' }), Object.freeze({ key: 'privacy', label: 'Privacy fence' }),
]);
// Which capacity segment a saved minimum shows as. A number the segments don't
// hold (0.5, or 4 entered in the Home Profile) keeps its exact value and says
// so: more than 3 also reads as 3+, anything else as no segment.
export function garageCapacityChoice(value) {
  if (value === '' || value == null) return { key: 'any', exact: null };
  if (GARAGE_CAPACITY_CHOICES.some((choice) => choice.key === value)) return { key: value, exact: null };
  return { key: Number(value) > 3 ? '3' : null, exact: value };
}

/* ------------------------------- places and context ------------------------------- */

const normalizeText = (text) => String(text ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').toLowerCase();

// Typed text for "Something else" / "Add my own" → the amenity to add. Text
// that names an approved amenity (either wording) selects that one; anything
// else is kept exactly as typed under a custom key. Never interpreted.
export function amenityForText(text) {
  const label = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!label) return { error: 'Type the kind of place you’d like nearby.' };
  const norm = normalizeText(label);
  const known = NEARBY_AMENITIES.find((entry) => normalizeText(entry.label) === norm || normalizeText(entry.shortLabel) === norm);
  if (known) return { amenity: { key: known.key, label: known.label } };
  return { amenity: { key: `${CUSTOM_AMENITY_PREFIX}${norm}`.slice(0, 60), label } };
}
export const isCustomAmenity = (entry) => String(entry?.key || '').startsWith(CUSTOM_AMENITY_PREFIX);

// "Places that matter to you": shortcuts that open the editor with a name
// already filled in. A shortcut stores nothing by itself.
export const PLACE_SHORTCUTS = Object.freeze([
  Object.freeze({ key: 'family', label: 'Family & friends', name: 'Family & friends' }),
  Object.freeze({ key: 'work', label: 'Work', name: 'Work' }),
  Object.freeze({ key: 'school', label: 'School', name: 'School' }),
  Object.freeze({ key: 'other', label: 'Other', name: '' }),
]);

// What actually happens to a place (docs/personal-destinations-spec.md): it is
// private to its owner; once confirmed, a place with a maximum drive time is
// compared with the estimated drive from each saved home whose address is
// known; an unknown drive time never counts against a home. Nothing is looked
// up while the buyer is typing.
export const PLACES_PRIVACY_NOTE = 'Only you can see these places. Co-buyers and Realtors can’t.';
export const PLACES_DRIVE_NOTE = 'Add a maximum drive and we’ll compare it with the estimated drive from homes you save. If we can’t get a drive time, it never counts against a home.';

// Maximum driving time choices for an important destination.
export const DESTINATION_MINUTES = Object.freeze([10, 15, 20, 30, 45, 60, 90]);
export const MAX_DESTINATIONS = 10;

// The destination editor's fields → a destination, or the errors to show.
// `keepMinutes` is a limit the place already has, so an edit never refuses it.
export function parseDestinationInput({ label, address, maxDriveMinutes } = {}, { keepMinutes = null } = {}) {
  const name = String(label ?? '').replace(/\s+/g, ' ').trim();
  const place = String(address ?? '').replace(/\s+/g, ' ').trim();
  const errors = {};
  if (!name) errors.label = 'Give this place a name, like Work or Family.';
  else if (name.length > 80) errors.label = 'Keep the name under 80 characters.';
  if (!place) errors.address = 'Enter an address.';
  else if (place.length > 300) errors.address = 'Keep the address under 300 characters.';
  const minutes = maxDriveMinutes === '' || maxDriveMinutes == null ? null : Number(maxDriveMinutes);
  if (minutes !== null && minutes !== keepMinutes && !DESTINATION_MINUTES.includes(minutes)) errors.maxDriveMinutes = 'Choose a driving time.';
  if (Object.keys(errors).length) return { errors };
  return { destination: { label: name, address: place, maxDriveMinutes: minutes } };
}

export const destinationSummary = (destination) => (destination.maxDriveMinutes
  ? `${destination.label} within ${destination.maxDriveMinutes} minutes`
  : destination.label);

export const neighborhoodSettingLabels = (keys = []) => keys.map((key) => neighborhoodSetting(key)?.label).filter(Boolean);

/* ------------------------------- priorities and review ------------------------------- */

const ESSENTIAL_UNITS = Object.freeze({
  bedsMin: ['bed', 'beds'], bathsMin: ['bath', 'baths'], garageSpacesMin: ['car', 'cars'],
});
export const LEVEL_LABELS = Object.freeze({ must: 'Must Have', important: 'Important', nice: 'Nice to Have', dontcare: 'Not selected' });

// One essential as the Home Profile shows it: "$650,000" · "Must Have", "3
// beds" · "Important", or "Not set" with no level. A number that is stored but
// not counted ('dontcare') says so. `entry` is a searchEssentialsView entry
// ({ field, value, tier }).
export function essentialReview(entry, { lotUnit = null } = {}) {
  const spec = essentialField(entry.field);
  if (!spec || entry.value === '' || entry.value == null) return { field: entry.field, label: spec?.label || entry.field, display: 'Not set', level: null, levelLabel: null };
  const shown = formatEssentialValue(entry.field, entry.value, { lotUnit });
  let display;
  if (spec.kind === 'money') display = `$${shown}`;
  else if (spec.kind === 'area') display = `${shown} sq ft`;
  else if (spec.kind === 'lot') display = lotUnitFor(entry.value, lotUnit) === 'acres' ? `${shown} ${Number(entry.value) === 1 ? 'acre' : 'acres'}` : `${shown} sq ft`;
  else {
    const [one, many] = ESSENTIAL_UNITS[entry.field] || ['', ''];
    display = `${shown} ${Number(entry.value) === 1 ? one : many}`.trim();
  }
  return { field: entry.field, label: spec.label, display, level: entry.tier, levelLabel: entry.tier === 'dontcare' ? 'Not in your Match' : LEVEL_LABELS[entry.tier] || null };
}

// One entry of discoveryPrioritiesView in a buyer's words: "Budget up to
// $650,000", "At least 3 beds", "At least 0.25 acres of land"; a feature is
// already in words.
export function priorityText(entry, { lotUnit = null } = {}) {
  if (entry.kind !== 'essential') return entry.label;
  const { display } = essentialReview({ field: entry.field, value: entry.value, tier: entry.level }, { lotUnit });
  if (entry.field === 'budget') return `Budget up to ${display}`;
  if (entry.field === 'sqftTarget') return `Home of at least ${display}`;
  if (entry.field === 'lotSizeTarget') return `Lot of at least ${display}`;
  if (entry.field === 'garageSpacesMin') return `Garage for at least ${display}`;
  return `At least ${display}`;
}

const GARAGE_LABELS = Object.freeze({ attached: 'Attached garage', detached: 'Detached garage', any: 'Attached or detached garage' });

// How one side of a confirmation conflict reads to the buyer ("$650,000 ·
// Must Have", "Must Have", "Not in your collection"). `value` is the
// conflict's `current` or `discovery` (planHomeDiscoveryConfirmation).
export function conflictValueText(conflict, value) {
  if (conflict.type === 'essential') {
    if (!value || value.value === '') return 'Not set';
    const review = essentialReview({ field: conflict.key, value: value.value, tier: value.tier });
    return review.levelLabel ? `${review.display} · ${review.levelLabel}` : review.display;
  }
  if (conflict.type === 'garage') return GARAGE_LABELS[value] || 'Garage';
  // A private destination (Home Profile, work package C): shown only to its owner.
  if (conflict.type === 'destination') {
    if (!value) return 'Removed';
    return [value.label, value.address, value.maxDriveMinutes ? `within ${value.maxDriveMinutes} minutes` : null].filter(Boolean).join(' · ');
  }
  if (!value || value === 'dontcare') return conflict.type === 'neighborhood' ? 'Not selected' : 'Not in your collection';
  return LEVEL_LABELS[value] || value;
}

/* ------------------------------ after confirmation ------------------------------ */

// Where a buyer goes once Discovery is confirmed: the permanent Home Profile,
// opened as its reveal (work package C; src/app/profile/page.js). The
// confirmed screen only bridges to it while account onboarding is finished.
export const DISCOVERY_COMPLETION = Object.freeze({
  href: '/profile?reveal=1',
  label: 'See my Home Profile',
  saveHomeHref: '/homes?add=1',
});
export const DISCOVERY_CONFIRMED_PARAM = 'confirmed';
