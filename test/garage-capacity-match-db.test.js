// Minimum garage spaces against a real Postgres (docs/garage-capacity-match.md):
// the participant's own Match (computeMatch) and the co-buyer Compare
// projection (resolve_cobuyer_compare_perspectives) agree for every capacity
// reading and every overlapping garage combination, for both buyers; the
// operator check reads the migration before and after; the migration is
// re-runnable and its rollback restores the previous scorer; and a Discovery
// draft persists and confirms the requirement for its own participant only.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import { selectPreset, setSearchEssential } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities,
} = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, loadHomeDiscoveryDraft, openHomeDiscoveryDraft, updateHomeDiscoveryDraft,
} = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const MIGRATION = 'supabase/migrations/2026-12-10-garage-capacity-match.sql';
// The scorer after it (No garage, No basement) is left out of this production path.
const LATER_SCORER = 'supabase/migrations/2026-12-25-no-garage-no-basement-match.sql';
const COMMUTE_SCORER = 'supabase/migrations/2026-12-31-home-to-buy-commute.sql';
const PREVIOUS = 'supabase/migrations/2026-11-16-home-facts-match-fulfillment.sql';
const CHECK = readFileSync(new URL('../supabase/garage-capacity-match-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');

let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.garage@example.com', firstName: 'Owner' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.garage@example.com', firstName: 'CoBuyer' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.garage@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
  ids.homes = {};
  for (const [name, facts] of Object.entries(GRID)) {
    const inserted = await db.clientFor(ids.owner).from('homes').insert({ user_id: ids.owner, search_id: ids.search, address: `${name} Garage Ln, Royal Oak, MI`, ...facts }).select('id').single();
    assert.equal(inserted.error, null, name);
    ids.homes[name] = inserted.data.id;
  }
});
after(() => db?.drop());

const GRID = {
  exact: { garage_spaces: '2' },
  above: { garage_spaces: '3' },
  below: { garage_spaces: '1' },
  decimal: { garage_spaces: '2.5' },
  lowerBound: { garage_spaces: '3+' },
  orMore: { garage_spaces: '2 or more' },
  zero: { garage_spaces: '0' },
  noneText: { garage_spaces: 'No garage' },
  typeNone: { garage_type: 'none' },
  unknown: {},
  attachedNoCount: { garage_type: 'attached' },
  detachedTwo: { garage_type: 'detached', garage_spaces: '2' },
  attachedThree: { garage_type: 'attached', garage_spaces: '3' },
  contradictionNone: { garage_type: 'none', garage_spaces: '2' },
  contradictionZero: { garage_type: 'attached', garage_spaces: '0' },
  range: { garage_spaces: '1-2' },
};

const purchase = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
const garage = (priorities, tier, preference) => {
  const next = addCriterion(priorities, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, tier);
  return preference ? setGaragePreference(next, preference) : next;
};
const capacity = (priorities, value, tier) => ({ ...priorities, garageSpacesMin: { value, tier } });

const SCENARIOS = {
  'capacity 2, Must Have': capacity(purchase(), '2', 'must'),
  'capacity 4, Important (lower bounds below it are Unknown)': capacity(purchase(), '4', 'important'),
  'Garage Any Important + capacity 2 Must Have (counted once)': capacity(garage(purchase(), 'important'), '2', 'must'),
  'Garage Any Must Have + capacity 3 Nice (both scored)': capacity(garage(purchase(), 'must'), '3', 'nice'),
  'Garage Attached Important + capacity 2 Must Have': capacity(garage(purchase(), 'important', 'attached'), '2', 'must'),
  'Garage Detached Nice + capacity 1 Important': capacity(garage(purchase(), 'nice', 'detached'), '1', 'important'),
  'capacity not selected + Garage Any': capacity(garage(purchase(), 'important'), '2', 'dontcare'),
  'existing document: Garage Detached Must Have, no capacity key': garage(purchase(), 'must', 'detached'),
};

// Both scorers for one participant: their own Match and the other participant's Compare view.
async function bothScorers(viewerId, subjectId, label) {
  const priorities = normalizePriorities(await resolvePriorities(db.clientFor(subjectId), { id: ids.search }, subjectId));
  const homes = await getHomesForUser(db.clientFor(subjectId), subjectId, ids.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(viewerId), { id: ids.search }, Object.values(ids.homes));
  const out = {};
  for (const [name, id] of Object.entries(ids.homes)) {
    const own = computeMatch(homes.find((home) => home.id === id), priorities);
    const other = projected.get(id).match;
    assert.deepEqual([other?.pct ?? null, other?.selectedCount ?? 0, other?.evaluatedCount ?? 0], [own?.pct ?? null, own?.selectedCount ?? 0, own?.evaluatedCount ?? 0], `${label}: ${name}`);
    out[name] = own;
  }
  return out;
}

dbTest('individual Match and co-buyer Compare agree for every capacity reading and garage combination, for both buyers', async () => {
  for (const [label, priorities] of Object.entries(SCENARIOS)) {
    await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, priorities);
    await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, priorities);
    const owner = await bothScorers(ids.coBuyer, ids.owner, `owner · ${label}`);
    await bothScorers(ids.owner, ids.coBuyer, `co-buyer · ${label}`);
    if (label === 'capacity 2, Must Have') {
      const pcts = Object.fromEntries(Object.entries(owner).map(([name, match]) => [name, match.pct]));
      assert.deepEqual(pcts, {
        exact: 100, above: 100, below: 50, decimal: 100, lowerBound: 100, orMore: 100, zero: 0, noneText: 0, typeNone: 0,
        unknown: null, attachedNoCount: null, detachedTwo: 100, attachedThree: 100, contradictionNone: null, contradictionZero: null, range: null,
      });
    }
    if (label.startsWith('capacity 4')) assert.equal(owner.lowerBound.evaluatedCount, 0, '3+ against 4 is Unknown');
    if (label.includes('counted once')) assert.equal(owner.typeNone.selectedCount, 1);
    if (label.includes('both scored')) assert.equal(owner.exact.selectedCount, 2);
  }
});

dbTest('the operator check, a re-run, and the rollback to the previous scorer', () => {
  const fresh = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => ![MIGRATION, LATER_SCORER, COMMUTE_SCORER].includes(step.file)) });
  try {
    const owner = fresh.createUser({ email: 'check.garage@example.com' });
    const search = fresh.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
    fresh.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${owner}', '{"searchType":"purchase","exterior":{"tiers":{"Garage":"must"}}}')`);
    const preferencesBefore = fresh.admin('select priorities from public.search_member_priorities');
    const before = fresh.admin(CHECK);
    assert.deepEqual(before.filter((row) => row.phase === 'preflight' && row.ok !== true), [], 'preflight passes on the 2026-11-16 scorer');
    assert.match(before.find((row) => row.check_name.startsWith('scorer is')).detail, /2026-11-16/);
    assert.ok(before.filter((row) => row.phase === 'verification').some((row) => row.ok === false), 'not applied yet');
    assert.deepEqual(before.filter((row) => row.phase === 'info').map((row) => row.detail), ['0', '0']);

    assert.equal(fresh.applyFile(MIGRATION).error, null);
    assert.equal(fresh.applyFile(MIGRATION).error, null, 're-running is harmless');
    const after = fresh.admin(CHECK);
    assert.deepEqual(after.filter((row) => row.phase !== 'info' && row.ok !== true), [], 'every check passes after applying');
    assert.deepEqual(fresh.admin('select priorities from public.search_member_priorities'), preferencesBefore, 'no preference is rewritten');

    assert.equal(fresh.applyFile(PREVIOUS).error, null, 'rollback: re-apply the previous scorer');
    const rolledBack = fresh.admin(CHECK);
    assert.match(rolledBack.find((row) => row.check_name.startsWith('scorer is')).detail, /2026-11-16/);
    assert.ok(rolledBack.filter((row) => row.phase === 'verification').some((row) => row.ok === false));
  } finally {
    fresh.drop();
  }
});

dbTest('a Discovery draft persists the minimum, confirms it for its own participant only, and both scorers then agree', async () => {
  const base = garage(purchase(), 'important', 'attached');
  await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, base);
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, purchase());
  const ownerBefore = db.admin(`select priorities from public.search_member_priorities where user_id = '${ids.owner}'`)[0].priorities;

  await openHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer);
  await updateHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer, (d) => setSearchEssential(d, 'garageSpacesMin', { value: '2', firm: true }));
  await updateHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer, (d) => selectPreset(d, 'additional.detached-garage'));
  // Before confirmation nothing reaches Match.
  assert.equal((await resolvePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer)).garageSpacesMin, undefined);
  const resumed = await openHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer);
  assert.deepEqual(resumed.draft.essentials.garageSpacesMin, { value: '2', firm: true }, 'persisted');

  const { revision } = await loadHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer);
  const result = await confirmHomeDiscoveryDraft(db.clientFor(ids.coBuyer), ids.search, ids.coBuyer, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  const coBuyerPrefs = db.admin(`select priorities from public.search_member_priorities where user_id = '${ids.coBuyer}'`)[0].priorities;
  assert.deepEqual(coBuyerPrefs.garageSpacesMin, { value: '2', tier: 'must' });
  assert.equal(coBuyerPrefs.exterior.garagePreference, 'detached');
  assert.deepEqual(db.admin(`select priorities from public.search_member_priorities where user_id = '${ids.owner}'`)[0].priorities, ownerBefore, 'the owner is untouched');

  const coBuyer = await bothScorers(ids.owner, ids.coBuyer, 'co-buyer after Discovery');
  assert.deepEqual(coBuyer.detachedTwo.allSelected.map((c) => [c.key, c.met]), [['garageSpacesMin', true], ['exterior:Garage', true]]);
  await bothScorers(ids.coBuyer, ids.owner, 'owner after the co-buyer’s Discovery');
});
