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
// planHomeDiscoveryConfirmation — so firm semantics, the flexible lot size,
// garage capacity and garage type, blank fields, dedupe and custom wording
// all behave exactly as they do in Discovery, and an edit made elsewhere in
// the meantime is merged when it does not compete and reported as a conflict
// when it does. Nothing is stored until the buyer saves; Cancel discards the
// in-memory draft.

import { criterionDisplayLabel } from './constants.js';
import {
  FRESH_PICKS, addCustomFeature, createHomeDiscoveryDraft, deselectPreset, discoveryLocationView, homeCollectionView,
  moveCollectionItem, neighborhoodView, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, searchEssentialsView,
  selectPreset,
} from './homeDiscoveryDraft.js';
import { HOME_DISCOVERY_PRESETS, HOME_DISCOVERY_SECTIONS, presetIdentityKey } from './homeDiscoveryCatalog.js';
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

// Catalog identity → theme. Every preset identity is listed exactly once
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
  'exterior:Garden Space': 'outdoors',
  'exterior:Patio / deck': 'outdoors',
  'features:Original Architectural Details': 'character',
  'features:High Ceilings': 'character',
  'features:Large Windows': 'character',
  'features:Hardwood Flooring': 'character',
  'features:Exposed Brick or Beams': 'character',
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
  const essentialsSet = essentials.filter((entry) => entry.firmness).length;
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

// The approved catalog, by section, for "Add features": each preset with
// whether it is in the collection. Gated presets are listed as unavailable,
// exactly as in Discovery.
export function profileCatalogView(rawDraft) {
  const draft = normalizeHomeDiscoveryDraft(rawDraft);
  return HOME_DISCOVERY_SECTIONS.map((section) => ({
    key: section.key,
    title: section.title,
    presets: HOME_DISCOVERY_PRESETS.filter((preset) => preset.section === section.key).map((preset) => {
      const item = draft.collection[presetIdentityKey(preset)];
      const selected = Boolean(item) && (!preset.qualifier || (item.garageTypes || []).includes(preset.qualifier.value));
      return { id: preset.id, label: preset.label, available: preset.availability.status === 'available', selected };
    }),
  }));
}

const normalizeDestinationList = (list) => JSON.stringify((list || []).map((entry) => ({
  label: entry.label, address: entry.address, maxDriveMinutes: entry.maxDriveMinutes ?? null,
})));

// The document and private context an edit would save on top of `latestRaw`
// (the confirmed document as it is now), and any competing edits.
//   priorities        the document to save
//   privateContext    { importantDestinations } only when the destinations
//                     differ from `latestPrivate`; otherwise null
//   changed           whether anything would be saved at all
//   conflicts         planHomeDiscoveryConfirmation conflicts
export function planProfileEdit(editDraft, latestRaw, latestPrivate = null) {
  const plan = planHomeDiscoveryConfirmation(editDraft, latestRaw);
  const unchanged = planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(latestRaw), latestRaw).priorities;
  const privateChanged = plan.privateContext
    && normalizeDestinationList(plan.privateContext.importantDestinations) !== normalizeDestinationList(latestPrivate?.importantDestinations);
  const prioritiesChanged = JSON.stringify(plan.priorities) !== JSON.stringify(unchanged);
  return {
    priorities: plan.priorities,
    privateContext: privateChanged ? plan.privateContext : null,
    prioritiesChanged,
    changed: Boolean(prioritiesChanged || privateChanged),
    conflicts: plan.conflicts,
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
  FAILED: 'failed', // known not saved
  UNKNOWN: 'unknown', // no answer, and whether it was saved could not be checked
});

const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);

const sameDraft = (a, b) => JSON.stringify(normalizeHomeDiscoveryDraft(a)) === JSON.stringify(normalizeHomeDiscoveryDraft(b));

// Saves one profile edit. `services` (src/components/profile/profileServices.js,
// or the preview's in-memory equivalent):
//   load()                     { confirmed, updatedAt, privateContext, discovery: { status, revision, draft } | null }
//   writePriorities(args)      compare-and-swap on the confirmed document's
//                              updated_at: { saved: true } or { saved: false }
//                              when it changed first (nothing written)
//   saveDraft(draft, expected) the existing save_home_discovery_draft
//   confirm(args)              the existing atomic confirm_home_discovery_draft
//   confirmationStatus(id)     read only, as in Discovery
// `attempt` is a mutable record that lives as long as the edit, so a retry
// after a lost response never writes twice.
//
// An edit that leaves the private destinations unchanged is a compare-and-swap
// on the participant's own confirmed document: if anything saved it first, the
// edit is planned again on top of the newer document (merged when it does not
// compete, a conflict for the buyer when it does). Planning is idempotent, so
// a retry after a lost response finds its own change already there and
// reports it as saved without writing again.
//
// An edit that changes destinations goes through the existing atomic Discovery
// confirmation instead (the only write path for private context): the edit is
// saved as the participant's draft and confirmed in one transaction. While the
// participant has an unfinished Discovery of their own, that draft is theirs
// and is never replaced, so this outcome is DISCOVERY_IN_PROGRESS.
export async function runProfileSave({ services, editDraft, attempt, makeId = newId, attempts = 3 }) {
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
      if (status === 'confirmed') return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: true, latest };
    }
    const plan = planProfileEdit(editDraft, latest.confirmed, latest.privateContext);
    if (plan.conflicts.length) return { outcome: PROFILE_SAVE_OUTCOMES.CONFLICTS, conflicts: plan.conflicts, latest };
    if (!plan.changed) return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: Boolean(attempt.pending), latest };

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
    const ours = discovery?.status === 'in_progress' && (discovery.revision === attempt.revision || sameDraft(discovery.draft, editDraft));
    if (discovery?.status === 'in_progress' && !ours) return { outcome: PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS, latest };
    try {
      if (!ours) {
        const saved = await services.saveDraft(editDraft, discovery?.revision || 0);
        attempt.revision = saved.revision;
        attempt.id = makeId();
      } else if (attempt.revision !== discovery.revision || !attempt.id) {
        attempt.revision = discovery.revision;
        attempt.id = makeId();
      }
    } catch (error) {
      if (error?.code === DRAFT_CONFLICT) continue;
      return { outcome: PROFILE_SAVE_OUTCOMES.FAILED, latest };
    }
    attempt.pending = true;
    try {
      await services.confirm({ reviewedRevision: attempt.revision, confirmationId: attempt.id });
      attempt.pending = false;
      return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: false, latest };
    } catch (error) {
      if (error?.code === CONFLICTS_UNRESOLVED) return { outcome: PROFILE_SAVE_OUTCOMES.CONFLICTS, conflicts: error.conflicts || [], latest };
      if (error?.code === DRAFT_CONFLICT) continue;
      let status = null;
      try { status = await services.confirmationStatus(attempt.id); } catch { status = null; }
      if (status === 'confirmed') return { outcome: PROFILE_SAVE_OUTCOMES.SAVED, recovered: true, latest };
      if (status === 'in_progress') { attempt.pending = false; return { outcome: PROFILE_SAVE_OUTCOMES.FAILED, latest }; }
      return { outcome: PROFILE_SAVE_OUTCOMES.UNKNOWN, latest };
    }
  }
  return { outcome: attempt.pending ? PROFILE_SAVE_OUTCOMES.UNKNOWN : PROFILE_SAVE_OUTCOMES.FAILED };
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
