// Home Discovery VNext foundations: the exact approved catalog, canonical
// identities, evidence, suggestions and stages, and proof that nothing live
// (V9, My Search, rental, investment) changed. docs/home-discovery-vnext/foundations.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import {
  VNEXT_ABSENCES, VNEXT_FEATURE_ALIASES, VNEXT_FEATURE_CATEGORIES, VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_LIFESTYLE_GROUPS, VNEXT_MORE_OPTIONS, VNEXT_OPPOSITES, VNEXT_PATHS, vnextFeature, vnextLifestyle, vnextOption, vnextSuggestions,
} from '../src/lib/homeDiscoveryVNextCatalog.js';
import { HOME_DISCOVERY_PRESETS, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
import { PRIORITY_CATEGORIES, normalizeFeatureKey } from '../src/lib/priorityCategories.js';
import { PURCHASE_LEGACY_ALIAS_KEYS, RETIRED_PURCHASE_BUILT_IN_KEYS, getItemlistCategories, normalizePriorities } from '../src/lib/constants.js';
import { homeFactConcept } from '../src/lib/homeFactCriteria.js';
import { criterionConcept } from '../src/lib/listingTextAnswers.js';
import { PROFILE_THEMES } from '../src/lib/homeProfile.js';
import { VISIT_HINTS } from '../src/lib/tourPreparation.js';
import { computeMatch } from '../src/lib/matching.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { homeDiscoveryV9Enabled, homeDiscoveryVNextEnabled } from '../src/lib/featureFlags.js';

const split = (key) => { const i = key.indexOf(':'); return { categoryKey: key.slice(0, i), label: key.slice(i + 1) }; };
const keysOf = (searchType) => new Set(getItemlistCategories(searchType).flatMap((def) => [...(def.coreItems || []), ...(def.suggestedItems || []), ...(def.specificItems || [])].map((item) => `${def.key}:${item.label}`)));
const grouped = (groups, entries, field) => Object.fromEntries(groups.map((group) => [group.title, entries.filter((entry) => entry[field] === group.id).map((entry) => entry.label)]));
const NEW_KEYS = VNEXT_FEATURES.filter((entry) => entry.identity === 'new').map((entry) => entry.key);

test('exactly the approved 36 features, six per category, in order', () => {
  assert.deepEqual(grouped(VNEXT_FEATURE_CATEGORIES, VNEXT_FEATURES, 'category'), {
    'Functionality & Floor Plan': ['Single-Floor Living', 'Accessibility Features', 'Dedicated Home Office', 'Flexible Bonus Room', 'Formal Entryway or Foyer', 'Dedicated Laundry Room'],
    'Bedrooms & Bathrooms': ['Private Primary Bath', 'Walk-in Closet', 'Separate Tub & Shower', 'Guest Bedroom with Private Bathroom', 'Main-floor Bedroom', 'Jack-and-Jill Bathroom'],
    'Kitchen & Dining': ['Kitchen Island or Peninsula', 'Walk-in Pantry', 'Dedicated Dining Room', 'Eat-in Kitchen', 'Kitchen Overlooking the Backyard', 'Ample Kitchen Cabinetry'],
    'Indoor-Outdoor Living': ['Sunroom', 'Fenced Yard', 'Garden Space', 'Patio or Deck', 'Covered Front Porch', 'Swimming Pool'],
    'Comfort & Character': ['Fireplace', 'High Ceilings', 'Large Windows', 'Central Air Conditioning', 'Energy-Efficient Home', 'Crown Molding & Detailed Trim'],
    'Neighborhood & Community': ['Walkable Neighborhood', 'Low-Traffic Street', 'Generous Distance Between Homes', 'No HOA', 'Cul-de-sac', 'Nearby Lakes or Rivers'],
  });
  assert.equal(VNEXT_FEATURES.length, 36);
  for (const field of ['id', 'key', 'label', 'description']) assert.equal(new Set(VNEXT_FEATURES.map((entry) => entry[field])).size, 36, field);
});

test('exactly the approved 20 lifestyle options, four per group, in order', () => {
  assert.deepEqual(grouped(VNEXT_LIFESTYLE_GROUPS, VNEXT_LIFESTYLE, 'group'), {
    'Everyday Living': ['Working from Home', 'Life with Pets', 'Spending time together at home', 'Enjoying time alone'],
    'Interests & Hobbies': ['Home Improvement', 'Crafting & Making Things', 'Gardening', 'Enjoying wildlife & nature'],
    'Family & Future': ['Raising a family', 'Multigenerational living', 'Aging in place', 'Preparing for an empty nest'],
    'Social Life & Entertaining': ['Hosting Outdoor Get-Togethers', 'Having guests stay for the weekend', 'Hosting Holidays & Parties', 'A peaceful personal retreat'],
    'Community & Connection': ['A connected community', 'Living somewhere quiet & secluded', 'An active downtown lifestyle', 'Walking to local businesses'],
  });
  assert.equal(new Set(VNEXT_LIFESTYLE.map((entry) => entry.id)).size, 20);
});

test('identities: 24 are criteria the app already stores, exactly as stored; 12 are new and collide with nothing', () => {
  const stored = new Set([...HOME_DISCOVERY_PRESETS.map(presetIdentityKey), ...keysOf('purchase'),
    ...PRIORITY_CATEGORIES.flatMap((category) => category.features || []).map((entry) => `${entry.categoryKey}:${entry.label}`)]);
  const existing = VNEXT_FEATURES.filter((entry) => entry.identity === 'existing');
  assert.deepEqual([existing.length, NEW_KEYS.length], [24, 12]);
  for (const entry of existing) assert.ok(stored.has(entry.key), `${entry.key} is stored today`);
  assert.deepEqual([...NEW_KEYS].sort(), [
    'exterior:Covered Front Porch', 'features:Ample Kitchen Cabinetry', 'features:Crown Molding & Detailed Trim', 'features:Energy-Efficient Home',
    'features:Flexible Bonus Room', 'features:Formal Entryway or Foyer', 'features:Guest Bedroom with Private Bathroom', 'features:Jack-and-Jill Bathroom',
    'features:Kitchen Overlooking the Backyard', 'features:Laundry Room', 'features:Sunroom', 'location:Generous Distance Between Homes',
  ]);
  const everywhere = new Set([...stored, ...keysOf('rental'), ...keysOf('investment')].map((key) => `${split(key).categoryKey}:${normalizeFeatureKey(split(key).label)}`));
  const ignored = new Set([...RETIRED_PURCHASE_BUILT_IN_KEYS, ...PURCHASE_LEGACY_ALIAS_KEYS.map(([legacy]) => legacy)]);
  for (const key of NEW_KEYS) assert.ok(!everywhere.has(`${split(key).categoryKey}:${normalizeFeatureKey(split(key).label)}`), `${key} is not another spelling of an existing criterion`);
  for (const { key } of [...VNEXT_FEATURES, ...VNEXT_ABSENCES]) assert.ok(!ignored.has(key), `${key} is one Match reads`);
});

test('More options: the 38 approved extras, in order, with no duplicate identity, name or alias', () => {
  assert.deepEqual(grouped(VNEXT_FEATURE_CATEGORIES, VNEXT_MORE_OPTIONS, 'category'), {
    'Functionality & Floor Plan': ['Open-Concept Living', 'Defined Living Spaces', 'Mudroom', 'Library', 'Workshop', 'Playroom', 'Dedicated Storage'],
    'Bedrooms & Bathrooms': ['Guest Bedroom', 'Double Vanity', 'Soaking Tub', 'Walk-in Shower', 'Linen Storage'],
    'Kitchen & Dining': ['Butler’s Pantry', 'Gas Cooking', 'Double Ovens', 'Countertop Seating', 'Abundant Counter Space'],
    'Indoor-Outdoor Living': ['Unfenced Yard', 'Privacy Fence', 'Mature Trees', 'Wooded Lot', 'Screened Porch', 'Covered Patio', 'Garden Shed', 'Outbuilding'],
    'Comfort & Character': ['Original Architectural Details', 'Hardwood Floors', 'Built-in Shelving', 'Arched Doorways', 'Updated Kitchen', 'Natural Light', 'Renovation Potential'],
    'Neighborhood & Community': ['Nearby Parks and Trails', 'Nearby Dog Parks', 'Public Transportation Access', 'Sidewalks', 'Bike Paths', 'Nearby Local Businesses'],
  });
  const all = [...VNEXT_FEATURES, ...VNEXT_MORE_OPTIONS];
  for (const field of ['id', 'key', 'label', 'description']) assert.equal(new Set(all.map((entry) => entry[field])).size, 74, field);
  const meaning = new Map();
  for (const entry of all) for (const name of [entry.label, ...(entry.aliases || VNEXT_FEATURE_ALIASES[entry.id] || [])]) {
    assert.equal(meaning.get(normalizeFeatureKey(name)) ?? entry.id, entry.id, `${name} means one thing`);
    meaning.set(normalizeFeatureKey(name), entry.id);
  }
  for (const id of Object.keys(VNEXT_FEATURE_ALIASES)) assert.ok(vnextFeature(id));
  for (const key of VNEXT_OPPOSITES.flat()) assert.ok(all.some((entry) => entry.key === key), key);
});

test('More options: existing criteria are reused as stored, new ones collide with nothing, and none is one Match ignores', () => {
  const stored = new Set([...HOME_DISCOVERY_PRESETS.map(presetIdentityKey), ...keysOf('purchase'), 'location:Parks nearby', 'features:Renovation Potential',
    ...PRIORITY_CATEGORIES.flatMap((category) => [...(category.features || []), ...(category.suggestions || [])]).map((entry) => `${entry.categoryKey}:${entry.label}`)]);
  const ignored = new Set([...RETIRED_PURCHASE_BUILT_IN_KEYS, ...PURCHASE_LEGACY_ALIAS_KEYS.map(([legacy]) => legacy)]);
  for (const entry of VNEXT_MORE_OPTIONS) {
    const { categoryKey, label } = split(entry.key);
    assert.equal(stored.has(entry.key), entry.identity === 'existing', entry.key);
    assert.ok(!ignored.has(entry.key), entry.key);
    assert.ok(Boolean(entry.visitHint) !== Boolean(VISIT_HINTS[entry.key]), `${entry.label}: exactly one tour prompt`);
    assert.equal(homeFactConcept(entry.key), null, `${entry.label}: answered by the buyer`);
    assert.equal(entry.listingText, criterionConcept(categoryKey, label)?.concept || null, `${entry.label}: listing text`);
    if (entry.subjective || entry.identity === 'new') assert.equal(entry.listingText, null, `${entry.label}: only the buyer can say`);
    const priorities = addCriterion(normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }), { categoryKey, label, kind: 'check' }, 'important');
    const read = (checks) => { const match = computeMatch({ price: 1, checks }, priorities); return [match.selectedCount, match.evaluatedCount, match.pct]; };
    assert.deepEqual([read({}), read({ [entry.key]: true }), read({ [entry.key]: 'no' })], [[1, 0, null], [1, 1, 100], [1, 1, 0]], entry.label);
  }
});

test('every feature is complete: description, tour prompt, theme and evidence (one failure if any is missing)', () => {
  const themes = PROFILE_THEMES.map((theme) => theme.key);
  for (const entry of VNEXT_FEATURES) {
    const { categoryKey, label } = split(entry.key);
    assert.ok(entry.description.length > 15, `${entry.label}: description`);
    assert.ok(Boolean(entry.visitHint) !== Boolean(VISIT_HINTS[entry.key]), `${entry.label}: exactly one tour prompt`);
    if (entry.category === 'neighborhood') assert.equal(entry.theme, null, entry.label);
    else assert.ok(themes.includes(entry.theme), `${entry.label}: theme`);
    // What the catalog says answers it is what the app really reads.
    assert.equal(entry.homeFact, homeFactConcept(entry.key), `${entry.label}: Home Fact`);
    assert.equal(entry.listingText, criterionConcept(categoryKey, label)?.concept || null, `${entry.label}: listing text`);
  }
  assert.deepEqual(VNEXT_FEATURES.filter((entry) => entry.homeFact).map((entry) => entry.label), ['Central Air Conditioning', 'No HOA']);
  assert.deepEqual(VNEXT_FEATURES.filter((entry) => entry.identity === 'new' && (entry.homeFact || entry.listingText)), [], 'new criteria are answered only by the buyer');
});

test('Match: each of the 36 is Unknown, never No, until the buyer answers', () => {
  for (const entry of VNEXT_FEATURES) {
    const priorities = addCriterion(normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }), { ...split(entry.key), kind: 'check' }, 'important');
    const read = (home) => { const match = computeMatch({ price: 1, ...home }, priorities); return [match.selectedCount, match.evaluatedCount, match.pct]; };
    assert.deepEqual(read({}), [1, 0, null], entry.label);
    assert.deepEqual(read({ checks: { [entry.key]: true } }), [1, 1, 100], entry.label);
    assert.deepEqual(read({ checks: { [entry.key]: 'no' } }), [1, 1, 0], entry.label);
  }
});

test('Your Life only suggests: known cards, each once, nothing selected', () => {
  for (const entry of VNEXT_LIFESTYLE) for (const id of entry.suggests) assert.ok(vnextFeature(id) || vnextOption(id), `${entry.id} → ${id}`);
  assert.deepEqual(vnextLifestyle('preparing-for-empty-nest').suggests, ['single-floor-living', 'flexible-bonus-room']);
  assert.deepEqual(vnextSuggestions(['aging-in-place', 'multigenerational-living', 'crafting-making']), [
    { id: 'accessibility-features', because: ['multigenerational-living', 'aging-in-place'] },
    { id: 'flexible-bonus-room', because: ['crafting-making'] },
    { id: 'main-floor-bedroom', because: ['multigenerational-living', 'aging-in-place'] },
  ]);
  assert.deepEqual([vnextSuggestions(), vnextSuggestions(['unknown'])], [[], []]);
  assert.doesNotMatch(JSON.stringify([VNEXT_FEATURES, VNEXT_LIFESTYLE]), /downsiz/i);
});

test('Full Discovery has all five stages, Quick three; only invited co-buyers explore first', () => {
  const labels = (path) => VNEXT_PATHS[path].stages.map((stage) => stage.label);
  assert.deepEqual(labels('full'), ['The Basics', 'Your Life', 'Selections', 'Rank Priorities', 'Personality']);
  assert.deepEqual(labels('quick'), ['The Basics', 'Selections', 'Rank Priorities']);
  assert.deepEqual(Object.keys(VNEXT_PATHS).filter((path) => VNEXT_PATHS[path].invitedOnly), ['explore_first']);
});

test('None: read by the Home Facts its name says, and rules out only real opposites', () => {
  for (const absence of VNEXT_ABSENCES) assert.equal(homeFactConcept(absence.key), absence.homeFact);
  const purchase = keysOf('purchase');
  for (const key of VNEXT_ABSENCES.flatMap((absence) => absence.excludes)) {
    assert.ok(key === 'garageSpacesMin' || purchase.has(key) || HOME_DISCOVERY_PRESETS.some((preset) => presetIdentityKey(preset) === key), key);
  }
});

test('off by default; only what its flag turns on uses it, and no catalog offers a new criterion', () => {
  assert.equal(homeDiscoveryVNextEnabled({}), false);
  assert.equal(homeDiscoveryVNextEnabled({ FLH_HOME_DISCOVERY_V9: 'on' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_VNEXT: 'on' }), false);
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((file) => /\.jsx?$/.test(file));
  const importers = files.filter((file) => /homeDiscoveryVNext(?:Catalog|Images|Enabled)|supabase\/homeVision/.test(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')) && !/homeDiscoveryVNext|homeVision|featureFlags|discovery-vnext\//.test(file));
  // The two pages; the copy on an invitation, and old My Search links; whether places count in Match; whether a search is VNext’s at all; and a co-buyer who explored first.
  assert.deepEqual(importers.sort(), ['app/(app)/search/layout.js', 'app/discovery/page.js', 'app/invite/[token]/confirm/page.js', 'app/invite/[token]/page.js', 'app/profile/page.js', 'lib/supabase/collaboration.js', 'lib/supabase/personalDestinations.js', 'lib/supabase/vnextBuyer.js', 'lib/vnextExperience.js']);
  for (const searchType of ['purchase', 'rental', 'investment']) {
    const offered = keysOf(searchType);
    assert.deepEqual([...NEW_KEYS, ...VNEXT_MORE_OPTIONS.filter((entry) => entry.identity === 'new').map((entry) => entry.key), ...VNEXT_ABSENCES.map((absence) => absence.key)].filter((key) => offered.has(key)), [], searchType);
  }
});
