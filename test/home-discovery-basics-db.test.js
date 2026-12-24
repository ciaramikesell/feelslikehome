// Home Discovery V9 — The Basics' garage, basement and yard, and Nearby Parks
// & Trails, against real Postgres: a buyer's own Match (computeMatch) and the
// co-buyer Compare scorer (SQL) must agree on Yes, No and Unknown for every
// home. No migration: these are existing scoring semantics.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { createHomeDiscoveryDraft, planHomeDiscoveryConfirmation, selectPreset, setDiscoveryPriority, setGarageType, setSearchEssential, toggleBasement, toggleYard } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities, saveHomePersonalState } = await import('../src/lib/supabase/collaboration.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.basics@example.com', firstName: 'Ciara', lastName: 'M' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.basics@example.com', firstName: 'Andrew', lastName: 'M' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.basics@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
});
after(() => db?.drop());

const NO = 'no';
const YARD = ['exterior:Unfenced Yard', 'exterior:Fenced yard', 'exterior:Privacy Fencing', 'features:Full Basement', 'location:Parks nearby'];
// Shared facts, and the co-buyer's own answers, per home.
const HOMES = {
  silent: [{}, {}],
  confirmedYes: [{ garage_type: 'attached', garage_spaces: '1.5', basement_condition: 'finished' }, Object.fromEntries(YARD.map((key) => [key, true]))],
  confirmedNo: [{ garage_type: 'none', garage_spaces: '0', basement_condition: 'none', basement_style: 'none' }, Object.fromEntries(YARD.map((key) => [key, NO]))],
  historicalFalse: [{ garage_spaces: '1' }, Object.fromEntries(YARD.map((key) => [key, false]))],
  fencedOnly: [{ garage_type: 'detached', garage_spaces: '2.5' }, { 'exterior:Fenced yard': true }],
};
const homeIds = {};

async function agree(draft) {
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, priorities);
  const stored = normalizePriorities(await resolvePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer));
  const homes = await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(ids.owner), { id: ids.search }, Object.values(homeIds));
  const out = {};
  for (const [name, id] of Object.entries(homeIds)) {
    const own = computeMatch(homes.find((home) => home.id === id), stored);
    const other = projected.get(id).match;
    assert.deepEqual([other.pct, other.selectedCount, other.evaluatedCount], [own.pct, own.selectedCount, own.evaluatedCount], name);
    out[name] = Object.fromEntries(own.allSelected.map((item) => [item.key, item.evaluated ? item.met : null]));
  }
  return out;
}

dbTest('both scorers agree on every Basics choice and Nearby Parks & Trails: Yes, No and Unknown', async () => {
  for (const [name, [facts, checks]] of Object.entries(HOMES)) {
    const inserted = await db.clientFor(ids.owner).from('homes').insert({ user_id: ids.owner, search_id: ids.search, address: `10 ${name} Ln, Royal Oak, MI 48073`, price: '450000', ...facts }).select('id').single();
    assert.equal(inserted.error, null, name);
    homeIds[name] = inserted.data.id;
    const home = (await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search)).find((entry) => entry.id === homeIds[name]);
    await saveHomePersonalState(db.clientFor(ids.coBuyer), { ...home, checks }, ids.coBuyer, ids.search);
  }
  let draft = setSearchEssential(createHomeDiscoveryDraft(null), 'garageSpacesMin', { value: '1.5' });
  draft = toggleBasement(toggleBasement(setGarageType(draft, 'attached'), 'full'), 'finished');
  draft = selectPreset(toggleYard(draft, 'unfenced'), 'location.parks-trails');
  draft = setDiscoveryPriority(setDiscoveryPriority(draft, 'exterior:Unfenced Yard', 'must'), 'location:Parks nearby', 'nice');
  const first = await agree(draft);
  const keys = ['garageSpacesMin', 'exterior:Garage', 'features:Full Basement', 'features:Finished basement', 'exterior:Unfenced Yard', 'location:Parks nearby'];
  const pick = (name) => keys.map((key) => first[name][key]);
  assert.deepEqual(pick('silent'), [null, null, null, null, null, null], 'silence is Unknown, never absence');
  assert.deepEqual(pick('confirmedYes'), [true, true, true, true, true, true]);
  assert.deepEqual(pick('confirmedNo'), [false, false, false, false, false, false]);
  assert.deepEqual(pick('historicalFalse').slice(2), [null, null, null, null], 'an old blank toggle is not a No');
  assert.deepEqual(pick('fencedOnly'), [true, false, null, null, null, null], 'a fence confirmed elsewhere never answers Unfenced');

  const fences = await agree(toggleYard(toggleYard(createHomeDiscoveryDraft(null), 'fenced'), 'privacy'));
  assert.deepEqual([fences.fencedOnly['exterior:Fenced yard'], fences.fencedOnly['exterior:Privacy Fencing']], [true, null], 'a fence is not a privacy fence');
  // A type with no capacity: scored on the type alone.
  const type = await agree(setGarageType(createHomeDiscoveryDraft(null), 'detached'));
  assert.deepEqual(['silent', 'confirmedYes', 'confirmedNo', 'fencedOnly'].map((name) => type[name]['exterior:Garage']), [null, false, false, true]);
});
