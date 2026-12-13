// Touring Experience D1 guard hotfix
// (supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql,
//  docs/touring-experience/d1-guard-hotfix.md).
//
// Part 1 (real Postgres, FLH_TEST_PGHOST): the migration changes only the
// guard's conflict SQLSTATE (40001 → PT409); everything else in the schema is
// identical; it is idempotent; its preflight refuses unexpected states; the
// read-only check reads both states; the documented rollback restores the D1
// definition exactly.
//
// Part 2 (real PostgREST, FLH_TEST_POSTGREST_BIN as well): the root cause
// reproduced on the D1 definition (bounded: a private PostgREST on a throwaway
// database, stopped right after), and the fix verified over HTTP — prompt
// 409s, no server-side retries, valid sharing, the compare-and-swap, private
// fields, and tour start / cancel unchanged. Attempts are counted exactly by a
// test-only BEFORE UPDATE trigger that runs before the guard and bumps a
// sequence (sequences ignore rollback, so every retry is counted).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { PostgrestClient } from '@supabase/postgrest-js';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation } = await import('../src/lib/supabase/collaboration.js');
const T = await import('../src/lib/supabase/tourReflections.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const D1 = 'supabase/migrations/2026-12-11-home-tour-reflections.sql';
const HOTFIX = 'supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql';
const CHECK = read('supabase/home-tour-reflections-guard-hotfix-check.sql').replace(/;\s*$/, '');
const D1_CHECK = read('supabase/home-tour-reflections-check.sql').replace(/;\s*$/, '');
// The documented rollback: the D1 guard definition, verbatim from the D1 migration.
const ROLLBACK = `begin;\n${read(D1).match(/create or replace function public\.home_tour_reflections_guard\(\)[\s\S]*?\nrevoke all on function public\.home_tour_reflections_guard\(\)[^\n]*\n/)[0]}commit;`;

const BIN = process.env.FLH_TEST_POSTGREST_BIN;
const REST = DB_TESTS_ENABLED && Boolean(BIN);
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const restTest = (name, fn) => test(name, { skip: REST ? false : (DB_TESTS_ENABLED ? 'set FLH_TEST_POSTGREST_BIN to a PostgREST binary' : DB_SKIP_REASON) }, fn);

const BEFORE_HOTFIX = POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== HOTFIX);
const databases = [];
const servers = [];
after(() => { for (const s of servers) s.kill('SIGKILL'); for (const d of databases) d.drop(); });
function database(steps = POST_SNAPSHOT_MIGRATIONS) {
  const db = createTestDatabase({ steps });
  databases.push(db);
  return db;
}

/* ------------------------------ part 1: the migration ------------------------------ */

const catalog = (db) => ({
  functions: db.admin(`select p.oid::int as oid, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn, md5(p.prosrc) as body,
      p.prosecdef, p.proconfig, p.proacl::text as acl, p.proowner::int as owner
    from pg_proc p where p.pronamespace = 'public'::regnamespace order by 2`),
  triggers: db.admin(`select c.relname as tbl, t.tgname, t.tgfoid::int as fn, t.tgtype, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where not t.tgisinternal order by 1, 2`),
  policies: db.admin(`select tablename, policyname, cmd, qual, with_check from pg_policies order by 1, 2`),
  tablePrivileges: db.admin(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`),
  columnPrivileges: db.admin(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' order by 1, 2, 3, 4`),
  columns: db.admin(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_schema = 'public' order by 1, 2`),
});
const guardSource = (db) => db.admin(`select prosrc from pg_proc where oid = 'public.home_tour_reflections_guard()'::regprocedure`)[0].prosrc;
const checkRows = (db) => Object.fromEntries(db.admin(CHECK).map((row) => [row.check_name, row]));

dbTest('the migration changes only the guard’s conflict SQLSTATE; OID, owner, privileges, settings, trigger and every other object are identical', () => {
  const db = database(BEFORE_HOTFIX);
  const before = catalog(db);
  const d1Source = guardSource(db);
  assert.match(d1Source, /'FLH_REFLECTION_CONFLICT' using errcode = '40001'/);
  const preCheck = checkRows(db);
  assert.equal(preCheck['conflict is non-retryable (PT409, not 40001)'].ok, false);
  assert.match(preCheck['conflict is non-retryable (PT409, not 40001)'].detail, /still 40001/);
  for (const [name, row] of Object.entries(preCheck)) if (!name.startsWith('conflict is non-retryable')) assert.equal(row.ok, true, name);

  const applied = db.applyFile(HOTFIX);
  assert.equal(applied.ok, true, applied.error);
  const afterApply = catalog(db);
  const changed = afterApply.functions.filter((fn, i) => JSON.stringify(fn) !== JSON.stringify(before.functions[i]));
  assert.deepEqual(changed.map((fn) => fn.fn), ['home_tour_reflections_guard()'], 'only the guard body changed');
  const [was] = before.functions.filter((fn) => fn.fn === 'home_tour_reflections_guard()');
  const [now] = changed;
  assert.deepEqual({ ...now, body: null }, { ...was, body: null }, 'same OID, owner, ACL, SECURITY INVOKER and search_path');
  for (const key of ['triggers', 'policies', 'tablePrivileges', 'columnPrivileges', 'columns']) assert.deepEqual(afterApply[key], before[key], key);

  // Source: identical apart from the errcode and one comment line.
  const strip = (src) => src.split('\n').filter((line) => !line.includes('PT409, not 40001')).join('\n');
  assert.equal(strip(guardSource(db)).replace("errcode = 'PT409'", "errcode = '40001'"), d1Source);

  for (const row of Object.values(checkRows(db))) assert.equal(row.ok, true, `${row.check_name}: ${row.detail}`);
  for (const row of db.admin(D1_CHECK)) assert.equal(row.ok, true, `D1 check after the hotfix: ${row.check_name}`);

  const again = db.applyFile(HOTFIX);
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(catalog(db), afterApply, 're-running changes nothing');
});

dbTest('preflight: refuses without D1, and refuses a guard it does not recognise, changing nothing', () => {
  const bare = database(POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== HOTFIX && step.file !== D1));
  const missing = bare.applyFile(HOTFIX);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /hotfix preflight: .*missing/);
  assert.equal(bare.admin(`select to_regprocedure('public.home_tour_reflections_guard()') is null as absent`)[0].absent, true, 'nothing created');

  const db = database(BEFORE_HOTFIX);
  db.exec(`alter function public.home_tour_reflections_guard() security definer`);
  const definer = db.applyFile(HOTFIX);
  assert.equal(definer.ok, false);
  assert.match(definer.error, /SECURITY INVOKER/);
  db.exec(`alter function public.home_tour_reflections_guard() security invoker`);
  const original = guardSource(db);
  db.exec(`create or replace function public.home_tour_reflections_guard() returns trigger language plpgsql security invoker set search_path = '' as $$ begin return new; end $$`);
  const unknown = db.applyFile(HOTFIX);
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /does not raise FLH_REFLECTION_CONFLICT as D1 defined it/);
  assert.match(guardSource(db), /begin return new; end/, 'left as it was');
  assert.ok(original.includes("'40001'"));
});

dbTest('the documented rollback restores the D1 guard exactly (and with it, the retryable 40001)', () => {
  const db = database();
  const hotfixed = catalog(db);
  assert.ok(guardSource(db).includes("errcode = 'PT409'"));
  db.exec(ROLLBACK);
  const reference = database(BEFORE_HOTFIX);
  assert.equal(guardSource(db), guardSource(reference), 'byte-identical to the D1 definition');
  const rolledBack = catalog(db);
  const guard = (c) => c.functions.find((fn) => fn.fn === 'home_tour_reflections_guard()');
  assert.deepEqual({ ...guard(rolledBack), body: null }, { ...guard(hotfixed), body: null }, 'same OID, owner and privileges');
  assert.match(checkRows(db)['conflict is non-retryable (PT409, not 40001)'].detail, /still 40001/);
  const reapplied = db.applyFile(HOTFIX);
  assert.equal(reapplied.ok, true, reapplied.error);
});

/* ------------------------------ part 2: over PostgREST ------------------------------ */

const SECRET = `flh-test-${randomUUID()}-${randomUUID()}`;
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims) {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
}
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

// A throwaway database (with or without the hotfix) behind its own PostgREST.
async function stack(steps) {
  const db = database(steps);
  db.exec(`
    do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
    grant anon, authenticated, service_role to authenticator;
    -- Supabase's own auth.uid(): PostgREST sets request.jwt.claims.
    create or replace function auth.uid() returns uuid language sql stable as $f$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;
    -- Test-only attempt counter (fires before the guard; survives rollback).
    create sequence public.qa_guard_attempts;
    create function public.qa_count_attempt() returns trigger language plpgsql security definer set search_path = '' as $f$
      begin perform nextval('public.qa_guard_attempts'); return new; end $f$;
    create trigger aa_qa_count_attempt before update on public.home_tour_reflections for each row execute function public.qa_count_attempt();`);
  const port = await freePort();
  const host = process.env.FLH_TEST_PGHOST;
  const pgPort = process.env.FLH_TEST_PGPORT || '5432';
  const server = spawn(BIN, [], {
    env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: `postgres://authenticator@${host.startsWith('/') ? `/${db.name}?host=${encodeURIComponent(host)}&port=${pgPort}` : `${host}:${pgPort}/${db.name}`}`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_DB_POOL: '4',
      PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(port), PGRST_LOG_LEVEL: 'crit',
    },
    stdio: 'ignore',
  });
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${base}/`)).status < 500) break; } catch { /* starting */ }
    if (i > 100) throw new Error('PostgREST did not start');
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  const rest = (userId) => new PostgrestClient(base, { headers: { Authorization: `Bearer ${jwt(userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' })}` } });
  const attempts = () => Number(db.admin(`select last_value::int - (case when is_called then 0 else 1 end) as n from public.qa_guard_attempts`)[0].n);
  const stop = () => new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGKILL'); });
  return { db, rest, attempts, stop, base };
}

async function household(s) {
  const { db, rest } = s;
  const user = (name) => db.createUser({ email: `${name}.${randomUUID().slice(0, 8)}@example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = db.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [member, role] of [[p.coBuyer, 'co_buyer'], [p.realtor, 'realtor']]) {
    const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
    const invitation = await createInvitation(db.clientFor(p.owner), p.search, p.owner, email, role);
    assert.equal((await acceptInvitation(db.clientFor(member), invitation.token)).success, true);
  }
  const inserted = await rest(p.owner).from('homes').insert({ user_id: p.owner, search_id: p.search, address: `${randomUUID().slice(0, 4)} Elm St, Ferndale, MI`, price: '500000' }).select('id').single();
  assert.equal(inserted.error, null, JSON.stringify(inserted.error));
  p.home = inserted.data.id;
  const reflected = await T.completeHomeReflection(rest(p.owner), { homeId: p.home, expectedRevision: 0, opId: randomUUID(), feeling: 'home', notes: 'Private note.' });
  assert.equal(reflected.result, 'applied');
  p.record = reflected.record;
  return p;
}
const timed = async (promise) => { const t = Date.now(); const value = await promise; return { value, ms: Date.now() - t }; };
const invalidPatch = (s, p, signal) => {
  const query = s.rest(p.owner).from('home_tour_reflections').update({ share_feeling: true, shared_with_user_id: p.coBuyer, revision: p.record.revision }).eq('id', p.record.id);
  return signal ? query.abortSignal(signal) : query;
};

restTest('root cause (D1 definition, isolated and bounded): an invalid-revision PATCH never answers while PostgREST retries it', async (t) => {
  const s = await stack(BEFORE_HOTFIX);
  const p = await household(s);
  const before = s.attempts();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  const { value: answer } = await timed(invalidPatch(s, p, controller.signal));
  clearTimeout(timer);
  assert.match(String(answer.error?.message || ''), /abort/i, 'no HTTP answer within 2 s');
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  const during = s.attempts() - before;
  assert.ok(during > 50, `PostgREST retried the transaction ${during} times`);
  t.diagnostic(`D1 definition: ${during} guard attempts for one request in ~3 s; no HTTP answer`);
  const later = s.attempts();
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  assert.ok(s.attempts() > later, 'still retrying after the client gave up');
  await s.stop(); // bounded: this private PostgREST is stopped here
  assert.equal(s.db.admin(`select share_feeling from public.home_tour_reflections where id = '${p.record.id}'`)[0].share_feeling, false, 'nothing written');
});

let fixed;
const fixedStack = async () => { fixed ||= await stack(POST_SNAPSHOT_MIGRATIONS); return fixed; };

restTest('fixed: an invalid-revision PATCH answers 409 PT409 promptly, attempted exactly once', async (t) => {
  const s = await fixedStack();
  const p = await household(s);
  const before = s.attempts();
  const { value: answer, ms } = await timed(invalidPatch(s, p));
  assert.equal(answer.status, 409);
  assert.equal(answer.error.code, 'PT409');
  assert.equal(answer.error.message, 'FLH_REFLECTION_CONFLICT');
  assert.match(answer.error.details, /expected revision 0, row is at 1/);
  assert.ok(ms < 1500, `answered in ${ms} ms`);
  t.diagnostic(`hotfix: HTTP ${answer.status} ${answer.error.code} in ${ms} ms, ${s.attempts() - before} attempt(s)`);
  assert.equal(s.attempts() - before, 1, 'one attempt, no retry');
  assert.equal(T.isReflectionConflict(answer.error), true, 'the client recognises it as a conflict');
});

restTest('fixed: 30 repeated invalid updates (10 in parallel) → 30 × 409, 30 attempts, no persistent retries, no busy connections', async () => {
  const s = await fixedStack();
  const p = await household(s);
  const before = s.attempts();
  const statuses = [];
  for (let round = 0; round < 3; round += 1) {
    const answers = await Promise.all(Array.from({ length: 10 }, () => invalidPatch(s, p)));
    statuses.push(...answers.map((a) => a.status));
  }
  assert.deepEqual([...new Set(statuses)], [409]);
  assert.equal(s.attempts() - before, 30);
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  assert.equal(s.attempts() - before, 30, 'nothing keeps retrying afterwards');
  const busy = s.db.admin(`select count(*)::int as n from pg_stat_activity where datname = current_database() and usename = 'authenticator' and state <> 'idle'`)[0].n;
  assert.equal(busy, 0, 'no PostgREST connection left running');
  assert.equal(s.db.admin(`select share_feeling, revision from public.home_tour_reflections where id = '${p.record.id}'`)[0].revision, 1, 'nothing written');
});

restTest('fixed: valid owner sharing works; stale and concurrent sharing never overwrites a newer value', async () => {
  const s = await fixedStack();
  const p = await household(s);
  const shared = await T.updateTourSharing(s.rest(p.owner), p.owner, p.record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(shared.result, 'applied');
  assert.deepEqual([shared.record.shareFeeling, shared.record.revision, shared.record.sharedWithUserId], [true, 2, p.coBuyer]);
  const seen = await T.loadSharedTourReflections(s.rest(p.coBuyer), p.search, [p.home]);
  assert.deepEqual(seen.map((r) => [r.feeling, r.notes]), [['home', null]]);

  // The app path with a stale revision: 0 rows → conflict with the current row.
  const stale = await T.updateTourSharing(s.rest(p.owner), p.owner, p.record, { shareFeeling: false, shareNotes: true, sharedWithUserId: p.coBuyer });
  assert.equal(stale.result, 'conflict');
  assert.deepEqual([stale.record.shareFeeling, stale.record.shareNotes], [true, false]);

  // Three concurrent app-path writers at the same revision: exactly one applies.
  const results = await Promise.all([[true, true], [false, true], [false, false]].map(([f, n]) => T.updateTourSharing(s.rest(p.owner), p.owner, shared.record, { shareFeeling: f, shareNotes: n, sharedWithUserId: p.coBuyer })));
  assert.equal(results.filter((r) => r.result === 'applied').length, 1);
  assert.equal(results.filter((r) => r.result === 'conflict').length, 2);
  const winner = results.find((r) => r.result === 'applied').record;

  // Two concurrent unfiltered PATCHes (no revision filter, both claim old + 1):
  // one applies, the other meets the guard and answers 409 promptly.
  const raw = (f) => s.rest(p.owner).from('home_tour_reflections').update({ share_feeling: f, share_notes: true, shared_with_user_id: p.coBuyer, revision: winner.revision + 1 }).eq('id', p.record.id).select('share_feeling, revision');
  const { value: pair, ms } = await timed(Promise.all([raw(true), raw(false)]));
  assert.deepEqual(pair.map((a) => a.status).sort(), [200, 409]);
  assert.ok(ms < 3000, `${ms} ms`);
  const won = pair.find((a) => a.status === 200).data[0];
  const stored = s.db.admin(`select share_feeling, revision from public.home_tour_reflections where id = '${p.record.id}'`)[0];
  assert.deepEqual(stored, won, 'the winner’s values are intact');

  // Revocation still works.
  const current = await T.loadTourRecord(s.rest(p.owner), p.owner, p.home);
  const revoked = await T.updateTourSharing(s.rest(p.owner), p.owner, current, { shareFeeling: false, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(revoked.result, 'applied');
  assert.equal(revoked.record.sharedWithUserId, null);
  assert.deepEqual(await T.loadSharedTourReflections(s.rest(p.coBuyer), p.search, [p.home]), []);
});

restTest('fixed: private fields stay protected (42501 and RLS), Realtors and strangers see nothing', async () => {
  const s = await fixedStack();
  const p = await household(s);
  for (const patch of [{ notes: 'rewritten', revision: 2 }, { feeling: 'not_home', revision: 2 }, { tour_started_at: new Date().toISOString(), revision: 2 }]) {
    const answer = await s.rest(p.owner).from('home_tour_reflections').update(patch).eq('id', p.record.id);
    assert.equal(answer.error?.code, '42501', JSON.stringify(patch));
  }
  assert.equal((await s.rest(p.owner).from('home_tour_reflections').select('applied_ops').eq('id', p.record.id)).error?.code, '42501');
  assert.equal((await s.rest(p.owner).from('home_tour_reflections').insert({ search_id: p.search, home_id: p.home, user_id: p.owner })).error?.code, '42501');
  for (const user of [p.coBuyer, p.realtor, p.outsider]) {
    const { data, error } = await s.rest(user).from('home_tour_reflections').select('notes').eq('home_id', p.home);
    assert.equal(error, null);
    assert.deepEqual(data, []);
    const forged = await s.rest(user).from('home_tour_reflections').update({ share_feeling: true, revision: 2 }).eq('id', p.record.id).select('id');
    assert.deepEqual(forged.data ?? [], [], 'no row to update');
  }
  const row = s.db.admin(`select notes, feeling, revision from public.home_tour_reflections where id = '${p.record.id}'`)[0];
  assert.deepEqual(row, { notes: 'Private note.', feeling: 'home', revision: 1 });
});

restTest('fixed: D1 tour start and cancel behave exactly as before (RPC results, replay, stale, lifecycle untouched)', async () => {
  const s = await fixedStack();
  const p = await household(s);
  const inserted = await s.rest(p.owner).from('homes').insert({ user_id: p.owner, search_id: p.search, address: `${randomUUID().slice(0, 4)} Oak St, Ferndale, MI`, price: '400000' }).select('id').single();
  const home = inserted.data.id;
  const hms = () => s.db.admin(`select status, toured_at, is_favorite, reaction from public.home_member_state where home_id = '${home}' and user_id = '${p.owner}'`)[0] || null;
  const before = hms();
  const op = randomUUID();
  const started = await T.startHomeTour(s.rest(p.owner), { homeId: home, expectedRevision: 0, opId: op, active: true });
  assert.equal(started.result, 'applied');
  assert.ok(started.record.tourStartedAt);
  assert.equal((await T.startHomeTour(s.rest(p.owner), { homeId: home, expectedRevision: 0, opId: op, active: true })).result, 'already_applied');
  const stale = await T.startHomeTour(s.rest(p.owner), { homeId: home, expectedRevision: 0, opId: randomUUID(), active: false });
  assert.equal(stale.result, 'conflict');
  const cancelled = await T.startHomeTour(s.rest(p.owner), { homeId: home, expectedRevision: started.record.revision, opId: randomUUID(), active: false });
  assert.equal(cancelled.result, 'applied');
  assert.equal(cancelled.record.tourStartedAt, null);
  assert.deepEqual(hms(), before, 'start / cancel never touch Toured, Favorite, status or reaction');
  const other = await T.startHomeTour(s.rest(p.realtor), { homeId: home, expectedRevision: 0, opId: randomUUID(), active: true }).catch((error) => error);
  assert.equal(other.code, 'forbidden');
});
