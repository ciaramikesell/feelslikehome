// "None" for garage and basement: wanting a home without one
// (docs/no-garage-no-basement-match.md). The facts' readings, the buyer's own
// Match, and choosing, ranking, saving and showing it. The database scorer is
// checked by no-garage-no-basement-match-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';

import { homeFactAnswer, PRE_FULFILLMENT_FACT_RULES } from '../src/lib/homeFactCriteria.js';
import { computeMatch } from '../src/lib/matching.js';
import { criterionResolution } from '../src/lib/matchCriteria.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { homeProfileView, addProfilePreset, startProfileEdit } from '../src/lib/homeProfile.js';
import { priorityText } from '../src/lib/homeDiscoveryFlow.js';
import {
  addCustomFeature, basicsFeaturesView, createHomeDiscoveryDraft, discoveryGalleryView, discoveryPrioritiesView, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation,
  removeCollectionItem, selectPreset, setDiscoveryPriority, setGarageChoice, setGarageType, setSearchEssential, toggleBasement, undoCollectionRemoval,
} from '../src/lib/homeDiscoveryDraft.js';

const GARAGE = 'exterior:No Garage';
const BASEMENT = 'features:No Basement';
const start = (confirmed = null) => createHomeDiscoveryDraft(confirmed);
const roundTrip = (draft) => normalizeHomeDiscoveryDraft(JSON.parse(JSON.stringify(draft)));
const plan = (draft, confirmed = null) => planHomeDiscoveryConfirmation(draft, confirmed);
const listed = (draft, confirmed = null) => discoveryPrioritiesView(draft, confirmed).map((entry) => priorityText(entry));
const capacityOf = (draft) => plan(draft).priorities.garageSpacesMin?.value ?? '';
const buyer = (...wants) => wants.reduce((p, [categoryKey, label, tier]) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier), normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }));
const stored = (document) => JSON.parse(JSON.stringify(document));

test('garage facts: only a confirmed absence is Yes, any confirmed garage is No, silence and contradictions are Unknown', () => {
  for (const [home, answer] of [
    [{ garageType: 'none' }, true], [{ garageSpaces: '0' }, true], [{ garageSpaces: 'No garage' }, true], [{ garageType: 'none', garageSpaces: '0' }, true],
    [{ garageType: 'attached' }, 'no'], [{ garageType: 'detached' }, 'no'], [{ garageSpaces: '2' }, 'no'], [{ garageSpaces: '3+' }, 'no'],
    [{}, undefined], [{ garageSpaces: '' }, undefined], [{ garageSpaces: '1-2' }, undefined], [{ garageSpaces: 'No garage, 2 carport' }, undefined],
    [{ garageType: 'none', garageSpaces: '2' }, undefined], [{ garageType: 'attached', garageSpaces: '0' }, undefined],
  ]) {
    // The buyer's garage type never bears on wanting none.
    for (const garagePreference of ['any', 'attached', 'detached']) assert.equal(homeFactAnswer(home, GARAGE, { garagePreference }), answer, JSON.stringify(home));
  }
});

test('basement facts: every condition × style', () => {
  const styles = [undefined, 'none', 'traditional', 'gardenview', 'walkout'];
  const expected = {
    undefined: [undefined, true, 'no', 'no', 'no'],
    none: [true, true, undefined, undefined, undefined],
    unfinished: ['no', undefined, 'no', 'no', 'no'],
    partially_finished: ['no', undefined, 'no', 'no', 'no'],
    finished: ['no', undefined, 'no', 'no', 'no'],
  };
  for (const [condition, row] of Object.entries(expected)) {
    styles.forEach((basementStyle, i) => assert.equal(homeFactAnswer({ basementCondition: condition === 'undefined' ? undefined : condition, basementStyle }, BASEMENT), row[i], `${condition} / ${basementStyle}`));
  }
  // Notes alone confirm nothing.
  assert.equal(homeFactAnswer({ basementNotes: 'No basement mentioned' }, BASEMENT), undefined);
});

test('Match: met, missed and Unknown, with the fact as the reason; the buyer’s own answer comes first', () => {
  const priorities = buyer(['exterior', 'No Garage', 'must'], ['features', 'No Basement', 'nice']);
  const read = (home) => Object.fromEntries(computeMatch({ price: 1, ...home }, priorities).allSelected.map((c) => [c.key, c.evaluated ? [c.met, c.detail] : null]));
  assert.deepEqual(read({ garageType: 'none', basementCondition: 'none' }), { [GARAGE]: [true, 'No garage'], [BASEMENT]: [true, 'No basement'] });
  assert.deepEqual(read({ garageType: 'attached', garageSpaces: '2', basementStyle: 'walkout' }), { [GARAGE]: [false, '2-car attached garage'], [BASEMENT]: [false, 'Has a basement'] });
  assert.deepEqual(read({}), { [GARAGE]: null, [BASEMENT]: null });
  assert.equal(computeMatch({ price: 1 }, priorities).pct, null, 'Unknown is never scored');
  assert.deepEqual(read({ garageType: 'none', basementCondition: 'none', checks: { [GARAGE]: 'no', [BASEMENT]: 'no' } }), { [GARAGE]: [false, 'No'], [BASEMENT]: [false, 'No'] });
  // Must Have weighs 4, Nice to Have 1, as everywhere.
  assert.equal(computeMatch({ price: 1, garageType: 'none', basementCondition: 'finished' }, priorities).pct, 80);
  assert.deepEqual(criterionResolution({ garageType: 'none' }, GARAGE, 'purchase').link, ['hf-garageType', 'Garage']);
  // A home from a database older than these facts' rules answers nothing.
  assert.equal(homeFactAnswer({ garageType: 'none', matchFactRules: PRE_FULFILLMENT_FACT_RULES }, GARAGE), undefined);
  // Someone with neither preference is scored exactly as before.
  assert.equal(computeMatch({ price: 1, garageType: 'none', basementCondition: 'none' }, buyer()), null);
});

test('garage None: replaces a capacity and a type; anything else replaces it; Any is no preference', () => {
  const garage = setGarageType(setGarageChoice(start(), '2'), 'attached');
  const none = roundTrip(setGarageChoice(garage, 'none'));
  assert.deepEqual(basicsFeaturesView(none), { garageNone: true, garageType: null, garageAny: false, basement: [], yard: [] });
  assert.deepEqual([plan(none).priorities.exterior.tiers, capacityOf(none), listed(none)], [{ 'No Garage': 'important' }, '', ['No garage']]);
  // Moving on returns the type None had just replaced (arrow keys pass through None).
  const back = setGarageChoice(none, '1.5');
  assert.deepEqual([basicsFeaturesView(back).garageNone, basicsFeaturesView(back).garageType, capacityOf(back)], [false, 'attached', '1.5']);
  assert.equal(basicsFeaturesView(setGarageChoice(none, null)).garageType, 'attached');
  // A type taken back before None is not brought back by it.
  const either = setGarageChoice(setGarageChoice(setGarageType(garage, null), 'none'), '1');
  assert.equal(basicsFeaturesView(either).garageType, null);
  // Nothing before: Any after None leaves nothing at all.
  const any = setGarageChoice(setGarageChoice(start(), 'none'), null);
  assert.deepEqual([plan(any).changes, listed(any)], [[], []]);
  // A type or a capacity set any other way replaces None too.
  assert.deepEqual(basicsFeaturesView(setGarageType(none, 'detached')).garageNone, false);
  assert.equal(basicsFeaturesView(setSearchEssential(none, 'garageSpacesMin', { value: '1' })).garageNone, false);
  assert.equal(basicsFeaturesView(setSearchEssential(none, 'garageSpacesMin', { value: '' })).garageNone, true);
  assert.deepEqual(setGarageChoice(none, 'none'), none);
});

test('basement None: exclusive with Full, Finished and Walkout, and with Any', () => {
  let draft = ['full', 'walkout', 'none'].reduce(toggleBasement, start());
  assert.deepEqual(basicsFeaturesView(draft).basement, ['none']);
  assert.deepEqual([plan(roundTrip(draft)).priorities.features.tiers, listed(draft)], [{ 'No Basement': 'important' }, ['No basement']]);
  draft = toggleBasement(draft, 'finished');
  assert.deepEqual(basicsFeaturesView(draft).basement, ['finished']);
  draft = toggleBasement(toggleBasement(draft, 'none'), null);
  assert.deepEqual([basicsFeaturesView(draft).basement, plan(draft).changes], [[], []]);
});

test('ranked like any preference, shown in the Home Profile, and never on Step 2; no preference shows nowhere', () => {
  let draft = toggleBasement(setGarageChoice(start(), 'none'), 'none');
  assert.deepEqual(discoveryPrioritiesView(draft, null).map((entry) => [entry.label, entry.level, entry.kind]), [['No garage', 'important', 'basics'], ['No basement', 'important', 'basics']]);
  assert.deepEqual(discoveryGalleryView(draft).others, []);
  draft = setDiscoveryPriority(setDiscoveryPriority(draft, GARAGE, 'must'), BASEMENT, 'nice');
  const document = stored(plan(roundTrip(draft)).priorities);
  assert.deepEqual([document.exterior.tiers, document.features.tiers], [{ 'No Garage': 'must' }, { 'No Basement': 'nice' }]);
  const names = (doc) => homeProfileView(doc, null).collection.flatMap((bucket) => bucket.items.map((item) => `${bucket.key}: ${item.displayLabel}`));
  assert.deepEqual(names(document), ['must: No garage', 'nice: No basement']);
  assert.deepEqual(names(stored(plan(start()).priorities)), []);
  // A returning buyer sees it selected; confirming again changes nothing.
  const again = start(document);
  assert.deepEqual([basicsFeaturesView(again).garageNone, basicsFeaturesView(again).basement, plan(again, document).changes], [true, ['none'], []]);
  // Removed from the review and undone.
  assert.deepEqual(plan(undoCollectionRemoval(removeCollectionItem(again, GARAGE), GARAGE), document).changes, []);
});

test('a confirmed garage or basement is replaced only by choosing None, and comes back undoably', () => {
  const confirmed = stored({ ...buyer(['exterior', 'Garage', 'must'], ['features', 'Finished basement', 'nice']), garageSpacesMin: { value: '2', tier: 'must' } });
  assert.deepEqual(plan(start(confirmed), confirmed).priorities, confirmed);
  const none = setGarageChoice(start(confirmed), 'none');
  const { priorities } = plan(none, confirmed);
  assert.deepEqual([priorities.exterior.tiers.Garage ?? 'dontcare', priorities.exterior.tiers['No Garage'], priorities.garageSpacesMin.value, priorities.features.tiers['Finished basement']], ['dontcare', 'important', '', 'nice']);
  assert.equal(computeMatch({ price: 1, garageType: 'none' }, priorities).allSelected.filter((c) => /arage/.test(c.key)).length, 1, 'counted once');
  assert.deepEqual(plan(setGarageChoice(none, '2'), confirmed).priorities.exterior.tiers.Garage, 'must', 'its level is kept');
});

test('elsewhere, None beside its opposite is refused with a reason, never decided silently', () => {
  const refuse = (operation) => { try { operation(); } catch (error) { return error.message; } return null; };
  const both = /can’t both be chosen/;
  assert.match(refuse(() => addProfilePreset(startProfileEdit(buyer(['exterior', 'Garage', 'must'])), 'additional.no-garage')), both);
  assert.match(refuse(() => addProfilePreset(startProfileEdit(buyer(['exterior', 'No Garage', 'must'])), 'additional.attached-garage')), both);
  assert.match(refuse(() => addCustomFeature(toggleBasement(start(), 'full'), 'No basement')), both);
  assert.match(refuse(() => selectPreset(toggleBasement(start(), 'none'), 'additional.walkout-basement')), both);
  assert.match(refuse(() => addProfilePreset(startProfileEdit({ ...buyer(), garageSpacesMin: { value: '2', tier: 'must' } }), 'additional.no-garage')), /minimum garage capacity/);
  assert.match(refuse(() => selectPreset(selectPreset(start(), 'outdoor.fenced-yard'), 'outdoor.unfenced-yard')), /fenced yard/);
  // Saved separately in two places: both are shown, and confirming changes neither.
  const clash = stored({ ...buyer(['exterior', 'No Garage', 'must'], ['features', 'No Basement', 'must'], ['features', 'Full Basement', 'nice']), garageSpacesMin: { value: '2', tier: 'must' } });
  assert.deepEqual([basicsFeaturesView(start(clash)).garageNone, basicsFeaturesView(start(clash)).basement], [true, ['none', 'full']]);
  assert.deepEqual(plan(start(clash), clash).changes, []);
});

test('typed in "Add your own": the same preference, not a duplicate; a feature typed before this existed stays the buyer’s own', () => {
  assert.deepEqual(Object.keys(addCustomFeature(start(), 'no garage').collection), [GARAGE]);
  assert.deepEqual(Object.keys(addCustomFeature(start(), 'No Basement').collection), [BASEMENT]);
  const own = stored(addCriterion(buyer(), { categoryKey: 'features', label: 'No basement', kind: 'check', source: 'custom' }, 'must'));
  assert.deepEqual(basicsFeaturesView(start(own)).basement, ['none']);
  assert.deepEqual(plan(start(own), own).priorities, own);
  assert.equal(homeFactAnswer({ basementCondition: 'none' }, 'features:No basement'), undefined, 'answered as before');
});
