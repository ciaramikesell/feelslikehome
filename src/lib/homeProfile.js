// Home Discovery V9 — the permanent Home Profile (work package C).
// docs/home-discovery-v9/work-package-c.md
//
// Pure: no Supabase, no React. The page (src/app/profile/page.js) and its
// client (src/components/profile/HomeProfile.jsx) are reached only while
// FLH_HOME_DISCOVERY_V9 is on.
//
// The Home Profile shows ONE participant's CONFIRMED preferences for ONE
// search (search_member_priorities, plus their own private destinations). It
// never shows a Discovery draft, and an unfinished Discovery is left exactly
// as it is.
//
// Editing reuses Discovery's own model instead of a second one: an edit starts
// a private, in-memory draft from the confirmed document
// (createHomeDiscoveryDraft), changes it with the same pure operations
// Discovery uses, and is turned back into a document by
// planHomeDiscoveryConfirmation — so levels, lot size units,
// garage capacity and garage type, blank fields, dedupe and custom wording
// all behave exactly as they do in Discovery, and an edit made elsewhere in
// the meantime is merged when it does not compete and reported as a conflict
// when it does. Nothing is stored until the buyer saves; Cancel discards the
// in-memory draft.

import { criterionDisplayLabel } from './constants.js';
import { BASICS_FEATURE_IDS, homeDiscoveryPreset } from './homeDiscoveryCatalog.js';
import {
  FRESH_PICKS, MAX_IMPORTANT_DESTINATIONS, addCustomFeature, createHomeDiscoveryDraft, deselectPreset, discoveryLocationView,
  homeCollectionView, isProfileEditDraft, markProfileEditDraft, moveCollectionItem, neighborhoodView, normalizeHomeDiscoveryDraft,
  discoveryGalleryView, planHomeDiscoveryConfirmation, presetSelected, searchEssentialsView, selectPreset, setImportantDestinations,
} from './homeDiscoveryDraft.js';
import { essentialReview, neighborhoodSettingLabels } from './homeDiscoveryFlow.js';

export const PROFILE_PATH = '/profile';
// The Home Profile right after Discovery is confirmed: the reveal.
export const PROFILE_REVEAL_PARAM = 'reveal';
export const PROFILE_REVEAL_HREF = `${PROFILE_PATH}?${PROFILE_REVEAL_PARAM}=1`;
export const SAVE_A_HOME_HREF = '/homes?add=1';

/* ------------------------------ personalization ------------------------------ */

// The profile's name and one-line description come from a fixed, published
// table: each catalog feature belongs to exactly one theme, and a feature's
// level weighs it (Must Have 3, Important 2, Nice to Have 1). Nothing else is
// read — not the budget, not the number of bedrooms, not the location, not who
// the buyer is — and nothing is inferred: a buyer's own (custom) features are
// kept as written and never interpreted, so they belong to no theme. The same
// preferences always give the same name. The name is a description only: it
// is never stored, and nothing about Match depends on it.
export const PROFILE_THEMES = Object.freeze([
  Object.freeze({ key: 'retreat', name: 'The everyday retreat', phrase: 'unwind' }),
  Object.freeze({ key: 'gather', name: 'The gathering place', phrase: 'gather' }),
  Object.freeze({ key: 'work', name: 'The home that works', phrase: 'work' }),
  Object.freeze({ key: 'outdoors', name: 'The open-air home', phrase: 'enjoy the outdoors' }),
  Object.freeze({ key: 'character', name: 'The character home', phrase: 'savor the details' }),
  Object.freeze({ key: 'ease', name: 'The easy-living home', phrase: 'live easily' }),
  Object.freeze({ key: 'space', name: 'The flexible home', phrase: 'spread out' }),
]);

// Ranked like the rest, but never read for the name: Location & Neighborhood
// features (it says nothing about where a home is), and not wanting a garage or
// a basement (it says nothing about what a home has).
export const PROFILE_UNTHEMED = Object.freeze([
  'location:Cul-de-Sac', 'location:Walkable Neighborhood', 'location:Low-Traffic Street', 'location:No HOA',
  'location:Public Transportation Access', 'location:Parks nearby', 'location:Privacy',
  'exterior:No Garage', 'features:No Basement',
]);

// Catalog identity → theme. Every other preset identity is listed exactly once
// (test/home-profile.test.js checks it).
export const PROFILE_THEME_OF = Object.freeze({
  'features:Countertop Seating': 'gather',
  'features:Kitchen Island': 'gather',
  'features:Eat-in Kitchen': 'gather',
  'features:Formal Dining Room': 'gather',
  'features:Guest Bedroom': 'gather',
  'features:Walk-in Pantry': 'ease',
  'features:Mudroom': 'ease',
  'exterior:Garage': 'ease',
  'features:Single-Floor Living': 'ease',
  'features:First-Floor Bedroom': 'ease',
  'features:ADA Accessibility': 'ease',
  'features:Home office': 'work',
  'exterior:Workshop Space': 'work',
  'features:Primary ensuite': 'retreat',
  'features:Walk-in Closets': 'retreat',
  'features:Fireplace': 'retreat',
  'exterior:Pool': 'retreat',
  'location:Waterfront': 'retreat',
  'features:Windows Overlooking the Yard': 'outdoors',
  'exterior:Open Lawn': 'outdoors',
  'exterior:Fenced yard': 'outdoors',
  'exterior:Privacy Fencing': 'outdoors',
  'exterior:Unfenced Yard': 'outdoors',
  'exterior:Garden Space': 'outdoors',
  'exterior:Patio / deck': 'outdoors',
  'features:Original Architectural Details': 'character',
  'features:High Ceilings': 'character',
  'features:Large Windows': 'character',
  'features:Hardwood Flooring': 'character',
  'features:Exposed Brick or Beams': 'character',
  'features:Laundry Room': 'ease',
  'exterior:Front porch': 'outdoors',
  'features:Architectural Character': 'character',
  'features:Playroom': 'space',
  'features:Full Basement': 'space',
  'features:Finished basement': 'space',
  'features:Walkout basement': 'space',
});

export const PROFILE_LEVEL_WEIGHT = Object.freeze({ must: 3, important: 2, nice: 1 });
// Fewer themed features than this and the profile uses the neutral wording.
export const PROFILE_MIN_THEMED_FEATURES = 3;
export const PROFILE_FALLBACK = Object.freeze({
  name: 'A home that’s taking shape',
  description: 'Everything you’ve told us about the home you’re looking for, in one place. Add features you love whenever you’re ready.',
});

const joinPhrases = (phrases) => (phrases.length < 2 ? phrases.join('') : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`);

// { name, description, fallback, themes: [{ key, name, score, features }] }.
// `themes` is the transparent basis the page shows under "Why this name?".
export function homeProfilePersonalization(confirmedRaw) {
  const view = homeCollectionView(createHomeDiscoveryDraft(confirmedRaw));
  const scores = new Map(PROFILE_THEMES.map((theme) => [theme.key, { score: 0, features: [] }]));
  let themed = 0;
  view.forEach((bucket) => {
    const weight = PROFILE_LEVEL_WEIGHT[bucket.key];
    if (!weight) return;
    bucket.items.forEach((item) => {
      const theme = item.source === 'custom' ? null : PROFILE_THEME_OF[item.key];
      if (!theme) return;
      themed += 1;
      const entry = scores.get(theme);
      entry.score += weight;
      entry.features.push(item.displayLabel);
    });
  });
  // Highest score first; a tie keeps the table's order.
  const ranked = PROFILE_THEMES.map((theme, order) => ({ ...theme, order, ...scores.get(theme.key) }))
    .filter((theme) => theme.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ key, name, phrase, score, features }) => ({ key, name, phrase, score, features }));
  if (themed < PROFILE_MIN_THEMED_FEATURES) return { ...PROFILE_FALLBACK, fallback: true, themes: ranked };
  const top = ranked.slice(0, 3);
  return {
    name: top[0].name,
    description: `A home with room to ${joinPhrases(top.map((theme) => theme.phrase))}.`,
    fallback: false,
    themes: top,
  };
}

/* ---------------------------------- view ---------------------------------- */

const LEVEL = Object.freeze({ must: 'Must Have', important: 'Important', nice: 'Nice to Have' });

// Everything the profile shows, from the confirmed document and the buyer's
// own private context. Fresh Picks never appear: they exist only in a draft.
export function homeProfileView(confirmedRaw, privateContext = null) {
  const draft = createHomeDiscoveryDraft(confirmedRaw);
  const essentials = searchEssentialsView(draft, confirmedRaw).map(essentialReview);
  const location = discoveryLocationView(draft, confirmedRaw, privateContext);
  const kept = neighborhoodView(draft, confirmedRaw).settings.filter((setting) => setting.selected)
    .map((setting) => `${criterionDisplayLabel('location', setting.label)} (${LEVEL[setting.tier] || 'Important'})`);
  const collection = homeCollectionView(draft).filter((bucket) => bucket.key !== FRESH_PICKS);
  const featureCount = collection.reduce((sum, bucket) => sum + bucket.items.length, 0);
  const essentialsSet = essentials.filter((entry) => entry.level).length;
  const hasLocation = Boolean(location.settings.length || location.amenities.length || location.destinations.length || kept.length);
  return {
    personalization: homeProfilePersonalization(confirmedRaw),
    essentials,
    location: { ...location, settingLabels: neighborhoodSettingLabels(location.settings), kept },
    collection,
    featureCount,
    essentialsSet,
    hasLocation,
    isEmpty: !featureCount && !essentialsSet && !hasLocation,
  };
}

/* --------------------------------- editing --------------------------------- */

export const PROFILE_SECTIONS = Object.freeze(['essentials', 'location', 'collection']);

// A new in-memory edit draft from the confirmed document.
export const startProfileEdit = (confirmedRaw) => createHomeDiscoveryDraft(confirmedRaw);

// The profile has three levels, not four: a feature added here goes straight
// to Important — the level an unsorted Fresh Pick gets at confirmation — and
// can be moved from there. A feature that was already confirmed and is
// restored keeps its level.
export function settleFreshPicks(rawDraft) {
  let draft = normalizeHomeDiscoveryDraft(rawDraft);
  Object.values(draft.collection).filter((item) => item.bucket === FRESH_PICKS)
    .forEach((item) => { draft = moveCollectionItem(draft, item.key, 'important'); });
  return draft;
}

export const addProfilePreset = (rawDraft, presetId) => settleFreshPicks(selectPreset(rawDraft, presetId));
export const removeProfilePreset = (rawDraft, presetId) => deselectPreset(rawDraft, presetId);
export const addProfileCustomFeature = (rawDraft, text) => settleFreshPicks(addCustomFeature(rawDraft, text));

// For "Add features": garage type, basement and yard, then the approved 24
// features by gallery group, each with whether it is in the collection. A
// feature the gallery no longer offers stays in the buyer's collection, and
// "Add your own" still finds it.
export function profileCatalogView(rawDraft) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  const basics = {
    key: 'basics',
    title: 'Garage, basement and yard',
    presets: BASICS_FEATURE_IDS.map(homeDiscoveryPreset).map((preset) => ({ id: preset.id, label: preset.label, selected: presetSelected(draft, preset) })),
  };
  return [basics, ...discoveryGalleryView(draft).groups.map((group) => ({
    key: group.key,
    title: group.title,
    presets: group.cards.map(({ id, label, selected }) => ({ id, label, selected })),
  }))];
}

const cleanDestination = (entry) => ({ label: String(entry?.label || ''), address: String(entry?.address || ''), maxDriveMinutes: entry?.maxDriveMinutes ?? null });
const destinationList = (list) => (Array.isArray(list) ? list : []).map(cleanDestination).filter((entry) => entry.label && entry.address);
const destinationKey = (entry) => JSON.stringify([entry.label, entry.address, entry.maxDriveMinutes ?? null]);
const fold = (text) => String(text || '').trim().toLowerCase();
const sameList = (a, b) => JSON.stringify(destinationList(a).map(destinationKey)) === JSON.stringify(destinationList(b).map(destinationKey));

/* --------------------------- private destinations --------------------------- */

// What one side (this edit, or what is stored now) did to each destination of
// the list it started from: kept it exactly, edited it, or removed it, plus
// what it added. Destinations carry no ids, so an edit is recognised as a
// removed destination and an added one with the same name or the same
// address (an edit that changes both reads as a removal and an addition).
function destinationFates(base, side) {
  const pool = side.map((entry) => ({ entry, used: false }));
  const fates = base.map((entry) => {
    const exact = pool.find((item) => !item.used && destinationKey(item.entry) === destinationKey(entry));
    if (!exact) return null;
    exact.used = true;
    return { kind: 'keep', value: entry };
  });
  base.forEach((entry, index) => {
    if (fates[index]) return;
    const edited = pool.find((item) => !item.used && (fold(item.entry.label) === fold(entry.label) || fold(item.entry.address) === fold(entry.address)));
    if (edited) { edited.used = true; fates[index] = { kind: 'edit', value: edited.entry }; } else fates[index] = { kind: 'delete', value: null };
  });
  return { fates, added: pool.filter((item) => !item.used).map((item) => item.entry) };
}

// A three-way merge of the participant's private destinations: `base` is what
// this edit started from, `mine` what the buyer has now, `latest` what is
// stored now (another tab or device may have saved since). Independent
// changes are merged; two changes to the same destination are a conflict for
// the buyer, never decided silently. Pure; the result is plain data.
//   slots      [{ value, conflictId?, mine? }]: the merged list in order, with
//              each conflict defaulting to what is stored now
//   conflicts  [{ id, type: 'destination', label, current, discovery }]
//   merged     the list while every conflict keeps what is stored now
//   overLimit  the merge holds more destinations than may be saved
export function mergeImportantDestinations(baseRaw, mineRaw, latestRaw) {
  const [base, mine, latest] = [baseRaw, mineRaw, latestRaw].map(destinationList);
  const ours = destinationFates(base, mine);
  const theirs = destinationFates(base, latest);
  const slots = [];
  const conflicts = [];
  const conflict = (label, current, discovery) => {
    const id = `destination:${conflicts.length + 1}`;
    conflicts.push({ id, type: 'destination', key: 'importantDestinations', label, current, discovery });
    return id;
  };
  base.forEach((entry, index) => {
    const mineFate = ours.fates[index];
    const theirFate = theirs.fates[index];
    if (mineFate.kind === 'keep') { slots.push({ value: theirFate.value }); return; }
    if (theirFate.kind === 'keep') { slots.push({ value: mineFate.value }); return; }
    const same = (!mineFate.value && !theirFate.value)
      || (mineFate.value && theirFate.value && destinationKey(mineFate.value) === destinationKey(theirFate.value));
    if (same) { slots.push({ value: theirFate.value }); return; }
    slots.push({ value: theirFate.value, mine: mineFate.value, conflictId: conflict(entry.label, theirFate.value, mineFate.value) });
  });
  theirs.added.forEach((entry) => slots.push({ value: entry }));
  ours.added.forEach((entry) => {
    if (slots.some((slot) => slot.value && destinationKey(slot.value) === destinationKey(entry))) return; // added on both
    const rival = slots.find((slot) => !slot.conflictId && slot.value && theirs.added.includes(slot.value) && fold(slot.value.label) === fold(entry.label));
    if (rival) {
      rival.mine = entry;
      rival.conflictId = conflict(entry.label, rival.value, entry);
      return;
    }
    slots.push({ value: entry });
  });
  const merged = applyDestinationChoices(slots, {});
  const count = slots.filter((slot) => slot.value || slot.mine).length;
  return { slots, conflicts, merged, overLimit: merged.length > MAX_IMPORTANT_DESTINATIONS || count > MAX_IMPORTANT_DESTINATIONS };
}

// The merged list once the buyer has answered: choices[conflictId] is
// 'keep_current' (what is stored now) or 'use_discovery' (this edit).
export function applyDestinationChoices(slots, choices = {}) {
  const seen = new Set();
  return (slots || [])
    .map((slot) => (slot.conflictId && choices[slot.conflictId] === 'use_discovery' ? slot.mine : slot.value))
    .filter((entry) => entry && !seen.has(destinationKey(entry)) && seen.add(destinationKey(entry)));
}

// The document and private context an edit would save on top of `latestRaw`
// (the confirmed document as it is now), and any competing edits.
//   latestPrivate     the participant's private context as it is now
//   basePrivate       the private context this edit started from (defaults
//                     to latestPrivate: nothing changed meanwhile)
// Returns
//   priorities        the document to save
//   draft             the edit with its destinations merged (what to confirm)
//   privateContext    { importantDestinations } only when the merged
//                     destinations differ from latestPrivate; otherwise null
//   changed           whether anything would be saved at all
//   conflicts         planHomeDiscoveryConfirmation conflicts, then any
//                     destination conflicts
//   destinationMerge  mergeImportantDestinations' result, when destinations
//                     were edited
//   overLimit         the merged destinations exceed the limit
export function planProfileEdit(editDraft, latestRaw, latestPrivate = null, basePrivate = latestPrivate) {
  const edit = normalizeHomeDiscoveryDraft(editDraft);
  const mine = edit.location.importantDestinations;
  let draft = edit;
  let destinationMerge = null;
  if (mine !== undefined) {
    destinationMerge = mergeImportantDestinations(basePrivate?.importantDestinations, mine, latestPrivate?.importantDestinations);
    draft = setImportantDestinations(edit, destinationMerge.merged);
  }
  const plan = planHomeDiscoveryConfirmation(draft, latestRaw);
  const unchanged = planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(latestRaw), latestRaw).priorities;
  const privateChanged = Boolean(destinationMerge) && !sameList(destinationMerge.merged, latestPrivate?.importantDestinations);
  const prioritiesChanged = JSON.stringify(plan.priorities) !== JSON.stringify(unchanged);
  return {
    priorities: plan.priorities,
    draft,
    privateContext: privateChanged ? { importantDestinations: destinationMerge.merged } : null,
    prioritiesChanged,
    changed: Boolean(prioritiesChanged || privateChanged),
    conflicts: [...plan.conflicts, ...(destinationMerge?.conflicts || [])],
    destinationMerge,
    overLimit: Boolean(destinationMerge?.overLimit),
  };
}

// Whether an edit draft differs from what the buyer started from.
export const profileEditHasChanges = (editDraft, confirmedRaw, privateContext = null) => (
  planProfileEdit(editDraft, confirmedRaw, privateContext).changed
);

/* ---------------------------------- saving ---------------------------------- */

// The error codes of src/lib/supabase/homeDiscoveryDrafts.js, repeated (as in
// homeDiscoveryConfirmation.js) so this module stays free of the Supabase
// client; test/home-profile.test.js checks they match.
export const DRAFT_CONFLICT = 'home_discovery_draft_conflict';
export const CONFLICTS_UNRESOLVED = 'home_discovery_conflicts_unresolved';

export const PROFILE_SAVE_OUTCOMES = Object.freeze({
  SAVED: 'saved', // stored (recovered: true when found after a lost response)
  CONFLICTS: 'conflicts', // a competing edit was made elsewhere; nothing saved
  DISCOVERY_IN_PROGRESS: 'discovery_in_progress', // destinations wait for an unfinished Discovery; nothing saved
  DESTINATION_LIMIT: 'destination_limit', // merged with another device, too many destinations; nothing saved
  FAILED: 'failed', // known not saved
  UNKNOWN: 'unknown', // no answer, and whether it was saved could not be checked
});

const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);

const sameDraft = (a, b) => JSON.stringify(normalizeHomeDiscoveryDraft(a)) === JSON.stringify(normalizeHomeDiscoveryDraft(b));

// The participant's Discovery draft row, as the profile sees it:
//   'discovery'  a Home Discovery the buyer started and has not confirmed
//   'profile'    an unconfirmed draft a Home Profile edit wrote (this one or
//                another tab's): plumbing, never shown as a Discovery
//   'none'       no draft, or a confirmed one
export function discoveryDraftKind(discovery) {
  if (discovery?.status !== 'in_progress') return 'none';
  return isProfileEditDraft(discovery.draft) ? 'profile' : 'discovery';
}
export const hasUnfinishedDiscovery = (discovery) => discoveryDraftKind(discovery) === 'discovery';

// Saves one profile edit. `attempt` is a plain object the caller keeps for the
// life of the edit (retries reuse it); `basePrivate` is the private context
// the edit started from.
//
// An edit that leaves the private destinations unchanged is a compare-and-swap
// on the participant's own confirmed document: if anything saved it first, the
// edit is planned again on top of the newer document (merged when it does not
// compete, a conflict for the buyer when it does). Planning is idempotent, so
// a retry after a lost response finds its own change already there and
// reports it as saved without writing again.
//
// An edit that changes destinations goes through the existing atomic Discovery
// confirmation (the only write path for private context): the edit, its
// destinations merged three ways with what is stored now, is saved as the
// participant's draft, marked as this profile edit's, and confirmed in one
// transaction. The draft row's revision makes this a compare-and-swap too:
// whatever another tab confirms in between moves the revision, so this edit is
// planned again on top of it rather than overwriting it. A genuine unfinished
// Discovery is the buyer's and is never replaced (DISCOVERY_IN_PROGRESS).
export async function runProfileSave({ services, editDraft, attempt, basePrivate, makeId = newId, attempts = 4 }) {
  for (let round = 1; round <= attempts; round += 1) {
    let latest;
    try {
      latest = await services.load();
    } catch {
      return { outcome: attempt.pending ? PROFILE_SAVE_OUTCOMES.UNKNOWN : PROFILE_SAVE_OUTCOMES.FAILED };
    }
    // A destination edit sent earlier may have been confirmed although its
    // answer was lost.
    if (attempt.id && latest.discovery?.status === 'confirmed') {
      let status = null;
      try { status = await services.confirmationStatus(attempt.id); } catch { status = null; }
      if (status === 'confirmed') { attempt.pending = false; return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: true, latest }; }
    }
    const plan = planProfileEdit(editDraft, latest.confirmed, latest.privateContext, basePrivate === undefined ? latest.privateContext : basePrivate);
    if (plan.conflicts.length) {
      attempt.pending = false;
      return { outcome: PROFILE_SAVE_OUTCOMES.CONFLICTS, conflicts: plan.conflicts, destinationMerge: plan.destinationMerge, latest };
    }
    if (plan.overLimit) { attempt.pending = false; return { outcome: PROFILE_SAVE_OUTCOMES.DESTINATION_LIMIT, latest }; }
    if (!plan.changed) {
      const recovered = Boolean(attempt.pending);
      attempt.pending = false;
      return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered, latest };
    }

    if (!plan.privateContext) {
      attempt.pending = true;
      let result;
      try {
        result = await services.writePriorities({ priorities: plan.priorities, expectedUpdatedAt: latest.updatedAt });
      } catch {
        continue; // unknown: the next round reads what is stored now
      }
      if (result.saved) {
        attempt.pending = false;
        return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: false, latest: { ...latest, confirmed: plan.priorities, updatedAt: result.updatedAt ?? latest.updatedAt } };
      }
      continue; // saved elsewhere first: plan again on top of it
    }

    // Destinations: the existing atomic confirmation.
    const discovery = latest.discovery;
    const kind = discoveryDraftKind(discovery);
    if (kind === 'discovery') return { outcome: PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS, latest };
    if (!attempt.editId) attempt.editId = makeId();
    const toConfirm = markProfileEditDraft(plan.draft, attempt.editId);
    // This edit's own draft, already saved (perhaps by a request whose answer
    // was lost) and still exactly what it would save now.
    const own = kind === 'profile' && discovery.draft.profileEdit.id === attempt.editId && sameDraft(discovery.draft, toConfirm);
    if (own) {
      if (attempt.revision !== discovery.revision || !attempt.id) { attempt.revision = discovery.revision; attempt.id = makeId(); }
    } else {
      // Nothing, a confirmed draft, or an unconfirmed profile draft (this
      // edit's earlier plan, or another tab's that was never confirmed):
      // replaced only at the revision just read.
      try {
        const saved = await services.saveDraft(toConfirm, discovery?.revision || 0);
        attempt.revision = saved.revision;
        attempt.id = makeId();
      } catch {
        // A competing write (plan again), or no answer (the next round reads
        // whether this draft was saved). Either way nothing is confirmed.
        continue;
      }
    }
    attempt.pending = true;
    try {
      await services.confirm({ reviewedRevision: attempt.revision, confirmationId: attempt.id });
      attempt.pending = false;
      return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: false, latest };
    } catch (error) {
      if (error?.code === CONFLICTS_UNRESOLVED) { attempt.pending = false; continue; }
      if (error?.code === DRAFT_CONFLICT) { attempt.pending = false; continue; }
      let status = null;
      try { status = await services.confirmationStatus(attempt.id); } catch { status = null; }
      if (status === 'confirmed') { attempt.pending = false; return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: true, latest }; }
      if (status === 'in_progress') { attempt.pending = false; return { outcome: PROFILE_SAVE_OUTCOMES.FAILED, latest }; }
      // Another tab confirmed or removed the draft meanwhile: this one was not
      // confirmed; plan again on top of what is stored now.
      if (status === 'other' || status === 'none') { attempt.pending = false; continue; }
      return { outcome: PROFILE_SAVE_OUTCOMES.UNKNOWN, latest };
    }
  }
  return { outcome: attempt.pending ? PROFILE_SAVE_OUTCOMES.UNKNOWN : PROFILE_SAVE_OUTCOMES.FAILED };
}

// Cancel after a save was tried. Says what is true, never more:
//   'saved'      the last save turned out to have gone through
//   'discarded'  nothing of this edit was saved; any draft it wrote for its
//                destinations is removed (only that one, at its revision)
//   'unknown'    whether the last save went through could not be checked
// A genuine Discovery draft is never touched.
export async function settleProfileEditOnCancel({ services, editDraft, attempt, basePrivate }) {
  if (!attempt || (!attempt.pending && !attempt.editId)) return { status: 'discarded' };
  let latest;
  try { latest = await services.load(); } catch { return { status: attempt.pending ? 'unknown' : 'discarded' }; }
  if (attempt.pending) {
    if (attempt.id) {
      let status = null;
      try { status = await services.confirmationStatus(attempt.id); } catch { status = null; }
      if (status === 'confirmed') return { status: 'saved', latest };
      if (status === null) return { status: 'unknown', latest };
    } else {
      const plan = planProfileEdit(editDraft, latest.confirmed, latest.privateContext, basePrivate === undefined ? latest.privateContext : basePrivate);
      if (!plan.changed && !plan.conflicts.length) return { status: 'saved', latest };
    }
  }
  const discovery = latest.discovery;
  if (discoveryDraftKind(discovery) === 'profile' && discovery.draft.profileEdit.id === attempt.editId && services.discardDraft) {
    try {
      await services.discardDraft(discovery.revision);
      try { latest = await services.load(); } catch { /* keep what was read */ }
    } catch { /* left behind it is inert: never shown or resumed as a Discovery */ }
  }
  return { status: 'discarded', latest };
}

/* --------------------------------- the team --------------------------------- */

// The Search Team rows, from the existing get_search_people and
// list_search_realtor_invitations results only. Nothing is invented: a row
// with nobody in it says so and offers the existing action.
export function searchTeamView(people, invitations = []) {
  if (!people) return null;
  const others = people.filter((person) => person.role !== 'realtor' && !person.isYou);
  const realtors = people.filter((person) => person.role === 'realtor');
  const pendingRealtor = (invitations || []).some((item) => item.direction !== 'realtor_to_buyer' && item.status === 'pending');
  const requests = (invitations || []).filter((item) => item.direction === 'realtor_to_buyer' && item.status === 'pending').length;
  return {
    coBuyer: others.length
      ? { state: 'joined', names: others.map((person) => person.displayName || 'Your co-buyer'), role: others[0].role }
      : { state: 'none' },
    realtor: realtors.length
      ? { state: 'joined', names: realtors.map((person) => person.displayName || 'Your Realtor') }
      : { state: pendingRealtor ? 'pending' : requests ? 'request' : 'none', requests },
  };
}
