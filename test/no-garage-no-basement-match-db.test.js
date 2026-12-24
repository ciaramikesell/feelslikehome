// No garage and No basement against a real Postgres
// (docs/no-garage-no-basement-match.md): a buyer's own Match (computeMatch)
// and the co-buyer Compare scorer agree for every garage type × count and every
// basement condition × style, with and without the buyer's own answers, for both
// buyers; Discovery saves and confirms them for one participant only; and the
// migration is checked, re-runnable, changes no other score and rolls back.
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
import { moveCollectionItem, setGarageChoice, toggleBasement } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities, saveHomePersonalState,
} = await import('../src/lib/supabase/collaboration.js');
const { confirmHomeDiscoveryDraft, loadHomeDiscoveryDraft, openHomeDiscoveryDraft, updateHomeDiscoveryDraft } = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const MIGRATION = 'supabase/migrations/2026-12-24-no-garage-no-basement-match.sql';
const PREVIOUS = 'supabase/migrations/2026-12-10-garage-capacity-match.sql';
const CHECK = readFileSync(new URL('../supabase/no-garage-no-basement-match-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const GARAGE = 'exterior:No Garage';
const BASEMENT = 'features:No Basement';

const TYPES = [null, 'none', 'attached', 'detached'];
const SPACES = ['', '0', 'none', 'No garage', '1.5', '2', '3+', '1-2', 'Attached', 'No garage, 2 carport'];
const CONDITIONS = [null, 'none', 'unfinished', 'partially_finished', 'finished'];
const STYLES = [null, 'none', 'traditional', 'gardenview', 'walkout'];
const HOMES = [
  ...TYPES.flatMap((garage_type) => SPACES.map((garage_spaces) => ({ garage_type, garage_spaces }))),
  ...CONDITIONS.flatMap((basement_condition) => STYLES.map((basement_style) => ({ basement_condition, basement_style }))),
];
const want = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);
const purchase = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });

let db;
const ids = {};
const homeIds = [];
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.none@example.com', firstName: 'Owner' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.none@example.com', firstName: 'CoBuyer' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.none@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
  for (const [i, facts] of HOMES.entries()) {
    const inserted = await db.clientFor(ids.owner).from('homes').insert({ user_id: ids.owner, search_id: ids.search, address: `${i + 1} None Ln, Royal Oak, MI`, price: '450000', ...facts }).select('id').single();
    assert.equal(inserted.error, null, JSON.stringify(facts));
    homeIds.push(inserted.data.id);
  }
});
after(() => db?.drop());

// One participant's Match by both scorers, home by home.
async function agree(viewerId, subjectId, label) {
  const priorities = normalizePriorities(await resolvePriorities(db.clientFor(subjectId), { id: ids.search }, subjectId));
  const homes = await getHomesForUser(db.clientFor(subjectId), subjectId, ids.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(viewerId), { id: ids.search }, homeIds);
  return homeIds.map((id, i) => {
    const own = computeMatch(homes.find((home) => home.id === id), priorities);
    const other = projected.get(id).match;
    assert.deepEqual([other?.pct ?? null, other?.selectedCount ?? 0, other?.evaluatedCount ?? 0], [own?.pct ?? null, own?.selectedCount ?? 0, own?.evaluatedCount ?? 0], `${label}: ${JSON.stringify(HOMES[i])}`);
    return own;
  });
}

dbTest('both scorers agree on every garage and basement fact, for both buyers, alone and beside other preferences', async () => {
  const scenarios = {
    garage: want(purchase(), 'exterior', 'No Garage', 'must'),
    basement: want(purchase(), 'features', 'No Basement', 'important'),
    both: { ...want(want(purchase(), 'exterior', 'No Garage', 'nice'), 'features', 'No Basement', 'must'), budget: { value: '400000', tier: 'important' } },
    // Held together only after separate edits: each is still scored, the same way.
    contradictory: { ...setGaragePreference(want(want(want(purchase(), 'exterior', 'No Garage', 'must'), 'exterior', 'Garage', 'important'), 'features', 'Finished basement', 'nice'), 'detached'), garageSpacesMin: { value: '2', tier: 'nice' } },
    neither: want(want(purchase(), 'exterior', 'Garage', 'must'), 'features', 'Walkout basement', 'important'),
  };
  for (const [label, priorities] of Object.entries(scenarios)) {
    for (const user of [ids.owner, ids.coBuyer]) await savePriorities(db.clientFor(user), { id: ids.search }, user, priorities);
    const own = await agree(ids.coBuyer, ids.owner, `owner · ${label}`);
    await agree(ids.owner, ids.coBuyer, `co-buyer · ${label}`);
    const read = (key, facts) => { const c = own[HOMES.findIndex((home) => JSON.stringify(home) === JSON.stringify(facts))].allSelected.find((item) => item.key === key); return c.evaluated ? c.met : null; };
    if (label === 'garage') {
      assert.deepEqual([['none', ''], [null, '0'], ['attached', '2'], [null, '3+'], [null, ''], ['none', '2'], ['attached', '0'], [null, '1-2']].map(([garage_type, garage_spaces]) => read(GARAGE, { garage_type, garage_spaces })),
        [true, true, false, false, null, null, null, null]);
    }
    if (label === 'basement') {
      assert.deepEqual([['none', null], [null, 'none'], ['unfinished', null], [null, 'traditional'], [null, null], ['none', 'walkout'], ['finished', 'none']].map(([basement_condition, basement_style]) => read(BASEMENT, { basement_condition, basement_style })),
        [true, true, false, false, null, null, null]);
    }
  }
});

dbTest('the participant’s own Yes / No comes before the facts in both; a historical false does not', async () => {
  const priorities = want(want(purchase(), 'exterior', 'No Garage', 'must'), 'features', 'No Basement', 'nice');
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, priorities);
  const homes = await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search);
  const answers = [true, 'no', false];
  const picked = homeIds.slice(0, 12);
  for (const [i, id] of picked.entries()) {
    await saveHomePersonalState(db.clientFor(ids.coBuyer), { ...homes.find((home) => home.id === id), checks: { [GARAGE]: answers[i % 3], [BASEMENT]: answers[(i + 1) % 3] } }, ids.coBuyer, ids.search);
  }
  const own = await agree(ids.owner, ids.coBuyer, 'own answers');
  const met = (i, key) => own[i].allSelected.find((c) => c.key === key);
  assert.deepEqual([0, 1, 2, 5].map((i) => { const c = met(i, GARAGE); return c.evaluated ? c.met : null; }), [true, false, true, false], 'Yes, No, and a historical false that leaves the facts (none; 2 spaces) to answer');
});

dbTest('Discovery: None persists in the draft, reaches Match only when confirmed, for its own participant only', async () => {
  await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, purchase());
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, purchase());
  const saved = (user) => db.admin(`select priorities from public.search_member_priorities where user_id = '${user}'`)[0].priorities;
  const ownerBefore = saved(ids.owner);
  const client = db.clientFor(ids.coBuyer);
  await openHomeDiscoveryDraft(client, ids.search, ids.coBuyer);
  await updateHomeDiscoveryDraft(client, ids.search, ids.coBuyer, (d) => toggleBasement(setGarageChoice(d, 'none'), 'none'));
  await updateHomeDiscoveryDraft(client, ids.search, ids.coBuyer, (d) => moveCollectionItem(d, GARAGE, 'must'));
  assert.equal(saved(ids.coBuyer).exterior?.tiers?.['No Garage'], undefined, 'private until confirmed');
  const { draft, revision } = await loadHomeDiscoveryDraft(client, ids.search, ids.coBuyer);
  assert.deepEqual(Object.keys(draft.collection).sort(), [GARAGE, BASEMENT].sort());
  const result = await confirmHomeDiscoveryDraft(client, ids.search, ids.coBuyer, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  assert.deepEqual([saved(ids.coBuyer).exterior.tiers['No Garage'], saved(ids.coBuyer).features.tiers['No Basement']], ['must', 'important']);
  assert.deepEqual(saved(ids.owner), ownerBefore, 'the owner is untouched');
  await agree(ids.owner, ids.coBuyer, 'after Discovery');
});

dbTest('the migration: the operator check, a re-run, no other score changed, and the rollback', () => {
  const fresh = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const owner = fresh.createUser({ email: 'check.none@example.com' });
    const coBuyer = fresh.createUser({ email: 'check2.none@example.com' });
    const search = fresh.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
    fresh.exec(`insert into public.search_members (search_id, user_id, role) values ('${search}', '${coBuyer}', 'co_buyer') on conflict do nothing`);
    const wants = { searchType: 'purchase', garageSpacesMin: { value: '2', tier: 'important' }, exterior: { garagePreference: 'attached', tiers: { Garage: 'must' } }, features: { tiers: { 'Finished basement': 'important', 'Walkout basement': 'nice' } } };
    fresh.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${coBuyer}', '${JSON.stringify(wants)}') on conflict (search_id, user_id) do update set priorities = excluded.priorities`);
    const sql = (value) => (value === null ? 'null' : `'${value}'`);
    HOMES.forEach((h, i) => { h.sql = `('${owner}', '${search}', 'Home ${i}', ${sql(h.garage_type ?? null)}, ${sql(h.garage_spaces ?? '')}, ${sql(h.basement_condition ?? null)}, ${sql(h.basement_style ?? null)})`; });
    fresh.exec(`insert into public.homes (user_id, search_id, address, garage_type, garage_spaces, basement_condition, basement_style) values ${HOMES.map((h) => h.sql).join(', ')}`);
    HOMES.forEach((h) => { delete h.sql; });
    const scores = () => {
      const { data, error } = fresh.runAs(owner, `select coalesce(json_agg(r order by r.home_id), '[]'::json) from public.resolve_cobuyer_compare_perspectives('${search}', array(select id from public.homes where search_id = '${search}')) r`);
      assert.equal(error, null);
      assert.equal(data.length, HOMES.length);
      return data;
    };
    const documents = () => fresh.admin('select search_id, user_id, priorities from public.search_member_priorities order by user_id');
    const [scoresBefore, documentsBefore] = [scores(), documents()];
    assert.ok(scoresBefore.some((row) => row.pct !== null));

    const before = fresh.admin(CHECK);
    assert.deepEqual(before.filter((row) => row.phase === 'preflight' && row.ok !== true), []);
    assert.match(before.find((row) => row.check_name.startsWith('scorer is')).detail, /2026-12-10/);
    assert.ok(before.some((row) => row.phase === 'verification' && row.ok === false), 'not applied yet');
    assert.deepEqual(before.filter((row) => row.phase === 'info').map((row) => row.detail), ['0', '0']);

    assert.equal(fresh.applyFile(MIGRATION).error, null);
    assert.equal(fresh.applyFile(MIGRATION).error, null, 're-running is harmless');
    assert.deepEqual(fresh.admin(CHECK).filter((row) => row.phase !== 'info' && row.ok !== true), []);
    assert.deepEqual([scores(), documents()], [scoresBefore, documentsBefore], 'every existing score and preference is as it was');

    assert.equal(fresh.applyFile(PREVIOUS).error, null, 'rollback: re-apply the previous scorer');
    assert.match(fresh.admin(CHECK).find((row) => row.check_name.startsWith('scorer is')).detail, /2026-12-10/);
    assert.deepEqual(scores(), scoresBefore);
  } finally {
    fresh.drop();
  }
});
