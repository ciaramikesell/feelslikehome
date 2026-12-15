// Home Discovery V9 — navigation and Step 1 presentation rules for the
// Discovery screens (docs/home-discovery-v9/spec-v9.0.md §2, revision 2).
//
// Pure and framework-free, so the server page, the client screens and the
// tests share one definition. Nothing here reads or writes a draft or a
// preference: the draft rules stay in homeDiscoveryDraft.js and persistence in
// supabase/homeDiscoveryDrafts.js. Only the flag-gated /discovery route and
// its development preview import this module.
//
//   • The Welcome comes before the six numbered steps and is not counted in
//     the progress. The Home Profile follows them and is not a step either.
//   • The URL carries the step (/discovery?step=3), so browser Back and
//     Forward move between screens and a refresh reopens the same one.
//   • Back from Step 1 returns to the Welcome; Back from the Final review
//     returns to Step 5. Every numbered step can be left with Skip for now.

import { CUSTOM_AMENITY_PREFIX, HOME_DISCOVERY_STEPS, NEARBY_AMENITIES, neighborhoodSetting } from './homeDiscoveryCatalog.js';
import { SQFT_PER_ACRE } from './lotSize.js';

export const DISCOVERY_PATH = '/discovery';
export const WELCOME = 'welcome';
export const DISCOVERY_STEP_COUNT = HOME_DISCOVERY_STEPS.length;
const FIRST_STEP = HOME_DISCOVERY_STEPS[0].number;
const LAST_STEP = HOME_DISCOVERY_STEPS[HOME_DISCOVERY_STEPS.length - 1].number;

export const isDiscoveryStep = (step) => HOME_DISCOVERY_STEPS.some((entry) => entry.number === step);

// ?step=… → a step number, or the Welcome for anything else (missing,
// malformed, out of range). Never throws: a hand-edited URL cannot trap anyone.
export function parseDiscoveryStep(param) {
  const text = Array.isArray(param) ? param[0] : param;
  if (typeof text !== 'string' || !/^\d{1,2}$/.test(text)) return WELCOME;
  const step = Number(text);
  return isDiscoveryStep(step) ? step : WELCOME;
}

export function discoveryHref(step, basePath = DISCOVERY_PATH) {
  return isDiscoveryStep(step) ? `${basePath}?step=${step}` : basePath;
}

export function nextDiscoveryStep(step) {
  if (step === WELCOME) return FIRST_STEP;
  return isDiscoveryStep(step) && step < LAST_STEP ? step + 1 : null;
}

export function previousDiscoveryStep(step) {
  if (!isDiscoveryStep(step) || step === FIRST_STEP) return WELCOME;
  return step - 1;
}

// The progress indicator: "Search essentials … Step 1 of 6", with each
// segment done, current or upcoming. Visited steps the buyer has left are
// shown as done (skipping counts: every step is optional).
export function discoveryProgress(step, visited = []) {
  if (!isDiscoveryStep(step)) return null;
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
// Lot size is asked in square feet (the approved default) and stored in
// acres, the unit Match's lot-size target already uses (lotSize.js).
export const ESSENTIAL_FIELDS = Object.freeze([
  Object.freeze({ field: 'budget', label: 'Maximum budget', unit: '$', unitLabel: 'dollars', placeholder: 'Enter amount', kind: 'money' }),
  Object.freeze({ field: 'bedsMin', label: 'Minimum bedrooms', unit: 'beds', unitLabel: 'bedrooms', placeholder: 'Any', kind: 'count' }),
  Object.freeze({ field: 'bathsMin', label: 'Minimum bathrooms', unit: 'baths', unitLabel: 'bathrooms', placeholder: 'Any', kind: 'half' }),
  Object.freeze({ field: 'sqftTarget', label: 'Minimum square footage', unit: 'sq ft', unitLabel: 'square feet', placeholder: 'Enter area', kind: 'area' }),
  Object.freeze({ field: 'lotSizeTarget', label: 'Minimum lot size', unit: 'sq ft', unitLabel: 'square feet', placeholder: 'Enter size', kind: 'lot' }),
  Object.freeze({ field: 'garageSpacesMin', label: 'Minimum garage capacity', unit: 'cars', unitLabel: 'cars', placeholder: 'Any', kind: 'count' }),
]);
export const essentialField = (field) => ESSENTIAL_FIELDS.find((entry) => entry.field === field) || null;

const ESSENTIAL_ERRORS = Object.freeze({
  money: 'Enter a whole dollar amount, like 650,000.',
  count: 'Enter a whole number, like 3.',
  half: 'Enter a number, like 2 or 2.5.',
  area: 'Enter a whole number of square feet, like 1,500.',
  lot: 'Enter a whole number of square feet, like 8,000.',
});

const trimDecimals = (number, places) => String(Number(number.toFixed(places)));

// Typed text → the value the draft stores ('' clears it), or an error the
// field shows. Thousands separators, a $ sign and spaces are allowed; nothing
// else is guessed at. A refused value is never saved.
export function parseEssentialInput(field, text) {
  const spec = essentialField(field);
  if (!spec) return { error: 'Unknown field' };
  const raw = String(text ?? '').replace(/[\s,$]/g, '');
  if (raw === '') return { value: '' };
  const whole = /^\d+$/.test(raw);
  const decimal = /^\d+(\.\d+)?$/.test(raw);
  const number = Number(raw);
  const error = { error: ESSENTIAL_ERRORS[spec.kind] };
  if (!decimal || !(number > 0)) return error;
  if (spec.kind === 'half') return number * 2 === Math.round(number * 2) ? { value: String(number) } : error;
  if (!whole) return error;
  if (spec.kind === 'lot') return { value: trimDecimals(number / SQFT_PER_ACRE, 6) };
  return { value: String(number) };
}

const withSeparators = (number) => number.toLocaleString('en-US', { maximumFractionDigits: 2 });

// The stored value → what the field shows (lot size back in square feet).
export function formatEssentialValue(field, value) {
  const text = String(value ?? '');
  if (text === '') return '';
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  const spec = essentialField(field);
  if (spec?.kind === 'lot') return withSeparators(Math.round(number * SQFT_PER_ACRE));
  if (spec?.kind === 'money' || spec?.kind === 'area') return withSeparators(number);
  return text;
}

// Firm / Flexible for one essential, as Step 1 shows it:
//   'firm'      the buyer marked it Firm here, or it is a confirmed Must Have;
//   'flexible'  the buyer chose Flexible here, or it is a confirmed value at
//               another level;
//   null        nothing chosen yet — a new value is never preselected.
// The control appears only once there is a valid value.
export function essentialFirmness(draftEntry, viewEntry, confirmedEntry) {
  if (!viewEntry || viewEntry.value === '') return null;
  if (draftEntry?.firm === true) return 'firm';
  if (draftEntry?.relaxed === true) return 'flexible';
  const confirmedValue = String(confirmedEntry?.value ?? '');
  if (confirmedValue === '') return null;
  return confirmedEntry?.tier === 'must' ? 'firm' : 'flexible';
}

// Step 1's two participation questions. Presentation only: stored in the
// draft's answers, never written to preferences, and never an invitation.
export const PARTICIPATION_CHOICES = Object.freeze([
  Object.freeze({ key: 'on_my_own', label: 'On my own' }),
  Object.freeze({ key: 'with_co_buyer', label: 'With a co-buyer' }),
]);
export const REALTOR_CHOICES = Object.freeze([
  Object.freeze({ key: 'not_yet', label: 'Not yet' }),
  Object.freeze({ key: 'working_with_one', label: 'Working with one' }),
]);

// The compact Home Collection line: "24 features · 4 Fresh Picks", or the
// empty state.
export function collectionSummary(view) {
  const total = view.reduce((sum, bucket) => sum + bucket.items.length, 0);
  const fresh = view.find((bucket) => bucket.key === 'fresh_picks')?.items.length || 0;
  if (!total) return { total, fresh, text: '0 features · Your picks will appear here' };
  return { total, fresh, text: `${total} ${total === 1 ? 'feature' : 'features'}${fresh ? ` · ${fresh} Fresh ${fresh === 1 ? 'Pick' : 'Picks'}` : ''}` };
}

/* ------------------------------- Step 2 location ------------------------------- */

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

// Maximum driving time choices for an important destination. Stored as the
// buyer's own private context only: no driving-time check runs yet, so these
// never affect Match and are never shown as verified.
export const DESTINATION_MINUTES = Object.freeze([10, 15, 20, 30, 45, 60, 90]);
export const MAX_DESTINATIONS = 10;

// The destination editor's fields → a destination, or the errors to show.
export function parseDestinationInput({ label, address, maxDriveMinutes } = {}) {
  const name = String(label ?? '').replace(/\s+/g, ' ').trim();
  const place = String(address ?? '').replace(/\s+/g, ' ').trim();
  const errors = {};
  if (!name) errors.label = 'Give this place a name, like Work or Family.';
  else if (name.length > 80) errors.label = 'Keep the name under 80 characters.';
  if (!place) errors.address = 'Enter an address or place.';
  else if (place.length > 300) errors.address = 'Keep the address under 300 characters.';
  const minutes = maxDriveMinutes === '' || maxDriveMinutes == null ? null : Number(maxDriveMinutes);
  if (minutes !== null && !DESTINATION_MINUTES.includes(minutes)) errors.maxDriveMinutes = 'Choose a driving time.';
  if (Object.keys(errors).length) return { errors };
  return { destination: { label: name, address: place, maxDriveMinutes: minutes } };
}

export const destinationSummary = (destination) => (destination.maxDriveMinutes
  ? `${destination.label} within ${destination.maxDriveMinutes} minutes`
  : destination.label);

export const neighborhoodSettingLabels = (keys = []) => keys.map((key) => neighborhoodSetting(key)?.label).filter(Boolean);

/* ------------------------------- Step 6 review ------------------------------- */

const ESSENTIAL_UNITS = Object.freeze({
  bedsMin: ['bed', 'beds'], bathsMin: ['bath', 'baths'], garageSpacesMin: ['car', 'cars'],
});

// One essential as the Final review shows it: "$650,000" · "Firm", "3 beds" ·
// "Flexible", or "Not set" with no firmness. `entry` is a searchEssentialsView
// entry ({ field, value, firm }).
export function essentialReview(entry) {
  const spec = essentialField(entry.field);
  if (!spec || entry.value === '' || entry.value == null) return { field: entry.field, label: spec?.label || entry.field, display: 'Not set', firmness: null };
  const shown = formatEssentialValue(entry.field, entry.value);
  let display;
  if (spec.kind === 'money') display = `$${shown}`;
  else if (spec.kind === 'area' || spec.kind === 'lot') display = `${shown} sq ft`;
  else {
    const [one, many] = ESSENTIAL_UNITS[entry.field] || ['', ''];
    display = `${shown} ${Number(entry.value) === 1 ? one : many}`.trim();
  }
  return { field: entry.field, label: spec.label, display, firmness: entry.firm ? 'Firm' : 'Flexible' };
}

const LEVEL_LABELS = Object.freeze({ must: 'Must Have', important: 'Important', nice: 'Nice to Have', dontcare: 'Not selected' });
const GARAGE_LABELS = Object.freeze({ attached: 'Attached garage', detached: 'Detached garage', any: 'Attached or detached garage' });

// How one side of a confirmation conflict reads to the buyer ("$650,000 ·
// Firm", "Must Have", "Not in your collection"). `value` is the conflict's
// `current` or `discovery` (planHomeDiscoveryConfirmation).
export function conflictValueText(conflict, value) {
  if (conflict.type === 'essential') {
    if (!value || value.value === '') return 'Not set';
    const review = essentialReview({ field: conflict.key, value: value.value, firm: value.tier === 'must' });
    return `${review.display} · ${review.firmness}`;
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
