// Home Discovery VNext engine: the pure rules (docs/home-discovery-vnext/engine.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as E from '../src/lib/homeDiscoveryVNextDraft.js';
import { NEUTRAL_PERSONALITY, PERSONALITY_ARCHETYPES, PERSONALITY_THEMES, calculateHomePersonality, homePersonalityView } from '../src/lib/homeDiscoveryVNextPersonality.js';
import { VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_MORE_OPTIONS, vnextFeature, vnextOption } from '../src/lib/homeDiscoveryVNextCatalog.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { computeMatch } from '../src/lib/matching.js';
import * as V9 from '../src/lib/homeDiscoveryDraft.js';

const BUY = { searchType: 'purchase', onboardingSearchType: 'home_buy' };
const FENCED = 'exterior:Fenced yard', GARAGE = 'exterior:Garage', NO_GARAGE = 'exterior:No Garage', FIREPLACE = 'features:Fireplace';
const doc = (levels = {}, extra = {}) => Object.entries(levels).reduce((d, [key, tier]) => addCriterion(d, { categoryKey: key.split(':')[0], label: key.slice(key.indexOf(':') + 1), kind: 'check' }, tier), normalizePriorities({ ...BUY, ...extra }));
const tier = (d, key) => d[key.split(':')[0]].tiers[key.slice(key.indexOf(':') + 1)];
const board = (draft) => Object.fromEntries(E.boardView(draft).columns.map((c) => [c.level, c.chips.map((chip) => chip.label)]));
const refused = (fn, code) => assert.throws(fn, (error) => error.code === code);
const run = (draft, ...ops) => ops.reduce((d, op) => op(d), draft);
const feature = (id, on = true) => (d) => E.setFeature(d, id, on);

test('Quick: Basics, Selections, Rank, then My Homes; Full adds Your Life and the reveal', () => {
  let quick = E.createVNextDraft();
  assert.equal(E.progressView(quick), null, 'no path chosen for anyone');
  refused(() => E.continueStage(quick), 'invalid_path');
  refused(() => E.choosePath(quick, 'explore_first'), 'invalid_path');
  quick = E.choosePath(quick, 'quick');
  const seen = [quick.progress.stage];
  for (let i = 0; i < 4; i += 1) { quick = E.continueStage(quick); seen.push(quick.progress.stage); }
  assert.deepEqual(seen, ['basics', 'selections', 'rank', 'rank', 'rank'], 'the board never confirms by itself');
  assert.equal(E.progressView(quick).total, 3);
  refused(() => E.goToStage(quick, 'lifestyle'), 'invalid_stage');
  assert.equal(E.destinationAfterConfirmation('quick'), 'homes');

  let full = E.choosePath(E.createVNextDraft(), 'full');
  full = E.continueStage(full);
  assert.equal(full.progress.stage, 'lifestyle');
  full = E.continueStage(E.continueStage(full));
  assert.equal(full.progress.stage, 'rank');
  assert.deepEqual(full.lifestyle, [], 'leaving Your Life empty is an answer');
  assert.deepEqual(E.progressView(full).stages.map((s) => s.label), ['The Basics', 'Your Life', 'Selections', 'Rank Priorities', 'Personality']);
  assert.equal(E.progressView(full, 'personality').number, 5);
  refused(() => E.goToStage(full, 'personality'), 'invalid_stage');
  assert.equal(E.destinationAfterConfirmation('full'), 'personality');
  assert.equal(E.previousStage(full), 'selections');
  assert.equal(E.stageFromUrl(full, 'personality'), 'rank');
  assert.equal(E.stageFromUrl(full, ['lifestyle']), 'lifestyle');
});

test('switching paths keeps every answer', () => {
  const full = run(E.createVNextDraft(), (d) => E.choosePath(d, 'full'), E.continueStage, (d) => E.setLifestyleAnswer(d, 'gardening', true), feature('fireplace'), (d) => E.setEssential(d, 'budget', '650,000'));
  const quick = E.choosePath(full, 'quick');
  assert.equal(quick.progress.stage, 'selections');
  assert.deepEqual([quick.lifestyle, quick.choices, quick.essentials], [full.lifestyle, full.choices, full.essentials]);
  assert.deepEqual(E.choosePath(quick, 'full').lifestyle, ['gardening']);
});

test('no lifestyle answer selects, ranks or scores anything', () => {
  let draft = E.choosePath(E.createVNextDraft(), 'full');
  for (const { id } of VNEXT_LIFESTYLE) draft = E.setLifestyleAnswer(draft, id, true);
  assert.equal(E.selectionsView(draft).selectedCount, 0);
  assert.equal(E.boardView(draft).total, 0);
  const plan = E.planVNextConfirmation(draft, null);
  assert.deepEqual(plan.priorities, E.planVNextConfirmation(E.createVNextDraft(), null).priorities, 'the confirmed document is the same with all 20 answers');
  assert.equal(JSON.stringify(plan.priorities).includes('gardening'), false);
  const office = (d) => E.selectionsView(d).categories[0].cards.find((card) => card.id === 'dedicated-home-office');
  assert.deepEqual(office(draft), { ...office(draft), selected: false, suggestedBy: ['Working from Home'] });
  assert.deepEqual(office(E.choosePath(draft, 'quick')).suggestedBy, [], 'Quick shows no suggestions');
  const accepted = E.setFeature(draft, 'dedicated-home-office', true);
  assert.deepEqual(board(accepted), { must: [], important: ['Dedicated Home Office'], nice: [] });
  assert.deepEqual(board(E.setLifestyleAnswer(accepted, 'working-from-home', false)).important, ['Dedicated Home Office'], 'taking an answer back leaves the choice');
});

test('all 36 features can be chosen on both paths, start Important, and reach Match', () => {
  for (const path of ['quick', 'full']) {
    const draft = VNEXT_FEATURES.reduce((d, { id }) => E.setFeature(d, id, true), E.choosePath(E.createVNextDraft(), path));
    assert.deepEqual(E.selectionsView(draft).categories.map((c) => c.cards.length), [6, 6, 6, 6, 6, 6]);
    assert.equal(E.boardView(draft).columns[1].chips.length, 36);
    const { priorities } = E.planVNextConfirmation(draft, null);
    for (const { key } of VNEXT_FEATURES) assert.equal(tier(priorities, key), 'important', key);
    assert.equal(computeMatch({ checks: {} }, priorities).selectedCount, 36);
  }
});

test('The Basics: numbers keep fractions and units, Any is nothing, None clears what it contradicts', () => {
  for (const [field, text, unit, value] of [['bathsMin', '2.5', null, '2.5'], ['bathsMin', '2.25', null, '2.25'], ['garageSpacesMin', '1.5', null, '1.5'], ['budget', '$650,000', null, '650000'], ['lotSizeTarget', '10,890', 'sqft', '0.25'], ['lotSizeTarget', '0.33', 'acres', '0.33']]) {
    assert.equal(E.parseVNextEssential(field, text, { unit }).value, value, `${field} ${text}`);
  }
  for (const [field, text] of [['bedsMin', '2.5'], ['bathsMin', '2.3'], ['budget', '-1'], ['sqftTarget', 'big'], ['garageSpacesMin', '0']]) assert.ok(E.parseVNextEssential(field, text).error, `${field} ${text}`);
  for (const sqft of [1, 5000, 8712, 12345, 87121]) assert.equal(E.essentialText('lotSizeTarget', E.parseVNextEssential('lotSizeTarget', String(sqft), { unit: 'sqft' }).value, 'sqft'), `${sqft.toLocaleString('en-US')}+ sq ft lot`);

  let d = run(E.createVNextDraft(), (x) => E.setGarageCapacity(x, '2.5'), (x) => E.setGarageType(x, 'attached'), (x) => E.setBasement(x, 'full'), (x) => E.setBasement(x, 'walkout'), (x) => E.setEssential(x, 'bedsMin', '3'));
  assert.deepEqual(board(d), { must: [], important: ['3+ bedrooms', '2.5+ car garage', 'Attached garage', 'Full basement', 'Walkout basement'], nice: [] });
  d = run(d, (x) => E.setGarageCapacity(x, 'none'), (x) => E.setBasement(x, 'none'));
  assert.deepEqual(board(d).important, ['3+ bedrooms', 'No garage', 'No basement']);
  assert.deepEqual([E.basicsView(d).garageCapacity.choice, E.basicsView(d).garageTypeAvailable, E.basicsView(d).basement], ['none', false, ['none']]);
  refused(() => E.setGarageType(d, 'detached'), 'conflicting_choice');
  const plan = E.planVNextConfirmation(d, null);
  assert.deepEqual([tier(plan.priorities, NO_GARAGE), tier(plan.priorities, GARAGE), plan.priorities.garageSpacesMin], ['important', undefined, undefined]);
  d = run(d, (x) => E.setGarageCapacity(x, 'any'), (x) => E.setBasement(x, 'any'), (x) => E.setEssential(x, 'bedsMin', ''));
  assert.equal(E.boardView(d).total, 0);
  assert.deepEqual(E.planVNextConfirmation(d, null).changes, [], 'Any is stored as nothing');
  assert.equal(E.basicsView(E.createVNextDraft(doc({}, { garageSpacesMin: { value: '4', tier: 'nice' } }))).garageCapacity.exact, '4');
});

test('a garage confirmed for either type survives Either, and an unneeded basement choice is asked about', () => {
  const start = E.createVNextDraft(doc({ [GARAGE]: 'must' }));
  assert.equal(E.hasVNextChanges(E.setGarageType(start, 'any')), false);
  const typed = E.setGarageType(start, 'attached');
  assert.deepEqual(board(typed).must, ['Attached garage']);
  assert.equal(E.planVNextConfirmation(typed, doc({ [GARAGE]: 'must' })).priorities.exterior.garagePreference, 'attached');
  assert.equal(E.hasVNextChanges(E.setGarageType(typed, 'any')), false);
  const storage = E.createVNextDraft(doc({ 'features:Basement Storage': 'nice' }));
  refused(() => E.setBasement(storage, 'none'), 'conflicting_choice');
  assert.deepEqual(board(E.setBasement(storage, 'none', true, { replace: true })), { must: [], important: ['No basement'], nice: [] });
});

test('contradictory yards are asked about, never dropped silently', () => {
  const draft = run(E.createVNextDraft(), feature('fenced-yard'), feature('privacy-fence'));
  assert.equal(E.boardView(draft).total, 2, 'a fenced yard and a privacy fence stand together');
  assert.throws(() => E.setFeature(draft, 'unfenced-yard', true), (error) => error.code === 'conflicting_choice' && error.details.conflicts.length === 2);
  assert.deepEqual(board(E.setFeature(draft, 'unfenced-yard', true, { replace: true })).important, ['Unfenced Yard']);
});

test('add your own finds the existing feature first and keeps anything else as typed', () => {
  const start = E.createVNextDraft();
  const add = (text, category = 'comfort-character') => board(E.addOwnFeature(start, text, category)).important;
  assert.deepEqual(add('  walk-in CLOSET '), ['Walk-in Closet']);
  assert.deepEqual(add('primary ensuite'), ['Private Primary Bath']);
  assert.deepEqual(add('Reading nook'), ['Reading nook']);
  assert.deepEqual(add('Hardwood Floors'), ['Hardwood Floors']);
  assert.deepEqual([add('breakfast nook'), add('Natural light'), add('gas stove')], [['Eat-in Kitchen'], ['Natural Light'], ['Gas Cooking']], 'other names for the same thing');
  refused(() => add('Updated Bathrooms'), 'retired_identity');
  refused(() => add('commute'), 'invalid_value');
  refused(() => add('   '), 'invalid_value');
  refused(() => E.addOwnFeature(E.setGarageCapacity(start, '2'), 'No garage', 'indoor-outdoor'), 'conflicting_choice');
  const once = E.addOwnFeature(start, 'Reading nook', 'comfort-character');
  assert.equal(E.boardView(E.addOwnFeature(once, 'reading  NOOK', 'functionality')).total, 1);
  assert.equal(E.selectionsView(once).categories[4].others[0].label, 'Reading nook');
  assert.equal(E.planVNextConfirmation(once, null).priorities.features.customItems.find((i) => i.label === 'Reading nook').source, 'custom');
  assert.deepEqual(E.matchingFeatures('pantry').map((m) => m.label), ['Walk-in Pantry', 'Butler’s Pantry']);
});

test('the board: a move changes one chip’s level only; undo restores that chip only', () => {
  const start = run(E.createVNextDraft(), feature('fireplace'), feature('sunroom'), (d) => E.setEssential(d, 'budget', '350000'));
  const moved = run(start, (d) => E.moveChip(d, 'essential:budget', 'must'), (d) => E.moveChip(d, FIREPLACE, 'nice'));
  assert.deepEqual(board(moved), { must: ['Up to $350,000'], important: ['Sunroom'], nice: ['Fireplace'] });
  const snap = E.chipSnapshot(moved, FIREPLACE);
  const removed = E.moveChip(E.removeChip(moved, FIREPLACE), 'features:Sunroom', 'must');
  assert.deepEqual(board(E.restoreChip(removed, snap)), { must: ['Up to $350,000', 'Sunroom'], important: [], nice: ['Fireplace'] });
  assert.equal(E.boardView(E.removeChip(moved, 'essential:budget')).total, 2);
  refused(() => E.moveChip(start, FENCED, 'must'), 'not_in_collection');
  refused(() => E.moveChip(start, FIREPLACE, 'dontcare'), 'invalid_bucket');
  const fence = E.setFeature(start, 'fenced-yard', true);
  const swapped = E.setFeature(fence, 'unfenced-yard', true, { replace: true });
  refused(() => E.restoreChip(swapped, E.chipSnapshot(fence, FENCED)), 'conflicting_choice');
});

test('confirmed preferences keep their levels, uncounted numbers and everything Discovery does not ask', () => {
  const confirmed = doc({ [FIREPLACE]: 'must', 'location:Commute': 'must', 'location:Mature Trees': 'nice', 'features:Pantry': 'must' }, {
    lotSizeTarget: { value: '0.5', tier: 'dontcare' }, bathsMin: { value: '2', tier: 'nice' }, preferredPropertyTypes: { values: ['condo'], tier: 'must' }, unknownKey: { a: 1 },
  });
  const draft = E.createVNextDraft(confirmed);
  const view = E.boardView(draft);
  assert.deepEqual(view.uncounted.map((chip) => chip.label), ['0.5+ acres']);
  assert.deepEqual(board(draft), { must: ['Fireplace'], important: [], nice: ['2+ bathrooms', 'Mature Trees'] }, 'no Commute, no retired Pantry');
  refused(() => E.moveChip(draft, 'location:Commute', 'nice'), 'not_in_collection');
  const untouched = E.planVNextConfirmation(run(draft, (d) => E.choosePath(d, 'quick'), E.continueStage, E.continueStage), confirmed);
  assert.deepEqual([untouched.changes, untouched.priorities], [[], confirmed]);
  const edited = E.planVNextConfirmation(run(draft, (d) => E.setEssential(d, 'lotSizeTarget', '1'), (d) => E.setEssential(d, 'bathsMin', '3'), (d) => E.setEssential(d, 'sqftTarget', '1500')), confirmed).priorities;
  assert.deepEqual([edited.lotSizeTarget, edited.bathsMin, edited.sqftTarget], [{ value: '1', tier: 'dontcare' }, { value: '3', tier: 'nice' }, { value: '1500', tier: 'important' }]);
  assert.deepEqual([tier(edited, 'location:Commute'), tier(edited, 'features:Pantry'), edited.preferredPropertyTypes, edited.unknownKey], ['must', 'must', confirmed.preferredPropertyTypes, { a: 1 }]);
  assert.equal(E.planVNextConfirmation(E.moveChip(draft, 'essential:lotSizeTarget', 'nice'), confirmed).priorities.lotSizeTarget.tier, 'nice');
  // Taken off and chosen again: back at its own level.
  assert.equal(E.hasVNextChanges(run(draft, feature('fireplace', false), feature('fireplace'))), false);
});

test('a buyer’s own feature that shares a retired name can still be moved', () => {
  const confirmed = addCriterion(doc(), { categoryKey: 'features', label: 'Pantry', kind: 'check', source: 'custom' }, 'nice');
  const draft = E.moveChip(E.createVNextDraft(confirmed), 'features:Pantry', 'must');
  const { priorities } = E.planVNextConfirmation(draft, confirmed);
  assert.equal(tier(priorities, 'features:Pantry'), 'must');
  assert.deepEqual(priorities.features.customItems, confirmed.features.customItems);
});

test('competing edits are conflicts; everything else merges; both answers work', () => {
  const before = doc({ [FIREPLACE]: 'important', [FENCED]: 'nice' }, { budget: { value: '500000', tier: 'important' } });
  const draft = run(E.createVNextDraft(before, { lifestyle: ['gardening'], places: [] }), (d) => E.moveChip(d, FIREPLACE, 'must'), (d) => E.setEssential(d, 'budget', '600000'), (d) => E.setLifestyleAnswer(d, 'life-with-pets', true));
  const quiet = doc({ [FIREPLACE]: 'important', [FENCED]: 'must', 'location:No HOA': 'nice' }, { budget: { value: '500000', tier: 'must' } });
  const merged = E.planVNextConfirmation(draft, quiet, { lifestyle: ['gardening'] });
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual([tier(merged.priorities, FIREPLACE), tier(merged.priorities, FENCED), tier(merged.priorities, 'location:No HOA'), merged.priorities.budget], ['must', 'must', 'nice', { value: '600000', tier: 'must' }]);
  const now = doc({ [FIREPLACE]: 'nice', [FENCED]: 'nice' }, { budget: { value: '700000', tier: 'important' } });
  const saved = { lifestyle: ['quiet-secluded'], places: [] };
  for (const rebased of [draft, E.rebaseVNextDraft(draft, now, saved)]) {
    assert.deepEqual(E.planVNextConfirmation(rebased, now, saved).conflicts.map((c) => c.id).sort(), ['essential:budget', `feature:${FIREPLACE}`, 'lifestyle:lifestyle']);
    for (const [choice, expected] of [['keep_current', ['nice', '700000', undefined]], ['use_discovery', ['must', '600000', ['life-with-pets', 'gardening']]]]) {
      const settled = ['essential:budget', `feature:${FIREPLACE}`, 'lifestyle:lifestyle'].reduce((d, id) => E.resolveVNextConflict(d, id, choice, now, saved), rebased);
      const plan = E.planVNextConfirmation(settled, now, saved);
      assert.deepEqual(plan.conflicts, []);
      assert.deepEqual([tier(plan.priorities, FIREPLACE), plan.priorities.budget.value, plan.lifestyle], expected);
    }
  }
});

test('an edit elsewhere that contradicts a choice here is asked about', () => {
  const none = E.setGarageCapacity(E.createVNextDraft(doc()), 'none');
  const now = doc({ [GARAGE]: 'must' }, { garageSpacesMin: { value: '2', tier: 'nice' } });
  const [conflict] = E.planVNextConfirmation(none, now).conflicts;
  assert.equal(conflict.type, 'contradiction');
  let kept = none, mine = none;
  for (let i = 0; i < 3; i += 1) { const c = E.planVNextConfirmation(mine, now).conflicts[0]; if (c) mine = E.resolveVNextConflict(mine, c.id, 'use_discovery', now); }
  const plan = E.planVNextConfirmation(mine, now);
  assert.deepEqual([plan.conflicts, tier(plan.priorities, NO_GARAGE), tier(plan.priorities, GARAGE), plan.priorities.garageSpacesMin.value], [[], 'important', 'dontcare', '']);
  kept = E.resolveVNextConflict(kept, conflict.id, 'keep_current', now);
  assert.deepEqual(E.planVNextConfirmation(kept, now).changes, []);
  const both = doc({ [NO_GARAGE]: 'nice', [GARAGE]: 'nice' });
  assert.deepEqual(E.planVNextConfirmation(E.setFeature(E.createVNextDraft(both), 'fireplace', true), both).conflicts, [], 'a contradiction already confirmed blocks nothing');
});

test('planning again on its own result changes nothing', () => {
  const draft = run(E.createVNextDraft(), (d) => E.setGarageType(d, 'detached'), (d) => E.setGarageCapacity(d, '2'), feature('sunroom'), (d) => E.moveChip(d, 'features:Sunroom', 'nice'), (d) => E.addOwnFeature(d, 'Koi pond', 'indoor-outdoor'), (d) => E.setLifestyleAnswer(d, 'gardening', true), (d) => E.setPlaces(d, [{ label: 'Work', address: '1 Main St' }]));
  const plan = E.planVNextConfirmation(draft, null);
  const again = E.planVNextConfirmation(draft, plan.priorities, { lifestyle: plan.lifestyle, places: plan.places });
  assert.deepEqual([again.changes, again.conflicts, again.priorities], [[], [], plan.priorities]);
  assert.deepEqual(E.normalizeVNextDraft(JSON.parse(JSON.stringify(draft))), draft, 'stored and read back unchanged');
  assert.equal(JSON.stringify(plan.priorities).includes('Main St'), false, 'a place never enters the shared document');
});

test('rental and investment searches are refused, and nothing is planned for them', () => {
  for (const other of [{ searchType: 'rental' }, { searchType: 'rent_apartment' }, { searchType: 'investment' }, { searchType: 'purchase', onboardingSearchType: 'home_rent' }, { searchType: '', onboardingSearchType: 'apartment_rent' }]) {
    refused(() => E.createVNextDraft(other), 'not_home_buy');
    refused(() => E.rebaseVNextDraft(E.createVNextDraft(), other), 'not_home_buy');
    refused(() => E.planVNextConfirmation(E.createVNextDraft(), other), 'not_home_buy');
  }
  for (const buying of [null, {}, BUY, { searchType: 'buy' }]) assert.ok(E.createVNextDraft(buying));
});

test('Explore First is only for an invited co-buyer without priorities on a Home to Buy search', () => {
  const ok = { role: 'co_buyer', confirmed: null, organizerHomeToBuy: true };
  assert.equal(E.exploreFirstAllowed(ok), true);
  for (const change of [{ role: 'owner' }, { role: 'realtor' }, { confirmed: BUY }, { organizerHomeToBuy: null }, { organizerHomeToBuy: false }]) assert.equal(E.exploreFirstAllowed({ ...ok, ...change }), false);
});

test('an unfinished V9 Discovery carries over with every choice, level, number and place', () => {
  const confirmed = doc({ [FIREPLACE]: 'nice', [FENCED]: 'must', 'location:Sidewalks': 'nice' }, { budget: { value: '400000', tier: 'must' } });
  let v9 = V9.createHomeDiscoveryDraft(confirmed);
  const preset = (id) => { v9 = V9.selectPreset(v9, id); };
  preset('lifestyle.walk-in-closet');
  v9 = V9.moveCollectionItem(v9, FIREPLACE, 'must');
  v9 = V9.removeCollectionItem(v9, FENCED);
  v9 = V9.addCustomFeature(v9, 'Koi pond');
  v9 = V9.setSearchEssential(v9, 'bedsMin', { value: '3', firm: true });
  v9 = V9.setNeighborhoodPreference(v9, 'No HOA', { selected: true, tier: 'nice' });
  v9 = V9.setImportantDestinations(v9, [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 30 }]);
  v9 = V9.setNeighborhoodSettings(v9, ['small_town', 'suburban', 'suburbs', 'rural', 'urban']);
  v9 = V9.setDiscoveryStep(v9, 4);
  const draft = E.rebaseVNextDraft(E.upgradeToVNextDraft(v9), confirmed, {});
  const [old, next] = [V9.planHomeDiscoveryConfirmation(v9, confirmed), E.planVNextConfirmation(draft, confirmed)];
  assert.deepEqual(next.conflicts, []);
  for (const key of [FIREPLACE, FENCED, 'location:Sidewalks', 'location:No HOA', 'features:Walk-in Closets', 'features:Koi pond']) assert.equal(tier(next.priorities, key), tier(old.priorities, key), key);
  assert.deepEqual([next.priorities.bedsMin, next.priorities.budget, next.priorities.discoveryContext, next.places], [old.priorities.bedsMin, old.priorities.budget, old.priorities.discoveryContext, old.privateContext.importantDestinations]);
  assert.deepEqual([draft.path, draft.progress.stage], [null, 'basics'], 'the person still picks a path');
  assert.equal(E.continueStage(E.choosePath(draft, 'quick')).progress.stage, 'selections');
  const late = E.upgradeToVNextDraft(V9.setDiscoveryStep(v9, 6));
  assert.equal(E.continueStage(E.choosePath(late, 'quick')).progress.stage, 'rank');
  const full = E.continueStage(E.choosePath(late, 'full'));
  assert.deepEqual([full.progress.stage, E.continueStage(full).progress.stage], ['lifestyle', 'rank']);
  refused(() => E.upgradeToVNextDraft({ version: 3 }), 'unsupported_draft');
  refused(() => E.upgradeToVNextDraft({ version: 4, experience: 'home_rent' }), 'unsupported_draft');
});

test('a malformed stored draft is cleaned, never trusted', () => {
  const draft = E.normalizeVNextDraft({ version: 4, path: 'explore_first', progress: { stage: 'personality', visited: ['x'] }, choices: { 'rent:Pets': { selected: true }, 'features:Pantry': { selected: true }, 'features:Sunroom': { selected: true, level: 'huge' }, 'location:Commute': { selected: true } },
    essentials: { budget: { value: 'lots', level: 'must' }, other: { value: '1' } }, lifestyle: ['gardening', 'gardening', 'nope'], places: [{ label: '', address: 'x' }], team: ['x'], basis: { levels: { 'features:Sunroom': 'odd' } } });
  assert.deepEqual([draft.path, draft.progress.stage, Object.keys(draft.choices), draft.choices['features:Sunroom'].level, draft.essentials, draft.lifestyle, draft.places, draft.team, draft.basis.levels], [null, 'basics', ['features:Sunroom'], null, { budget: { level: 'must' } }, ['gardening'], [], [], {}]);
  assert.ok(E.boardView(draft));
});

test('More options: text only, on both paths, never chosen or suggested into place', () => {
  const full = run(E.createVNextDraft(), (d) => E.choosePath(d, 'full'), (d) => E.setLifestyleAnswer(d, 'raising-a-family', true));
  const all = (d) => E.selectionsView(d).categories.flatMap((c) => c.more);
  assert.equal(all(full).length, 38);
  assert.deepEqual(all(full).filter((o) => o.suggestedBy.length).map((o) => o.label), ['Mudroom', 'Playroom']);
  assert.deepEqual(all(E.choosePath(full, 'quick')).filter((o) => o.suggestedBy.length), []);
  assert.deepEqual([E.selectionsView(full).selectedCount, E.boardView(full).total], [0, 0]);
  const every = VNEXT_MORE_OPTIONS.filter((o) => o.id !== 'privacy-fence').reduce((d, { id }) => E.setFeature(d, id, true, { replace: true }), E.createVNextDraft());
  assert.equal(E.selectionsView(every).selectedCount, 37);
  assert.equal(computeMatch({ checks: {} }, E.planVNextConfirmation(every, null).priorities).selectedCount, 37, 'Match reads each one');
  // One home can have both, so nobody is made to choose; a yard can't be fenced and unfenced.
  const living = E.setFeature(E.setFeature(E.createVNextDraft(), 'open-concept-living', true), 'defined-living-spaces', true);
  assert.deepEqual([E.selectionsView(living).selectedCount, E.planVNextConfirmation(living, null).conflicts], [2, []]);
  for (const fence of ['fenced-yard', 'privacy-fence']) refused(() => E.setFeature(E.setFeature(E.createVNextDraft(), fence, true), 'unfenced-yard', true), 'conflicting_choice');
});

test('something a buyer already has is never offered, or counted, twice', () => {
  const own = addCriterion(doc(), { categoryKey: 'features', label: 'covered patio', kind: 'check', source: 'custom' }, 'must');
  const draft = E.createVNextDraft(own);
  const patio = E.selectionsView(draft).categories[3];
  assert.deepEqual([patio.more.find((o) => o.id === 'covered-patio').selected, patio.others, E.selectionsView(draft).selectedCount], [true, [], 1]);
  assert.equal(E.hasVNextChanges(E.setFeature(draft, 'covered-patio', true)), false);
  assert.equal(E.boardView(E.setFeature(draft, 'covered-patio', false)).total, 0);
  // Renovation Potential confirmed as the older home-condition choice.
  const condition = doc({}, { homeCondition: { values: ['Renovation Potential'], tier: 'important' } });
  const covered = E.createVNextDraft(condition);
  assert.equal(E.selectionsView(covered).categories[4].more.some((o) => o.id === 'renovation-potential'), false);
  assert.equal(E.hasVNextChanges(E.setFeature(covered, 'renovation-potential', true)), false);
  assert.equal(E.hasVNextChanges(E.addOwnFeature(covered, 'Renovation potential', 'comfort-character')), false);
});

const personality = (lifestyle, features = {}) => {
  const draft = Object.entries(features).reduce((d, [id, level]) => E.moveChip(E.setFeature(d, id, true), (vnextFeature(id) || vnextOption(id)).key, level), E.createVNextDraft());
  return calculateHomePersonality({ lifestyle, confirmed: E.planVNextConfirmation(draft, null).priorities });
};
const title = (...args) => homePersonalityView(personality(...args)).title;

test('Home Personality: the approved twelve, each reachable, none repeating the person back to themselves', () => {
  assert.deepEqual(PERSONALITY_ARCHETYPES.map((a) => a.title), ['The Rooted Home', 'Creative Nest', 'Gathering Place', 'Nature Seeker', 'Quiet Retreat', 'Urban Explorer', 'The Visionary', 'Everyday Ease', 'Community Connector', 'Open-Air Host', 'Everyday Sanctuary', 'Next Chapter']);
  const answers = new Set(VNEXT_LIFESTYLE.map((l) => l.id));
  const features = new Set([...VNEXT_FEATURES, ...VNEXT_MORE_OPTIONS].map((f) => f.id));
  for (const a of PERSONALITY_ARCHETYPES) {
    const signals = [...a.core, ...a.support];
    for (const id of [...signals, ...a.later]) assert.ok(answers.has(id) || features.has(id), `${a.key}: ${id}`);
    const lifestyle = signals.filter((id) => answers.has(id));
    const chosen = signals.filter((id) => features.has(id));
    const result = personality(lifestyle, Object.fromEntries(chosen.map((id) => [id, 'important'])));
    assert.equal(result.key, a.key);
    const view = homePersonalityView(result);
    assert.ok(view.themes.length >= 1 && view.themes.length <= 4 && result.mentions.length <= 8);
    assert.doesNotMatch(view.narrative, /you (chose|selected|picked)|undefined|\{/i);
    assert.ok(result.mentions.every((id) => [...lifestyle, ...chosen].includes(id)), 'only what was chosen');
  }
});

test('Home Personality: neighboring types stay distinct', () => {
  assert.equal(title(['quiet-secluded'], { 'low-traffic-street': 'must', 'wooded-lot': 'important' }), 'Quiet Retreat');
  assert.equal(title(['peaceful-retreat', 'enjoying-time-alone'], { 'soaking-tub': 'important' }), 'Everyday Sanctuary');
  assert.equal(title(['crafting-making'], { workshop: 'important' }), 'Creative Nest');
  assert.equal(title(['home-improvement'], { 'renovation-potential': 'important', workshop: 'important' }), 'The Visionary');
  assert.equal(title(['connected-community'], { sidewalks: 'important', 'walkable-neighborhood': 'important' }), 'Community Connector');
  assert.equal(title(['active-downtown', 'walking-local-businesses'], { 'walkable-neighborhood': 'important' }), 'Urban Explorer');
});

test('Home Personality: strength decides, a few telling choices beat many loose ones, and mixed answers are both heard', () => {
  const both = (dining, tub) => title([], { 'dedicated-dining-room': dining, 'guest-bedroom': dining, 'soaking-tub': tub, 'walk-in-closet': tub });
  assert.deepEqual([both('must', 'nice'), both('nice', 'must')], ['Gathering Place', 'Everyday Sanctuary']);
  const loose = Object.fromEntries(['main-floor-bedroom', 'ample-kitchen-cabinetry', 'central-air-conditioning', 'energy-efficient-home', 'linen-storage', 'no-hoa', 'double-vanity', 'mudroom'].map((id) => [id, 'nice']));
  assert.equal(title(['wildlife-nature'], { ...loose, 'nearby-parks-trails': 'must' }), 'Nature Seeker');
  const mixed = personality(['holidays-parties', 'peaceful-retreat'], { 'dedicated-dining-room': 'must', 'private-primary-bath': 'important' });
  assert.equal(homePersonalityView(mixed).narrative, 'You picture a home where the door is open, with room for celebrations and quiet moments. A real dining room would make it easy to say “stay a little longer.” A private bath off the bedroom would round out the picture.');
  assert.deepEqual(homePersonalityView(mixed).themes, ['Good company', 'Everyday comfort']);
  assert.deepEqual(personality(['gardening', 'wildlife-nature']), personality(['wildlife-nature', 'gardening']), 'the order of answering does not matter');
  const figma = homePersonalityView(personality(['working-from-home', 'crafting-making', 'gardening'], { 'dedicated-home-office': 'must', 'flexible-bonus-room': 'important', 'garden-space': 'important' }));
  assert.deepEqual([figma.title, [...figma.themes].sort()], ['Creative Nest', ['Focus & recharge', 'Room to grow', 'Space to make']]);
});

test('Home Personality: little to go on, life stages and accessibility give the neutral result, never a guess', () => {
  const later = VNEXT_LIFESTYLE.filter((l) => l.group === 'family-future').map((l) => l.id);
  for (const result of [calculateHomePersonality(), personality(later), personality(['life-with-pets'], { 'fenced-yard': 'important' }), personality(later, { 'accessibility-features': 'must' })]) {
    assert.deepEqual(result, { key: 'vision-in-the-making', themes: [], mentions: [], ruleVersion: 1 });
    assert.deepEqual([homePersonalityView(result).title, homePersonalityView(result).neutral], ['A vision in the making', true]);
  }
  const next = personality(later, { 'flexible-bonus-room': 'important', 'main-floor-bedroom': 'important' });
  assert.equal(next.key, 'next-chapter');
  assert.ok(!next.mentions.some((id) => later.includes(id)));
  const used = JSON.stringify([PERSONALITY_ARCHETYPES, PERSONALITY_THEMES]);
  assert.doesNotMatch(used, /accessibility/);
  assert.doesNotMatch(JSON.stringify(PERSONALITY_ARCHETYPES.map((a) => [a.lead, a.leadWith, a.close])), /famil|kids|child|aging|older|retire|parent|disab/i);
  assert.equal(homePersonalityView({ key: 'from-the-future' }), null);
  assert.equal(NEUTRAL_PERSONALITY.title, 'A vision in the making');
});

test('only the VNext screens, Home Discovery’s own route and the Realtor’s wording of priorities use the engine; nothing in it logs, routes or reads a flag', () => {
  const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => /\.jsx?$/.test(f)).map((f) => `${dir}/${f}`);
  const users = files('src').filter((f) => !/\/(homeDiscoveryVNext\w*|homeVision|featureFlags)\.js$|\/discovery-vnext\//.test(f)).filter((file) => /homeDiscoveryVNext(?!Enabled)/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(users, ['src/lib/realtorPerspectives.js', 'src/app/discovery/page.js']);
  for (const file of ['src/lib/homeDiscoveryVNextDraft.js', 'src/lib/homeDiscoveryVNextPersonality.js', 'src/lib/supabase/homeDiscoveryVNext.js']) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /console\.|fetch\(|\/api\/|process\.env|localStorage/, file);
  }
});
