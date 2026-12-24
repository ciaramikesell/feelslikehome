// Home Discovery V9.0 — the private Discovery draft and the Home Collection.
//
// Pure, React-free and storage-free. Every function takes a draft (and, where
// needed, the participant's CONFIRMED priorities document) and returns a new
// value; nothing here reads or writes the database, and nothing here changes
// Match. Persistence is src/lib/supabase/homeDiscoveryDrafts.js; the draft is
// stored in public.home_discovery_drafts, visible only to its participant.
//
// Reached only through the flag-gated /discovery route (FLH_HOME_DISCOVERY_V9,
// off in Production) and its development preview; the tests pin that.
//
// Rules (docs/home-discovery-v9/spec-v9.0.md §3, catalog HOME_COLLECTION_POLICY,
// docs/home-discovery-v9/drafts-and-collection.md):
//   • A newly selected feature is unclassified (Fresh Picks). Step 3 lets the
//     buyer name dealbreakers (Must Have) and nice bonuses (Nice to Have);
//     classifying is optional.
//   • Priorities the buyer already confirmed appear already sorted, and
//     Discovery never lowers, raises or removes them on its own: only what the
//     buyer explicitly changed during Discovery is written at confirmation.
//     Everything else in the confirmed document — including edits made in My
//     Search while the draft was open — is kept.
//   • At confirmation, Fresh Picks become Important; explicit levels are kept;
//     a newly entered number is Important unless the buyer classified it
//     (setEssentialTier), and a changed number keeps its confirmed level.
//     Nothing is ever demoted except by an explicit buyer action (a level, a
//     move, a removal, a deselection or "No preference").
//   • Skipping a question, or never selecting a feature, writes nothing. A
//     deselection or removal is "not selected" ('dontcare'), never a negative
//     preference, and nothing is ever inferred from anything else.
//   • If something the buyer changed in Discovery was also changed elsewhere
//     after the draft started, confirmation is blocked until the buyer
//     resolves it (resolveConfirmationConflict): nothing silently overwrites a
//     competing edit.
//   • Important destinations are private: they never enter the confirmed
//     document (which co-buyers and Realtors can read). Once confirmed, only
//     their owner's Match reads them (personalDestinations.js).
//   • The draft never reaches Match before confirmation: Match reads only the
//     confirmed document, which this module never mutates in place.

import {
  BASICS_FEATURES, BASICS_FEATURE_IDS, FORMER_PRESET_LABELS, HOME_DISCOVERY_PRESETS, HOME_DISCOVERY_SPEC_VERSION, HOME_DISCOVERY_STEPS, HOME_COLLECTION_BUCKETS,
  HOME_COLLECTION_POLICY, HOME_DISCOVERY_GALLERY, NEIGHBORHOOD_SETTINGS, homeDiscoveryPreset, isBasicsPreset, isGalleryPreset, presetIdentityKey,
} from './homeDiscoveryCatalog.js';
import {
  BUY_WHAT_MATTERS_GROUPS, HOME_PREFERENCE_CRITERIA, LOCATION_SUGGESTED, RETIRED_PURCHASE_BUILT_IN_KEYS,
  criterionDisplayLabel, GARAGE_SPACES_MIN_DEFAULT_TIER, normalizePriorities,
} from './constants.js';
import { addCriterion, moveCriterion, priorityLevels, PRIORITY_LEVELS } from './searchProfile.js';
import { normalizeSearchIntent, prioritiesForExplicitSave } from './searchIntent.js';
import { normalizeSearchAreas } from './searchAreas.js';

// Version 3: three steps, and an explicit level on a search essential.
// Earlier drafts are read as they are: only their screen numbers are mapped.
export const HOME_DISCOVERY_DRAFT_VERSION = 3;

// Draft version -> { old screen number: current step }. Essentials and
// Neighborhood are both Step 1 now, every feature screen is Step 2, and the
// Final review is Step 3.
export const LEGACY_STEP_NUMBERS = Object.freeze({
  1: Object.freeze({ 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 3 }),
  2: Object.freeze({ 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 3 }),
});

// The three screens of Step 3, in order. progress.part is where the buyer is.
export const PRIORITY_PARTS = Object.freeze(['dealbreakers', 'bonuses', 'review']);

const LAST_STEP = HOME_DISCOVERY_STEPS[HOME_DISCOVERY_STEPS.length - 1].number;

export const FRESH_PICKS = 'fresh_picks';
export const COLLECTION_BUCKET_KEYS = Object.freeze(HOME_COLLECTION_BUCKETS.map((bucket) => bucket.key));
// Where the buyer may move an item. Fresh Picks is only where a new pick lands.
export const MOVABLE_BUCKETS = Object.freeze([...HOME_COLLECTION_POLICY.prioritizeDuringOnboarding]);
// Property features only; neighborhood settings are kept separately (location).
export const COLLECTION_CATEGORIES = Object.freeze(['features', 'exterior']);
export const MAX_UNDO = 20;

// The numerical search essentials on Step 1, each on its existing storage in
// the confirmed document ({ value, tier }) and scored exactly as today.
export const SEARCH_ESSENTIALS = Object.freeze({
  budget: Object.freeze({ key: 'budget', label: 'Budget', decimals: false }),
  bedsMin: Object.freeze({ key: 'bedsMin', label: 'Bedrooms', decimals: false }),
  bathsMin: Object.freeze({ key: 'bathsMin', label: 'Bathrooms', decimals: true }),
  sqftTarget: Object.freeze({ key: 'sqftTarget', label: 'Square feet', decimals: false }),
  lotSizeTarget: Object.freeze({ key: 'lotSizeTarget', label: 'Lot size', decimals: true }),
  // Minimum garage spaces: optional, absent from every existing document until
  // the buyer answers it; never inferred from a Garage selection or its type.
  garageSpacesMin: Object.freeze({ key: 'garageSpacesMin', label: 'Garage spaces', decimals: true }),
});

// The level an essential has when the confirmed document does not hold it
// yet. Every other essential is always present (normalizePriorities).
const ESSENTIAL_ABSENT_TIER = Object.freeze({ garageSpacesMin: GARAGE_SPACES_MIN_DEFAULT_TIER });

// Numbers Step 1 might ask that no existing preference can hold, refused
// rather than stored under an invented criterion. None today: garage capacity
// is supported by priorities.garageSpacesMin (docs/garage-capacity-match.md).
export const UNSUPPORTED_ESSENTIALS = Object.freeze({});

// Retired purchase identities (silently ignored by both scorers) whose exact
// current replacement the V9 catalog defines: same feature, new identity
// ("a new identity is used instead", catalog.md §3.1). Nothing else is ever
// treated as equivalent: features:Pantry is not a walk-in pantry,
// features:Basement is not a full basement, homeFeel:Natural Light is not
// large windows.
export const RETIRED_CANONICAL_EQUIVALENTS = Object.freeze({
  'features:Walk-In Closet': 'lifestyle.walk-in-closet',
  'features:Hardwood Floors': 'architectural.hardwood-floors',
});

export const MAX_NEARBY_AMENITIES = 30;
export const MAX_IMPORTANT_DESTINATIONS = 10;
// `lotSizeUnit` ('acres' | 'sqft') is only how Step 1 shows the number.
const ANSWER_KEYS = Object.freeze(['participation', 'realtorInvolvement', 'lotSizeUnit']);

export const DRAFT_ERRORS = Object.freeze({
  UNKNOWN_PRESET: 'unknown_preset',
  GATED: 'gated',
  RETIRED_IDENTITY: 'retired_identity',
  CONFLICTING_CHOICE: 'conflicting_choice',
  NOT_IN_COLLECTION: 'not_in_collection',
  INVALID_BUCKET: 'invalid_bucket',
  INVALID_VALUE: 'invalid_value',
  UNSUPPORTED_ESSENTIAL: 'unsupported_essential',
  NOTHING_TO_UNDO: 'nothing_to_undo',
  NOT_HOME_BUY: 'not_home_buy',
  NO_SUCH_CONFLICT: 'no_such_conflict',
});

export class HomeDiscoveryDraftError extends Error {
  constructor(code, message, details = null) {
    super(message || code);
    this.name = 'HomeDiscoveryDraftError';
    this.code = code;
    this.details = details;
  }
}
const fail = (code, message, details) => { throw new HomeDiscoveryDraftError(code, message, details); };

/* --------------------------------- helpers -------------------------------- */

const keyOf = (categoryKey, label) => `${categoryKey}:${label}`;
// Exact-meaning comparison only: case, curly quotes, repeated spaces and a
// trailing full stop. Nothing semantic ("pantry" never matches "Walk-in pantry").
export const normalizeLabel = (text) => String(text ?? '')
  .replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').toLowerCase();
const cleanText = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sameSet = (a = [], b = []) => a.length === b.length && a.every((value) => b.includes(value));
const GARAGE_KEY = 'exterior:Garage';
const GARAGE_TYPES = Object.freeze(['attached', 'detached']);
const RETIRED_KEYS = new Set(RETIRED_PURCHASE_BUILT_IN_KEYS);
// Retired identities compared without case or spacing: a variant of a retired
// identity is never (re)introduced (catalog.md §1).
const RETIRED_BY_NORMALIZED = new Map(RETIRED_PURCHASE_BUILT_IN_KEYS.map((key) => {
  const [categoryKey, ...rest] = key.split(':');
  return [`${categoryKey}:${normalizeLabel(rest.join(':'))}`, key];
}));
const retiredKeyFor = (categoryKey, label) => RETIRED_BY_NORMALIZED.get(`${categoryKey}:${normalizeLabel(label)}`) || null;

const PRESETS_BY_KEY = HOME_DISCOVERY_PRESETS.reduce((map, preset) => {
  const key = presetIdentityKey(preset);
  map.set(key, [...(map.get(key) || []), preset]);
  return map;
}, new Map());

// Canonical identities a typed custom feature is deduplicated against, in
// priority order: the V9 presets (by V9 wording or stored label), then the
// existing Home to Buy catalog and Home Preferences. Exact normalized match only.
const CANONICAL_LOOKUP = (() => {
  const lookup = new Map();
  const add = (text, entry) => { const norm = normalizeLabel(text); if (norm && !lookup.has(norm)) lookup.set(norm, entry); };
  HOME_DISCOVERY_PRESETS.forEach((preset) => {
    add(preset.label, { preset });
    if (!preset.qualifier) add(preset.identity.label, { preset });
  });
  Object.entries(FORMER_PRESET_LABELS).forEach(([id, labels]) => labels.forEach((label) => add(label, { preset: homeDiscoveryPreset(id) })));
  [...BUY_WHAT_MATTERS_GROUPS.flatMap(([, items]) => items), ...Object.values(HOME_PREFERENCE_CRITERIA)]
    .filter((entry) => COLLECTION_CATEGORIES.includes(entry.categoryKey))
    .forEach((entry) => add(entry.label, { identity: { categoryKey: entry.categoryKey, label: entry.label, kind: entry.kind || 'check' } }));
  // A retired label whose exact replacement exists selects the replacement.
  Object.entries(RETIRED_CANONICAL_EQUIVALENTS).forEach(([retiredKey, presetId]) => add(retiredKey.split(':')[1], { preset: homeDiscoveryPreset(presetId) }));
  return lookup;
})();

// Choices no home can meet together: a garage and no garage, a basement and no
// basement, and a fenced and an unfenced yard (same yard rule as My Search).
const NO_GARAGE_KEY = presetIdentityKey(homeDiscoveryPreset(BASICS_FEATURES.garage.none));
const NO_BASEMENT_KEY = presetIdentityKey(homeDiscoveryPreset(BASICS_FEATURES.basement.none));
const BASEMENT_KEYS = Object.values(BASICS_FEATURES.basement).map((id) => presetIdentityKey(homeDiscoveryPreset(id))).filter((key) => key !== NO_BASEMENT_KEY);
const FENCED_KEYS = [HOME_PREFERENCE_CRITERIA.fencedYard, HOME_PREFERENCE_CRITERIA.privacyFence].map((c) => keyOf(c.categoryKey, c.label));
const UNFENCED_KEY = keyOf(HOME_PREFERENCE_CRITERIA.unfencedYard.categoryKey, HOME_PREFERENCE_CRITERIA.unfencedYard.label);
function conflictingKeys(key) {
  if (key === UNFENCED_KEY) return FENCED_KEYS;
  if (FENCED_KEYS.includes(key)) return [UNFENCED_KEY];
  if (key === NO_GARAGE_KEY) return [GARAGE_KEY];
  if (key === GARAGE_KEY) return [NO_GARAGE_KEY];
  if (key === NO_BASEMENT_KEY) return BASEMENT_KEYS;
  if (BASEMENT_KEYS.includes(key)) return [NO_BASEMENT_KEY];
  return [];
}

// Location criteria Discovery does not offer as features (Sidewalks, Mature
// Trees…): a returning buyer's own, kept apart from the collection.
const NEIGHBORHOOD_LABELS = new Set(LOCATION_SUGGESTED.map((item) => item.label).filter((label) => !PRESETS_BY_KEY.has(keyOf('location', label))));

// Whether an identity belongs in the property-feature collection: every
// features / exterior criterion, plus any V9 preset identity in another
// category (Location & Neighborhood features such as location:Cul-de-Sac, and
// location:Waterfront). Those presets are collection items, never neighborhood
// settings.
const isPresetKey = (key) => PRESETS_BY_KEY.has(key);
const isCollectionIdentity = (categoryKey, label) => COLLECTION_CATEGORIES.includes(categoryKey) || isPresetKey(keyOf(categoryKey, label));
const NEIGHBORHOOD_SETTING_KEYS = NEIGHBORHOOD_SETTINGS.map((entry) => entry.key);

function garageTypesFromPreference(preference) {
  return preference === 'attached' || preference === 'detached' ? [preference] : [...GARAGE_TYPES];
}
function garagePreferenceFromTypes(types) {
  return types.length === 1 ? types[0] : 'any';
}

function nextSeq(draft) {
  return (draft.seq || 0) + 1;
}

const levelOf = (tier) => (PRIORITY_LEVELS.includes(tier) ? tier : null);

function confirmedSelections(confirmedRaw) {
  const priorities = normalizePriorities(confirmedRaw || {});
  const all = priorityLevels(priorities).flatMap((level) => level.items);
  const sourceOf = (categoryKey, label) => (priorities[categoryKey]?.customItems || []).find((entry) => entry.label === label)?.source;
  const selections = all.filter((item) => !item.legacy)
    .map((item) => ({ ...item, source: sourceOf(item.categoryKey, item.label) === 'custom' ? 'custom' : 'catalog' }));
  return { priorities, selections, legacy: all.filter((item) => item.legacy) };
}

// What the confirmed document said when the draft started (or was last
// brought up to date), for the fields Discovery edits outside the collection.
function basisFrom(priorities) {
  const essentials = Object.fromEntries(Object.keys(SEARCH_ESSENTIALS).map((field) => [field, {
    value: String(priorities[field]?.value ?? ''), tier: priorities[field]?.tier || ESSENTIAL_ABSENT_TIER[field] || 'dontcare',
  }]));
  const neighborhood = Object.fromEntries(Object.entries(priorities.location?.tiers || {})
    .filter(([label, tier]) => levelOf(tier) && !retiredKeyFor('location', label) && !isPresetKey(keyOf('location', label))));
  return { essentials, neighborhood };
}

function seededItem(selection, priorities, seq) {
  const item = {
    key: selection.key,
    categoryKey: selection.categoryKey,
    label: selection.label,
    kind: selection.kind || 'check',
    source: selection.source,
    presetIds: (PRESETS_BY_KEY.get(selection.key) || []).map((preset) => preset.id),
    origin: 'confirmed',
    baseTier: selection.tier,
    bucket: selection.tier,
    seq,
  };
  if (selection.key === GARAGE_KEY) {
    item.garageTypes = garageTypesFromPreference(priorities.exterior?.garagePreference);
    item.baseGarageTypes = [...item.garageTypes];
  }
  return item;
}

// True when the buyer changed this item during Discovery (or it is new).
export function isCollectionItemChanged(item) {
  if (item.origin !== 'confirmed') return true;
  if (item.bucket !== item.baseTier) return true;
  return item.key === GARAGE_KEY && !sameSet(item.garageTypes, item.baseGarageTypes);
}

/* ------------------------------ create / load ----------------------------- */

// A new draft for a participant, seeded from their confirmed document so the
// priorities they already set appear already sorted. A brand-new buyer (no
// document) starts empty.
export function createHomeDiscoveryDraft(confirmedRaw = null) {
  const { priorities, selections } = confirmedSelections(confirmedRaw);
  const draft = emptyDraft();
  draft.basis = basisFrom(priorities);
  selections.filter((item) => isCollectionIdentity(item.categoryKey, item.label)).forEach((selection) => {
    draft.seq = nextSeq(draft);
    draft.collection[selection.key] = seededItem(selection, priorities, draft.seq);
  });
  return normalizeHomeDiscoveryDraft(draft);
}

function emptyDraft() {
  return {
    version: HOME_DISCOVERY_DRAFT_VERSION,
    specVersion: HOME_DISCOVERY_SPEC_VERSION,
    experience: 'home_buy',
    seq: 0,
    progress: { step: HOME_DISCOVERY_STEPS[0].number, visited: [HOME_DISCOVERY_STEPS[0].number] },
    answers: {},
    collection: {},
    removed: {},
    retiredReplacements: {},
    essentials: {},
    location: { neighborhood: {}, neighborhoodNoPreference: false, settingsNoPreference: false, amenitiesNoPreference: false },
    basis: { essentials: {}, neighborhood: {} },
  };
}

function normalizeEssentialEntry(field, entry) {
  if (!entry || typeof entry !== 'object') return null;
  const next = {};
  if (typeof entry.value === 'string') { try { next.value = essentialValue(field, entry.value); } catch { /* dropped */ } }
  if (PRIORITY_LEVELS.includes(entry.tier)) next.tier = entry.tier;
  else if (entry.firm === true) next.firm = true;
  else if (entry.relaxed === true) next.relaxed = true;
  return Object.keys(next).length ? next : null;
}

// A location criterion that is now one of the gallery's Location & Neighborhood
// features, answered in an earlier draft as a neighborhood setting, becomes the
// same feature in the collection: same identity, same level, same basis. One
// the buyer deselected stays deselected. Nothing else about the draft changes.
function adoptLocationFeatures(draft) {
  const labels = new Set([...Object.keys(draft.location.neighborhood), ...Object.keys(draft.basis.neighborhood)].filter((label) => isPresetKey(keyOf('location', label))));
  labels.forEach((label) => {
    const key = keyOf('location', label);
    const answer = draft.location.neighborhood[label];
    const baseTier = levelOf(draft.basis.neighborhood[label]);
    delete draft.location.neighborhood[label];
    delete draft.basis.neighborhood[label];
    // No answer: a confirmed level alone is picked up from the document (rebase).
    if (!answer || draft.collection[key] || draft.removed[key]) return;
    if (!answer.selected && !baseTier) return;
    draft.seq = nextSeq(draft);
    const item = {
      key, categoryKey: 'location', label, kind: 'check', source: 'catalog',
      presetIds: PRESETS_BY_KEY.get(key).map((preset) => preset.id),
      origin: baseTier ? 'confirmed' : 'new', baseTier, bucket: (answer.selected && answer.tier) || baseTier || FRESH_PICKS, seq: draft.seq,
    };
    if (answer.selected) draft.collection[key] = item;
    else draft.removed[key] = { item: { ...item, bucket: baseTier }, seq: draft.seq };
  });
}

// Defensive read of a stored draft: unknown keys, malformed entries and
// out-of-range values are dropped, never interpreted. Returns a fresh object.
export function normalizeHomeDiscoveryDraft(raw) {
  const draft = emptyDraft();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return draft;
  draft.seq = Number.isInteger(raw.seq) && raw.seq >= 0 ? raw.seq : 0;
  const validStep = (step) => HOME_DISCOVERY_STEPS.some((entry) => entry.number === step);
  // A draft saved under an earlier numbering resumes on the same screen.
  const legacy = LEGACY_STEP_NUMBERS[raw.version];
  const currentStep = (step) => (legacy ? (Number.isInteger(step) ? legacy[step] ?? null : null) : step);
  const step = currentStep(raw.progress?.step);
  if (raw.progress && validStep(step)) draft.progress.step = step;
  if (draft.progress.step === LAST_STEP && !legacy && PRIORITY_PARTS.includes(raw.progress?.part)) draft.progress.part = raw.progress.part;
  if (Array.isArray(raw.progress?.visited)) draft.progress.visited = [...new Set(raw.progress.visited.map(currentStep).filter(validStep))].sort((a, b) => a - b);
  ANSWER_KEYS.forEach((key) => { if (typeof raw.answers?.[key] === 'string') draft.answers[key] = cleanText(raw.answers[key], 60); });
  const validItem = (item) => item && typeof item === 'object' && isCollectionIdentity(item.categoryKey, item.label)
    && typeof item.label === 'string' && item.label && item.key === keyOf(item.categoryKey, item.label)
    && COLLECTION_BUCKET_KEYS.includes(item.bucket);
  const copyItem = (item) => ({
    key: item.key, categoryKey: item.categoryKey, label: item.label, kind: item.kind === 'rating' ? 'rating' : 'check',
    source: item.source === 'custom' ? 'custom' : 'catalog',
    presetIds: Array.isArray(item.presetIds) ? item.presetIds.filter((id) => homeDiscoveryPreset(id)) : [],
    origin: item.origin === 'confirmed' ? 'confirmed' : 'new',
    baseTier: levelOf(item.baseTier),
    bucket: item.bucket,
    seq: Number.isInteger(item.seq) ? item.seq : 0,
    ...(item.key === GARAGE_KEY ? {
      garageTypes: (Array.isArray(item.garageTypes) ? item.garageTypes : []).filter((type) => GARAGE_TYPES.includes(type)),
      baseGarageTypes: (Array.isArray(item.baseGarageTypes) ? item.baseGarageTypes : []).filter((type) => GARAGE_TYPES.includes(type)),
    } : {}),
  });
  Object.values(raw.collection || {}).filter(validItem).forEach((item) => {
    const copy = copyItem(item);
    if (copy.origin === 'confirmed' && !copy.baseTier) return;
    if (RETIRED_KEYS.has(copy.key)) return;
    draft.collection[copy.key] = copy;
  });
  Object.values(raw.removed || {}).forEach((entry) => {
    if (!validItem(entry?.item) || draft.collection[entry.item.key]) return;
    draft.removed[entry.item.key] = { item: copyItem(entry.item), seq: Number.isInteger(entry.seq) ? entry.seq : 0 };
  });
  Object.entries(raw.retiredReplacements || {}).forEach(([retiredKey, presetId]) => {
    if (RETIRED_CANONICAL_EQUIVALENTS[retiredKey] === presetId) draft.retiredReplacements[retiredKey] = presetId;
  });
  Object.keys(SEARCH_ESSENTIALS).forEach((field) => {
    const entry = normalizeEssentialEntry(field, raw.essentials?.[field]);
    if (entry) draft.essentials[field] = entry;
    const base = raw.basis?.essentials?.[field];
    if (base && typeof base.value === 'string' && typeof base.tier === 'string') draft.basis.essentials[field] = { value: base.value, tier: base.tier };
  });
  Object.entries(raw.location?.neighborhood || {}).forEach(([label, entry]) => {
    if (!entry || typeof entry.selected !== 'boolean' || !label || retiredKeyFor('location', label)) return;
    draft.location.neighborhood[label] = { selected: entry.selected, tier: entry.selected ? levelOf(entry.tier) : null };
  });
  Object.entries(raw.basis?.neighborhood || {}).forEach(([label, tier]) => { if (levelOf(tier)) draft.basis.neighborhood[label] = tier; });
  adoptLocationFeatures(draft);
  draft.location.neighborhoodNoPreference = raw.location?.neighborhoodNoPreference === true;
  draft.location.amenitiesNoPreference = raw.location?.amenitiesNoPreference === true;
  draft.location.settingsNoPreference = raw.location?.settingsNoPreference === true;
  if (raw.location && Object.hasOwn(raw.location, 'settings')) draft.location.settings = normalizeSettings(raw.location.settings);
  if (raw.location && Object.hasOwn(raw.location, 'searchAreas')) draft.location.searchAreas = normalizeSearchAreas(raw.location.searchAreas);
  if (raw.location && Object.hasOwn(raw.location, 'nearbyAmenities')) draft.location.nearbyAmenities = normalizeAmenities(raw.location.nearbyAmenities);
  if (raw.location && Object.hasOwn(raw.location, 'importantDestinations')) draft.location.importantDestinations = normalizeDestinations(raw.location.importantDestinations);
  const profileEditId = cleanText(raw.profileEdit?.id, 80);
  if (profileEditId) draft.profileEdit = { id: profileEditId };
  return draft;
}

// A draft the Home Profile wrote to save private destinations through the
// atomic confirmation (work package C). It is plumbing for one profile edit,
// never a Home Discovery the buyer started: Discovery does not resume it, the
// profile does not report it as an unfinished Discovery, and a genuine draft
// (which never carries this marker) is never mistaken for one.
export const isProfileEditDraft = (rawDraft) => Boolean(rawDraft && typeof rawDraft === 'object' && typeof rawDraft.profileEdit?.id === 'string' && rawDraft.profileEdit.id);
export const markProfileEditDraft = (rawDraft, id) => ({ ...normalizeHomeDiscoveryDraft(rawDraft), profileEdit: { id: cleanText(id, 80) } });

// Brings a resumed draft up to date with the confirmed document, for display:
// whatever the buyer has not touched in Discovery follows the confirmed
// document (an edit made in My Search meanwhile shows), and newly confirmed
// priorities appear already sorted. The buyer's own Discovery changes are
// never undone, and their basis is kept so a competing edit stays visible as a
// conflict (planHomeDiscoveryConfirmation).
export function rebaseHomeDiscoveryDraft(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const { priorities, selections } = confirmedSelections(confirmedRaw);
  const current = new Map(selections.filter((item) => isCollectionIdentity(item.categoryKey, item.label)).map((item) => [item.key, item]));
  Object.values(draft.collection).forEach((item) => {
    const confirmed = current.get(item.key);
    if (item.origin === 'confirmed' && !isCollectionItemChanged(item)) {
      if (confirmed) draft.collection[item.key] = seededItem(confirmed, priorities, item.seq);
      else delete draft.collection[item.key];
      return;
    }
    if (item.origin === 'new' && confirmed && item.bucket === FRESH_PICKS) {
      // An unsorted pick now confirmed elsewhere is simply that existing priority.
      draft.collection[item.key] = { ...seededItem(confirmed, priorities, item.seq), presetIds: [...new Set([...item.presetIds, ...seededItem(confirmed, priorities, item.seq).presetIds])] };
    }
  });
  current.forEach((confirmed, key) => {
    // A removed confirmed priority stays removed (the buyer's change). A new
    // pick removed here but since confirmed elsewhere is an existing priority.
    if (draft.collection[key] || draft.removed[key]?.item.origin === 'confirmed') return;
    delete draft.removed[key];
    draft.seq = nextSeq(draft);
    draft.collection[key] = seededItem(confirmed, priorities, draft.seq);
  });
  const basis = basisFrom(priorities);
  Object.keys(SEARCH_ESSENTIALS).forEach((field) => {
    if (!draft.essentials[field] || !draft.basis.essentials[field]) draft.basis.essentials[field] = basis.essentials[field];
  });
  const neighborhoodBasis = {};
  new Set([...Object.keys(basis.neighborhood), ...Object.keys(draft.basis.neighborhood)]).forEach((label) => {
    const tier = draft.location.neighborhood[label] ? draft.basis.neighborhood[label] : basis.neighborhood[label];
    if (tier) neighborhoodBasis[label] = tier;
  });
  draft.basis.neighborhood = neighborhoodBasis;
  return normalizeHomeDiscoveryDraft(draft);
}

/* ---------------------------- Home Collection ops ---------------------------- */

function withItem(draft, item) {
  const removed = { ...draft.removed };
  delete removed[item.key];
  return { ...draft, collection: { ...draft.collection, [item.key]: item }, removed };
}

// The minimum garage capacity as it stands: this draft's answer, or the
// confirmed one it started from.
const garageCapacityNow = (draft) => draft.essentials.garageSpacesMin?.value ?? draft.basis.essentials.garageSpacesMin?.value ?? '';

// The message is the buyer's: the screens show it as it is.
function assertNoConflict(draft, key) {
  const clash = conflictingKeys(key).find((other) => draft.collection[other]);
  if (!clash && !(key === NO_GARAGE_KEY && garageCapacityNow(draft))) return;
  let message = 'A fenced yard and an unfenced yard can’t both be chosen. Remove one first.';
  if (!clash) message = 'You’ve asked for a minimum garage capacity. Clear it before choosing No garage.';
  else if ([key, clash].includes(NO_GARAGE_KEY)) message = 'A garage and no garage can’t both be chosen. Remove one first.';
  else if ([key, clash].includes(NO_BASEMENT_KEY)) message = 'A basement and no basement can’t both be chosen. Remove one first.';
  fail(DRAFT_ERRORS.CONFLICTING_CHOICE, message, { key, clash: clash || 'garageSpacesMin' });
}

function failRetired(retiredKey) {
  const presetId = RETIRED_CANONICAL_EQUIVALENTS[retiredKey] || null;
  const label = retiredKey.slice(retiredKey.indexOf(':') + 1);
  fail(DRAFT_ERRORS.RETIRED_IDENTITY,
    presetId
      ? `“${label}” is now “${homeDiscoveryPreset(presetId).label}”.`
      : `“${label}” is no longer a criterion Match can use, so it can’t be added. Describe the feature in other words to keep it as your own.`,
    { retiredKey, equivalentPresetId: presetId });
}

// Restores a removed item exactly as it was (same level, same garage types).
function restoreRemoved(draft, key) {
  const entry = draft.removed[key];
  assertNoConflict(draft, key);
  return withItem(draft, { ...entry.item });
}

// Adds an identity to the collection. Already present: unchanged. Removed
// earlier in this draft: restored as it was (a priority the buyer already
// confirmed returns at its level, never demoted to Fresh Picks).
function addIdentity(rawDraft, identity, { presetId = null, source = 'catalog', garageType = null, bucket = FRESH_PICKS } = {}) {
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  const key = keyOf(identity.categoryKey, identity.label);
  const retired = retiredKeyFor(identity.categoryKey, identity.label);
  if (retired) failRetired(retired);
  let existing = draft.collection[key];
  if (!existing && draft.removed[key]) {
    draft = restoreRemoved(draft, key);
    existing = draft.collection[key];
    // Choosing one garage type after removing the garage restores its level
    // with just the type now chosen, not the types it had before.
    if (garageType) {
      existing = { ...existing, garageTypes: [garageType] };
      draft = withItem(draft, existing);
    }
  }
  if (existing) {
    const presetIds = presetId && !existing.presetIds.includes(presetId) ? [...existing.presetIds, presetId] : existing.presetIds;
    const garageTypes = garageType && !existing.garageTypes?.includes(garageType) ? [...(existing.garageTypes || []), garageType] : existing.garageTypes;
    if (presetIds === existing.presetIds && garageTypes === existing.garageTypes) return draft;
    return withItem(draft, { ...existing, presetIds, ...(garageTypes ? { garageTypes } : {}) });
  }
  assertNoConflict(draft, key);
  const seq = nextSeq(draft);
  const item = {
    key, categoryKey: identity.categoryKey, label: identity.label, kind: identity.kind || 'check', source,
    presetIds: presetId ? [presetId] : [], origin: 'new', baseTier: null, bucket, seq,
    ...(key === GARAGE_KEY ? { garageTypes: garageType ? [garageType] : [...GARAGE_TYPES], baseGarageTypes: [] } : {}),
  };
  return withItem({ ...draft, seq }, item);
}

// The buyer's own feature that says exactly what a preset says ("Privacy",
// typed before Discovery offered it), or null. It already is that preference,
// so its card shows as chosen and no second criterion is ever added beside it.
// The stored feature is never rewritten.
function customTwinOf(draft, preset, items = Object.values(draft.collection)) {
  if (preset.qualifier) return null;
  const names = new Set([preset.label, preset.identity.label, ...(FORMER_PRESET_LABELS[preset.id] || [])].map(normalizeLabel));
  return items.find((item) => item.source === 'custom' && item.key !== presetIdentityKey(preset) && names.has(normalizeLabel(item.label))) || null;
}

export function selectPreset(rawDraft, presetId) {
  const preset = homeDiscoveryPreset(presetId);
  if (!preset) fail(DRAFT_ERRORS.UNKNOWN_PRESET, `Unknown preset ${presetId}`);
  if (preset.availability.status !== 'available') fail(DRAFT_ERRORS.GATED, preset.availability.reason);
  const current = normalizeHomeDiscoveryDraft(rawDraft);
  if (customTwinOf(current, preset)) return current;
  // Taken back a moment ago: it returns as it was, at its own level.
  const removedTwin = !current.collection[presetIdentityKey(preset)] && customTwinOf(current, preset, Object.values(current.removed).map((entry) => entry.item));
  if (removedTwin) return restoreRemoved(current, removedTwin.key);
  return addIdentity(rawDraft, { ...preset.identity, kind: 'check' }, { presetId, garageType: preset.qualifier?.value || null });
}

// Deselecting a preset on its screen. For the two garage presets this removes
// only that garage type; the Garage criterion itself leaves the collection
// (undoably) when neither type remains.
export function deselectPreset(rawDraft, presetId) {
  const preset = homeDiscoveryPreset(presetId);
  if (!preset) fail(DRAFT_ERRORS.UNKNOWN_PRESET, `Unknown preset ${presetId}`);
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  const twin = customTwinOf(draft, preset);
  if (twin) draft = removeCollectionItem(draft, twin.key);
  const key = presetIdentityKey(preset);
  const item = draft.collection[key];
  if (!item) return draft;
  if (key === GARAGE_KEY && preset.qualifier) {
    const garageTypes = (item.garageTypes || []).filter((type) => type !== preset.qualifier.value);
    if (garageTypes.length) return withItem(draft, { ...item, garageTypes });
  }
  return removeCollectionItem(draft, key);
}

// A buyer's own feature. Text that exactly names a catalog feature (or one
// already in the collection) selects that one instead of a duplicate; text
// naming a retired identity with an exact replacement selects the
// replacement; anything else is kept exactly as typed, enters Fresh Picks,
// and is never interpreted.
export function addCustomFeature(rawDraft, typedText, { categoryKey = 'features' } = {}) {
  if (!COLLECTION_CATEGORIES.includes(categoryKey)) fail(DRAFT_ERRORS.INVALID_VALUE, `Custom features belong to ${COLLECTION_CATEGORIES.join(' or ')}`);
  const label = cleanText(typedText, 80);
  if (!label) fail(DRAFT_ERRORS.INVALID_VALUE, 'A custom feature needs a name');
  const norm = normalizeLabel(label);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const inDraft = [...Object.values(draft.collection), ...Object.values(draft.removed).map((entry) => entry.item)]
    .find((item) => normalizeLabel(item.label) === norm);
  if (inDraft) {
    // The same garage both ways: re-adding "Garage" keeps whichever types it has.
    if (!draft.collection[inDraft.key]) return restoreRemoved(draft, inDraft.key);
    return draft;
  }
  const canonical = CANONICAL_LOOKUP.get(norm);
  if (canonical?.preset) {
    return selectPreset(draft, canonical.preset.id);
  }
  if (canonical?.identity) return addIdentity(draft, canonical.identity);
  return addIdentity(draft, { categoryKey, label, kind: 'check' }, { source: 'custom' });
}

// Existing preferences that fit what the buyer is typing in "Add your own", so
// they can pick one instead of writing a second version of it. Every typed
// word must start a word of the feature's name (or of a name it had before);
// nothing is matched by meaning. Ones already chosen are left out. `label`,
// given to addCustomFeature, selects that existing preference.
const SUGGESTIONS = (() => {
  const byKey = new Map();
  CANONICAL_LOOKUP.forEach((entry, name) => {
    if (entry.preset && entry.preset.availability.status !== 'available') return;
    const id = entry.preset ? entry.preset.id : keyOf(entry.identity.categoryKey, entry.identity.label);
    const label = entry.preset ? entry.preset.label : criterionDisplayLabel(entry.identity.categoryKey, entry.identity.label);
    const known = byKey.get(id) || { id, label, preset: entry.preset || null, key: entry.preset ? presetIdentityKey(entry.preset) : id, add: entry.preset ? label : entry.identity.label, words: [] };
    known.words.push(...name.split(/[^a-z0-9]+/));
    byKey.set(id, known);
  });
  return [...byKey.values()];
})();
export function featureSuggestions(rawDraft, text, limit = 5) {
  const words = normalizeLabel(text).split(/[^a-z0-9]+/).filter(Boolean);
  if (words.join('').length < 2) return [];
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return SUGGESTIONS
    .filter((entry) => words.every((word) => entry.words.some((candidate) => candidate.startsWith(word))))
    .filter((entry) => (entry.preset ? !presetSelected(draft, entry.preset) : !draft.collection[entry.key]))
    .slice(0, limit)
    .map(({ id, label, add }) => ({ id, label, text: add }));
}

export function moveCollectionItem(rawDraft, key, bucket) {
  if (!MOVABLE_BUCKETS.includes(bucket)) fail(DRAFT_ERRORS.INVALID_BUCKET, `Items move to ${MOVABLE_BUCKETS.join(', ')}`);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const item = draft.collection[key];
  if (!item) fail(DRAFT_ERRORS.NOT_IN_COLLECTION, `${key} is not in the collection`);
  return item.bucket === bucket ? draft : withItem(draft, { ...item, bucket });
}

export function removeCollectionItem(rawDraft, key) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const item = draft.collection[key];
  if (!item) return draft;
  const seq = nextSeq(draft);
  const collection = { ...draft.collection };
  delete collection[key];
  // New picks are forgotten once they fall off the undo window; a removed
  // confirmed priority is remembered until confirmation (it is a change).
  const removed = { ...draft.removed, [key]: { item, seq } };
  const undoable = Object.values(removed).sort((a, b) => b.seq - a.seq);
  undoable.slice(MAX_UNDO).forEach((entry) => { if (entry.item.origin !== 'confirmed') delete removed[entry.item.key]; });
  return { ...draft, seq, collection, removed };
}

// Undoes the most recent removal, or the removal of `key`.
export function undoCollectionRemoval(rawDraft, key = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const entries = Object.values(draft.removed).sort((a, b) => b.seq - a.seq);
  const target = key ? draft.removed[key] : entries[0];
  if (!target || (!key && entries.indexOf(target) >= MAX_UNDO)) fail(DRAFT_ERRORS.NOTHING_TO_UNDO, 'Nothing to undo');
  return restoreRemoved(draft, target.item.key);
}

/* ----------------------------- retired criteria ------------------------------ */

// The buyer's confirmed selections that Match now ignores (retired purchase
// built-ins), each with its exact replacement where the catalog defines one.
// Shown so the buyer can choose to move to the replacement; never automatic.
export function retiredSelectionsView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return confirmedSelections(confirmedRaw).legacy.map((item) => {
    const presetId = RETIRED_CANONICAL_EQUIVALENTS[item.key] || null;
    return {
      key: item.key, label: item.label, tier: item.tier,
      equivalent: presetId ? { presetId, label: homeDiscoveryPreset(presetId).label, key: presetIdentityKey(homeDiscoveryPreset(presetId)) } : null,
      replaced: Boolean(draft.retiredReplacements[item.key]),
    };
  });
}

// The buyer explicitly moves a retired selection to its exact replacement: the
// replacement joins the collection at the retired selection's level (or keeps
// its own level if already chosen), and at confirmation the retired identity
// is set to not selected. Refused when there is no exact replacement.
export function adoptCanonicalEquivalent(rawDraft, retiredKey, confirmedRaw) {
  const presetId = RETIRED_CANONICAL_EQUIVALENTS[retiredKey];
  if (!presetId) fail(DRAFT_ERRORS.RETIRED_IDENTITY, `${retiredKey} has no exact current equivalent`, { retiredKey, equivalentPresetId: null });
  const retired = confirmedSelections(confirmedRaw).legacy.find((item) => item.key === retiredKey);
  if (!retired) fail(DRAFT_ERRORS.INVALID_VALUE, `${retiredKey} is not one of your selections`);
  const preset = homeDiscoveryPreset(presetId);
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!draft.collection[presetIdentityKey(preset)]) {
    draft = addIdentity(draft, { ...preset.identity, kind: 'check' }, { presetId, bucket: levelOf(retired.tier) || FRESH_PICKS });
  }
  return { ...draft, retiredReplacements: { ...draft.retiredReplacements, [retiredKey]: presetId } };
}

/* ------------------------------- collection view ------------------------------ */

// Presentation only: the V9 wording for a preset identity, the app's existing
// display label otherwise, and a buyer's own feature exactly as typed.
function collectionDisplayLabel(item) {
  if (item.source === 'custom') return item.label;
  const presets = PRESETS_BY_KEY.get(item.key) || [];
  if (presets.length === 1) return presets[0].label;
  return criterionDisplayLabel(item.categoryKey, item.label);
}

// The collection as shown beneath every screen: the four buckets, in order,
// items in the order they were picked.
export function homeCollectionView(rawDraft) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const items = Object.values(draft.collection).sort((a, b) => a.seq - b.seq);
  return HOME_COLLECTION_BUCKETS.map((bucket) => ({
    ...bucket,
    items: items.filter((item) => item.bucket === bucket.key).map((item) => ({
      key: item.key, label: item.label, displayLabel: item.key === GARAGE_KEY ? garageLabel(item.garageTypes || []) : collectionDisplayLabel(item), categoryKey: item.categoryKey, source: item.source, presetIds: item.presetIds,
      origin: item.origin, garagePreference: item.key === GARAGE_KEY ? garagePreferenceFromTypes(item.garageTypes) : null,
    })),
  }));
}

export function lastRemovedItem(rawDraft) {
  const entry = Object.values(normalizeHomeDiscoveryDraft(rawDraft).removed).sort((a, b) => b.seq - a.seq)[0];
  return entry ? { key: entry.item.key, label: entry.item.label } : null;
}

// Step 2's gallery: the 24 standard features by group, each with whether it is
// chosen, then the buyer's other features (their own, and ones they chose
// before that the gallery no longer offers), so nothing they hold is hidden.
// Garage, basement and yard are Step 1's (basicsFeaturesView), so they are not
// repeated or counted here. Levels are not part of this view.
export function discoveryGalleryView(rawDraft) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const groups = HOME_DISCOVERY_GALLERY.map((group) => ({
    key: group.key,
    title: group.title,
    cards: group.presets.map((id) => {
      const preset = homeDiscoveryPreset(id);
      return { id, label: preset.label, image: preset.image, selected: presetSelected(draft, preset) };
    }),
  }));
  const shownAsCards = new Set([...HOME_DISCOVERY_GALLERY.flatMap((group) => group.presets), ...BASICS_FEATURE_IDS].map((id) => customTwinOf(draft, homeDiscoveryPreset(id))?.key).filter(Boolean));
  const others = Object.values(draft.collection).sort((a, b) => a.seq - b.seq)
    .filter((item) => !shownAsCards.has(item.key))
    .filter((item) => !(PRESETS_BY_KEY.get(item.key) || []).some((preset) => isGalleryPreset(preset.id) || isBasicsPreset(preset.id)))
    .map((item) => ({ key: item.key, label: collectionDisplayLabel(item), custom: item.source === 'custom' }));
  const selected = groups.reduce((sum, group) => sum + group.cards.filter((card) => card.selected).length, others.length);
  return { groups, others, selected };
}

export function presetSelected(draft, preset) {
  const item = draft.collection[presetIdentityKey(preset)];
  if (!item) return Boolean(customTwinOf(draft, preset));
  return !preset.qualifier || (item.garageTypes || []).includes(preset.qualifier.value);
}

/* -------------------- garage, basement and yard (Step 1) -------------------- */

const BASICS_KEYS = BASICS_FEATURE_IDS.map((id) => presetIdentityKey(homeDiscoveryPreset(id)));
const presetIsChosen = (draft, id) => presetSelected(draft, homeDiscoveryPreset(id));
const chosenKeys = (draft, options) => Object.keys(options).filter((key) => presetIsChosen(draft, options[key]));

// What The Basics' garage, basement and yard controls show. Nothing chosen is
// "Any": no preference, nothing stored, nothing scored.
//   garageNone    the buyer wants a home without a garage
//   garageType    'attached' | 'detached' | null (Either)
//   garageAny     the buyer asked for a garage of either type earlier (one
//                 Garage priority, qualifier Any): kept, and shown beside the
//                 control so it is never hidden behind "Either"
export function basicsFeaturesView(rawDraft) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const types = draft.collection[GARAGE_KEY] ? draft.collection[GARAGE_KEY].garageTypes || [] : null;
  return {
    garageNone: presetIsChosen(draft, BASICS_FEATURES.garage.none),
    garageType: types?.length === 1 ? types[0] : null,
    garageAny: Boolean(types) && types.length !== 1,
    basement: chosenKeys(draft, BASICS_FEATURES.basement),
    yard: chosenKeys(draft, BASICS_FEATURES.yard),
  };
}

// The garage control: 'none' (a home without a garage), a minimum capacity, or
// null for Any. None replaces a capacity and a garage type; choosing anything
// else takes None back and returns the garage type None had just replaced, so
// moving through the choices with the arrow keys loses nothing.
export function setGarageChoice(rawDraft, choice) {
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  const none = BASICS_FEATURES.garage.none;
  if (choice === 'none') {
    if (presetIsChosen(draft, none) && !draft.collection[GARAGE_KEY] && !garageCapacityNow(draft)) return draft;
    // One step after the garage it replaced: how leaving None finds it again.
    const replacing = Boolean(draft.collection[GARAGE_KEY]);
    draft = removeCollectionItem(draft, GARAGE_KEY);
    const seq = draft.seq + (replacing ? 1 : 2);
    if (garageCapacityNow(draft)) draft = setSearchEssential(draft, 'garageSpacesMin', { value: '' });
    draft = selectPreset(draft, none);
    const item = draft.collection[NO_GARAGE_KEY];
    if (!item) return draft; // the buyer's own "No garage", kept as written
    return withItem({ ...draft, seq: Math.max(seq, draft.seq) }, { ...item, seq });
  }
  const replaced = draft.removed[GARAGE_KEY];
  const replacedByNone = replaced && draft.collection[NO_GARAGE_KEY]?.seq === replaced.seq + 1;
  draft = deselectPreset(draft, none);
  if (replacedByNone) draft = restoreRemoved(draft, GARAGE_KEY);
  const value = choice === null ? '' : choice;
  return value === garageCapacityNow(draft) ? draft : setSearchEssential(draft, 'garageSpacesMin', { value });
}

// The buyer's garage type: Attached or Detached, on the one Garage priority
// (its level is kept), or null for Either. Either means the type doesn't
// matter: a Garage priority confirmed for either type goes back to exactly
// that; any other leaves the collection, undoably. Capacity is separate and
// is never touched.
export function setGarageType(rawDraft, type) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const item = draft.collection[GARAGE_KEY];
  if (type === null) {
    if (!item) return draft;
    if (item.origin === 'confirmed' && item.baseGarageTypes.length === GARAGE_TYPES.length) return withItem(draft, { ...item, garageTypes: [...item.baseGarageTypes] });
    return item.garageTypes?.length === 1 ? removeCollectionItem(draft, GARAGE_KEY) : draft;
  }
  if (!GARAGE_TYPES.includes(type)) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown garage type ${type}`);
  const next = selectPreset(deselectPreset(draft, BASICS_FEATURES.garage.none), BASICS_FEATURES.garageTypes[type]);
  return withItem(next, { ...next.collection[GARAGE_KEY], garageTypes: [type], presetIds: [BASICS_FEATURES.garageTypes[type]] });
}

// Basement: Full, Finished and Walkout are separate priorities, so choosing
// several means wanting each of them. None (a home without a basement) replaces
// them, and any of them replaces None. null is Any: everything is taken back.
export function toggleBasement(rawDraft, key) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const options = BASICS_FEATURES.basement;
  if (key === null) return Object.values(options).reduce(deselectPreset, draft);
  if (!options[key]) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown basement choice ${key}`);
  if (presetIsChosen(draft, options[key])) return deselectPreset(draft, options[key]);
  const opposite = key === 'none' ? [options.full, options.finished, options.walkout] : [options.none];
  return selectPreset(opposite.reduce(deselectPreset, draft), options[key]);
}

// Yard: a fence and a privacy fence may both be wanted; Unfenced replaces
// them, and either one replaces Unfenced (no home can be both). null is Any.
export function toggleYard(rawDraft, key) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const options = BASICS_FEATURES.yard;
  if (key === null) return Object.values(options).reduce(deselectPreset, draft);
  if (!options[key]) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown yard choice ${key}`);
  if (presetIsChosen(draft, options[key])) return deselectPreset(draft, options[key]);
  const opposite = key === 'unfenced' ? [options.fenced, options.privacy] : [options.unfenced];
  return selectPreset(opposite.reduce(deselectPreset, draft), options[key]);
}

/* ------------------------------ progress / answers ----------------------------- */

export function setDiscoveryStep(rawDraft, step, part = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!HOME_DISCOVERY_STEPS.some((entry) => entry.number === step)) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown step ${step}`);
  const visited = [...new Set([...draft.progress.visited, step])].sort((a, b) => a - b);
  return { ...draft, progress: { step, visited, ...(step === LAST_STEP && PRIORITY_PARTS.includes(part) ? { part } : {}) } };
}

// Step 1 participation / Realtor involvement answers. Presentation only:
// they steer the flow, are never written to the confirmed document, and never
// trigger an invitation or anything else.
export function setDiscoveryAnswers(rawDraft, answers = {}) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const next = { ...draft.answers };
  ANSWER_KEYS.forEach((key) => {
    if (!Object.hasOwn(answers, key)) return;
    if (answers[key] == null || answers[key] === '') delete next[key];
    else next[key] = cleanText(answers[key], 60);
  });
  return { ...draft, answers: next };
}

/* ------------------------------- search essentials ------------------------------ */

function essentialValue(field, value) {
  const text = String(value ?? '').replace(/[,$\s]/g, '');
  if (text === '') return '';
  const pattern = SEARCH_ESSENTIALS[field].decimals ? /^\d+(\.\d+)?$/ : /^\d+$/;
  if (!pattern.test(text) || Number(text) <= 0) fail(DRAFT_ERRORS.INVALID_VALUE, `${SEARCH_ESSENTIALS[field].label} must be a positive number`);
  return String(Number(text));
}

function assertEssential(field) {
  if (UNSUPPORTED_ESSENTIALS[field]) fail(DRAFT_ERRORS.UNSUPPORTED_ESSENTIAL, UNSUPPORTED_ESSENTIALS[field].reason, { field });
  if (!SEARCH_ESSENTIALS[field]) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown search essential ${field}`);
}

// A number the buyer entered. Records only what they answered: '' clears it.
// `firm` is how drafts before version 3 marked a Must Have; the screens now
// use setEssentialTier, and an older draft's mark keeps its meaning.
export function setSearchEssential(rawDraft, field, { value, firm } = {}) {
  assertEssential(field);
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  const entry = { ...(draft.essentials[field] || {}) };
  if (value !== undefined) entry.value = essentialValue(field, value);
  // Asking for garage spaces replaces an earlier wish for no garage, undoably.
  if (field === 'garageSpacesMin' && value !== undefined && entry.value) draft = deselectPreset(draft, BASICS_FEATURES.garage.none);
  if (firm !== undefined) {
    if (typeof firm !== 'boolean') fail(DRAFT_ERRORS.INVALID_VALUE, 'firm is true or false');
    if (firm) { entry.firm = true; delete entry.relaxed; delete entry.tier; } else delete entry.firm;
  }
  const essentials = { ...draft.essentials };
  if (Object.keys(entry).length) essentials[field] = entry; else delete essentials[field];
  return { ...draft, essentials };
}

// The buyer explicitly chooses a level for a number (Step 3, or the Home
// Profile): the only way Discovery changes the level of a confirmed one.
export function setEssentialTier(rawDraft, field, tier) {
  assertEssential(field);
  if (!PRIORITY_LEVELS.includes(tier)) fail(DRAFT_ERRORS.INVALID_BUCKET, `Unknown level ${tier}`);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const entry = { ...(draft.essentials[field] || {}), tier };
  delete entry.firm;
  delete entry.relaxed;
  return { ...draft, essentials: { ...draft.essentials, [field]: entry } };
}

// "Flexible" in a draft saved before version 3: a confirmed Must Have becomes
// Important at confirmation.
export function relaxFirmRequirement(rawDraft, field) {
  assertEssential(field);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const entry = { ...(draft.essentials[field] || {}), relaxed: true };
  delete entry.firm;
  delete entry.tier;
  return { ...draft, essentials: { ...draft.essentials, [field]: entry } };
}

// The level an essential gets at confirmation:
//   • the level the buyer chose for it in this draft;
//   • otherwise, for a number they already had, the level it already has,
//     changed value or not;
//   • otherwise Important: a new number, or a new value for a number that was
//     stored but never counted (level "not selected").
// Without a number there is no requirement, so no level is written. Drafts
// saved before version 3 keep their meaning: firm is Must Have, and relaxed
// lowers a Must Have to Important.
function essentialOutcome(field, entry, before) {
  const value = entry.value !== undefined ? entry.value : before.value;
  if (value === '') return { value, tier: before.tier };
  const added = before.value === '' || (before.tier === 'dontcare' && value !== before.value);
  let tier = added ? HOME_COLLECTION_POLICY.unsortedAtConfirmation : before.tier;
  if (entry.tier) tier = entry.tier;
  else if (entry.firm === true) tier = HOME_COLLECTION_POLICY.firmNumericRequirement;
  else if (entry.relaxed === true && before.tier === 'must') tier = HOME_COLLECTION_POLICY.unsortedAtConfirmation;
  return { value, tier };
}

const essentialNow = (priorities, field) => ({ value: String(priorities[field]?.value ?? ''), tier: priorities[field]?.tier || ESSENTIAL_ABSENT_TIER[field] || 'dontcare' });

// Each number as the buyer has it now: their draft answer, else their confirmed
// value, with the level it will have ('dontcare': stored but not counted).
export function searchEssentialsView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const priorities = normalizePriorities(confirmedRaw || {});
  return Object.keys(SEARCH_ESSENTIALS).map((field) => {
    const outcome = essentialOutcome(field, draft.essentials[field] || {}, essentialNow(priorities, field));
    return { field, label: SEARCH_ESSENTIALS[field].label, value: outcome.value, tier: outcome.value === '' ? null : outcome.tier };
  });
}

/* ----------------------------- priorities (Step 3) ----------------------------- */

const ESSENTIAL_ID = 'essential:';
const LEVEL_RANK = Object.freeze({ dontcare: 0, nice: 1, important: 2, must: 3 });
const garageLabel = (types) => ({ attached: 'Attached garage', detached: 'Detached garage', any: 'Garage' }[garagePreferenceFromTypes(types)]);

// Everything Step 3 classifies, in one list: the numbers that have a value,
// then every feature (`basics` is Step 1's garage, basement and yard; the rest
// are standard, earlier and the buyer's own). `level` is what
// confirmation would give it now; an unclassified pick reads Important, the
// default. `baseLevel` is its confirmed level, if it has one.
//
// Not here: important destinations. Their level is fixed at Important by the
// scorer (personalDestinations.js), so offering a choice would not be true.
export function discoveryPrioritiesView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const confirmed = normalizePriorities(confirmedRaw || {});
  const essentials = searchEssentialsView(draft, confirmedRaw).filter((entry) => entry.value !== '').map((entry) => {
    const before = essentialNow(confirmed, entry.field);
    return {
      id: `${ESSENTIAL_ID}${entry.field}`, kind: 'essential', field: entry.field, value: entry.value, label: entry.label,
      level: entry.tier, baseLevel: before.value === '' ? null : levelOf(before.tier),
    };
  });
  // A garage of either type is already said by a minimum capacity at least as
  // important: Match counts it once (garageCriterionSubsumed), so it is one entry.
  const capacity = essentials.find((entry) => entry.field === 'garageSpacesMin');
  const saidByCapacity = (item) => item.key === GARAGE_KEY && capacity && item.garageTypes?.length !== 1
    && LEVEL_RANK[capacity.level] >= LEVEL_RANK[item.bucket === FRESH_PICKS ? HOME_COLLECTION_POLICY.unsortedAtConfirmation : item.bucket];
  const features = Object.values(draft.collection).filter((item) => !saidByCapacity(item)).sort((a, b) => a.seq - b.seq).map((item) => ({
    id: item.key, kind: item.source === 'custom' ? 'custom' : (PRESETS_BY_KEY.get(item.key) || []).some((preset) => isBasicsPreset(preset.id)) ? 'basics' : item.categoryKey === 'location' ? 'location' : 'feature', presetIds: item.presetIds,
    label: item.key === GARAGE_KEY && item.garageTypes?.length ? garageLabel(item.garageTypes) : collectionDisplayLabel(item),
    level: item.bucket === FRESH_PICKS ? HOME_COLLECTION_POLICY.unsortedAtConfirmation : item.bucket,
    baseLevel: item.origin === 'confirmed' ? item.baseTier : null,
  }));
  // Garage, basement and yard follow the numbers, in The Basics' own order.
  const place = (entry) => BASICS_KEYS.indexOf(entry.id);
  const basics = features.filter((entry) => entry.kind === 'basics').sort((a, b) => place(a) - place(b));
  return [...essentials, ...basics, ...features.filter((entry) => entry.kind !== 'basics')];
}

// The buyer gives one entry a level.
export function setDiscoveryPriority(rawDraft, id, level) {
  return id.startsWith(ESSENTIAL_ID)
    ? setEssentialTier(rawDraft, id.slice(ESSENTIAL_ID.length), level)
    : moveCollectionItem(rawDraft, id, level);
}

// The buyer takes back a dealbreaker ('must') or a bonus ('nice'). The entry
// returns to the level it was confirmed at, so a mistaken tap changes nothing;
// one that was confirmed at that very level, or never confirmed, becomes
// Important.
export function unmarkDiscoveryPriority(rawDraft, { id, baseLevel }, mark) {
  const restore = baseLevel !== 'must' && baseLevel !== mark;
  if (!id.startsWith(ESSENTIAL_ID)) return moveCollectionItem(rawDraft, id, (restore && baseLevel) || HOME_COLLECTION_POLICY.unsortedAtConfirmation);
  const field = id.slice(ESSENTIAL_ID.length);
  if (!restore) return setEssentialTier(rawDraft, field, HOME_COLLECTION_POLICY.unsortedAtConfirmation);
  assertEssential(field);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const { value } = draft.essentials[field] || {};
  return restoreSearchEssential(draft, field, value === undefined ? null : { value });
}

// Puts one number back exactly as this draft had it (`entry` null: untouched),
// to undo removing it from the final review.
export function restoreSearchEssential(rawDraft, field, entry) {
  assertEssential(field);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const essentials = { ...draft.essentials };
  const clean = normalizeEssentialEntry(field, entry);
  if (clean) essentials[field] = clean; else delete essentials[field];
  return { ...draft, essentials };
}

/* -------------------------------- location -------------------------------- */

// Neighborhood settings are existing Location criteria, kept apart from the
// movable property-feature collection. selected false is "not selected".
// Selecting one ends "No preference".
export function setNeighborhoodPreference(rawDraft, label, { selected, tier = null } = {}, confirmedRaw = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const confirmedLabels = new Set(Object.keys(normalizePriorities(confirmedRaw || {}).location?.tiers || {}));
  if (!NEIGHBORHOOD_LABELS.has(label) && !confirmedLabels.has(label) && !draft.basis.neighborhood[label]) fail(DRAFT_ERRORS.INVALID_VALUE, `${label} is not a neighborhood setting`);
  const retired = retiredKeyFor('location', label);
  if (retired) failRetired(retired);
  if (isPresetKey(keyOf('location', label))) fail(DRAFT_ERRORS.INVALID_VALUE, `${label} is a Home Collection feature, not a neighborhood setting`);
  if (typeof selected !== 'boolean') fail(DRAFT_ERRORS.INVALID_VALUE, 'selected is true or false');
  if (tier !== null && !PRIORITY_LEVELS.includes(tier)) fail(DRAFT_ERRORS.INVALID_BUCKET, `Unknown level ${tier}`);
  return {
    ...draft,
    location: {
      ...draft.location,
      neighborhoodNoPreference: selected ? false : draft.location.neighborhoodNoPreference,
      neighborhood: { ...draft.location.neighborhood, [label]: { selected, tier: selected ? tier : null } },
    },
  };
}

// "No preference" for neighborhood settings, exclusive with every setting (as
// toggleWithNoPreference is elsewhere in FLH): choosing it deselects each
// setting currently shown as selected — an explicit buyer action — and writes
// no preference of its own. Choosing it again turns it off and restores nothing.
export function setNeighborhoodNoPreference(rawDraft, on, confirmedRaw = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!on) return { ...draft, location: { ...draft.location, neighborhoodNoPreference: false } };
  const neighborhood = { ...draft.location.neighborhood };
  neighborhoodView(draft, confirmedRaw).settings.filter((setting) => setting.selected)
    .forEach((setting) => { neighborhood[setting.label] = { selected: false, tier: null }; });
  return { ...draft, location: { ...draft.location, neighborhood, neighborhoodNoPreference: true } };
}

export function neighborhoodView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const tiers = normalizePriorities(confirmedRaw || {}).location?.tiers || {};
  const labels = [...new Set([...NEIGHBORHOOD_LABELS, ...Object.keys(tiers).filter((label) => levelOf(tiers[label]) && !retiredKeyFor('location', label) && !isPresetKey(keyOf('location', label)))])];
  const settings = labels.map((label) => {
    const entry = draft.location.neighborhood[label];
    const confirmedTier = levelOf(tiers[label]);
    if (!entry) return { label, selected: Boolean(confirmedTier), tier: confirmedTier };
    return { label, selected: entry.selected, tier: entry.selected ? entry.tier || confirmedTier || HOME_COLLECTION_POLICY.unsortedAtConfirmation : null };
  });
  return { noPreference: draft.location.neighborhoodNoPreference, settings };
}

export function setSearchAreas(rawDraft, areas) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return { ...draft, location: { ...draft.location, searchAreas: normalizeSearchAreas(areas) } };
}

function normalizeAmenities(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).map((entry) => ({ key: cleanText(entry?.key, 60), label: cleanText(entry?.label, 80) }))
    .filter((entry) => entry.key && entry.label && !seen.has(entry.key) && seen.add(entry.key))
    .slice(0, MAX_NEARBY_AMENITIES);
}

function normalizeDestinations(raw) {
  return (Array.isArray(raw) ? raw : []).map((entry) => {
    const minutes = entry?.maxDriveMinutes;
    return {
      label: cleanText(entry?.label, 80),
      address: cleanText(entry?.address, 300),
      maxDriveMinutes: Number.isInteger(minutes) && minutes >= 1 && minutes <= 240 ? minutes : null,
    };
  }).filter((entry) => entry.label && entry.address).slice(0, MAX_IMPORTANT_DESTINATIONS);
}

// Nearby amenities are general categories, stored as unscored context (spec §5
// decision 11). Choosing any amenity ends "No preference".
export function setNearbyAmenities(rawDraft, amenities) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const list = normalizeAmenities(amenities);
  return { ...draft, location: { ...draft.location, nearbyAmenities: list, amenitiesNoPreference: list.length ? false : draft.location.amenitiesNoPreference } };
}

// "No preference" for nearby amenities, exclusive with choosing any.
export function setAmenitiesNoPreference(rawDraft, on) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!on) return { ...draft, location: { ...draft.location, amenitiesNoPreference: false } };
  return { ...draft, location: { ...draft.location, nearbyAmenities: [], amenitiesNoPreference: true } };
}

function normalizeSettings(raw) {
  const chosen = new Set((Array.isArray(raw) ? raw : []).filter((key) => typeof key === 'string'));
  return NEIGHBORHOOD_SETTING_KEYS.filter((key) => chosen.has(key));
}

// Step 2's neighborhood settings (Small town, Suburban, …): the kinds of place
// the buyer could see themselves living. Unscored context, stored at
// confirmation in discoveryContext.neighborhoodSettings; several may be
// chosen. `keys` is the full list now chosen. Choosing any ends "No preference".
export function setNeighborhoodSettings(rawDraft, keys) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const settings = normalizeSettings(keys);
  return { ...draft, location: { ...draft.location, settings, settingsNoPreference: settings.length ? false : draft.location.settingsNoPreference } };
}

// "No preference" for neighborhood settings, exclusive with choosing any:
// on clears the chosen settings (an explicit buyer action); off writes nothing.
export function setNeighborhoodSettingsNoPreference(rawDraft, on) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!on) return { ...draft, location: { ...draft.location, settingsNoPreference: false } };
  return { ...draft, location: { ...draft.location, settings: [], settingsNoPreference: true } };
}

// What Step 2 and the Final review show: the draft's answer where the buyer
// gave one, otherwise what they confirmed before (a returning buyer), plus
// their own private destinations. `privateContext` is the participant's own
// home_discovery_private_context ({ importantDestinations }), never anyone else's.
export function discoveryLocationView(rawDraft, confirmedRaw, privateContext = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const context = normalizePriorities(confirmedRaw || {}).discoveryContext || {};
  const settings = draft.location.settings !== undefined ? draft.location.settings : normalizeSettings(context.neighborhoodSettings);
  const amenities = draft.location.nearbyAmenities !== undefined ? draft.location.nearbyAmenities : normalizeAmenities(context.nearbyAmenities);
  const destinations = draft.location.importantDestinations !== undefined
    ? draft.location.importantDestinations
    : normalizeDestinations(privateContext?.importantDestinations);
  return {
    settings,
    settingsNoPreference: draft.location.settingsNoPreference,
    amenities,
    amenitiesNoPreference: draft.location.amenitiesNoPreference,
    destinations,
  };
}

// Important destinations: names and addresses are private personal context.
// They stay in the private draft and, at confirmation, move only to the
// participant's private context (public.participant_private_context), never
// into the confirmed document. Nothing here geocodes or routes them: after
// confirmation, drive times are estimated for saved homes (/api/commute), and
// an unknown drive time never counts against a home.
export function setImportantDestinations(rawDraft, destinations) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return { ...draft, location: { ...draft.location, importantDestinations: normalizeDestinations(destinations) } };
}

/* ---------------------------------- conflicts ---------------------------------- */

// A conflict: something the buyer changed in Discovery that was ALSO changed
// elsewhere (My Search, another device) after the draft started, where the
// two disagree. UI-facing: what it was when Discovery started (`before`), what
// it is now (`current`) and what Discovery would set (`discovery`).
function conflictEntry(type, key, label, before, current, discovery) {
  return { id: `${type}:${key}`, type, key, label, before, current, discovery };
}

// Resolves one conflict, by the buyer's explicit choice:
//   keep_current   Discovery drops its change; the current value stands.
//   use_discovery  the buyer has seen the competing edit and keeps their
//                  Discovery choice (the basis moves to the current value, so
//                  a FURTHER edit elsewhere would conflict again).
// Either way the draft changes and its revision moves on, so the buyer
// reviews again before confirming.
export function resolveConfirmationConflict(rawDraft, conflictId, choice, confirmedRaw) {
  if (!['keep_current', 'use_discovery'].includes(choice)) fail(DRAFT_ERRORS.INVALID_VALUE, 'choice is keep_current or use_discovery');
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const conflict = planHomeDiscoveryConfirmation(draft, confirmedRaw).conflicts.find((entry) => entry.id === conflictId);
  if (!conflict) fail(DRAFT_ERRORS.NO_SUCH_CONFLICT, `No conflict ${conflictId}`);
  const { priorities, selections } = confirmedSelections(confirmedRaw);
  const now = selections.find((item) => item.key === conflict.key);

  if (conflict.type === 'collection' || conflict.type === 'garage') {
    const item = draft.collection[conflict.key] || draft.removed[conflict.key]?.item;
    const removed = { ...draft.removed };
    const collection = { ...draft.collection };
    if (choice === 'keep_current') {
      delete removed[conflict.key];
      if (now) collection[conflict.key] = seededItem(now, priorities, item.seq);
      else delete collection[conflict.key];
      return { ...draft, collection, removed };
    }
    const acknowledged = {
      ...item, origin: now ? 'confirmed' : item.origin, baseTier: now ? now.tier : item.baseTier,
      ...(item.key === GARAGE_KEY ? { baseGarageTypes: garageTypesFromPreference(priorities.exterior?.garagePreference) } : {}),
    };
    if (draft.collection[conflict.key]) collection[conflict.key] = acknowledged;
    else removed[conflict.key] = { ...draft.removed[conflict.key], item: acknowledged };
    return { ...draft, collection, removed };
  }
  if (conflict.type === 'essential') {
    const basis = { ...draft.basis, essentials: { ...draft.basis.essentials, [conflict.key]: essentialNow(priorities, conflict.key) } };
    if (choice === 'use_discovery') return { ...draft, basis };
    const essentials = { ...draft.essentials };
    delete essentials[conflict.key];
    return { ...draft, essentials, basis };
  }
  const label = conflict.key.slice('location:'.length);
  const tier = levelOf(priorities.location?.tiers?.[label]);
  const neighborhoodBasis = { ...draft.basis.neighborhood };
  if (tier) neighborhoodBasis[label] = tier; else delete neighborhoodBasis[label];
  const basis = { ...draft.basis, neighborhood: neighborhoodBasis };
  if (choice === 'use_discovery') return { ...draft, basis };
  const neighborhood = { ...draft.location.neighborhood };
  delete neighborhood[label];
  return { ...draft, basis, location: { ...draft.location, neighborhood } };
}

/* ---------------------------------- confirmation ---------------------------------- */

// The confirmed document that results from confirming this draft on top of the
// participant's CURRENT confirmed document. Deterministic and idempotent:
// planning the same draft against its own result changes nothing, and no
// identity is ever written twice. Returns:
//   priorities      the document to confirm (prioritiesForExplicitSave shape)
//   privateContext  { importantDestinations } for the participant's private
//                   context, or null when Discovery did not touch them
//   changes         what Discovery changes, for the final review
//   conflicts       competing edits the buyer must resolve first; while any
//                   remain, confirmation is refused (confirmHomeDiscoveryDraft)
export function planHomeDiscoveryConfirmation(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  let priorities = normalizePriorities(confirmedRaw || {});
  const intent = normalizeSearchIntent(priorities.searchType);
  if (priorities.searchType && intent !== 'purchase') fail(DRAFT_ERRORS.NOT_HOME_BUY, 'Home Discovery applies to Home to Buy only');
  if (!priorities.searchType) priorities = { ...priorities, searchType: 'purchase', onboardingSearchType: priorities.onboardingSearchType || 'home_buy' };
  const currentGarageTypes = garageTypesFromPreference(priorities.exterior?.garagePreference);

  const tierOf = (categoryKey, label) => levelOf(priorities[categoryKey]?.tiers?.[label]);
  const changes = [];
  const conflicts = [];
  const record = (change) => changes.push(change);

  Object.values(draft.collection).sort((a, b) => a.seq - b.seq).filter(isCollectionItemChanged).forEach((item) => {
    const current = tierOf(item.categoryKey, item.label);
    // An unsorted pick of something already confirmed keeps its level:
    // Discovery never lowers or raises a priority on its own.
    const tier = item.bucket === FRESH_PICKS ? current || HOME_COLLECTION_POLICY.unsortedAtConfirmation : item.bucket;
    const label = collectionDisplayLabel(item);
    if (item.origin === 'confirmed' && current !== item.baseTier && tier !== current) {
      conflicts.push(conflictEntry('collection', item.key, label, item.baseTier, current, tier));
    } else if (item.origin === 'new' && current && item.bucket !== FRESH_PICKS && tier !== current) {
      conflicts.push(conflictEntry('collection', item.key, label, null, current, tier));
    }
    priorities = addCriterion(priorities, { categoryKey: item.categoryKey, label: item.label, kind: item.kind, ...(item.source === 'custom' ? { source: 'custom' } : {}) }, tier);
    if (item.key === GARAGE_KEY && item.garageTypes?.length) {
      const typesChanged = item.origin === 'new' || !sameSet(item.garageTypes, item.baseGarageTypes);
      if (typesChanged) {
        const competing = item.origin === 'confirmed' ? !sameSet(currentGarageTypes, item.baseGarageTypes) : Boolean(current);
        if (competing && !sameSet(currentGarageTypes, item.garageTypes)) {
          conflicts.push(conflictEntry('garage', item.key, 'Garage type', garagePreferenceFromTypes(item.baseGarageTypes || []), garagePreferenceFromTypes(currentGarageTypes), garagePreferenceFromTypes(item.garageTypes)));
        }
        priorities = { ...priorities, exterior: { ...priorities.exterior, garagePreference: garagePreferenceFromTypes(item.garageTypes) } };
      }
    }
    record({ type: 'collection', key: item.key, label, from: current, to: tier });
  });

  Object.values(draft.removed).forEach(({ item }) => {
    if (item.origin !== 'confirmed') return;
    const current = tierOf(item.categoryKey, item.label);
    if (!current) return;
    const label = collectionDisplayLabel(item);
    if (current !== item.baseTier) conflicts.push(conflictEntry('collection', item.key, label, item.baseTier, current, null));
    priorities = moveCriterion(priorities, item.categoryKey, item.label, 'dontcare');
    record({ type: 'collection', key: item.key, label, from: current, to: null });
  });

  // A retired selection the buyer explicitly moved to its exact replacement.
  Object.keys(draft.retiredReplacements).forEach((retiredKey) => {
    const presetKey = presetIdentityKey(homeDiscoveryPreset(draft.retiredReplacements[retiredKey]));
    const [categoryKey, ...rest] = retiredKey.split(':');
    const label = rest.join(':');
    const current = tierOf(categoryKey, label);
    if (!current || !draft.collection[presetKey]) return;
    priorities = moveCriterion(priorities, categoryKey, label, 'dontcare');
    record({ type: 'retired', key: retiredKey, label, from: current, to: null, replacedBy: presetKey });
  });

  Object.entries(draft.essentials).forEach(([field, entry]) => {
    const before = essentialNow(priorities, field);
    const outcome = essentialOutcome(field, entry, before);
    const basis = draft.basis.essentials[field];
    const label = SEARCH_ESSENTIALS[field].label;
    if (basis && (basis.value !== before.value || basis.tier !== before.tier) && (outcome.value !== before.value || outcome.tier !== before.tier)) {
      conflicts.push(conflictEntry('essential', field, label, basis, before, outcome));
    }
    if (outcome.value === before.value && outcome.tier === before.tier) return;
    priorities = { ...priorities, [field]: { ...(priorities[field] || {}), value: outcome.value, tier: outcome.tier } };
    record({ type: 'essential', key: field, label, from: before, to: outcome });
  });

  Object.entries(draft.location.neighborhood).forEach(([label, entry]) => {
    const current = tierOf('location', label);
    const target = entry.selected ? entry.tier || current || HOME_COLLECTION_POLICY.unsortedAtConfirmation : null;
    const key = keyOf('location', label);
    const basis = draft.basis.neighborhood[label] || null;
    if (basis !== current && target !== current) conflicts.push(conflictEntry('neighborhood', key, criterionDisplayLabel('location', label), basis, current, target));
    if (target === current) return;
    priorities = target
      ? addCriterion(priorities, { categoryKey: 'location', label, kind: 'check' }, target)
      : moveCriterion(priorities, 'location', label, 'dontcare');
    record({ type: 'neighborhood', key, label: criterionDisplayLabel('location', label), from: current, to: target });
  });

  if (draft.location.searchAreas !== undefined) {
    priorities = { ...priorities, searchAreas: draft.location.searchAreas };
    record({ type: 'location', key: 'searchAreas' });
  }
  if (draft.location.settings !== undefined) {
    priorities = { ...priorities, discoveryContext: { ...(priorities.discoveryContext || {}), neighborhoodSettings: draft.location.settings } };
    record({ type: 'location', key: 'neighborhoodSettings' });
  }
  if (draft.location.nearbyAmenities !== undefined) {
    priorities = { ...priorities, discoveryContext: { ...(priorities.discoveryContext || {}), nearbyAmenities: draft.location.nearbyAmenities } };
    record({ type: 'location', key: 'nearbyAmenities' });
  }
  const privateContext = draft.location.importantDestinations !== undefined
    ? { importantDestinations: draft.location.importantDestinations }
    : null;
  if (privateContext) record({ type: 'private', key: 'importantDestinations' });

  return { priorities: prioritiesForExplicitSave(priorities), privateContext, changes, conflicts };
}
