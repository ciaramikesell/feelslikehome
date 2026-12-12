// Touring Experience D2 against a real Postgres (docs/database-tests.md,
// docs/touring-experience/d2-implementation.md): the post-tour answers and
// archive writes are conditional on the caller's own home_member_state row
// (updated_at compare-and-swap, bounded retries) and never touch another
// person's row, shared facts, Favorite or Toured; the full reflect → answers →
// archive sequence; and the documented direct-API permission on is_favorite.
// The reflection function, sharing and privacy are covered by
// touring-reflections-db.test.js (D1 migration). Skips unless FLH_TEST_PGHOST.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation } = await import('../src/lib/supabase/collaboration.js');
const { completeHomeReflection } = await import('../src/lib/supabase/tourReflections.js');
const { archiveOwnHome, savePostTourAnswers, updateOwnPersonalStateIf } = await import('../src/lib/supabase/personalAnswers.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
async function household() {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.d2.${seq}@example.com`, firstName: name });
  const people = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor') };
  people.search = db.admin(`select id from public.searches where user_id = '${people.owner}'`)[0].id;
  for (const [member, role] of [[people.coBuyer, 'co_buyer'], [people.realtor, 'realtor']]) {
    const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
    const invitation = await createInvitation(as(people.owner), people.search, people.owner, email, role);
    assert.equal((await acceptInvitation(as(member), invitation.token)).success, true);
  }
  const inserted = await as(people.owner).from('homes').insert({ user_id: people.owner, search_id: people.search, address: `${seq}${randomUUID().slice(0, 4)} Oak St, Ferndale, MI`, price: '550000' }).select('id').single();
  assert.equal(inserted.error, null);
  people.home = inserted.data.id;
  return people;
}
const hms = (home, user) => db.admin(`select status, toured_at, is_favorite, reaction, ratings, checks, rejection_reason, updated_at from public.home_member_state where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const homeRow = (home) => db.admin(`select pets_allowed, notes from public.homes where id = '${home}'`)[0];
const reflect = (user, home, expectedRevision, feeling, notes = '') => completeHomeReflection(as(user), { homeId: home, expectedRevision, opId: randomUUID(), feeling, notes });
const KEYS = ['exterior:Fenced yard', 'features:Fireplace'];

dbTest('answers after a reflection write only the caller’s own checks, conditioned on updated_at', async () => {
  const p = await household();
  assert.equal((await reflect(p.owner, p.home, 0, 'home')).result, 'applied');
  const before = hms(p.home, p.owner);
  const facts = homeRow(p.home);
  const saved = await savePostTourAnswers(as(p.owner), { homeId: p.home, userId: p.owner, answers: { 'exterior:Fenced yard': true, 'features:Fireplace': 'unsure' }, allowedKeys: KEYS, searchType: 'purchase' });
  assert.equal(saved.changed, true);
  const afterRow = hms(p.home, p.owner);
  assert.deepEqual(afterRow.checks, { 'exterior:Fenced yard': true }, 'Unsure stays Unknown');
  assert.notEqual(afterRow.updated_at, before.updated_at, 'the trigger moved updated_at');
  for (const column of ['status', 'toured_at', 'is_favorite', 'reaction', 'ratings', 'rejection_reason']) assert.deepEqual(afterRow[column], before[column], column);
  assert.deepEqual(homeRow(p.home), facts, 'shared facts untouched');
  assert.equal(hms(p.home, p.coBuyer), null, 'the co-buyer’s row is not created or changed');
});

dbTest('a write that lands between the read and the conditional update is merged, never overwritten', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'unsure');
  let interfered = 0;
  const result = await updateOwnPersonalStateIf(as(p.owner), {
    homeId: p.home, userId: p.owner,
    derive: (row) => {
      if (!interfered) {
        interfered += 1;
        // Another tab saves a different answer after this read.
        db.runAs(p.owner, `update public.home_member_state set checks = checks || '{"features:Fireplace":"no"}'::jsonb where home_id = '${p.home}' and user_id = '${p.owner}' returning 1`);
      }
      return { checks: { ...(row.checks || {}), 'exterior:Fenced yard': true } };
    },
  });
  assert.equal(result.attempts, 2, 'the stale conditional update matched no row, then retried from a fresh read');
  assert.deepEqual(hms(p.home, p.owner).checks, { 'features:Fireplace': 'no', 'exterior:Fenced yard': true });
});

dbTest('persistent contention stops after the bounded retries and writes nothing', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'unsure');
  await assert.rejects(updateOwnPersonalStateIf(as(p.owner), {
    homeId: p.home, userId: p.owner,
    derive: () => {
      db.runAs(p.owner, `update public.home_member_state set checks = checks || jsonb_build_object('n', gen_random_uuid()::text) where home_id = '${p.home}' and user_id = '${p.owner}' returning 1`);
      return { checks: { 'exterior:Fenced yard': true } };
    },
  }), (error) => error.code === 'contended');
  assert.equal(hms(p.home, p.owner).checks['exterior:Fenced yard'], undefined);
});

dbTest('co-buyers answer only for themselves; a Realtor has no row to write and nothing is created', async () => {
  const p = await household();
  await reflect(p.coBuyer, p.home, 0, 'home');
  await savePostTourAnswers(as(p.coBuyer), { homeId: p.home, userId: p.coBuyer, answers: { 'features:Fireplace': 'no' }, allowedKeys: KEYS, searchType: 'purchase' });
  assert.deepEqual(hms(p.home, p.coBuyer).checks, { 'features:Fireplace': 'no' });
  assert.equal(hms(p.home, p.owner), null);
  await assert.rejects(savePostTourAnswers(as(p.realtor), { homeId: p.home, userId: p.realtor, answers: { 'features:Fireplace': true }, allowedKeys: KEYS }), (error) => error.code === 'missing');
  // Writing someone else's row through the same path is impossible (RLS: 0 rows).
  const forged = await as(p.coBuyer).from('home_member_state').update({ checks: { forged: true } }).eq('home_id', p.home).eq('user_id', p.owner).select('home_id');
  assert.deepEqual(forged.data ?? [], []);
});

dbTest('negative reflection: Toured, no Favorite, not archived — until the buyer chooses Archive', async () => {
  const p = await household();
  db.exec(`insert into public.home_member_state (home_id, user_id, status, is_favorite) values ('${p.home}', '${p.owner}', 'Saved', true)`);
  const { lifecycle } = await reflect(p.owner, p.home, 0, 'not_home', 'Road noise.');
  assert.equal(lifecycle.is_favorite, false);
  const reflected = hms(p.home, p.owner);
  assert.notEqual(reflected.toured_at, null);
  assert.equal(reflected.status, 'Saved', 'never archived automatically');
  await archiveOwnHome(as(p.owner), { homeId: p.home, userId: p.owner });
  const archived = hms(p.home, p.owner);
  assert.equal(archived.status, 'Archived');
  assert.equal(archived.toured_at, reflected.toured_at, 'Toured date kept');
  assert.equal(archived.reaction, reflected.reaction);
  const again = await archiveOwnHome(as(p.owner), { homeId: p.home, userId: p.owner });
  assert.equal(again.changed, false, 'a repeat archive writes nothing');
});

dbTest('documented: is_favorite stays directly writable by its owner through the API (unchanged in D2)', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'not_home');
  const direct = await as(p.owner).from('home_member_state').update({ is_favorite: true }).eq('home_id', p.home).eq('user_id', p.owner).select('is_favorite');
  assert.equal(direct.error, null);
  assert.equal(hms(p.home, p.owner).is_favorite, true, 'RLS lets a participant set their own Favorite; the app rule (Favorite after a positive reflection) is UI-level');
  const other = await as(p.coBuyer).from('home_member_state').update({ is_favorite: false }).eq('home_id', p.home).eq('user_id', p.owner).select('is_favorite');
  assert.deepEqual(other.data ?? [], [], 'nobody else can');
});
