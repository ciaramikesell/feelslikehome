// Home Discovery V9.0 — the private Discovery draft and the Home Collection.
//
// Pure, React-free and storage-free. Every function takes a draft (and, where
// needed, the participant's CONFIRMED priorities document) and returns a new
// value; nothing here reads or writes the database, and nothing here changes
// Match. Persistence is src/lib/supabase/homeDiscoveryDrafts.js; the draft is
// stored in public.home_discovery_drafts, visible only to its participant.
//
// Dormant: nothing in the app imports this module while FLH_HOME_DISCOVERY_V9
// is off (test/home-discovery-v9-catalog.test.js pins that).
//
// Rules (docs/home-discovery-v9/spec-v9.0.md §3, catalog HOME_COLLECTION_POLICY):
//   • A newly selected feature enters Fresh Picks. The buyer may move any item
//     to Must Have, Important or Nice to Have at any time; sorting is optional.
//   • Priorities the buyer already confirmed appear already sorted, and
//     Discovery never lowers, raises or removes them on its own: only an item
//     the buyer explicitly moved, removed or (de)selected during Discovery is
//     written at confirmation. Everything else in the confirmed document —
//     including edits made in My Search while the draft was open — is kept.
//   • At confirmation, Fresh Picks become Important; explicit levels are kept;
//     firm numeric requirements are Must Have.
//   • Skipping a question, or never selecting a feature, writes nothing. A
//     deselection or removal is "not selected" ('dontcare'), never a negative
//     preference, and nothing is ever inferred from anything else.
//   • The draft never reaches Match before confirmation: Match reads only the
//     confirmed document, which this module never mutates in place.

import {
  HOME_DISCOVERY_PRESETS, HOME_DISCOVERY_SPEC_VERSION, HOME_DISCOVERY_STEPS, HOME_COLLECTION_BUCKETS,
  HOME_COLLECTION_POLICY, homeDiscoveryPreset, homeDiscoveryPresetsForStep, presetIdentityKey,
} from './homeDiscoveryCatalog.js';
import {
  BUY_WHAT_MATTERS_GROUPS, HOME_PREFERENCE_CRITERIA, LOCATION_SUGGESTED, RETIRED_PURCHASE_BUILT_IN_KEYS,
  criterionDisplayLabel, normalizePriorities,
} from './constants.js';
import { addCriterion, moveCriterion, priorityLevels, PRIORITY_LEVELS } from './searchProfile.js';
import { normalizeSearchIntent, prioritiesForExplicitSave } from './searchIntent.js';
import { normalizeSearchAreas } from './searchAreas.js';

export const HOME_DISCOVERY_DRAFT_VERSION = 1;

export const FRESH_PICKS = 'fresh_picks';
export const COLLECTION_BUCKET_KEYS = Object.freeze(HOME_COLLECTION_BUCKETS.map((bucket) => bucket.key));
// Where the buyer may move an item. Fresh Picks is only where a new pick lands.
export const MOVABLE_BUCKETS = Object.freeze([...HOME_COLLECTION_POLICY.prioritizeDuringOnboarding]);
// Property features only; neighborhood settings are kept separately (location).
export const COLLECTION_CATEGORIES = Object.freeze(['features', 'exterior']);
export const MAX_UNDO = 20;

// The approved numerical search essentials (Screen 1). Each keeps its existing
// storage on the confirmed document: { value, tier }.
export const SEARCH_ESSENTIALS = Object.freeze({
  budget: Object.freeze({ key: 'budget', label: 'Budget', decimals: false }),
  bedsMin: Object.freeze({ key: 'bedsMin', label: 'Bedrooms', decimals: false }),
  bathsMin: Object.freeze({ key: 'bathsMin', label: 'Bathrooms', decimals: true }),
  sqftTarget: Object.freeze({ key: 'sqftTarget', label: 'Square feet', decimals: false }),
  lotSizeTarget: Object.freeze({ key: 'lotSizeTarget', label: 'Lot size', decimals: true }),
});

export const MAX_NEARBY_AMENITIES = 30;
export const MAX_IMPORTANT_DESTINATIONS = 10;
const ANSWER_KEYS = Object.freeze(['participation', 'realtorInvolvement']);

export const DRAFT_ERRORS = Object.freeze({
  UNKNOWN_PRESET: 'unknown_preset',
  GATED: 'gated',
  RETIRED_IDENTITY: 'retired_identity',
  CONFLICTING_CHOICE: 'conflicting_choice',
  NOT_IN_COLLECTION: 'not_in_collection',
  INVALID_BUCKET: 'invalid_bucket',
  INVALID_VALUE: 'invalid_value',
  NOTHING_TO_UNDO: 'nothing_to_undo',
  NOT_HOME_BUY: 'not_home_buy',
});

export class HomeDiscoveryDraftError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'HomeDiscoveryDraftError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new HomeDiscoveryDraftError(code, message); };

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
  [...BUY_WHAT_MATTERS_GROUPS.flatMap(([, items]) => items), ...Object.values(HOME_PREFERENCE_CRITERIA)]
    .filter((entry) => COLLECTION_CATEGORIES.includes(entry.categoryKey))
    .forEach((entry) => add(entry.label, { identity: { categoryKey: entry.categoryKey, label: entry.label, kind: entry.kind || 'check' } }));
  return lookup;
})();

// Fenced and unfenced yards cannot both be wanted (same rule as My Search).
const FENCED_KEYS = [HOME_PREFERENCE_CRITERIA.fencedYard, HOME_PREFERENCE_CRITERIA.privacyFence].map((c) => keyOf(c.categoryKey, c.label));
const UNFENCED_KEY = keyOf(HOME_PREFERENCE_CRITERIA.unfencedYard.categoryKey, HOME_PREFERENCE_CRITERIA.unfencedYard.label);
function conflictingKeys(key) {
  if (key === UNFENCED_KEY) return FENCED_KEYS;
  if (FENCED_KEYS.includes(key)) return [UNFENCED_KEY];
  return [];
}

const NEIGHBORHOOD_LABELS = new Set(LOCATION_SUGGESTED.map((item) => item.label));

function garageTypesFromPreference(preference) {
  return preference === 'attached' || preference === 'detached' ? [preference] : [...GARAGE_TYPES];
}
function garagePreferenceFromTypes(types) {
  return types.length === 1 ? types[0] : 'any';
}

function nextSeq(draft) {
  return (draft.seq || 0) + 1;
}

function confirmedSelections(confirmedRaw) {
  const priorities = normalizePriorities(confirmedRaw || {});
  const selections = priorityLevels(priorities).flatMap((level) => level.items).filter((item) => !item.legacy);
  const sourceOf = (categoryKey, label) => (priorities[categoryKey]?.customItems || []).find((entry) => entry.label === label)?.source;
  return { priorities, selections: selections.map((item) => ({ ...item, source: sourceOf(item.categoryKey, item.label) === 'custom' ? 'custom' : 'catalog' })) };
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
  selections.filter((item) => COLLECTION_CATEGORIES.includes(item.categoryKey)).forEach((selection) => {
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
    essentials: {},
    location: { neighborhood: {} },
  };
}

// Defensive read of a stored draft: unknown keys, malformed entries and
// out-of-range values are dropped, never interpreted. Returns a fresh object.
export function normalizeHomeDiscoveryDraft(raw) {
  const draft = emptyDraft();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return draft;
  draft.seq = Number.isInteger(raw.seq) && raw.seq >= 0 ? raw.seq : 0;
  const validStep = (step) => HOME_DISCOVERY_STEPS.some((entry) => entry.number === step);
  if (raw.progress && validStep(raw.progress.step)) draft.progress.step = raw.progress.step;
  if (Array.isArray(raw.progress?.visited)) draft.progress.visited = [...new Set(raw.progress.visited.filter(validStep))].sort((a, b) => a - b);
  ANSWER_KEYS.forEach((key) => { if (typeof raw.answers?.[key] === 'string') draft.answers[key] = cleanText(raw.answers[key], 60); });
  const validItem = (item) => item && typeof item === 'object' && COLLECTION_CATEGORIES.includes(item.categoryKey)
    && typeof item.label === 'string' && item.label && item.key === keyOf(item.categoryKey, item.label)
    && COLLECTION_BUCKET_KEYS.includes(item.bucket);
  const copyItem = (item) => ({
    key: item.key, categoryKey: item.categoryKey, label: item.label, kind: item.kind === 'rating' ? 'rating' : 'check',
    source: item.source === 'custom' ? 'custom' : 'catalog',
    presetIds: Array.isArray(item.presetIds) ? item.presetIds.filter((id) => homeDiscoveryPreset(id)) : [],
    origin: item.origin === 'confirmed' ? 'confirmed' : 'new',
    baseTier: PRIORITY_LEVELS.includes(item.baseTier) ? item.baseTier : null,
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
    if (copy.origin === 'new' && copy.bucket !== FRESH_PICKS && !MOVABLE_BUCKETS.includes(copy.bucket)) return;
    draft.collection[copy.key] = copy;
  });
  Object.values(raw.removed || {}).forEach((entry) => {
    if (!validItem(entry?.item) || draft.collection[entry.item.key]) return;
    draft.removed[entry.item.key] = { item: copyItem(entry.item), seq: Number.isInteger(entry.seq) ? entry.seq : 0 };
  });
  Object.keys(SEARCH_ESSENTIALS).forEach((field) => {
    const entry = raw.essentials?.[field];
    if (!entry || typeof entry !== 'object') return;
    const next = {};
    if (typeof entry.value === 'string') { try { next.value = essentialValue(field, entry.value); } catch { /* dropped */ } }
    if (typeof entry.firm === 'boolean') next.firm = entry.firm;
    if (Object.keys(next).length) draft.essentials[field] = next;
  });
  Object.entries(raw.location?.neighborhood || {}).forEach(([label, entry]) => {
    if (!entry || typeof entry.selected !== 'boolean' || !label || RETIRED_KEYS.has(keyOf('location', label))) return;
    draft.location.neighborhood[label] = { selected: entry.selected, tier: PRIORITY_LEVELS.includes(entry.tier) ? entry.tier : null };
  });
  if (raw.location && Object.hasOwn(raw.location, 'searchAreas')) draft.location.searchAreas = normalizeSearchAreas(raw.location.searchAreas);
  if (raw.location && Object.hasOwn(raw.location, 'nearbyAmenities')) draft.location.nearbyAmenities = normalizeAmenities(raw.location.nearbyAmenities);
  if (raw.location && Object.hasOwn(raw.location, 'importantDestinations')) draft.location.importantDestinations = normalizeDestinations(raw.location.importantDestinations);
  return draft;
}

// Brings a resumed draft up to date with the confirmed document, for display:
// items the buyer has not touched in Discovery follow the confirmed document
// (an edit made in My Search meanwhile shows), and newly confirmed priorities
// appear already sorted. The buyer's own Discovery changes are never undone.
export function rebaseHomeDiscoveryDraft(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const { priorities, selections } = confirmedSelections(confirmedRaw);
  const current = new Map(selections.filter((item) => COLLECTION_CATEGORIES.includes(item.categoryKey)).map((item) => [item.key, item]));
  Object.values(draft.collection).forEach((item) => {
    const confirmed = current.get(item.key);
    if (item.origin === 'confirmed' && !isCollectionItemChanged(item)) {
      if (confirmed) draft.collection[item.key] = seededItem(confirmed, priorities, item.seq);
      else delete draft.collection[item.key];
      return;
    }
    if (item.origin === 'new' && confirmed) {
      // Now confirmed elsewhere: it is an existing priority, kept at its level
      // unless the buyer sorted it in Discovery.
      const garage = item.key === GARAGE_KEY ? { baseGarageTypes: garageTypesFromPreference(priorities.exterior?.garagePreference) } : {};
      draft.collection[item.key] = { ...item, ...garage, origin: 'confirmed', baseTier: confirmed.tier, bucket: item.bucket === FRESH_PICKS ? confirmed.tier : item.bucket };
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
  return normalizeHomeDiscoveryDraft(draft);
}

/* ---------------------------- Home Collection ops ---------------------------- */

function withItem(draft, item) {
  const removed = { ...draft.removed };
  delete removed[item.key];
  return { ...draft, collection: { ...draft.collection, [item.key]: item }, removed };
}

function assertNoConflict(draft, key) {
  const clash = conflictingKeys(key).find((other) => draft.collection[other]);
  if (clash) fail(DRAFT_ERRORS.CONFLICTING_CHOICE, `${key} cannot be chosen alongside ${clash}`);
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
function addIdentity(rawDraft, identity, { presetId = null, source = 'catalog', garageType = null } = {}) {
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  const key = keyOf(identity.categoryKey, identity.label);
  if (RETIRED_KEYS.has(key)) fail(DRAFT_ERRORS.RETIRED_IDENTITY, `${key} is retired and would not count in Match`);
  const existing = draft.collection[key] || (draft.removed[key] ? (draft = restoreRemoved(draft, key)).collection[key] : null);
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
    presetIds: presetId ? [presetId] : [], origin: 'new', baseTier: null, bucket: FRESH_PICKS, seq,
    ...(key === GARAGE_KEY ? { garageTypes: garageType ? [garageType] : [...GARAGE_TYPES], baseGarageTypes: [] } : {}),
  };
  return withItem({ ...draft, seq }, item);
}

export function selectPreset(rawDraft, presetId) {
  const preset = homeDiscoveryPreset(presetId);
  if (!preset) fail(DRAFT_ERRORS.UNKNOWN_PRESET, `Unknown preset ${presetId}`);
  if (preset.availability.status !== 'available') fail(DRAFT_ERRORS.GATED, preset.availability.reason);
  return addIdentity(rawDraft, { ...preset.identity, kind: 'check' }, { presetId, garageType: preset.qualifier?.value || null });
}

// Deselecting a preset on its screen. For the two garage presets this removes
// only that garage type; the Garage criterion itself leaves the collection
// (undoably) when neither type remains.
export function deselectPreset(rawDraft, presetId) {
  const preset = homeDiscoveryPreset(presetId);
  if (!preset) fail(DRAFT_ERRORS.UNKNOWN_PRESET, `Unknown preset ${presetId}`);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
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
// already in the collection) selects that one instead of a duplicate; anything
// else is kept exactly as typed, enters Fresh Picks, and is never interpreted.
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
    // "Garage"-style text names the criterion, not one type: both types.
    if (canonical.preset.qualifier) return addIdentity(draft, { ...canonical.preset.identity, kind: 'check' });
    return selectPreset(draft, canonical.preset.id);
  }
  if (canonical?.identity) return addIdentity(draft, canonical.identity);
  if (RETIRED_KEYS.has(keyOf(categoryKey, label))) fail(DRAFT_ERRORS.RETIRED_IDENTITY, `${label} is a retired identity that Match ignores`);
  return addIdentity(draft, { categoryKey, label, kind: 'check' }, { source: 'custom' });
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
      key: item.key, label: item.label, displayLabel: collectionDisplayLabel(item), categoryKey: item.categoryKey, source: item.source, presetIds: item.presetIds,
      origin: item.origin, garagePreference: item.key === GARAGE_KEY ? garagePreferenceFromTypes(item.garageTypes) : null,
    })),
  }));
}

export function lastRemovedItem(rawDraft) {
  const entry = Object.values(normalizeHomeDiscoveryDraft(rawDraft).removed).sort((a, b) => b.seq - a.seq)[0];
  return entry ? { key: entry.item.key, label: entry.item.label } : null;
}

// What a question screen shows when the buyer (re)visits it: each preset with
// whether it is selected and where it currently sits in the collection.
export function presetSelectionsForStep(rawDraft, step) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return homeDiscoveryPresetsForStep(step).map((preset) => {
    const item = draft.collection[presetIdentityKey(preset)];
    const selected = Boolean(item) && (!preset.qualifier || (item.garageTypes || []).includes(preset.qualifier.value));
    return { id: preset.id, label: preset.label, section: preset.section, available: preset.availability.status === 'available', selected, bucket: selected ? item.bucket : null };
  });
}

/* ------------------------------ progress / answers ----------------------------- */

export function setDiscoveryStep(rawDraft, step) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  if (!HOME_DISCOVERY_STEPS.some((entry) => entry.number === step)) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown step ${step}`);
  return { ...draft, progress: { step, visited: [...new Set([...draft.progress.visited, step])].sort((a, b) => a - b) } };
}

// Screen 1 participation / Realtor involvement answers. Presentation only:
// they steer the flow and are never written to the confirmed document.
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

// Records only what the buyer actually answered: { value } and/or { firm }.
// value '' clears the number; firm true makes it a Must Have at confirmation;
// firm false releases an earlier firm requirement.
export function setSearchEssential(rawDraft, field, { value, firm } = {}) {
  if (!SEARCH_ESSENTIALS[field]) fail(DRAFT_ERRORS.INVALID_VALUE, `Unknown search essential ${field}`);
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const entry = { ...(draft.essentials[field] || {}) };
  if (value !== undefined) entry.value = essentialValue(field, value);
  if (firm !== undefined) {
    if (typeof firm !== 'boolean') fail(DRAFT_ERRORS.INVALID_VALUE, 'firm is true or false');
    entry.firm = firm;
  }
  return { ...draft, essentials: { ...draft.essentials, [field]: entry } };
}

// What Screen 1 shows: the buyer's draft answer, else their confirmed value.
export function searchEssentialsView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const priorities = normalizePriorities(confirmedRaw || {});
  return Object.keys(SEARCH_ESSENTIALS).map((field) => {
    const entry = draft.essentials[field] || {};
    const value = entry.value !== undefined ? entry.value : String(priorities[field]?.value ?? '');
    return { field, label: SEARCH_ESSENTIALS[field].label, value, firm: entry.firm !== undefined ? entry.firm : priorities[field]?.tier === 'must' };
  });
}

/* -------------------------------- location (Screen 2) -------------------------------- */

// Neighborhood settings are existing Location criteria, kept apart from the
// movable property-feature collection. selected false is "not selected".
export function setNeighborhoodPreference(rawDraft, label, { selected, tier = null } = {}, confirmedRaw = null) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const confirmedLabels = new Set(Object.keys(normalizePriorities(confirmedRaw || {}).location?.tiers || {}));
  if (!NEIGHBORHOOD_LABELS.has(label) && !confirmedLabels.has(label)) fail(DRAFT_ERRORS.INVALID_VALUE, `${label} is not a neighborhood setting`);
  if (RETIRED_KEYS.has(keyOf('location', label))) fail(DRAFT_ERRORS.RETIRED_IDENTITY, `${label} is retired`);
  if (typeof selected !== 'boolean') fail(DRAFT_ERRORS.INVALID_VALUE, 'selected is true or false');
  if (tier !== null && !PRIORITY_LEVELS.includes(tier)) fail(DRAFT_ERRORS.INVALID_BUCKET, `Unknown level ${tier}`);
  return { ...draft, location: { ...draft.location, neighborhood: { ...draft.location.neighborhood, [label]: { selected, tier: selected ? tier : null } } } };
}

export function neighborhoodView(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const tiers = normalizePriorities(confirmedRaw || {}).location?.tiers || {};
  const labels = [...new Set([...NEIGHBORHOOD_LABELS, ...Object.keys(tiers).filter((label) => PRIORITY_LEVELS.includes(tiers[label]) && !RETIRED_KEYS.has(keyOf('location', label)))])];
  return labels.map((label) => {
    const entry = draft.location.neighborhood[label];
    const confirmedTier = PRIORITY_LEVELS.includes(tiers[label]) ? tiers[label] : null;
    if (!entry) return { label, selected: Boolean(confirmedTier), tier: confirmedTier };
    return { label, selected: entry.selected, tier: entry.selected ? entry.tier || confirmedTier : null };
  });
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

// Nearby amenities and important destinations are stored as context only: no
// provider runs and nothing is scored from them (spec §5 decisions 11 and 12).
export function setNearbyAmenities(rawDraft, amenities) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return { ...draft, location: { ...draft.location, nearbyAmenities: normalizeAmenities(amenities) } };
}

export function setImportantDestinations(rawDraft, destinations) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return { ...draft, location: { ...draft.location, importantDestinations: normalizeDestinations(destinations) } };
}

/* ---------------------------------- confirmation ---------------------------------- */

// The confirmed document that results from confirming this draft on top of the
// participant's CURRENT confirmed document. Deterministic and idempotent:
// planning the same draft against its own result changes nothing, and no
// identity is ever written twice. Returns:
//   priorities  the document to confirm (prioritiesForExplicitSave shape)
//   changes     what Discovery changed, for the final review
//   conflicts   priorities the buyer changed in Discovery that were ALSO
//               changed elsewhere after the draft started (the Discovery
//               choice, being the buyer's latest explicit one, is applied)
export function planHomeDiscoveryConfirmation(rawDraft, confirmedRaw) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  let priorities = normalizePriorities(confirmedRaw || {});
  const intent = normalizeSearchIntent(priorities.searchType);
  if (priorities.searchType && intent !== 'purchase') fail(DRAFT_ERRORS.NOT_HOME_BUY, 'Home Discovery applies to Home to Buy only');
  if (!priorities.searchType) priorities = { ...priorities, searchType: 'purchase', onboardingSearchType: priorities.onboardingSearchType || 'home_buy' };

  const tierOf = (categoryKey, label) => {
    const tier = priorities[categoryKey]?.tiers?.[label];
    return PRIORITY_LEVELS.includes(tier) ? tier : null;
  };
  const changes = [];
  const conflicts = [];
  const record = (change) => changes.push(change);

  Object.values(draft.collection).sort((a, b) => a.seq - b.seq).filter(isCollectionItemChanged).forEach((item) => {
    const current = tierOf(item.categoryKey, item.label);
    let tier;
    if (item.bucket === FRESH_PICKS) {
      // An unsorted pick of something already confirmed keeps its level:
      // Discovery never lowers or raises a priority on its own.
      tier = current || HOME_COLLECTION_POLICY.unsortedAtConfirmation;
    } else {
      tier = item.bucket;
    }
    if (item.origin === 'confirmed' && current !== item.baseTier) conflicts.push({ key: item.key, baseTier: item.baseTier, currentTier: current, discoveryTier: tier });
    priorities = addCriterion(priorities, { categoryKey: item.categoryKey, label: item.label, kind: item.kind, ...(item.source === 'custom' ? { source: 'custom' } : {}) }, tier);
    if (item.key === GARAGE_KEY && item.garageTypes?.length) {
      priorities = { ...priorities, exterior: { ...priorities.exterior, garagePreference: garagePreferenceFromTypes(item.garageTypes) } };
    }
    record({ type: 'collection', key: item.key, from: current, to: tier });
  });

  Object.values(draft.removed).forEach(({ item }) => {
    if (item.origin !== 'confirmed') return;
    const current = tierOf(item.categoryKey, item.label);
    if (!current) return;
    if (current !== item.baseTier) conflicts.push({ key: item.key, baseTier: item.baseTier, currentTier: current, discoveryTier: null });
    priorities = moveCriterion(priorities, item.categoryKey, item.label, 'dontcare');
    record({ type: 'collection', key: item.key, from: current, to: null });
  });

  Object.entries(draft.essentials).forEach(([field, entry]) => {
    const before = priorities[field] || { value: '', tier: 'dontcare' };
    const value = entry.value !== undefined ? entry.value : String(before.value ?? '');
    let tier = before.tier;
    if (value !== '' && entry.firm === true) tier = HOME_COLLECTION_POLICY.firmNumericRequirement;
    else if (entry.firm === false && before.tier === 'must') tier = HOME_COLLECTION_POLICY.unsortedAtConfirmation;
    if (value === String(before.value ?? '') && tier === before.tier) return;
    priorities = { ...priorities, [field]: { ...before, value, tier } };
    record({ type: 'essential', key: field, from: { value: before.value, tier: before.tier }, to: { value, tier } });
  });

  Object.entries(draft.location.neighborhood).forEach(([label, entry]) => {
    const current = tierOf('location', label);
    if (entry.selected) {
      const tier = entry.tier || current || HOME_COLLECTION_POLICY.unsortedAtConfirmation;
      if (tier === current) return;
      priorities = addCriterion(priorities, { categoryKey: 'location', label, kind: 'check' }, tier);
      record({ type: 'neighborhood', key: keyOf('location', label), from: current, to: tier });
    } else if (current) {
      priorities = moveCriterion(priorities, 'location', label, 'dontcare');
      record({ type: 'neighborhood', key: keyOf('location', label), from: current, to: null });
    }
  });

  if (draft.location.searchAreas !== undefined) {
    priorities = { ...priorities, searchAreas: draft.location.searchAreas };
    record({ type: 'location', key: 'searchAreas' });
  }
  const context = {};
  if (draft.location.nearbyAmenities !== undefined) context.nearbyAmenities = draft.location.nearbyAmenities;
  if (draft.location.importantDestinations !== undefined) context.importantDestinations = draft.location.importantDestinations;
  if (Object.keys(context).length) {
    priorities = { ...priorities, discoveryContext: { ...(priorities.discoveryContext || {}), ...context } };
    record({ type: 'location', key: 'discoveryContext' });
  }

  return { priorities: prioritiesForExplicitSave(priorities), changes, conflicts };
}
