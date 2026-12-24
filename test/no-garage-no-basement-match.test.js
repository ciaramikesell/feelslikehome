// "None" for garage and basement: wanting a home without one
// (docs/no-garage-no-basement-match.md). The facts' readings, the buyer's own
// Match, and rental / investment searches left as they were. Nothing offers
// either one yet. The database scorer is checked by no-garage-no-basement-match-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';

import { homeFactAnswer, homeFactContext, PRE_FULFILLMENT_FACT_RULES } from '../src/lib/homeFactCriteria.js';
import { computeMatch } from '../src/lib/matching.js';
import { criterionResolution } from '../src/lib/matchCriteria.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';

const GARAGE = 'exterior:No Garage';
const BASEMENT = 'features:No Basement';
const buyer = (...wants) => wants.reduce((p, [categoryKey, label, tier]) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier), normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }));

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

test('rental and investment searches: the same words are still answered only by the person, as before', () => {
  const home = { price: 1, garageType: 'none', basementCondition: 'none' };
  for (const searchType of ['rental', 'investment', 'rent_home']) {
    const own = ['exterior:No Garage', 'features:No Basement'].reduce((p, key) => addCriterion(p, { categoryKey: key.split(':')[0], label: key.split(':')[1], kind: 'check', source: 'custom' }, 'must'), normalizePriorities({ searchType }));
    assert.equal(homeFactAnswer(home, GARAGE, homeFactContext(own)), undefined);
    const match = computeMatch(home, own);
    assert.deepEqual([match.pct, match.selectedCount, match.evaluatedCount], [null, 2, 0], searchType);
    assert.equal(computeMatch({ ...home, checks: { [GARAGE]: true, [BASEMENT]: 'no' } }, own).pct, 50, searchType);
    assert.equal(criterionResolution(home, GARAGE, searchType, homeFactContext(own)).link, null);
  }
});

test('"no basement" typed in other words before this existed is answered as before', () => {
  assert.equal(homeFactAnswer({ basementCondition: 'none' }, 'features:No basement'), undefined);
});
