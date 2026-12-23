// Home Discovery V9.0 — the approved preset catalog and its dormant release
// flag (docs/home-discovery-v9/). Catalog and flag only: these tests also pin
// that nothing in the app reads either yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  HOME_RENT_CATALOG, PURCHASE_LEGACY_ALIAS_KEYS, TIER_META, RETIRED_PURCHASE_BUILT_IN_KEYS, getItemlistCategories,
  isDiscontinuedOffering, isExperientialCriterion, isRetiredPurchaseBuiltIn, isYesNoCriterion, normalizePriorities,
} = await import('../src/lib/constants.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { addCriterion, setGaragePreference } = await import('../src/lib/searchProfile.js');
const { homeFactConcept } = await import('../src/lib/homeFactCriteria.js');
const { criterionConcept } = await import('../src/lib/listingTextAnswers.js');
const { ONBOARDING_PHOTOS, CARD_WIDTHS } = await import('../src/lib/onboardingImages.js');
const { PRIORITY_CATEGORIES, normalizeFeatureKey } = await import('../src/lib/priorityCategories.js');
const { homeDiscoveryV9Enabled, isFlagOn } = await import('../src/lib/featureFlags.js');
const catalog = await import('../src/lib/homeDiscoveryCatalog.js');
const {
  HOME_COLLECTION_BUCKETS, HOME_COLLECTION_POLICY, HOME_DISCOVERY_PRESETS, HOME_DISCOVERY_SECTIONS, HOME_DISCOVERY_STEPS,
  HOME_DISCOVERY_SPEC_VERSION, HOME_PROFILE_DESTINATION, IDENTITY_STATUS, RELATIONSHIP_TYPES, gatedPresets, homeDiscoveryAppliesTo,
  homeDiscoveryPreset, HOME_DISCOVERY_GALLERY, OUTSTANDING_PHOTOGRAPHY, isGalleryPreset, presetIdentityKey, presetsNeedingNewIdentity,
} = catalog;

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const keyOf = presetIdentityKey;

// The standard gallery (Step 2), pinned verbatim: exactly 24, in this order.
const GALLERY = {
  Functionality: ['Single-floor living', 'Main-floor bedroom', 'Accessibility features'],
  Basement: ['Full basement', 'Finished basement', 'Walkout basement'],
  'Living Spaces': ['Home office', 'Guest bedroom', 'Private primary bathroom', 'Walk-in closet', 'Laundry room', 'Dedicated dining room'],
  Kitchen: ['Walk-in pantry', 'Island/Peninsula', 'Eat-in kitchen'],
  Details: ['High ceilings', 'Fireplace', 'Architectural character'],
  Outdoor: ['Fenced yard', 'Patio/Deck', 'Pool', 'Front porch', 'Attached garage', 'Detached garage'],
  'Location & Neighborhood': ['Cul-de-sac', 'Walkable neighborhood', 'Low-traffic street', 'No HOA', 'Public transportation access', 'Privacy'],
};
// Every preset the catalog knows: the gallery, plus the earlier presets kept
// so what a buyer already chose keeps its name and meaning.
const APPROVED = {
  kitchen: ['Countertop seating', 'Island/Peninsula', 'Walk-in pantry', 'Windows overlooking the yard', 'Eat-in kitchen', 'Dedicated dining room'],
  lifestyle: ['Guest bedroom', 'Home office', 'Playroom', 'Mudroom', 'Private primary bathroom', 'Walk-in closet', 'Laundry room'],
  additional: ['Full basement', 'Finished basement', 'Walkout basement', 'Attached garage', 'Detached garage', 'Workshop'],
  functionality: ['Single-floor living', 'Main-floor bedroom', 'Accessibility features'],
  outdoor: ['A spacious open lawn', 'Fenced yard', 'A waterfront setting', 'Space for gardening', 'Patio/Deck', 'Pool', 'Front porch'],
  architectural: ['Architectural character', 'Original architectural details', 'High ceilings', 'Large windows', 'Hardwood floors', 'Fireplace', 'Exposed brick or beams'],
  location: ['Cul-de-sac', 'Walkable neighborhood', 'Low-traffic street', 'No HOA', 'Public transportation access', 'Privacy'],
};

/* ------------------------------- completeness ------------------------------ */

test('catalog: exactly the 30 standard features, and every earlier preset kept', () => {
  assert.equal(HOME_DISCOVERY_SPEC_VERSION, '9.0');
  assert.deepEqual(Object.fromEntries(HOME_DISCOVERY_GALLERY.map((group) => [group.title, group.presets.map((id) => homeDiscoveryPreset(id).label)])), GALLERY);
  assert.equal(HOME_DISCOVERY_PRESETS.filter((entry) => isGalleryPreset(entry.id)).length, 30);
  assert.deepEqual([...HOME_DISCOVERY_SECTIONS], Object.keys(APPROVED));
  for (const [section, labels] of Object.entries(APPROVED)) {
    assert.deepEqual(HOME_DISCOVERY_PRESETS.filter((entry) => entry.id.startsWith(`${section}.`)).map((entry) => entry.label).sort(), [...labels].sort(), section);
  }
  assert.equal(HOME_DISCOVERY_PRESETS.length, 42);
});

test('catalog: three steps, then the Home Profile', () => {
  assert.deepEqual(HOME_DISCOVERY_STEPS.map((step) => [step.number, step.key, step.label]), [
    [1, 'basics', 'The Basics'], [2, 'features', 'What Matters'], [3, 'priorities', 'Rank Priorities'],
  ]);
  assert.equal(HOME_PROFILE_DESTINATION.key, 'home_profile');
  assert.ok(!HOME_DISCOVERY_STEPS.some((step) => step.key === HOME_PROFILE_DESTINATION.key));
});

test('Home Collection: Fresh Picks plus the three existing tiers; a private draft that never affects Match before confirmation', () => {
  assert.equal(homeDiscoveryAppliesTo('home_buy'), true);
  assert.equal(homeDiscoveryAppliesTo('home_rent'), false);
  assert.equal(homeDiscoveryAppliesTo('apartment_rent'), false);
  assert.deepEqual(HOME_COLLECTION_BUCKETS.map((bucket) => [bucket.key, bucket.title, bucket.tier]), [
    ['fresh_picks', 'Fresh Picks', null], ['must', 'Must Have', 'must'], ['important', 'Important', 'important'], ['nice', 'Nice to Have', 'nice'],
  ]);
  // Every bucket tier is an existing Match tier; Fresh Picks has none until confirmation.
  for (const bucket of HOME_COLLECTION_BUCKETS.filter((entry) => entry.tier)) assert.ok(Object.hasOwn(TIER_META, bucket.tier), bucket.key);
  assert.deepEqual(JSON.parse(JSON.stringify(HOME_COLLECTION_POLICY)), {
    storage: 'private_draft',
    affectsMatchBeforeConfirmation: false,
    newPickBucket: 'fresh_picks',
    unsortedAtConfirmation: 'important',
    firmNumericRequirement: 'must',
    prioritizeDuringOnboarding: ['must', 'important', 'nice'],
    finalReviewRequiresReranking: false,
    preserveExistingManualTiers: true,
    interactions: { desktop: 'drag_and_drop_with_accessible_alternative', mobile: 'tap_to_move' },
  });
});

test('availability: Mudroom stays gated until its Production scoring migration is verified; every other preset is available', () => {
  assert.deepEqual(gatedPresets().map((entry) => entry.id), ['lifestyle.mudroom']);
  assert.match(homeDiscoveryPreset('lifestyle.mudroom').availability.reason, /Mudroom scoring parity migration is verified in Production/);
  for (const entry of HOME_DISCOVERY_PRESETS.filter((preset) => preset.id !== 'lifestyle.mudroom')) {
    assert.deepEqual({ ...entry.availability }, { status: 'available', reason: null }, entry.id);
  }
});

/* -------------------------------- uniqueness ------------------------------- */

test('uniqueness: ids, labels and scoring identities', () => {
  const ids = HOME_DISCOVERY_PRESETS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  const labels = HOME_DISCOVERY_PRESETS.map((entry) => normalizeFeatureKey(entry.label));
  assert.equal(new Set(labels).size, labels.length);
  // An identity is shared only by declared alternatives (the garage qualifier).
  const byKey = new Map();
  for (const entry of HOME_DISCOVERY_PRESETS) byKey.set(keyOf(entry), [...(byKey.get(keyOf(entry)) || []), entry]);
  for (const [key, entries] of byKey) {
    if (entries.length === 1) continue;
    assert.equal(key, 'exterior:Garage');
    assert.deepEqual(entries.map((entry) => entry.qualifier?.value).sort(), ['attached', 'detached']);
    for (const entry of entries) {
      const others = entries.filter((other) => other !== entry).map((other) => other.id);
      assert.deepEqual(entry.relationships.filter((r) => r.type === 'alternative').map((r) => r.target), others);
    }
  }
  assert.equal(byKey.size, 41);
  // No two identities collapse to the same normalized key either.
  const normalized = [...byKey.keys()].map(normalizeFeatureKey);
  assert.equal(new Set(normalized).size, normalized.length);
});

/* ----------------------------- identity validity ---------------------------- */

const RETIRED = new Set(RETIRED_PURCHASE_BUILT_IN_KEYS);
const RETIRED_NORMALIZED = new Set(RETIRED_PURCHASE_BUILT_IN_KEYS.map(normalizeFeatureKey));
const LEGACY_ALIASES = new Set(PURCHASE_LEGACY_ALIAS_KEYS.map(([legacy]) => legacy));

test('identity: never a retired identity Match ignores, a case variant of one, or a legacy alias that folds away', () => {
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const key = keyOf(entry);
    assert.ok(['location', 'features', 'exterior'].includes(entry.identity.categoryKey), key);
    assert.ok(!RETIRED.has(key), `${key} is retired`);
    assert.ok(!RETIRED_NORMALIZED.has(normalizeFeatureKey(key)), `${key} is a case/spacing variant of a retired identity`);
    assert.ok(!LEGACY_ALIASES.has(key), `${key} folds onto another identity`);
    assert.equal(isRetiredPurchaseBuiltIn(entry.identity.categoryKey, { label: entry.identity.label, kind: 'check' }, 'purchase'), false, key);
    assert.equal(isYesNoCriterion(entry.identity.categoryKey, { label: entry.identity.label, kind: 'check' }), true, key);
    assert.equal(isExperientialCriterion(entry.identity.categoryKey, entry.identity.label), false, key);
  }
});

test('identity: every preset, once selected, is a Match criterion for a Home to Buy buyer (JS scorer); Unknown stays Unknown', () => {
  const base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const key = keyOf(entry);
    let priorities = addCriterion(base, { ...entry.identity, kind: 'check' }, 'important');
    if (entry.qualifier) priorities = setGaragePreference(priorities, entry.qualifier.value);
    const unknown = computeMatch({ checks: {} }, priorities).allSelected.find((c) => c.key === key);
    assert.ok(unknown, `${key} is not counted by Match`);
    assert.equal(unknown.tier, 'important');
    assert.equal(unknown.evaluated, false, `${key}: no answer must stay Unknown`);
    const yes = computeMatch({ checks: { [key]: true } }, priorities).allSelected.find((c) => c.key === key);
    assert.equal(yes.met, true, key);
    const no = computeMatch({ checks: { [key]: 'no' } }, priorities).allSelected.find((c) => c.key === key);
    assert.equal(no.met, false, key);
  }
});

test('identity: every preset is a scoring identity the SQL co-buyer scorer reads (stored tiers, no retired skip, no alias fold)', () => {
  // The scorer iterates the stored `tiers` of location / features / exterior /
  // homeFeel, skips the retired list and folds the legacy aliases (pinned by
  // test/match-scorer-parity.test.js). addCriterion stores a tier under the
  // exact label, so each preset reaches the scorer unchanged.
  const base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const priorities = addCriterion(base, { ...entry.identity, kind: 'check' }, 'must');
    assert.equal(priorities[entry.identity.categoryKey].tiers[entry.identity.label], 'must', keyOf(entry));
  }
  // The priority fold is the first `v_alias := case v_key … end;` block (the
  // later one only reads a home's answer under its legacy key).
  const scorer = read('supabase/migrations/2026-11-16-home-facts-match-fulfillment.sql');
  const foldBlock = scorer.match(/v_alias := case v_key([\s\S]*?)end;/)[1];
  assert.match(foldBlock, /'features:Home Office' then 'features:Home office'/);
  for (const entry of HOME_DISCOVERY_PRESETS) assert.ok(!foldBlock.includes(`'${keyOf(entry)}' then '`), `${keyOf(entry)} is folded in SQL`);
  const retiredArray = scorer.match(/v_key = any\(array\[\s*'location:Neighborhood'([\s\S]*?)\]\)/)[1];
  assert.match(retiredArray, /'features:Hardwood Floors'/);
  for (const entry of HOME_DISCOVERY_PRESETS) assert.ok(!retiredArray.includes(`'${keyOf(entry)}'`), `${keyOf(entry)} is retired in SQL`);
});

test('identity status: derived from the real catalogs, not asserted by hand', () => {
  assert.deepEqual(Object.values(IDENTITY_STATUS).sort(), ['active_unoffered', 'catalog', 'existing_custom', 'new']);
  const purchase = getItemlistCategories('purchase');
  const offered = new Set(purchase.flatMap((def) => [...def.coreItems, ...def.suggestedItems]
    .filter((item) => !isDiscontinuedOffering(def.key, item, 'purchase')).map((item) => `${def.key}:${item.label}`)));
  const anywhere = new Set([
    ...['purchase', 'rental', 'investment'].flatMap((intent) => getItemlistCategories(intent)
      .flatMap((def) => [...def.coreItems, ...def.suggestedItems].map((item) => `${def.key}:${item.label}`))),
    ...Object.entries(HOME_RENT_CATALOG).flatMap(([categoryKey, labels]) => labels.map((label) => `${categoryKey}:${label}`)),
  ]);
  const v3Custom = new Set(PRIORITY_CATEGORIES.flatMap((category) => [...category.features, ...category.suggestions])
    .filter((feature) => feature.custom).map((feature) => `${feature.categoryKey}:${feature.label}`));
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const key = keyOf(entry);
    const derived = offered.has(key) ? 'catalog'
      : v3Custom.has(key) ? 'existing_custom'
        : anywhere.has(key) ? 'active_unoffered'
          : 'new';
    assert.equal(entry.identityStatus, derived, key);
  }
  assert.deepEqual(presetsNeedingNewIdentity().map((entry) => entry.label), [
    'Windows overlooking the yard', 'Playroom', 'Walk-in closet', 'Laundry room', 'Full basement', 'Single-floor living',
    'Accessibility features', 'A spacious open lawn', 'A waterfront setting', 'Architectural character', 'Original architectural details',
    'Hardwood floors', 'Exposed brick or beams', 'Public transportation access', 'Privacy',
  ]);
});

/* -------------------------------- evidence --------------------------------- */

test('evidence: Home Fact and listing-text claims match what the app can actually do today', () => {
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const key = keyOf(entry);
    assert.equal(entry.evidence.buyerAnswer, true, key);
    assert.equal(entry.evidence.homeFact, homeFactConcept(key), `${key} homeFact`);
    assert.equal(entry.evidence.listingText, criterionConcept(entry.identity.categoryKey, entry.identity.label)?.concept || null, `${key} listingText`);
  }
  assert.deepEqual(HOME_DISCOVERY_PRESETS.filter((entry) => entry.evidence.homeFact).map((entry) => entry.label),
    ['Finished basement', 'Walkout basement', 'Attached garage', 'Detached garage', 'No HOA']);
});

/* --------------------------------- images ---------------------------------- */

const FEATURE_VISUAL_ICONS = new Set(read('src/components/onboarding/priority/FeatureVisual.jsx')
  .match(/const ICONS = \{([\s\S]*?)\};/)[1].split(',').map((name) => name.trim()).filter(Boolean));

test('images: every preset has a founder photo with card derivatives, an FLH illustration, or (never in the gallery) only an icon', () => {
  for (const entry of HOME_DISCOVERY_PRESETS) {
    const { status, art, icon } = entry.image;
    if (status === 'photo') {
      assert.ok(ONBOARDING_PHOTOS[art], `${entry.id}: ${art} is not in ONBOARDING_PHOTOS`);
      assert.ok(existsSync(new URL(`public/images/onboarding/${ONBOARDING_PHOTOS[art].file}`, ROOT)), `${entry.id}: original missing`);
      for (const width of CARD_WIDTHS) assert.ok(existsSync(new URL(`public/images/onboarding/cards/${art}-${width}.webp`, ROOT)), `${entry.id}: ${width}w missing`);
      assert.equal(icon, null);
    } else if (status === 'illustration') {
      assert.ok(existsSync(new URL(`public/images/discovery/${art}.svg`, ROOT)), `${entry.id}: illustration missing`);
      assert.ok(FEATURE_VISUAL_ICONS.has(icon), entry.id);
    } else {
      assert.equal(status, 'needed', entry.id);
      assert.ok(!isGalleryPreset(entry.id), `${entry.id}: every gallery card shows a picture`);
      assert.equal(art, null, entry.id);
      assert.ok(FEATURE_VISUAL_ICONS.has(icon), `${entry.id}: ${icon} is not a FeatureVisual icon`);
    }
  }
  // The eight still waiting for a founder photograph. Their stand-ins are
  // marked unapproved, in the catalog and in the files themselves.
  const waiting = ['Accessibility features', 'Full basement', 'No HOA', 'Privacy', 'Public transportation access', 'Single-floor living', 'Walk-in closet', 'Walkable neighborhood'];
  assert.deepEqual(HOME_DISCOVERY_PRESETS.filter((entry) => entry.image.status === 'illustration').map((entry) => entry.label).sort(), waiting);
  assert.deepEqual(OUTSTANDING_PHOTOGRAPHY.map((entry) => entry.label).sort(), waiting);
  for (const entry of HOME_DISCOVERY_PRESETS.filter((preset) => preset.image.status === 'illustration')) {
    assert.equal(entry.image.approved, false, entry.id);
    assert.match(read(`public/images/discovery/${entry.image.art}.svg`), /NOT an approved release asset/, entry.id);
  }
});

/* ------------------------------ relationships ------------------------------ */

test('relationships: known types, real targets, and garage alternatives share one criterion', () => {
  for (const entry of HOME_DISCOVERY_PRESETS) {
    for (const relationship of entry.relationships) {
      assert.ok(RELATIONSHIP_TYPES.includes(relationship.type), entry.id);
      assert.ok(relationship.note.length > 0, entry.id);
      if (relationship.type === 'distinct_from') {
        assert.ok(/^(?:(?:location|features|exterior|homeFeel|discoveryContext\.nearbyAmenities):.+|homeLayout|lotSizeTarget)$/.test(relationship.target), `${entry.id} → ${relationship.target}`);
        // A preset never uses the identity it declares itself distinct from.
        assert.notEqual(relationship.target, keyOf(entry));
      } else {
        assert.ok(homeDiscoveryPreset(relationship.target), `${entry.id} → ${relationship.target}`);
      }
    }
  }
  // Overlaps are presentation only; the retired identities named as distinct
  // stay retired (nothing here un-retires them).
  for (const retired of ['features:Pantry', 'features:Walk-In Closet', 'features:Basement', 'features:Hardwood Floors']) {
    assert.ok(RETIRED.has(retired), retired);
  }
  for (const entry of HOME_DISCOVERY_PRESETS.filter((preset) => preset.qualifier)) {
    assert.equal(entry.qualifier.field, 'exterior.garagePreference');
    assert.equal(keyOf(entry), 'exterior:Garage');
  }
});

/* ----------------------------- dormant release ----------------------------- */

test('flag: FLH_HOME_DISCOVERY_V9 is off unless explicitly on', () => {
  assert.equal(homeDiscoveryV9Enabled({}), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_V9: '' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_V9: 'off' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_V9: 'yes' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_ONBOARDING_V3: 'on' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_V9: 'on' }), true);
  assert.equal(isFlagOn('ON'), true);
});

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(?:m?js|jsx)$/.test(name) ? [path] : [];
  });
}

test('flag-gated: only the Discovery route, its dev preview and the onboarding redirect read the V9 catalog or flag', () => {
  const src = new URL('src/', ROOT).pathname;
  // The foundations themselves, and the Discovery screens (reachable only
  // through the flag-gated route; home-discovery-v9-shell.test.js).
  const foundations = ['homeDiscoveryCatalog.js', 'featureFlags.js', 'lib/homeDiscoveryDraft.js', 'lib/supabase/homeDiscoveryDrafts.js', 'lib/homeDiscoveryFlow.js'];
  const readers = sourceFiles(src).filter((path) => !foundations.some((file) => path.endsWith(file)) && !path.includes('/components/discovery/'))
    .filter((path) => /homeDiscoveryCatalog|homeDiscoveryV9Enabled|FLH_HOME_DISCOVERY_V9/.test(readFileSync(path, 'utf8')))
    .map((path) => path.slice(src.length));
  // Work package C: the flag-gated Home Profile (/profile, a 404 while the flag
  // is off; its model and persistence), and the two server components that
  // read the flag only to show its entry point to Home to Buy searches.
  assert.deepEqual(readers.sort(), [
    'app/(app)/layout.js', 'app/(app)/search/page.js', 'app/discovery/page.js', 'app/onboarding/page.js', 'app/profile/page.js',
    'lib/homeProfile.js',
    // Package 6: read only to decide whether confirmed destinations are used.
    'app/api/commute/route.js', 'lib/supabase/personalDestinations.js',
  ].sort());
  // Live onboarding and Match are untouched: the live flow version and the
  // (app) feature map are exactly as before.
  assert.match(read('src/lib/onboardingFlow.js'), /export const CURRENT_ONBOARDING_VERSION = 1;/);
  assert.match(read('src/app/(app)/layout.js'), /const features = \{ guidedPriorities: onboardingV3Enabled\(\) \};/);
  assert.match(read('src/app/onboarding/page.js'), /const targetVersion = onboardingV3Enabled\(\) \? 4 : CURRENT_ONBOARDING_VERSION;/);
});

/* ---------------------------------- docs ----------------------------------- */

test('docs: the versioned spec and the catalog document list every preset and its identity', () => {
  const spec = read('docs/home-discovery-v9/spec-v9.0.md');
  const doc = read('docs/home-discovery-v9/catalog.md');
  assert.match(spec, /Version 9\.0/);
  // The reconciled experience (revision before first merge).
  assert.match(spec, /One unified onboarding: three steps, then the Home Profile/);
  for (const phrase of ['Home Collection', 'Fresh Picks', 'never affects Match before confirmation', 'tap-to-move',
    'accessible alternative', 'becomes **Important**', 'Nothing has to be ranked again', 'Mudroom** stays gated']) {
    assert.ok(spec.includes(phrase), `spec is missing: ${phrase}`);
  }
  assert.ok(!/consolidated must-have/i.test(spec), 'the separate must-have step is gone');
  for (const entry of HOME_DISCOVERY_PRESETS) {
    assert.ok(spec.includes(entry.label), `spec is missing ${entry.label}`);
    const row = doc.split('\n').find((line) => line.startsWith('|') && line.includes(`| ${entry.label} |`));
    assert.ok(row, `catalog.md has no row for ${entry.label}`);
    assert.ok(row.includes(`\`${keyOf(entry)}\``), `catalog.md row for ${entry.label} names ${keyOf(entry)}`);
    assert.ok(row.includes(entry.identityStatus), `catalog.md row for ${entry.label} gives its status`);
  }
  for (const entry of presetsNeedingNewIdentity()) assert.ok(doc.includes(`\`${keyOf(entry)}\``), entry.label);
});
