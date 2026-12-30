// The release sequence for the VNext foundations, from the database Production
// has today: places privacy and the draft version guard applied, then the None
// scorer, then private storage, then the Commute removal (docs/home-discovery-vnext/foundations.md).
// Every operator check at every step, no stored row changed, the live app still
// working at each step, and both rollbacks.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { ACCESS_SQL } from './support/databaseAccess.mjs';
import { loadHomeVision } from '../src/lib/supabase/homeVision.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { setImportantDestinations } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, resolveCoBuyerComparePerspectives, saveHomePersonalAndShared } = await import('../src/lib/supabase/collaboration.js');
const D = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const read = (file) => readFileSync(new URL(`../supabase/${file}`, import.meta.url), 'utf8');
const CHECKS = Object.fromEntries(['personal-places-privacy', 'home-discovery-draft-version-guard', 'no-garage-no-basement-match', 'home-discovery-vision', 'home-to-buy-commute'].map((name) => [name, read(`${name}-check.sql`).replace(/;\s*$/, '')]));
const [PRIVACY, GUARD, NONE, VISION, PREVIOUS_SCORER, COMMUTE] = ['2026-12-24-personal-places-privacy', '2026-12-27-home-discovery-draft-version-guard', '2026-12-25-no-garage-no-basement-match', '2026-12-26-home-discovery-vision', '2026-12-10-garage-capacity-match', '2026-12-31-home-to-buy-commute'].map((name) => `supabase/migrations/${name}.sql`);
const production = () => POST_SNAPSHOT_MIGRATIONS.filter((step) => ![NONE, VISION, COMMUTE].includes(step.file));
const VISION_FUNCTIONS = ['save_home_vision(uuid, bigint, jsonb)', 'confirm_home_discovery_vnext(uuid, integer, uuid, jsonb, jsonb, jsonb, bigint, jsonb)', 'apply_home_vision(uuid, uuid, jsonb)', 'lock_home_vision(uuid, uuid, bigint)', 'require_home_to_buy(uuid, uuid, jsonb)', 'home_to_buy_document(jsonb)'];
const NEW_COLUMNS = ['lifestyle_answers', 'discovery_path', 'home_personality', 'personality_calculated_at', 'vision_revision'];
const json = (value) => `$j$${JSON.stringify(value)}$j$::jsonb`;

test('the test database applies the five in Production’s order', () => {
  assert.deepEqual(POST_SNAPSHOT_MIGRATIONS.slice(-5).map((step) => step.file), [PRIVACY, GUARD, NONE, VISION, COMMUTE]);
});

// Which checks are fully true, only waiting for their own migration, or wrong.
function state(db) {
  return Object.fromEntries(Object.entries(CHECKS).map(([name, sql]) => {
    const rows = db.admin(sql);
    if (name === 'personal-places-privacy') return [name, rows[0].detail];
    // Commute's own preflight needs the None scorer first, and says so.
    if (name === 'home-to-buy-commute' && /apply that first/.test(rows.find((row) => row.check_name.startsWith('scorer is 2026')).detail)) return [name, 'waiting'];
    const wrong = (phase) => rows.filter((row) => row.phase === phase && row.ok !== true).length;
    assert.equal(wrong('preflight'), 0, `${name}: ${JSON.stringify(rows.filter((row) => row.ok === false))}`);
    return [name, wrong('verification') ? 'ready' : 'applied'];
  }));
}
const IS = (none, vision, commute = none === 'applied' ? 'ready' : 'waiting') => ({ 'personal-places-privacy': 'APPLIED AND VERIFIED', 'home-discovery-draft-version-guard': 'applied', 'no-garage-no-basement-match': none, 'home-discovery-vision': vision, 'home-to-buy-commute': commute });

// Every row of every public table, without the columns private storage adds.
function everyRow(db) {
  const tables = db.admin(`select c.relname::text as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`).map((row) => row.name);
  return Object.fromEntries(tables.map((name) => [name, db.admin(`select coalesce(json_agg(r order by r::text), '[]'::json) as rows from (select to_jsonb(t) - array['${NEW_COLUMNS.join("','")}'] as r from public.${name} t) x`)[0].rows]));
}

// What Production holds: a household with places and preferences, today's
// drafts, and the one confirmed version 3 draft from PR 233's Preview.
async function populate(db) {
  const person = (name) => { const user = db.createUser({ email: `${name}@release.example.com`, firstName: name }); return { user, client: db.clientFor(user), search: db.admin(`select id from public.searches where user_id = '${user}'`)[0].id }; };
  const [owner, coBuyer, realtor, second, third, kept, renter] = ['owner', 'cobuyer', 'realtor', 'second', 'third', 'kept', 'renter'].map(person);
  for (const [p, name, role] of [[coBuyer, 'cobuyer', 'co_buyer'], [realtor, 'realtor', 'realtor']]) {
    const invitation = await createInvitation(owner.client, owner.search, owner.user, `${name}@release.example.com`, role);
    assert.equal((await acceptInvitation(p.client, invitation.token)).success, true);
  }
  const picks = [['exterior', 'Garden Space', 'must'], ['features', 'Fireplace', 'important']];
  const wants = picks.reduce((doc, [categoryKey, label, tier]) => addCriterion(doc, { categoryKey, label, kind: 'check' }, tier), normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }));
  const preferences = (p, search, priorities) => db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${p.user}', ${json(priorities)}) on conflict (search_id, user_id) do update set priorities = excluded.priorities`);
  preferences(owner, owner.search, { ...wants, garageSpacesMin: { value: '2', tier: 'must' } });
  preferences(coBuyer, owner.search, wants);
  preferences(kept, kept.search, wants);
  preferences(renter, renter.search, normalizePriorities({ searchType: 'rental' }));
  db.exec(`insert into public.home_discovery_private_context (search_id, user_id, important_destinations) values ('${owner.search}', '${owner.user}', '[{"label":"Work","address":"1 Main St"}]');
    insert into public.commute_destinations (search_id, user_id, label, address) values ('${owner.search}', '${owner.user}', 'Work', '1 Main St')`);
  const draft = (p, value, status, at = 'now()') => db.exec(`insert into public.home_discovery_drafts (search_id, user_id, draft, revision, status, confirmed_at, confirmation_id, confirmed_revision)
    values ('${p.search}', '${p.user}', ${json(value)}, 5, '${status}', ${status === 'confirmed' ? `${at}, '${randomUUID()}', 4` : 'null, null, null'})`);
  draft(second, { version: 1 }, 'in_progress');
  draft(third, { version: 2 }, 'confirmed');
  draft(kept, { version: 3, specVersion: '9.0', experience: 'home_buy', progress: { step: 3 }, collection: Object.fromEntries(picks.map(([categoryKey, label]) => [`${categoryKey}:${label}`, { categoryKey, label }])) }, 'confirmed', `'2026-12-24 12:00+00'`);
  const homes = [];
  for (const [address, facts] of [['1 Release Rd', "garage_type = 'attached', garage_spaces = '2'"], ['2 Release Rd', "garage_type = 'none'"], ['3 Release Rd', "garage_type = null"]]) {
    const home = await saveHomePersonalAndShared(owner.client, { address, status: 'Saved' }, owner.user, owner.search);
    db.exec(`update public.homes set ${facts} where id = '${home.id}'`);
    homes.push(home.id);
  }
  return { owner, coBuyer, realtor, kept, homes, person };
}

// The app that is live today, on a new person, so nothing already stored moves.
async function liveAppWorks(db, people, step) {
  const p = people.person(`live${step}`);
  const args = [p.client, p.search, p.user];
  const places = [{ label: 'Gym', address: '9 Side St', maxDriveMinutes: 15 }];
  await D.openHomeDiscoveryDraft(...args);
  const { revision } = await D.updateHomeDiscoveryDraft(...args, (draft) => setImportantDestinations(draft, places));
  assert.equal((await D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: revision, confirmationId: randomUUID() })).outcome, 'confirmed');
  assert.deepEqual((await D.loadPrivateDiscoveryContext(...args)).importantDestinations, places);
  // The guard: a version 4 draft in progress is not overwritten by this app's version.
  const newer = people.person(`newer${step}`);
  const save = (revision, draft) => newer.client.rpc('save_home_discovery_draft', { p_search_id: newer.search, p_expected_revision: revision, p_draft: draft });
  assert.equal((await save(0, { version: 4, lifestyle: ['gardening'] })).error, null);
  assert.match((await save(1, { version: 2 })).error.message, /home_discovery_draft_newer_version/);
  db.exec(`delete from auth.users where id in ('${p.user}', '${newer.user}')`); // back to exactly the stored rows
  // Places privacy: nobody else reads the owner's places.
  for (const other of [people.coBuyer, people.realtor]) {
    for (const table of ['commute_destinations', 'home_discovery_private_context']) assert.deepEqual((await other.client.from(table).select('*').eq('user_id', people.owner.user)).data, [], table);
  }
}

dbTest('the release: checks, stored rows, the live app and Compare at every step; re-runs; both rollbacks', async () => {
  const db = createTestDatabase({ steps: production() });
  try {
    const people = await populate(db);
    const compare = async () => [...(await resolveCoBuyerComparePerspectives(people.coBuyer.client, { id: people.owner.search }, people.homes)).entries()];
    const vision = async () => (await loadHomeVision(people.owner.client, people.owner.search, people.owner.user)).available;
    const [rows, scores] = [everyRow(db), await compare()];
    assert.equal(rows.home_discovery_drafts.length, 3);
    assert.ok(scores.some(([, value]) => value.match?.pct != null), JSON.stringify(scores));
    const unchanged = async (step) => {
      assert.deepEqual(everyRow(db), rows, `${step}: stored rows`);
      assert.deepEqual(await compare(), scores, `${step}: Compare`);
    };
    const apply = (file) => assert.equal(db.applyFile(file).error, null, file);

    assert.deepEqual(state(db), IS('ready', 'ready'), 'Production today');
    for (const sql of Object.values(CHECKS)) db.exec(`begin transaction read only; ${sql}; commit;`);
    assert.equal(await vision(), false, 'the new code reads the old database and says so');
    await liveAppWorks(db, people, 0);
    await unchanged('before');

    for (const run of ['None', 'None again']) { apply(NONE); assert.deepEqual(state(db), IS('applied', 'ready'), run); }
    await liveAppWorks(db, people, 1);
    await unchanged('None');

    for (const run of ['storage', 'storage again']) { apply(VISION); assert.deepEqual(state(db), IS('applied', 'applied'), run); }
    assert.equal(await vision(), true);
    await liveAppWorks(db, people, 2);
    await unchanged('storage');

    for (const run of ['Commute', 'Commute again']) { apply(COMMUTE); assert.deepEqual(state(db), IS('applied', 'applied', 'applied'), run); }
    await liveAppWorks(db, people, 4);
    await unchanged('Commute');
    apply(NONE);
    assert.deepEqual(state(db), IS('applied', 'applied'), 'Commute rolled back');
    await unchanged('Commute rolled back');

    db.exec(VISION_FUNCTIONS.map((fn) => `drop function public.${fn};`).join('\n'));
    assert.deepEqual(state(db), IS('applied', 'ready'), 'storage rolled back');
    await liveAppWorks(db, people, 3);
    apply(PREVIOUS_SCORER);
    assert.deepEqual(state(db), IS('ready', 'ready'), 'None rolled back');
    await unchanged('both rolled back');
    apply(NONE);
    apply(VISION);
    apply(COMMUTE);
    assert.deepEqual(state(db), IS('applied', 'applied', 'applied'), 'released again');
    await unchanged('released again');
  } finally {
    db.drop();
  }
});

dbTest('a busy table or an interruption: private storage changes nothing, and can be run again', async () => {
  const db = createTestDatabase({ steps: production() });
  const everything = () => db.admin(`select * from (${ACCESS_SQL}) a order by kind, object`);
  const holder = spawn('psql', ['-X', '-q', '-h', process.env.FLH_TEST_PGHOST, '-p', process.env.FLH_TEST_PGPORT || '5432', '-U', process.env.FLH_TEST_PGUSER || 'postgres', '-d', db.name, '-c', "begin; lock table public.home_discovery_private_context in access share mode; select 'held'; select pg_sleep(60);"], { stdio: 'ignore' });
  try {
    const before = everything();
    for (let i = 0; !db.admin(`select 1 as n from pg_locks l join pg_database d on d.oid = l.database where d.datname = current_database() and l.relation = 'public.home_discovery_private_context'::regclass and l.mode = 'AccessShareLock' and l.granted and l.pid <> pg_backend_pid()`).length; i += 1) {
      assert.ok(i < 100, 'the other session holds the table');
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.match(db.applyFile(VISION).error, /lock timeout/);
    assert.deepEqual(everything(), before);
    assert.deepEqual(state(db), IS('ready', 'ready'));
    db.admin(`select pg_terminate_backend(pid) as ok from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`);
    assert.throws(() => db.exec(read('migrations/2026-12-26-home-discovery-vision.sql').replace(/^commit;$/m, "do $x$ begin raise exception 'interrupted'; end $x$;\ncommit;")), /interrupted/);
    assert.deepEqual(everything(), before);
    assert.equal(db.applyFile(VISION).error, null);
    assert.deepEqual(state(db), IS('ready', 'applied'));
  } finally {
    holder.kill();
    db.drop();
  }
});

dbTest('file-name order and Production’s order give the same database', () => {
  const byName = createTestDatabase({ steps: [...production().filter((step) => step.file !== GUARD), ...[NONE, VISION, GUARD, COMMUTE].map((file) => ({ file }))] });
  const applied = createTestDatabase();
  try {
    const functions = `select p.oid::regprocedure::text as name, md5(p.prosrc) as body from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`;
    for (const sql of [`select * from (${ACCESS_SQL}) a order by kind, object`, functions]) assert.deepEqual(byName.admin(sql), applied.admin(sql));
    assert.deepEqual(state(byName), state(applied));
  } finally {
    byName.drop();
    applied.drop();
  }
});
