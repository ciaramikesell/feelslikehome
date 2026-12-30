// Home Discovery VNext: the engine behind Quick and Full Discovery
// (docs/home-discovery-vnext/engine.md). Home to Buy only.
//
// Pure, React-free and storage-free: every function takes a draft and returns a
// new value. Persistence is supabase/homeDiscoveryVNext.js. NO screen imports
// this yet, and the live Discovery (V9, homeDiscoveryDraft.js) does not either.
//
// A draft holds only what the person changed, plus `basis`: what they had
// confirmed when they changed it. So:
//   • anything untouched is never written, and follows the confirmed document;
//   • a new choice starts at Important; a confirmed one keeps its level, and one
//     confirmed but not counted ('dontcare') stays uncounted, until moved;
//   • a change that competes with an edit made elsewhere is a conflict for the
//     person, never decided here.
// Your Life answers only suggest: nothing in this file turns one into a choice.
// Places, answers and the Search Team never enter the confirmed document.

import {
  VNEXT_ABSENCES, VNEXT_FEATURE_ALIASES, VNEXT_FEATURE_CATEGORIES, VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_MORE_OPTIONS, VNEXT_OPPOSITES, VNEXT_PATHS,
  vnextFeature, vnextLifestyle, vnextOption, vnextSuggestions,
} from './homeDiscoveryVNextCatalog.js';
import {
  HomeDiscoveryDraftError, DRAFT_ERRORS, MAX_IMPORTANT_DESTINATIONS, RETIRED_CANONICAL_EQUIVALENTS, isProfileEditDraft, normalizeHomeDiscoveryDraft, normalizeLabel,
} from './homeDiscoveryDraft.js';
import { homeDiscoveryPreset, presetIdentityKey } from './homeDiscoveryCatalog.js';
import {
  BUY_WHAT_MATTERS_GROUPS, HOME_PREFERENCE_CRITERIA, RETIRED_PURCHASE_BUILT_IN_KEYS, criterionDisplayLabel, normalizePriorities,
} from './constants.js';
import { PRIORITY_LEVELS, addCriterion, moveCriterion, priorityLevels } from './searchProfile.js';
import { normalizeSearchIntent, prioritiesForExplicitSave } from './searchIntent.js';
import { mergeImportantDestinations } from './homeProfile.js';
import { garageCriterionSubsumed } from './matching.js';
import { SQFT_PER_ACRE } from './lotSize.js';

// 3 was used by an unmerged experiment (PR 233).
export const VNEXT_DRAFT_VERSION = 4;
export const NEW_CHOICE_LEVEL = 'important';
export const VNEXT_ERRORS = Object.freeze({ ...DRAFT_ERRORS, UNKNOWN_CHOICE: 'unknown_choice', INVALID_PATH: 'invalid_path', INVALID_STAGE: 'invalid_stage', UNSUPPORTED_DRAFT: 'unsupported_draft' });
const fail = (code, message, details) => { throw new HomeDiscoveryDraftError(code, message, details); };

/* ----------------------------------- keys ---------------------------------- */

const GARAGE = 'exterior:Garage';
const [NO_GARAGE, NO_BASEMENT] = ['no-garage', 'no-basement'].map((id) => VNEXT_ABSENCES.find((entry) => entry.id === id).key);
const BASEMENT_KEYS = Object.freeze({ full: 'features:Full Basement', finished: 'features:Finished basement', walkout: 'features:Walkout basement' });
// The older Commute rating is travel, not a preference the board ranks, and
// Home to Buy Match no longer counts it. It stays in the document as confirmed.
const TRAVEL_KEYS = new Set(['location:Commute']);
const RETIRED_KEYS = new Set(RETIRED_PURCHASE_BUILT_IN_KEYS);
// Renovation Potential can also be confirmed as an older home-condition choice,
// which Match already counts. It is not offered a second time then.
const RENOVATION = vnextOption('renovation-potential').key;
const FEATURE_BY_KEY = new Map(VNEXT_FEATURES.map((entry) => [entry.key, entry]));
const CATEGORY_IDS = VNEXT_FEATURE_CATEGORIES.map((entry) => entry.id);
const CRITERION_CATEGORIES = Object.freeze(['features', 'exterior', 'location', 'homeFeel']);

const splitKey = (key) => { const at = key.indexOf(':'); return { categoryKey: key.slice(0, at), label: key.slice(at + 1) }; };
const isCriterionKey = (key) => typeof key === 'string' && key.length <= 240 && CRITERION_CATEGORIES.includes(splitKey(key).categoryKey) && Boolean(splitKey(key).label.trim());
const isLevel = (level) => PRIORITY_LEVELS.includes(level);
const cleanText = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const CATALOG = [...VNEXT_FEATURES, ...VNEXT_MORE_OPTIONS];
const CATALOG_BY_KEY = new Map(CATALOG.map((entry) => [entry.key, entry]));

const LABELS = new Map([
  ...CATALOG.map((entry) => [entry.key, entry.label]), ...VNEXT_ABSENCES.map((entry) => [entry.key, entry.label]),
  [BASEMENT_KEYS.full, 'Full basement'], [BASEMENT_KEYS.finished, 'Finished basement'], [BASEMENT_KEYS.walkout, 'Walkout basement'],
]);
const GARAGE_LABELS = Object.freeze({ any: 'Garage', attached: 'Attached garage', detached: 'Detached garage' });
export const priorityLabel = (key, garageType = 'any') => {
  if (key === GARAGE) return GARAGE_LABELS[garageType] || GARAGE_LABELS.any;
  const { categoryKey, label } = splitKey(key);
  return LABELS.get(key) || criterionDisplayLabel(categoryKey, label);
};
const labelOf = priorityLabel;
const categoryOf = (key, chosen = null) => {
  if (CATEGORY_IDS.includes(chosen)) return chosen;
  return CATALOG_BY_KEY.get(key)?.category || { exterior: 'indoor-outdoor', location: 'neighborhood', homeFeel: 'comfort-character' }[splitKey(key).categoryKey] || 'functionality';
};

/* -------------------------------- essentials -------------------------------- */

// `step`: the smallest fraction allowed. Lot size is typed in acres or square
// feet and stored in acres, the unit Match uses.
export const VNEXT_ESSENTIALS = Object.freeze({
  budget: Object.freeze({ label: 'Budget', step: 1, error: 'Enter a whole dollar amount, like 650,000.' }),
  bedsMin: Object.freeze({ label: 'Bedrooms', step: 1, error: 'Enter a whole number, like 3.' }),
  bathsMin: Object.freeze({ label: 'Bathrooms', step: 0.25, error: 'Enter a number, like 2 or 2.5.' }),
  sqftTarget: Object.freeze({ label: 'Square feet', step: 1, error: 'Enter a whole number of square feet, like 1,500.' }),
  lotSizeTarget: Object.freeze({ label: 'Lot size', step: null, error: 'Enter a lot size, like 0.25 acres or 8,000 square feet.' }),
  garageSpacesMin: Object.freeze({ label: 'Garage capacity', step: 0.5, error: 'Enter a number, like 2 or 2.5.' }),
});
export const VNEXT_ESSENTIAL_FIELDS = Object.freeze(Object.keys(VNEXT_ESSENTIALS));
export const LOT_UNITS = Object.freeze(['acres', 'sqft']);
export const GARAGE_CAPACITY_CHOICES = Object.freeze(['any', 'none', '1', '1.5', '2', '2.5', '3']);
export const GARAGE_TYPE_CHOICES = Object.freeze(['any', 'attached', 'detached']);
export const BASEMENT_CHOICES = Object.freeze(['any', 'none', 'full', 'finished', 'walkout']);

// Typed text -> { value } as stored ('' clears it), or { error } for the field.
export function parseVNextEssential(field, text, { unit = 'acres' } = {}) {
  const spec = VNEXT_ESSENTIALS[field];
  if (!spec) return { error: 'Unknown field' };
  const raw = String(text ?? '').replace(/[\s,$]/g, '');
  if (raw === '') return { value: '' };
  const number = Number(raw);
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(number) || !(number > 0)) return { error: spec.error };
  if (field === 'lotSizeTarget') {
    const acres = Number((unit === 'sqft' ? number / SQFT_PER_ACRE : number).toFixed(6));
    return acres > 0 ? { value: String(acres) } : { error: spec.error };
  }
  return Number.isInteger(number / spec.step) ? { value: String(number) } : { error: spec.error };
}

// The unit a stored lot size reads best in: whole hundredths in acres, else sq ft.
const lotUnitOf = (value, chosen) => (LOT_UNITS.includes(chosen) ? chosen : Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? 'acres' : 'sqft');
const amount = (number, places = 2) => number.toLocaleString('en-US', { maximumFractionDigits: places });
const counted = (value, one, many) => `${amount(value)}+ ${value === 1 ? one : many}`;

// "Up to $650,000", "3+ bedrooms", "0.25+ acres": the chip's words, with units.
export function essentialText(field, value, lotUnit = null) {
  const number = Number(value);
  if (value === '' || value == null) return '';
  if (!Number.isFinite(number)) return `${VNEXT_ESSENTIALS[field].label}: ${value}`;
  switch (field) {
    case 'budget': return `Up to $${amount(number)}`;
    case 'bedsMin': return counted(number, 'bedroom', 'bedrooms');
    case 'bathsMin': return counted(number, 'bathroom', 'bathrooms');
    case 'sqftTarget': return `${amount(number)}+ sq ft`;
    case 'lotSizeTarget': return lotUnitOf(number, lotUnit) === 'acres' ? `${amount(number, 6)}+ ${number === 1 ? 'acre' : 'acres'}` : `${amount(Math.round(number * SQFT_PER_ACRE))}+ sq ft lot`;
    default: return `${amount(number)}+ car garage`;
  }
}

/* ------------------------------ Home to Buy only ----------------------------- */

// The same reading as the database's home_to_buy_document: true, false, or null
// while no type has been stated.
export function homeToBuyDocument(confirmedRaw) {
  const [type, experience] = [confirmedRaw?.searchType || '', confirmedRaw?.onboardingSearchType || ''];
  if (!type && !experience) return null;
  return normalizeSearchIntent(type) === 'purchase' && (experience || 'home_buy') === 'home_buy';
}
// A co-buyer who has stated no type yet follows the organizer's, as the database
// does. Only that yes or no is passed: work it out on the server, so nothing else
// the organizer confirmed reaches a co-buyer's browser.
export function assertHomeToBuy(confirmedRaw, organizerHomeToBuy = null) {
  if ((homeToBuyDocument(confirmedRaw) ?? organizerHomeToBuy) === false) fail(VNEXT_ERRORS.NOT_HOME_BUY, 'Home Discovery applies to Home to Buy only');
}

/* ------------------------------ create and read ------------------------------ */

const garageTypeOf = (priorities) => (['attached', 'detached'].includes(priorities.exterior?.garagePreference) ? priorities.exterior.garagePreference : 'any');
const essentialNow = (priorities, field) => ({ value: String(priorities[field]?.value ?? ''), tier: String(priorities[field]?.tier || 'dontcare') });
const placeList = (raw) => (Array.isArray(raw) ? raw : []).map((entry) => {
  const minutes = entry?.maxDriveMinutes;
  return { label: cleanText(entry?.label, 80), address: cleanText(entry?.address, 300), maxDriveMinutes: Number.isInteger(minutes) && minutes >= 1 && minutes <= 240 ? minutes : null };
}).filter((entry) => entry.label && entry.address).slice(0, MAX_IMPORTANT_DESTINATIONS);
const lifestyleList = (raw) => { const chosen = new Set(Array.isArray(raw) ? raw : []); return VNEXT_LIFESTYLE.map((entry) => entry.id).filter((id) => chosen.has(id)); };

// What the person has confirmed, in the shape a draft compares against.
// `saved`: their own private { lifestyle, places }, never anyone else's.
function basisFrom(confirmedRaw, saved = {}) {
  const priorities = normalizePriorities(confirmedRaw || {});
  const items = priorityLevels({ ...priorities, searchType: priorities.searchType || 'purchase' }).flatMap((level) => level.items);
  return {
    levels: Object.fromEntries(items.map((item) => [item.key, item.tier])),
    retired: items.filter((item) => item.legacy).map((item) => item.key),
    garageType: garageTypeOf(priorities),
    essentials: Object.fromEntries(VNEXT_ESSENTIAL_FIELDS.map((field) => [field, essentialNow(priorities, field)])),
    renovationCounted: isLevel(priorities.homeCondition?.tier) && (priorities.homeCondition.values || []).includes('Renovation Potential'),
    lifestyle: Array.isArray(saved?.lifestyle) ? lifestyleList(saved.lifestyle) : null,
    places: placeList(saved?.places),
  };
}

const emptyDraft = () => ({
  version: VNEXT_DRAFT_VERSION, experience: 'home_buy', path: null, seq: 0,
  progress: { stage: 'basics', visited: ['basics'], resume: null },
  essentials: {}, choices: {}, team: [], carried: {},
  basis: { levels: {}, retired: [], garageType: 'any', essentials: {}, renovationCounted: false, lifestyle: null, places: [] },
});

export function createVNextDraft(confirmedRaw = null, saved = {}) {
  assertHomeToBuy(confirmedRaw);
  return { ...emptyDraft(), basis: basisFrom(confirmedRaw, saved) };
}

const pathStages = (path) => (VNEXT_PATHS[path]?.stages || [VNEXT_PATHS.quick.stages[0]]).map((stage) => stage.id);
// The stages answered in a draft. The personality comes after confirmation.
const draftStages = (path) => pathStages(path).filter((id) => id !== 'personality');
export const SEARCH_TEAM_CHOICES = Object.freeze(['on_my_own', 'with_co_buyer', 'with_family', 'with_realtor']);

// Defensive read of a stored version 4 draft: what it does not know is dropped.
export function normalizeVNextDraft(raw) {
  const draft = emptyDraft();
  if (!raw || typeof raw !== 'object' || raw.version !== VNEXT_DRAFT_VERSION) return draft;
  if (raw.path === 'quick' || raw.path === 'full') draft.path = raw.path;
  if (Number.isInteger(raw.seq) && raw.seq > 0) draft.seq = raw.seq;
  const stages = draftStages(draft.path);
  if (stages.includes(raw.progress?.stage)) draft.progress.stage = raw.progress.stage;
  draft.progress.visited = draftStages('full').filter((id) => id === 'basics' || (Array.isArray(raw.progress?.visited) && raw.progress.visited.includes(id)));
  if (['selections', 'rank'].includes(raw.progress?.resume)) draft.progress.resume = raw.progress.resume;
  VNEXT_ESSENTIAL_FIELDS.forEach((field) => {
    const entry = raw.essentials?.[field];
    const next = {};
    if (typeof entry?.value === 'string') { const parsed = parseVNextEssential(field, entry.value); if (!parsed.error) next.value = parsed.value; }
    if (isLevel(entry?.level)) next.level = entry.level;
    if (Object.keys(next).length) draft.essentials[field] = next;
  });
  if (LOT_UNITS.includes(raw.lotUnit)) draft.lotUnit = raw.lotUnit;
  Object.entries(plain(raw.choices)).forEach(([key, entry]) => {
    if (!isCriterionKey(key) || TRAVEL_KEYS.has(key) || typeof entry?.selected !== 'boolean') return;
    draft.choices[key] = {
      selected: entry.selected, level: isLevel(entry.level) ? entry.level : null, seq: Number.isInteger(entry.seq) ? entry.seq : 0,
      ...(entry.custom === true ? { custom: true } : {}), ...(CATEGORY_IDS.includes(entry.category) ? { category: entry.category } : {}),
    };
  });
  if (GARAGE_TYPE_CHOICES.includes(raw.garageType)) draft.garageType = raw.garageType;
  if (Array.isArray(raw.lifestyle)) draft.lifestyle = lifestyleList(raw.lifestyle);
  if (Array.isArray(raw.places)) draft.places = placeList(raw.places);
  draft.team = SEARCH_TEAM_CHOICES.filter((key) => Array.isArray(raw.team) && raw.team.includes(key));
  ['neighborhoodSettings', 'nearbyAmenities', 'searchAreas'].forEach((key) => { if (Array.isArray(raw.carried?.[key])) draft.carried[key] = raw.carried[key]; });
  const basis = plain(raw.basis);
  Object.entries(plain(basis.levels)).forEach(([key, level]) => { if (isCriterionKey(key) && isLevel(level)) draft.basis.levels[key] = level; });
  draft.basis.retired = (Array.isArray(basis.retired) ? basis.retired : []).filter((key) => draft.basis.levels[key]);
  if (GARAGE_TYPE_CHOICES.includes(basis.garageType)) draft.basis.garageType = basis.garageType;
  VNEXT_ESSENTIAL_FIELDS.forEach((field) => {
    const entry = basis.essentials?.[field];
    draft.basis.essentials[field] = { value: typeof entry?.value === 'string' ? entry.value : '', tier: typeof entry?.tier === 'string' ? entry.tier : 'dontcare' };
  });
  draft.basis.renovationCounted = basis.renovationCounted === true;
  draft.basis.lifestyle = Array.isArray(basis.lifestyle) ? lifestyleList(basis.lifestyle) : null;
  draft.basis.places = placeList(basis.places);
  // A retired criterion is never chosen again. A buyer's own feature that shares
  // its name still counts in Match, so that one can still be moved.
  Object.entries(draft.choices).forEach(([key, entry]) => {
    const own = draft.basis.levels[key] && !draft.basis.retired.includes(key);
    if (entry.selected && RETIRED_KEYS.has(key) && !own) delete draft.choices[key];
  });
  return draft;
}

// An unfinished live (V9) Discovery, carried into VNext with every choice, level,
// number and place. V9 has no paths, so the person still picks one; `resume`
// then takes them back to where they were. Version 3 is refused rather than
// partly read.
export function upgradeToVNextDraft(raw) {
  // Another kind of search's draft is never read as a buying one, or replaced.
  if (raw?.experience !== undefined && raw.experience !== 'home_buy') fail(VNEXT_ERRORS.UNSUPPORTED_DRAFT, 'This draft belongs to another kind of search');
  if (raw?.version === VNEXT_DRAFT_VERSION) return normalizeVNextDraft(raw);
  if (![undefined, 1, 2].includes(raw?.version)) fail(VNEXT_ERRORS.UNSUPPORTED_DRAFT, `Draft version ${raw?.version} cannot be opened`);
  const old = normalizeHomeDiscoveryDraft(raw);
  const draft = emptyDraft();
  draft.seq = old.seq;
  const items = [...Object.values(old.collection).map((item) => ({ item, selected: true })), ...Object.values(old.removed).map(({ item }) => ({ item, selected: false }))];
  items.forEach(({ item, selected }) => {
    const confirmed = item.origin === 'confirmed';
    if (confirmed) draft.basis.levels[item.key] = item.baseTier;
    if (!selected && !confirmed) return;
    const type = (types) => (types?.length === 1 ? types[0] : 'any');
    if (item.key === GARAGE) {
      if (confirmed) draft.basis.garageType = type(item.baseGarageTypes);
      if (selected && (!confirmed || type(item.garageTypes) !== draft.basis.garageType)) draft.garageType = type(item.garageTypes);
    }
    if (selected && confirmed && item.bucket === item.baseTier) return;
    draft.choices[item.key] = { selected, level: selected && isLevel(item.bucket) ? item.bucket : null, seq: item.seq, ...(item.source === 'custom' ? { custom: true } : {}) };
  });
  Object.entries(old.retiredReplacements).forEach(([key, presetId]) => {
    if (old.collection[presetIdentityKey(homeDiscoveryPreset(presetId))]) draft.choices[key] = { selected: false, level: null, seq: 0 };
  });
  Object.entries(old.basis.neighborhood).forEach(([label, tier]) => { draft.basis.levels[`location:${label}`] = tier; });
  Object.entries(old.location.neighborhood).forEach(([label, entry]) => {
    if (!entry.selected && !old.basis.neighborhood[label]) return;
    draft.seq += 1;
    draft.choices[`location:${label}`] = { selected: entry.selected, level: entry.tier, seq: draft.seq };
  });
  draft.basis.essentials = { ...old.basis.essentials };
  Object.entries(old.essentials).forEach(([field, entry]) => {
    const next = {};
    if (entry.value !== undefined) next.value = entry.value;
    if (entry.firm) next.level = 'must'; else if (entry.relaxed && old.basis.essentials[field]?.tier === 'must') next.level = 'important';
    if (Object.keys(next).length) draft.essentials[field] = next;
  });
  if (old.location.importantDestinations !== undefined) draft.places = old.location.importantDestinations;
  if (old.location.settings !== undefined) draft.carried.neighborhoodSettings = old.location.settings;
  if (old.location.nearbyAmenities !== undefined) draft.carried.nearbyAmenities = old.location.nearbyAmenities;
  if (old.location.searchAreas !== undefined) draft.carried.searchAreas = old.location.searchAreas;
  if (['on_my_own', 'with_co_buyer'].includes(old.answers.participation)) draft.team.push(old.answers.participation);
  if (old.answers.realtorInvolvement === 'working_with_one') draft.team.push('with_realtor');
  if (old.progress.step >= 3) draft.progress.resume = old.progress.step === 6 ? 'rank' : 'selections';
  return normalizeVNextDraft(draft);
}
export const isResumableDraft = (raw) => Boolean(raw) && !isProfileEditDraft(raw);

// Brings a draft up to date with what is confirmed now. Untouched things follow
// it; a touched one keeps the basis it was changed from, so a competing edit
// still shows as a conflict.
export function rebaseVNextDraft(rawDraft, confirmedRaw, saved = {}) {
  assertHomeToBuy(confirmedRaw);
  const draft = normalizeVNextDraft(rawDraft);
  const now = basisFrom(confirmedRaw, saved);
  const old = draft.basis;
  const choices = { ...draft.choices };
  Object.entries(choices).forEach(([key, entry]) => {
    const [before, current] = [old.levels[key] || null, now.levels[key] || null];
    // A new pick confirmed elsewhere since: that is the confirmed preference now.
    if (!before && current && (!entry.selected || !entry.level) && !(key === GARAGE && draft.garageType)) { delete choices[key]; return; }
    if (before) now.levels[key] = before; else delete now.levels[key];
  });
  if (draft.garageType !== undefined) now.garageType = old.garageType;
  Object.keys(draft.essentials).forEach((field) => { now.essentials[field] = old.essentials[field]; });
  if (draft.lifestyle !== undefined) now.lifestyle = old.lifestyle;
  if (draft.places !== undefined) now.places = old.places;
  return normalizeVNextDraft({ ...draft, choices, basis: now });
}

/* --------------------------------- choices --------------------------------- */

const levelNow = (draft, key) => {
  const entry = draft.choices[key];
  if (!entry) return draft.basis.levels[key] || null;
  return entry.selected ? entry.level || draft.basis.levels[key] || NEW_CHOICE_LEVEL : null;
};
const garageTypeNow = (draft) => (levelNow(draft, GARAGE) ? draft.garageType ?? draft.basis.garageType : 'any');
const essentialValue = (draft, field) => draft.essentials[field]?.value ?? draft.basis.essentials[field]?.value ?? '';
export const isChosen = (rawDraft, key) => Boolean(levelNow(normalizeVNextDraft(rawDraft), key));

// What cannot be wanted together with `key` and is chosen now.
export function choiceConflicts(rawDraft, key) {
  const draft = normalizeVNextDraft(rawDraft);
  const clashes = new Set();
  VNEXT_OPPOSITES.forEach(([a, b]) => { if (key === a) clashes.add(b); if (key === b) clashes.add(a); });
  VNEXT_ABSENCES.forEach((absence) => {
    if (absence.key === key) absence.excludes.forEach((other) => clashes.add(other));
    if (absence.excludes.includes(key)) clashes.add(absence.key);
  });
  return [...clashes].filter((other) => (VNEXT_ESSENTIALS[other] ? essentialValue(draft, other) !== '' : levelNow(draft, other)))
    .map((other) => ({ key: other, label: VNEXT_ESSENTIALS[other] ? essentialText(other, essentialValue(draft, other)) : labelOf(other, garageTypeNow(draft)) }));
}

function choose(draft, key, { custom = false, category = null } = {}) {
  if (levelNow(draft, key)) return draft;
  const choices = { ...draft.choices };
  const before = choices[key];
  // Choosing again something taken off in this draft puts it back as it was.
  if (draft.basis.levels[key] && !before?.level) { delete choices[key]; return { ...draft, choices }; }
  const seq = draft.seq + 1;
  choices[key] = { ...before, selected: true, level: before?.level || null, seq, ...(custom ? { custom: true } : {}), ...(category ? { category } : {}) };
  return { ...draft, seq, choices };
}
function unchoose(draft, key) {
  if (!levelNow(draft, key)) return draft;
  return { ...draft, choices: { ...draft.choices, [key]: { seq: 0, level: null, ...draft.choices[key], selected: false } } };
}
const clearEssential = (draft, field) => (essentialValue(draft, field) === '' ? draft : { ...draft, essentials: { ...draft.essentials, [field]: { ...draft.essentials[field], value: '' } } });

// `replace`: the person was asked, and chose this one over what conflicts.
// Without it a conflict is refused; nothing is ever dropped silently.
function chooseChecked(draft, key, { replace = false, ...extra } = {}) {
  const conflicts = levelNow(draft, key) ? [] : choiceConflicts(draft, key);
  if (conflicts.length && !replace) fail(VNEXT_ERRORS.CONFLICTING_CHOICE, `${labelOf(key)} can’t be chosen with ${conflicts.map((entry) => entry.label).join(' or ')}.`, { key, conflicts });
  return choose(conflicts.reduce((next, other) => (VNEXT_ESSENTIALS[other.key] ? clearEssential(next, other.key) : unchoose(next, other.key)), draft), key, extra);
}

// The buyer's own feature with the same name as a catalog one ("sunroom", typed
// before VNext) is that choice: it is never offered, or counted, a second time.
const chosenKeyFor = (draft, key) => {
  if (levelNow(draft, key)) return key;
  const names = new Set([labelOf(key), splitKey(key).label].map(normalizeLabel));
  return criterionKeys(draft).find((other) => !CATALOG_BY_KEY.has(other) && names.has(normalizeLabel(splitKey(other).label))) || null;
};
const alreadyCounted = (draft, key) => key === RENOVATION && draft.basis.renovationCounted && !levelNow(draft, key);

// A featured card or a More options entry, by id, on or off.
export function setFeature(rawDraft, id, on, options = {}) {
  const entry = vnextFeature(id) || vnextOption(id);
  if (!entry) fail(VNEXT_ERRORS.UNKNOWN_CHOICE, `Unknown feature ${id}`);
  const draft = normalizeVNextDraft(rawDraft);
  if (on && alreadyCounted(draft, entry.key)) return draft;
  const key = chosenKeyFor(draft, entry.key) || entry.key;
  return on ? chooseChecked(draft, key, { replace: options.replace }) : unchoose(draft, key);
}

// Features the app already knows, by exact name, in priority order. Never by
// similar meaning: "pantry" is not a walk-in pantry.
const KNOWN_FEATURES = (() => {
  const known = new Map();
  const add = (text, key) => { const name = normalizeLabel(text); if (name && !known.has(name) && !RETIRED_KEYS.has(key) && !TRAVEL_KEYS.has(key)) known.set(name, key); };
  LABELS.forEach((label, key) => add(label, key));
  VNEXT_MORE_OPTIONS.forEach((entry) => entry.aliases.forEach((alias) => add(alias, entry.key)));
  Object.entries(VNEXT_FEATURE_ALIASES).forEach(([id, aliases]) => aliases.forEach((alias) => add(alias, vnextFeature(id).key)));
  [...LABELS.keys()].forEach((key) => add(splitKey(key).label, key));
  [...BUY_WHAT_MATTERS_GROUPS.flatMap(([, items]) => items), ...Object.values(HOME_PREFERENCE_CRITERIA)].forEach((entry) => {
    const key = `${entry.categoryKey}:${entry.label}`;
    if (!isCriterionKey(key)) return;
    add(entry.label, key);
    add(entry.displayLabel, key);
    add(criterionDisplayLabel(entry.categoryKey, entry.label), key);
  });
  Object.entries(RETIRED_CANONICAL_EQUIVALENTS).forEach(([retired, presetId]) => add(splitKey(retired).label, presetIdentityKey(homeDiscoveryPreset(presetId))));
  return known;
})();
const RETIRED_NAMES = new Set(RETIRED_PURCHASE_BUILT_IN_KEYS.map((key) => normalizeLabel(splitKey(key).label)));

// Existing features to offer while someone types, before "add your own".
export function matchingFeatures(text, limit = 5) {
  const typed = normalizeLabel(text);
  if (typed.length < 2) return [];
  const keys = [...KNOWN_FEATURES].filter(([name]) => name.includes(typed)).sort(([a], [b]) => Number(!a.startsWith(typed)) - Number(!b.startsWith(typed))).map(([, key]) => key);
  return [...new Set(keys)].slice(0, limit).map((key) => ({ key, label: labelOf(key) }));
}

// "Add your own". Text that exactly names a known feature, or one already
// chosen, selects that one; anything else is kept as typed, answered by the
// buyer for each home.
export function addOwnFeature(rawDraft, text, category, options = {}) {
  if (!CATEGORY_IDS.includes(category)) fail(VNEXT_ERRORS.INVALID_VALUE, `Unknown category ${category}`);
  const label = cleanText(text, 80);
  const name = normalizeLabel(label);
  if (!name) fail(VNEXT_ERRORS.INVALID_VALUE, 'Type a feature to add.');
  const draft = normalizeVNextDraft(rawDraft);
  if (name === 'commute') fail(VNEXT_ERRORS.INVALID_VALUE, 'Add the places you travel to under Places Important to Me.');
  const mine = [...Object.keys(draft.choices), ...Object.keys(draft.basis.levels)].find((key) => !draft.basis.retired.includes(key) && normalizeLabel(splitKey(key).label) === name);
  const known = mine || KNOWN_FEATURES.get(name);
  if (known && alreadyCounted(draft, known)) return draft;
  if (known) return chooseChecked(draft, known, { replace: options.replace, custom: Boolean(draft.choices[known]?.custom) });
  if (RETIRED_NAMES.has(name)) fail(VNEXT_ERRORS.RETIRED_IDENTITY, `“${label}” isn’t something Match can use. Try describing it another way.`);
  const categoryKey = { 'indoor-outdoor': 'exterior', neighborhood: 'location' }[category] || 'features';
  return chooseChecked(draft, `${categoryKey}:${label}`, { custom: true, category });
}
// Takes one of the person's other or custom features off.
export const removeFeature = (rawDraft, key) => unchoose(normalizeVNextDraft(rawDraft), key);

/* --------------------------------- The Basics -------------------------------- */

// `value` as stored (parseVNextEssential); '' is Any.
export function setEssential(rawDraft, field, value, { unit = null } = {}) {
  const parsed = parseVNextEssential(field, value);
  if (parsed.error) fail(VNEXT_ERRORS.INVALID_VALUE, parsed.error, { field });
  let draft = normalizeVNextDraft(rawDraft);
  // A number of garage spaces and None are one control: the last answer stands.
  if (field === 'garageSpacesMin' && parsed.value) draft = unchoose(draft, NO_GARAGE);
  const essentials = { ...draft.essentials };
  const { value: _previous, ...rest } = essentials[field] || {};
  const next = parsed.value === draft.basis.essentials[field].value ? rest : { ...rest, value: parsed.value };
  if (Object.keys(next).length) essentials[field] = next; else delete essentials[field];
  return { ...draft, essentials, ...(field === 'lotSizeTarget' && LOT_UNITS.includes(unit) ? { lotUnit: unit } : {}) };
}

export function setGarageCapacity(rawDraft, choice) {
  const draft = normalizeVNextDraft(rawDraft);
  if (choice === 'any') return clearEssential(unchoose(draft, NO_GARAGE), 'garageSpacesMin');
  // Specification 3.1: None clears the capacity and type it contradicts.
  if (choice === 'none') return chooseChecked(draft, NO_GARAGE, { replace: true });
  return setEssential(draft, 'garageSpacesMin', choice);
}

// One Garage preference with a type. Either is no type preference: a garage
// confirmed for either type stays as it was; otherwise nothing is kept.
export function setGarageType(rawDraft, type) {
  if (!GARAGE_TYPE_CHOICES.includes(type)) fail(VNEXT_ERRORS.INVALID_VALUE, `Unknown garage type ${type}`);
  const draft = normalizeVNextDraft(rawDraft);
  if (type === 'any') {
    if (garageTypeNow(draft) === 'any') return draft;
    const { garageType: _type, ...rest } = draft;
    return draft.basis.levels[GARAGE] && draft.basis.garageType === 'any' ? rest : unchoose(rest, GARAGE);
  }
  const next = chooseChecked(draft, GARAGE);
  const { garageType: _type, ...rest } = next;
  return next.basis.levels[GARAGE] && next.basis.garageType === type ? rest : { ...next, garageType: type };
}

// Full, Finished and Walkout can stand together; Any and None replace them.
export function setBasement(rawDraft, choice, on = true, { replace = false } = {}) {
  let draft = normalizeVNextDraft(rawDraft);
  if (choice === 'any') return [...Object.values(BASEMENT_KEYS), NO_BASEMENT].reduce(unchoose, draft);
  if (choice === 'none') {
    if (!on) return unchoose(draft, NO_BASEMENT);
    // The three in this control give way; another basement preference is asked about.
    draft = levelNow(draft, NO_BASEMENT) ? draft : Object.values(BASEMENT_KEYS).reduce(unchoose, draft);
    return chooseChecked(draft, NO_BASEMENT, { replace });
  }
  const key = BASEMENT_KEYS[choice];
  if (!key) fail(VNEXT_ERRORS.INVALID_VALUE, `Unknown basement choice ${choice}`);
  return on ? choose(unchoose(draft, NO_BASEMENT), key) : unchoose(draft, key);
}

// Informational: kept in the draft only, never an invitation or a preference.
export function setSearchTeam(rawDraft, keys) {
  const chosen = SEARCH_TEAM_CHOICES.filter((key) => (keys || []).includes(key));
  if (chosen.includes('on_my_own') && chosen.includes('with_co_buyer')) fail(VNEXT_ERRORS.CONFLICTING_CHOICE, 'Choose on your own or with a co-buyer.');
  return { ...normalizeVNextDraft(rawDraft), team: chosen };
}
export function setPlaces(rawDraft, places) {
  const { places: _places, ...draft } = normalizeVNextDraft(rawDraft);
  const next = placeList(places);
  return same(next, draft.basis.places) ? draft : { ...draft, places: next };
}

export function basicsView(rawDraft) {
  const draft = normalizeVNextDraft(rawDraft);
  const spaces = essentialValue(draft, 'garageSpacesMin');
  const none = Boolean(levelNow(draft, NO_GARAGE));
  const chosen = Object.keys(BASEMENT_KEYS).filter((name) => levelNow(draft, BASEMENT_KEYS[name]));
  return {
    essentials: Object.fromEntries(VNEXT_ESSENTIAL_FIELDS.map((field) => [field, { value: essentialValue(draft, field), text: essentialText(field, essentialValue(draft, field), draft.lotUnit) }])),
    lotUnit: lotUnitOf(Number(essentialValue(draft, 'lotSizeTarget')) || 0, draft.lotUnit),
    // An exact confirmed number with no segment of its own (4) shows as `exact`.
    garageCapacity: { choice: none ? 'none' : spaces === '' ? 'any' : GARAGE_CAPACITY_CHOICES.includes(spaces) ? spaces : null, exact: spaces !== '' && !GARAGE_CAPACITY_CHOICES.includes(spaces) ? spaces : null },
    garageType: garageTypeNow(draft), garageTypeAvailable: !none,
    basement: levelNow(draft, NO_BASEMENT) ? ['none'] : chosen.length ? chosen : ['any'],
    places: draft.places ?? draft.basis.places,
    team: draft.team,
  };
}

/* --------------------------------- Your Life -------------------------------- */

const lifestyleNow = (draft) => draft.lifestyle ?? draft.basis.lifestyle ?? [];
export const lifestyleAnswers = (rawDraft) => lifestyleNow(normalizeVNextDraft(rawDraft));
export function setLifestyleAnswer(rawDraft, id, on) {
  if (!vnextLifestyle(id)) fail(VNEXT_ERRORS.UNKNOWN_CHOICE, `Unknown answer ${id}`);
  const draft = normalizeVNextDraft(rawDraft);
  const current = lifestyleNow(draft);
  return { ...draft, lifestyle: lifestyleList(on ? [...current, id] : current.filter((entry) => entry !== id)) };
}

/* -------------------------------- Selections ------------------------------- */

// Six categories, the same 36 cards on both paths. Full adds `suggestedBy`: the
// answers behind a "You might also like" mark, on cards and More options not
// chosen yet. `more` is text only. `others` are the person's own and earlier
// features; The Basics' choices are not repeated.
export function selectionsView(rawDraft) {
  const draft = normalizeVNextDraft(rawDraft);
  const suggested = new Map(draft.path === 'full' ? vnextSuggestions(lifestyleNow(draft)).map((entry) => [entry.id, entry.because]) : []);
  const shown = new Set([GARAGE, NO_GARAGE, NO_BASEMENT, ...Object.values(BASEMENT_KEYS)]);
  const choice = (entry) => {
    const key = chosenKeyFor(draft, entry.key);
    if (key) shown.add(key);
    return { id: entry.id, label: entry.label, description: entry.description, selected: Boolean(key), suggestedBy: key ? [] : (suggested.get(entry.id) || []).map((id) => vnextLifestyle(id).label) };
  };
  const offered = VNEXT_FEATURE_CATEGORIES.map((category) => ({
    ...category,
    cards: VNEXT_FEATURES.filter((entry) => entry.category === category.id).map(choice),
    more: VNEXT_MORE_OPTIONS.filter((entry) => entry.category === category.id && !alreadyCounted(draft, entry.key)).map(choice),
  }));
  const others = criterionKeys(draft).filter((key) => !shown.has(key));
  const categories = offered.map((category) => ({ ...category, others: others.filter((key) => categoryOf(key, draft.choices[key]?.category) === category.id).map((key) => ({ key, label: labelOf(key) })) }));
  const count = (list) => list.filter((entry) => entry.selected).length;
  return { categories, selectedCount: categories.reduce((sum, entry) => sum + count(entry.cards) + count(entry.more) + entry.others.length, 0) };
}

/* ------------------------------ the priority board ----------------------------- */

export const BOARD_COLUMNS = Object.freeze([
  Object.freeze({ level: 'must', title: 'Must Have' }), Object.freeze({ level: 'important', title: 'Important' }), Object.freeze({ level: 'nice', title: 'Nice to Have' }),
]);
const ESSENTIAL_ID = 'essential:';

// Every chosen criterion key: confirmed ones first, then new picks in order.
const criterionKeys = (draft) => {
  const confirmed = Object.keys(draft.basis.levels).filter((key) => !draft.basis.retired.includes(key));
  const fresh = Object.entries(draft.choices).filter(([key]) => !draft.basis.levels[key]).sort(([, a], [, b]) => a.seq - b.seq).map(([key]) => key);
  return [...confirmed, ...fresh].filter((key) => !TRAVEL_KEYS.has(key) && levelNow(draft, key));
};
// null: a number confirmed but deliberately not counted.
const essentialLevel = (draft, field) => {
  const [entry, base] = [draft.essentials[field], draft.basis.essentials[field]];
  if (entry?.level) return entry.level;
  if (base.value === '') return NEW_CHOICE_LEVEL;
  return isLevel(base.tier) ? base.tier : null;
};

// The three columns, each chip with its value and unit. `uncounted`: numbers the
// person confirmed without counting them; moving one starts counting it.
export function boardView(rawDraft) {
  const draft = normalizeVNextDraft(rawDraft);
  const chips = VNEXT_ESSENTIAL_FIELDS.filter((field) => essentialValue(draft, field) !== '').map((field) => ({
    id: `${ESSENTIAL_ID}${field}`, kind: 'essential', field, label: essentialText(field, essentialValue(draft, field), draft.lotUnit), level: essentialLevel(draft, field), featureId: null,
  }));
  // Match counts a garage of either type once, inside a capacity that matters as
  // much (garageCriterionSubsumed), so it is one chip.
  const capacity = chips.find((chip) => chip.field === 'garageSpacesMin');
  const saidByCapacity = (key) => key === GARAGE && capacity?.level && garageCriterionSubsumed({
    garageSpacesMin: { value: essentialValue(draft, 'garageSpacesMin'), tier: capacity.level }, exterior: { garagePreference: garageTypeNow(draft) },
  }, levelNow(draft, key));
  criterionKeys(draft).filter((key) => !saidByCapacity(key)).forEach((key) => {
    chips.push({ id: key, kind: 'feature', field: null, label: labelOf(key, garageTypeNow(draft)), level: levelNow(draft, key), featureId: FEATURE_BY_KEY.get(key)?.id || null });
  });
  return {
    columns: BOARD_COLUMNS.map((column) => ({ ...column, chips: chips.filter((chip) => chip.level === column.level) })),
    uncounted: chips.filter((chip) => !chip.level),
    total: chips.filter((chip) => chip.level).length,
  };
}

const requireChip = (draft, id) => {
  const field = id.startsWith(ESSENTIAL_ID) ? id.slice(ESSENTIAL_ID.length) : null;
  if (field ? !VNEXT_ESSENTIALS[field] || essentialValue(draft, field) === '' : TRAVEL_KEYS.has(id) || !levelNow(draft, id)) fail(VNEXT_ERRORS.NOT_IN_COLLECTION, `${id} is not on the board`);
  return field;
};

// Changes one chip's level and nothing else. The one operation behind drag, tap
// and keyboard.
export function moveChip(rawDraft, id, level) {
  if (!isLevel(level)) fail(VNEXT_ERRORS.INVALID_BUCKET, `Unknown level ${level}`);
  const draft = normalizeVNextDraft(rawDraft);
  const field = requireChip(draft, id);
  if ((field ? essentialLevel(draft, field) : levelNow(draft, id)) === level) return draft;
  if (field) return { ...draft, essentials: { ...draft.essentials, [field]: { ...draft.essentials[field], level } } };
  return { ...draft, choices: { ...draft.choices, [id]: { seq: 0, ...draft.choices[id], selected: true, level } } };
}
export function removeChip(rawDraft, id) {
  const draft = normalizeVNextDraft(rawDraft);
  const field = requireChip(draft, id);
  return field ? clearEssential(draft, field) : unchoose(draft, id);
}
// Undo: take a snapshot before a move or removal, and restore that chip alone.
export function chipSnapshot(rawDraft, id) {
  const draft = normalizeVNextDraft(rawDraft);
  return { id, entry: (id.startsWith(ESSENTIAL_ID) ? draft.essentials[id.slice(ESSENTIAL_ID.length)] : draft.choices[id]) ?? null };
}
export function restoreChip(rawDraft, { id, entry }) {
  const draft = normalizeVNextDraft(rawDraft);
  const [group, key] = id.startsWith(ESSENTIAL_ID) ? ['essentials', id.slice(ESSENTIAL_ID.length)] : ['choices', id];
  const next = { ...draft[group] };
  delete next[key];
  const restored = normalizeVNextDraft({ ...draft, [group]: entry ? { ...next, [key]: entry } : next });
  // Something that conflicts was chosen since: the person decides, not the undo.
  const back = key === 'garageSpacesMin' ? essentialValue(restored, key) !== '' : group === 'choices' && levelNow(restored, key);
  const conflicts = back ? choiceConflicts(restored, key) : [];
  if (conflicts.length) fail(VNEXT_ERRORS.CONFLICTING_CHOICE, 'Something you chose since conflicts with this.', { key, conflicts });
  return restored;
}

/* ------------------------------ paths and stages ----------------------------- */

// Quick or Full. Switching keeps every answer. Explore First has no draft
// (exploreFirstAllowed).
export function choosePath(rawDraft, path) {
  if (path !== 'quick' && path !== 'full') fail(VNEXT_ERRORS.INVALID_PATH, `Unknown path ${path}`);
  const draft = normalizeVNextDraft(rawDraft);
  if (draft.path === path) return draft;
  const stage = draftStages(path).includes(draft.progress.stage) ? draft.progress.stage : 'selections';
  return { ...draft, path, progress: { ...draft.progress, stage } };
}

export function goToStage(rawDraft, stage) {
  const draft = normalizeVNextDraft(rawDraft);
  if (!draftStages(draft.path).includes(stage)) fail(VNEXT_ERRORS.INVALID_STAGE, `${stage} is not a stage of this path`);
  return normalizeVNextDraft({ ...draft, progress: { ...draft.progress, stage, visited: [...draft.progress.visited, stage] } });
}

// Continue. Every question is optional, so nothing stops it but having no path.
// Leaving Your Life with nothing chosen is an answer. At the board it stays: only
// confirmation finishes a Discovery.
export function continueStage(rawDraft) {
  let draft = normalizeVNextDraft(rawDraft);
  if (!draft.path) fail(VNEXT_ERRORS.INVALID_PATH, 'Choose Quick or Full Discovery first.');
  const stages = draftStages(draft.path);
  if (draft.progress.stage === 'lifestyle' && draft.lifestyle === undefined && draft.basis.lifestyle === null) draft = { ...draft, lifestyle: [] };
  const next = stages[stages.indexOf(draft.progress.stage) + 1];
  if (!next) return draft;
  // Back to where an unfinished V9 Discovery was, unless Your Life comes first.
  const { resume } = draft.progress;
  if (next !== 'selections' || !resume) return goToStage(draft, next);
  return goToStage({ ...draft, progress: { ...draft.progress, visited: [...draft.progress.visited, 'selections'], resume: null } }, resume);
}
export function previousStage(rawDraft) {
  const draft = normalizeVNextDraft(rawDraft);
  const stages = draftStages(draft.path);
  return stages[stages.indexOf(draft.progress.stage) - 1] || null;
}
// ?stage=... from the address bar: a stage the person has reached, or where they are.
export function stageFromUrl(rawDraft, param) {
  const draft = normalizeVNextDraft(rawDraft);
  const stage = Array.isArray(param) ? param[0] : param;
  return draftStages(draft.path).includes(stage) && draft.progress.visited.includes(stage) ? stage : draft.progress.stage;
}

// Progress for the person's own path: three stages for Quick, five for Full.
// `current` 'personality' is the reveal, after confirmation.
export function progressView(rawDraft, current = null) {
  const draft = normalizeVNextDraft(rawDraft);
  const at = current || draft.progress.stage;
  if (!draft.path) return null;
  const { stages } = VNEXT_PATHS[draft.path];
  const index = stages.findIndex((stage) => stage.id === at);
  return { number: index + 1, total: stages.length, stages: stages.map((stage, i) => ({ ...stage, state: i === index ? 'current' : i < index || draft.progress.visited.includes(stage.id) ? 'done' : 'upcoming' })) };
}
export const destinationAfterConfirmation = (path) => (path === 'full' ? 'personality' : 'homes');

// Explore First: an invited co-buyer with no priorities of their own, on a
// confirmed Home to Buy search. The database enforces the same rule.
export const exploreFirstAllowed = ({ role, confirmed, organizerHomeToBuy }) => role === 'co_buyer' && !confirmed && organizerHomeToBuy === true;

/* -------------------------------- confirmation ------------------------------- */

const conflictEntry = (type, key, label, before, current, discovery) => ({ id: `${type}:${key}`, type, key, label, before, current, discovery });

// Whether this draft holds anything that confirming would try to change.
export function hasVNextChanges(rawDraft) {
  const draft = normalizeVNextDraft(rawDraft);
  return Boolean(Object.keys(draft.essentials).length || Object.keys(draft.choices).length || draft.garageType !== undefined || draft.lifestyle !== undefined || draft.places !== undefined);
}

// What confirming would save on top of what is stored NOW. Deterministic, and
// planning again on its own result changes nothing.
//   priorities   the confirmed document
//   places       the merged private list, or null when unchanged
//   lifestyle    the private answers, or undefined when unchanged
//   conflicts    competing edits; while any remain, nothing may be saved
export function planVNextConfirmation(rawDraft, confirmedRaw, saved = {}) {
  assertHomeToBuy(confirmedRaw);
  const draft = normalizeVNextDraft(rawDraft);
  let priorities = normalizePriorities(confirmedRaw || {});
  if (!priorities.searchType) priorities = { ...priorities, searchType: 'purchase', onboardingSearchType: priorities.onboardingSearchType || 'home_buy' };
  const now = basisFrom(confirmedRaw, saved);
  const { basis } = draft;
  const changes = [];
  const conflicts = [];

  // Removals first, so None never meets the garage it replaces.
  const entries = Object.entries(draft.choices).sort(([, a], [, b]) => Number(a.selected) - Number(b.selected) || a.seq - b.seq);
  entries.forEach(([key, entry]) => {
    const [before, current] = [basis.levels[key] || null, now.levels[key] || null];
    if (!entry.selected && !before) return; // a new pick taken back
    const target = entry.selected ? entry.level || current || before || NEW_CHOICE_LEVEL : null;
    if (target === current) return;
    const { categoryKey, label } = splitKey(key);
    if (before !== current) conflicts.push(conflictEntry('feature', key, labelOf(key), before, current, target));
    priorities = target
      ? addCriterion(priorities, { categoryKey, label, kind: 'check', ...(entry.custom ? { source: 'custom' } : {}) }, target)
      : moveCriterion(priorities, categoryKey, label, 'dontcare');
    changes.push({ type: 'feature', key, label: labelOf(key), from: current, to: target });
  });
  if (draft.garageType !== undefined && levelNow(draft, GARAGE)) {
    const competes = now.levels[GARAGE] && now.garageType !== basis.garageType;
    if (now.garageType !== draft.garageType) {
      if (competes) conflicts.push(conflictEntry('garage', GARAGE, 'Garage type', basis.garageType, now.garageType, draft.garageType));
      changes.push({ type: 'garage', key: GARAGE, label: GARAGE_LABELS[draft.garageType], from: now.garageType, to: draft.garageType });
    }
    priorities = { ...priorities, exterior: { ...priorities.exterior, garagePreference: draft.garageType } };
  }

  Object.entries(draft.essentials).forEach(([field, entry]) => {
    const [before, current] = [basis.essentials[field], now.essentials[field]];
    const value = entry.value ?? current.value;
    const tier = value === '' ? current.tier : entry.level || (current.value === '' ? NEW_CHOICE_LEVEL : current.tier);
    const target = { value, tier };
    if (same(target, current)) return;
    if ((entry.value !== undefined && before.value !== current.value && value !== current.value) || (entry.level && before.tier !== current.tier && tier !== current.tier)) {
      conflicts.push(conflictEntry('essential', field, VNEXT_ESSENTIALS[field].label, before, current, target));
    }
    priorities = { ...priorities, [field]: { ...(priorities[field] || {}), ...target } };
    changes.push({ type: 'essential', key: field, label: VNEXT_ESSENTIALS[field].label, from: current, to: target });
  });

  // An edit elsewhere can contradict a choice made here without touching the
  // same preference: a garage added in My Search, None chosen in Discovery.
  // Only a contradiction this draft would create is raised.
  const result = basisFrom(priorities);
  const has = (state, key) => (VNEXT_ESSENTIALS[key] ? state.essentials[key].value !== '' : Boolean(state.levels[key]));
  [...VNEXT_ABSENCES.map((entry) => [entry.key, entry.excludes]), ...VNEXT_OPPOSITES.map(([a, b]) => [a, [b]])].forEach(([key, others]) => others.forEach((other) => {
    if (!has(result, key) || !has(result, other) || (has(now, key) && has(now, other))) return;
    const [mine, theirs] = has(now, key) ? [other, key] : [key, other];
    if (conflicts.some((entry) => entry.key === mine)) return;
    conflicts.push({ ...conflictEntry('contradiction', mine, VNEXT_ESSENTIALS[mine] ? VNEXT_ESSENTIALS[mine].label : labelOf(mine), null, null, null), with: { key: theirs, label: VNEXT_ESSENTIALS[theirs] ? VNEXT_ESSENTIALS[theirs].label : labelOf(theirs) } });
  }));

  // Kept from an unfinished V9 Discovery; VNext does not ask for these.
  const { neighborhoodSettings, nearbyAmenities, searchAreas } = draft.carried;
  if (searchAreas) priorities = { ...priorities, searchAreas };
  if (neighborhoodSettings || nearbyAmenities) {
    priorities = { ...priorities, discoveryContext: { ...(priorities.discoveryContext || {}), ...(neighborhoodSettings ? { neighborhoodSettings } : {}), ...(nearbyAmenities ? { nearbyAmenities } : {}) } };
  }

  let lifestyle;
  if (draft.lifestyle !== undefined && !same(draft.lifestyle, now.lifestyle)) {
    lifestyle = draft.lifestyle;
    if (!same(basis.lifestyle, now.lifestyle)) conflicts.push(conflictEntry('lifestyle', 'lifestyle', 'Your Life', basis.lifestyle, now.lifestyle, lifestyle));
  }
  let places = null;
  if (draft.places !== undefined) {
    const merge = mergeImportantDestinations(basis.places, draft.places, now.places);
    if (merge.conflicts.length || merge.overLimit) conflicts.push(conflictEntry('places', 'places', 'Places Important to Me', basis.places, now.places, draft.places));
    if (!same(placeList(merge.merged), now.places)) places = placeList(merge.merged);
  }
  if (lifestyle !== undefined) changes.push({ type: 'private', key: 'lifestyle' });
  if (places) changes.push({ type: 'private', key: 'places' });
  return { priorities: prioritiesForExplicitSave(priorities), places, lifestyle, changes, conflicts };
}

// The person settles one conflict: 'keep_current' drops this draft's change;
// 'use_discovery' keeps it, against what is stored now, so a further edit
// elsewhere would be a new conflict. They review again either way.
export function resolveVNextConflict(rawDraft, conflictId, choice, confirmedRaw, saved = {}) {
  if (!['keep_current', 'use_discovery'].includes(choice)) fail(VNEXT_ERRORS.INVALID_VALUE, 'choice is keep_current or use_discovery');
  const draft = normalizeVNextDraft(rawDraft);
  const conflict = planVNextConfirmation(draft, confirmedRaw, saved).conflicts.find((entry) => entry.id === conflictId);
  if (!conflict) fail(VNEXT_ERRORS.NO_SUCH_CONFLICT, `No conflict ${conflictId}`);
  const now = basisFrom(confirmedRaw, saved);
  const { type, key } = conflict;
  const next = structuredClone(draft);
  const keep = choice === 'keep_current';
  if (type === 'contradiction' && !keep) {
    const other = conflict.with.key;
    if (VNEXT_ESSENTIALS[other]) { next.basis.essentials[other] = now.essentials[other]; return clearEssential(next, other); }
    next.basis.levels[other] = now.levels[other];
    return unchoose({ ...next, choices: Object.fromEntries(Object.entries(next.choices).filter(([k]) => k !== other)) }, other);
  }
  const alignLevel = () => { if (now.levels[key]) next.basis.levels[key] = now.levels[key]; else delete next.basis.levels[key]; };
  if (VNEXT_ESSENTIALS[key]) { next.basis.essentials[key] = now.essentials[key]; if (keep) delete next.essentials[key]; }
  else if (type === 'garage') { next.basis.garageType = now.garageType; if (keep) delete next.garageType; }
  else if (type === 'lifestyle' || type === 'places') { next.basis[type] = now[type]; if (keep) delete next[type]; }
  else {
    alignLevel();
    if (keep) { delete next.choices[key]; if (key === GARAGE) { next.basis.garageType = now.garageType; delete next.garageType; } }
  }
  return normalizeVNextDraft(next);
}
