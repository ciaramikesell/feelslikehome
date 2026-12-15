// Touring Experience D2 — the real PostgREST audit
// (docs/touring-experience/d2-implementation.md "PostgREST audit").
//
// The other database tests run the app's queries through psql; this one puts
// a real PostgREST binary in front of the same throwaway database and drives
// it with the real @supabase/postgrest-js client the app uses, with a signed
// JWT per user, so the HTTP-level behaviour D2 depends on is observed rather
// than assumed: RPC result shapes, the revision-guarded sharing update, the
// guard's PT409 conflict, the updated_at compare-and-swap through a URL filter,
// column privileges (42501), RLS (0 rows), anon access, and a lost response.
//
// Opt-in on top of FLH_TEST_PGHOST: set FLH_TEST_POSTGREST_BIN to a PostgREST
// binary (tested with 12.2.3 and 14.5). auth.uid() is replaced, in this test database
// only, with Supabase's own definition (it reads request.jwt.claims, which
// PostgREST sets; the psql harness sets the legacy request.jwt.claim.sub).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { register } from 'node:module';
import { PostgrestClient } from '@supabase/postgrest-js';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation } = await import('../src/lib/supabase/collaboration.js');
const T = await import('../src/lib/supabase/tourReflections.js');
const { savePostTourAnswers, updateOwnPersonalStateIf } = await import('../src/lib/supabase/personalAnswers.js');
const { runReflectionOperation, runSharingChange } = await import('../src/lib/tourReflectionFlow.js');

const BIN = process.env.FLH_TEST_POSTGREST_BIN;
const ENABLED = DB_TESTS_ENABLED && Boolean(BIN);
const SKIP = !DB_TESTS_ENABLED ? DB_SKIP_REASON : 'set FLH_TEST_POSTGREST_BIN to a PostgREST binary to run the HTTP audit';
const restTest = (name, fn) => test(name, { skip: ENABLED ? false : SKIP }, fn);

const SECRET = `flh-test-${randomUUID()}-${randomUUID()}`;
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
function jwt(claims) {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
}
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

let db;
let server;
let base;
before(async () => {
  if (!ENABLED) return;
  db = createTestDatabase();
  db.exec(`
    do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
    grant anon, authenticated, service_role to authenticator;
    create or replace function auth.uid() returns uuid language sql stable as $f$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;`);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const host = process.env.FLH_TEST_PGHOST;
  const pgPort = process.env.FLH_TEST_PGPORT || '5432';
  server = spawn(BIN, [], {
    env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: `postgres://authenticator@${host.startsWith('/') ? `/${db.name}?host=${encodeURIComponent(host)}&port=${pgPort}` : `${host}:${pgPort}/${db.name}`}`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET,
      PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(port), PGRST_LOG_LEVEL: process.env.FLH_TEST_POSTGREST_LOG || 'crit',
    },
    stdio: process.env.FLH_TEST_POSTGREST_LOG ? 'inherit' : 'ignore',
  });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${base}/`)).status < 500) return; } catch { /* starting */ }
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  throw new Error('PostgREST did not start');
});
after(() => { server?.kill('SIGTERM'); db?.drop(); });

const rest = (userId, url = base) => new PostgrestClient(url, { headers: { Authorization: `Bearer ${jwt(userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' })}` } });

let seq = 0;
async function household() {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.rest.${seq}@example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = db.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [member, role] of [[p.coBuyer, 'co_buyer'], [p.realtor, 'realtor']]) {
    const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
    const invitation = await createInvitation(db.clientFor(p.owner), p.search, p.owner, email, role);
    assert.equal((await acceptInvitation(db.clientFor(member), invitation.token)).success, true);
  }
  const inserted = await rest(p.owner).from('homes').insert({ user_id: p.owner, search_id: p.search, address: `${seq}${randomUUID().slice(0, 4)} Pine St, Ferndale, MI`, price: '500000' }).select('id').single();
  assert.equal(inserted.error, null, JSON.stringify(inserted.error));
  p.home = inserted.data.id;
  return p;
}
const reflect = (user, home, expectedRevision, feeling, notes = '', opId = randomUUID()) => T.completeHomeReflection(rest(user), { homeId: home, expectedRevision, opId, feeling, notes });

restTest('RPC shapes: complete_home_reflection returns result, reflection and lifecycle over HTTP; replay is already_applied', async () => {
  const p = await household();
  const opId = randomUUID();
  const first = await reflect(p.owner, p.home, 0, 'home', 'Great light.', opId);
  assert.equal(first.result, 'applied');
  assert.equal(first.record.feeling, 'home');
  assert.equal(first.record.notes, 'Great light.');
  assert.equal(first.record.revision, 1);
  assert.equal(first.lifecycle.is_favorite, true);
  assert.equal(first.lifecycle.favorite_added, true);
  assert.ok(first.lifecycle.toured_at);
  const replay = await reflect(p.owner, p.home, 0, 'home', 'Great light.', opId);
  assert.equal(replay.result, 'already_applied');
  const stale = await reflect(p.owner, p.home, 0, 'unsure');
  assert.equal(stale.result, 'conflict');
  assert.equal(stale.record.feeling, 'home', 'a conflict answers with the current row, written by nobody');
});

restTest('validation over HTTP: a bad feeling or over-long notes is a definite error, classified invalid, never retried', async () => {
  const p = await household();
  for (const [feeling, notes] of [['love', ''], ['home', 'x'.repeat(4001)]]) {
    const outcome = await runReflectionOperation(rest(p.owner), p.home, { opId: randomUUID(), expectedRevision: 0, feeling, notes });
    assert.equal(outcome.outcome, 'invalid', `${feeling}/${notes.length}: ${outcome.message}`);
    assert.equal(outcome.pending, null);
  }
  assert.equal(db.admin(`select count(*)::int as n from public.home_tour_reflections where home_id = '${p.home}'`)[0].n, 0);
});

restTest('privacy over HTTP: author-only rows, no ledger column, no direct insert, anon sees nothing', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'not_home', 'Private note.');
  for (const user of [p.coBuyer, p.realtor, p.outsider]) {
    const { data, error } = await rest(user).from('home_tour_reflections').select(T.TOUR_REFLECTION_COLUMNS).eq('home_id', p.home);
    assert.equal(error, null);
    assert.deepEqual(data, [], 'RLS: zero rows, not an error');
  }
  const ledger = await rest(p.owner).from('home_tour_reflections').select('applied_ops').eq('home_id', p.home);
  assert.equal(ledger.error?.code, '42501', 'the op ledger is not selectable');
  const insert = await rest(p.owner).from('home_tour_reflections').insert({ search_id: p.search, home_id: p.home, user_id: p.owner, feeling: 'home' });
  assert.equal(insert.error?.code, '42501');
  const notes = await rest(p.owner).from('home_tour_reflections').update({ notes: 'rewritten' }).eq('home_id', p.home).eq('user_id', p.owner);
  assert.equal(notes.error?.code, '42501', 'notes are written only through the function');
  const anon = await rest(null).from('home_tour_reflections').select('id');
  assert.ok(anon.error || (anon.data || []).length === 0);
  const anonRpc = await rest(null).rpc('complete_home_reflection', { p_home_id: p.home, p_expected_revision: 1, p_op_id: randomUUID(), p_feeling: 'home', p_notes: '' });
  assert.ok(anonRpc.error, 'anon cannot reflect');
});

restTest('sharing over HTTP: revision-guarded update, 0-row stale writes, recipient-only resolver, revocation', async () => {
  const p = await household();
  const { record } = await reflect(p.owner, p.home, 0, 'home', 'Big yard.');
  const shared = await T.updateTourSharing(rest(p.owner), p.owner, record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(shared.result, 'applied');
  assert.equal(shared.record.revision, 2);

  const seen = await T.loadSharedTourReflections(rest(p.coBuyer), p.search, [p.home]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].feeling, 'home');
  assert.equal(seen[0].notes, null, 'notes stay private until shared');
  assert.deepEqual(await T.loadSharedTourReflections(rest(p.realtor), p.search, [p.home]).catch(() => []), []);
  assert.deepEqual(await T.loadSharedTourReflections(rest(p.outsider), p.search, [p.home]).catch(() => []), []);

  const stale = await T.updateTourSharing(rest(p.owner), p.owner, record, { shareFeeling: true, shareNotes: true, sharedWithUserId: p.coBuyer });
  assert.equal(stale.result, 'conflict', 'a stale revision matches no row');
  assert.equal(stale.record.shareNotes, false, 'and writes nothing');

  // (A direct PATCH that bypasses eq('revision') reaches the guard's PT409;
  // see the last test in this file.)

  const revoked = await T.updateTourSharing(rest(p.owner), p.owner, shared.record, { shareFeeling: false, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(revoked.result, 'applied');
  assert.equal(revoked.record.sharedWithUserId, null, 'both off clears the recipient');
  assert.deepEqual(await T.loadSharedTourReflections(rest(p.coBuyer), p.search, [p.home]), [], 'revocation is immediate');

  const realtor = await T.updateTourSharing(rest(p.owner), p.owner, revoked.record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.realtor }).catch((error) => error);
  assert.ok(realtor instanceof Error || realtor.result === 'conflict', 'a Realtor can never be the recipient');
  assert.equal(db.admin(`select shared_with_user_id from public.home_tour_reflections where id = '${record.id}'`)[0].shared_with_user_id, null);

  const readerWrite = await rest(p.coBuyer).from('home_tour_reflections').update({ share_feeling: false, revision: 4 }).eq('id', record.id).select('id');
  assert.deepEqual(readerWrite.data ?? [], [], 'the reader has no edit rights');
});

restTest('the updated_at compare-and-swap survives the URL round trip (timestamptz with offset and microseconds)', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'unsure');
  const read = await rest(p.owner).from('home_member_state').select('updated_at').eq('home_id', p.home).eq('user_id', p.owner).single();
  assert.match(read.data.updated_at, /[+-]\d\d:\d\d$/, 'PostgREST returns an offset that must be URL-encoded');
  const saved = await savePostTourAnswers(rest(p.owner), { homeId: p.home, userId: p.owner, answers: { 'exterior:Fenced yard': true }, allowedKeys: ['exterior:Fenced yard'], searchType: 'purchase' });
  assert.equal(saved.attempts, 1, 'the first conditional write matched its row');
  let interfered = false;
  const merged = await updateOwnPersonalStateIf(rest(p.owner), {
    homeId: p.home, userId: p.owner,
    derive: (row) => {
      if (!interfered) { interfered = true; db.exec(`update public.home_member_state set checks = checks || '{"features:Fireplace":"no"}' where home_id = '${p.home}' and user_id = '${p.owner}'`); }
      return { checks: { ...row.checks, 'features:Island': true } };
    },
  });
  assert.equal(merged.attempts, 2);
  assert.deepEqual(db.admin(`select checks from public.home_member_state where home_id = '${p.home}' and user_id = '${p.owner}'`)[0].checks, { 'exterior:Fenced yard': true, 'features:Fireplace': 'no', 'features:Island': true });
  const other = await rest(p.coBuyer).from('home_member_state').update({ checks: {} }).eq('home_id', p.home).eq('user_id', p.owner).select('home_id');
  assert.deepEqual(other.data ?? [], []);
});

// F5 (deferred, documented in d2-implementation.md §7 / §11.4): a participant
// can still set is_favorite on THEIR OWN home_member_state row straight
// through the API (the after-a-visit rule is an app rule). This pins the
// limit of that: it never reaches the other participant's reflection or
// private answers, for reading or writing.
restTest('F5 scope over HTTP: a direct is_favorite write is own-row only; no access to the other participant’s reflection or answers', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'home', 'Owner-only note.');
  db.exec(`update public.home_member_state set checks = '{"features:Fireplace":true}' where home_id = '${p.home}' and user_id = '${p.owner}'`);
  // The deferred gap itself: the co-buyer's own row accepts is_favorite.
  const own = await rest(p.coBuyer).from('home_member_state').upsert({ home_id: p.home, user_id: p.coBuyer, is_favorite: true }, { onConflict: 'home_id,user_id' }).select('user_id, is_favorite');
  assert.equal(own.error, null);
  assert.deepEqual(own.data, [{ user_id: p.coBuyer, is_favorite: true }]);
  for (const user of [p.coBuyer, p.outsider]) {
    const answers = await rest(user).from('home_member_state').select('user_id, checks, is_favorite').eq('home_id', p.home).eq('user_id', p.owner);
    assert.deepEqual(answers.data ?? [], [], 'the owner’s answers are not readable');
    const write = await rest(user).from('home_member_state').update({ is_favorite: false, checks: {} }).eq('home_id', p.home).eq('user_id', p.owner).select('home_id');
    assert.deepEqual(write.data ?? [], [], 'the owner’s row is not writable');
    const reflection = await rest(user).from('home_tour_reflections').select('notes, feeling').eq('home_id', p.home);
    assert.deepEqual(reflection.data ?? [], [], 'the owner’s reflection is not readable');
    assert.deepEqual(await T.loadSharedTourReflections(rest(user), p.search, [p.home]).catch(() => []), [], 'nothing shared, nothing resolved');
  }
  const after = db.admin(`select is_favorite, checks from public.home_member_state where home_id = '${p.home}' and user_id = '${p.owner}'`)[0];
  assert.deepEqual(after.checks, { 'features:Fireplace': true });
  assert.equal(after.is_favorite, true, 'the owner’s own Favorite (set by the reflection) is unchanged');
  const notes = db.admin(`select notes from public.home_tour_reflections where home_id = '${p.home}' and user_id = '${p.owner}'`)[0].notes;
  assert.equal(notes, 'Owner-only note.');
});

restTest('post-tour answers over HTTP: a same-criterion answer saved meanwhile is kept and reported; an unrelated one merges', async () => {
  const p = await household();
  await reflect(p.owner, p.home, 0, 'unsure');
  const real = rest(p.owner);
  let interfered = false;
  // Another tab answers between this save's read and its conditional write.
  const client = {
    from(table) {
      const builder = real.from(table);
      const update = builder.update.bind(builder);
      builder.update = (patch) => {
        if (!interfered) { interfered = true; db.exec(`update public.home_member_state set checks = checks || '{"exterior:Fenced yard":"no","features:Fireplace":"no"}' where home_id = '${p.home}' and user_id = '${p.owner}'`); }
        return update(patch);
      };
      return builder;
    },
  };
  const saved = await savePostTourAnswers(client, {
    homeId: p.home, userId: p.owner, answers: { 'exterior:Fenced yard': true, 'features:Island': true },
    allowedKeys: ['exterior:Fenced yard', 'features:Island'], searchType: 'purchase', baseline: {},
  });
  assert.equal(saved.attempts, 2, 'the first conditional write matched no row');
  assert.deepEqual(saved.conflicts, [{ key: 'exterior:Fenced yard', saved: 'no', mine: true }]);
  assert.deepEqual(db.admin(`select checks from public.home_member_state where home_id = '${p.home}' and user_id = '${p.owner}'`)[0].checks,
    { 'exterior:Fenced yard': 'no', 'features:Fireplace': 'no', 'features:Island': true });
  // "Keep my answer": replaces exactly the value now saved.
  const kept = await savePostTourAnswers(real, {
    homeId: p.home, userId: p.owner, answers: { 'exterior:Fenced yard': true, 'features:Island': true },
    allowedKeys: ['exterior:Fenced yard', 'features:Island'], searchType: 'purchase', baseline: { 'exterior:Fenced yard': 'no' },
  });
  assert.deepEqual(kept.conflicts, []);
  assert.equal(db.admin(`select checks->>'exterior:Fenced yard' as v from public.home_member_state where home_id = '${p.home}' and user_id = '${p.owner}'`)[0].v, 'true');
});

restTest('concurrent sharing at the same revision over HTTP: one applies, the other matches no row — the app never reaches the guard conflict', async () => {
  const p = await household();
  const { record } = await reflect(p.owner, p.home, 0, 'home', 'Porch.');
  const results = await Promise.all([
    T.updateTourSharing(rest(p.owner), p.owner, record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer }),
    T.updateTourSharing(rest(p.owner), p.owner, record, { shareFeeling: true, shareNotes: true, sharedWithUserId: p.coBuyer }),
    T.updateTourSharing(rest(p.owner), p.owner, record, { shareFeeling: false, shareNotes: true, sharedWithUserId: p.coBuyer }),
  ].map((promise) => Promise.race([promise, new Promise((_, reject) => { setTimeout(() => reject(new Error('no answer within 5s')), 5000); })])));
  assert.equal(results.filter((r) => r.result === 'applied').length, 1);
  assert.equal(results.filter((r) => r.result === 'conflict').length, 2);
  assert.equal(db.admin(`select revision from public.home_tour_reflections where id = '${record.id}'`)[0].revision, 2);
});

restTest('a lost response: the reflection op is kept for an identical retry; sharing is reconciled by reading, never resent', async () => {
  const p = await household();
  const dead = `http://127.0.0.1:${await freePort()}`;
  const op = { opId: randomUUID(), expectedRevision: 0, feeling: 'home', notes: '' };
  const lost = await runReflectionOperation(rest(p.owner, dead), p.home, op);
  assert.equal(lost.outcome, 'uncertain');
  assert.equal(lost.pending, op);
  const retried = await runReflectionOperation(rest(p.owner), p.home, lost.pending);
  assert.equal(retried.outcome, 'saved');

  let updates = 0;
  const outcome = await runSharingChange(rest(p.owner), { userId: p.owner, record: retried.record, next: { shareFeeling: true }, partnerId: p.coBuyer }, {
    update: (...args) => { updates += 1; return T.updateTourSharing(rest(p.owner, dead), ...args.slice(1)); },
    reconcile: (_client, ...args) => T.reconcileSharingAfterUncertainFailure(rest(p.owner), ...args),
  });
  assert.equal(outcome.outcome, 'reconciled');
  assert.equal(updates, 1, 'never resent');
  assert.equal(outcome.record.shareFeeling, false, 'shows what is shared now');
});

// Resolved by the D1 guard hotfix (PR #221, 2026-12-12 migration): the
// guard's FLH_REFLECTION_CONFLICT used SQLSTATE 40001, which PostgREST retried
// without limit. It now raises PT409. A hand-written direct-API PATCH that
// bypasses the revision filter (the app never sends one) answers at once with
// HTTP 409, and the client maps it to a conflict.
restTest('a direct PATCH that bypasses the revision filter answers at once with PT409 (HTTP 409) and is not retried', async () => {
  const p = await household();
  const { record } = await reflect(p.owner, p.home, 0, 'home');
  const logged = () => Number(db.admin(`select xact_rollback::bigint as n from pg_stat_database where datname = current_database()`)[0].n);
  const rollbacksBefore = logged();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const answer = await rest(p.owner).from('home_tour_reflections').update({ share_notes: true, revision: 1 }).eq('id', record.id).abortSignal(controller.signal);
  clearTimeout(timer);
  assert.equal(answer.error?.code, 'PT409', 'answered with the guard conflict');
  assert.equal(answer.status, 409);
  assert.ok(T.isReflectionConflict(answer.error), 'the client recognises it');
  assert.ok(logged() - rollbacksBefore < 20, 'not retried in a loop');
  assert.equal(db.admin(`select revision, share_notes from public.home_tour_reflections where id = '${record.id}'`)[0].share_notes, false, 'nothing was written');
});
