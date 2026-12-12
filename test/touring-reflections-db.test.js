// The Touring Experience D1 migration against a real Postgres
// (docs/database-tests.md, docs/touring-experience/technical-spec-d0.md §3,
// §4, §6, §10, §10.1): privacy and effective privileges, start / cancel, the
// atomic reflection + Toured + Favorite transaction (consumed by D2), the
// bounded operation ledger, the database-enforced sharing compare-and-swap,
// departed-share cleanup beside the Realtor cleanup trigger, cascades, and
// real concurrent sessions. Skips unless FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, createRealtorSuggestion, leaveSearch, removeMember,
} = await import('../src/lib/supabase/collaboration.js');
const {
  completeHomeReflection, loadSharedTourReflections, loadTourRecord, reconcileSharingAfterUncertainFailure, startHomeTour,
  TOUR_REFLECTION_COLUMNS, updateTourSharing,
} = await import('../src/lib/supabase/tourReflections.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
async function invite(people, member, role) {
  const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
  const invitation = await createInvitation(as(people.owner), people.search, people.owner, email, role);
  assert.equal((await acceptInvitation(as(member), invitation.token)).success, true);
}
async function household() {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.${seq}@example.com`, firstName: name });
  const people = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  people.search = db.admin(`select id from public.searches where user_id = '${people.owner}'`)[0].id;
  await invite(people, people.coBuyer, 'co_buyer');
  await invite(people, people.realtor, 'realtor');
  return people;
}
async function addHome(people, extra = {}) {
  const inserted = await as(people.owner).from('homes').insert({ user_id: people.owner, search_id: people.search, address: `${seq}${randomUUID().slice(0, 4)} Elm St, Ferndale, MI`, price: '550000', ...extra }).select('id').single();
  assert.equal(inserted.error, null);
  return inserted.data.id;
}
const hms = (home, user) => db.admin(`select status, toured_at, is_favorite, reaction, ratings from public.home_member_state where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const row = (home, user) => db.admin(`select * from public.home_tour_reflections where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const setHms = (home, user, values) => db.exec(`insert into public.home_member_state (home_id, user_id, status, is_favorite, toured_at)
  values ('${home}', '${user}', ${values.status ? `'${values.status}'` : `'Saved'`}, ${values.is_favorite ? 'true' : 'false'}, ${values.toured_at ? `'${values.toured_at}'` : 'null'})
  on conflict (home_id, user_id) do update set status = excluded.status, is_favorite = excluded.is_favorite, toured_at = excluded.toured_at;`);
const start = (user, home, expectedRevision, active = true, opId = randomUUID()) => startHomeTour(as(user), { homeId: home, expectedRevision, opId, active });
const reflect = (user, home, expectedRevision, feeling, notes = '', opId = randomUUID()) => completeHomeReflection(as(user), { homeId: home, expectedRevision, opId, feeling, notes });
const rejectsWith = async (promise, code) => assert.rejects(promise, (error) => (error.cause?.code ?? error.code) === code || error.code === code);

// A real, separate Postgres session (its own psql process) that runs `body`
// as `user`, holding its transaction open for `holdSeconds` before commit.
function session(user, body, { holdSeconds = 0, delayMs = 0 } = {}) {
  const script = `begin;\nset local role authenticated;\nset local request.jwt.claim.sub = '${user}';\n${body};\n${holdSeconds ? `select pg_sleep(${holdSeconds});\n` : ''}commit;\n`;
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', process.env.FLH_TEST_PGHOST, '-U', process.env.FLH_TEST_PGUSER || 'postgres', '-d', db.name, '-f', '-'];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  return new Promise((resolve) => setTimeout(() => {
    const child = spawn('psql', args);
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => {
      const line = stderr.split('\n').find((l) => /ERROR:/.test(l));
      const [, code = null] = line?.match(/ERROR:\s*([0-9A-Z]{5})/) || [];
      resolve({ ok: status === 0, stdout: stdout.trim(), code, error: line || null });
    });
    child.stdin.end(script);
  }, delayMs));
}
const rpcSql = (fn, args) => `select coalesce(json_agg(t), '[]'::json) from public.${fn}(${args}) t`;

/* -------------------------------- privileges -------------------------------- */

dbTest('effective privileges: select (no ledger) and four update columns for authenticated; nothing for anon or service_role', () => {
  const columns = db.admin(`select a.attname as name,
      has_column_privilege('authenticated', 'public.home_tour_reflections'::regclass, a.attnum, 'SELECT') as auth_select,
      has_column_privilege('authenticated', 'public.home_tour_reflections'::regclass, a.attnum, 'UPDATE') as auth_update,
      has_column_privilege('anon', 'public.home_tour_reflections'::regclass, a.attnum, 'SELECT') or has_column_privilege('anon', 'public.home_tour_reflections'::regclass, a.attnum, 'UPDATE') as anon_any,
      has_column_privilege('service_role', 'public.home_tour_reflections'::regclass, a.attnum, 'SELECT') or has_column_privilege('service_role', 'public.home_tour_reflections'::regclass, a.attnum, 'UPDATE') as service_any
    from pg_attribute a where a.attrelid = 'public.home_tour_reflections'::regclass and a.attnum > 0 and not a.attisdropped order by a.attname`);
  assert.deepEqual(columns.filter((c) => c.auth_update).map((c) => c.name), ['revision', 'share_feeling', 'share_notes', 'shared_with_user_id']);
  assert.deepEqual(columns.filter((c) => !c.auth_select).map((c) => c.name), ['applied_ops']);
  assert.equal(columns.some((c) => c.anon_any || c.service_any), false, 'no inherited default grants survive');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const privilege of ['INSERT', 'DELETE', 'TRUNCATE', 'UPDATE', 'REFERENCES', 'TRIGGER']) {
      assert.equal(db.admin(`select has_table_privilege('${role}', 'public.home_tour_reflections', '${privilege}') as ok`)[0].ok, false, `${role} ${privilege}`);
    }
  }
  for (const fn of ['start_home_tour(uuid,integer,uuid,boolean)', 'complete_home_reflection(uuid,integer,uuid,text,text)', 'resolve_shared_tour_reflections(uuid,uuid[])']) {
    const [p] = db.admin(`select has_function_privilege('authenticated', '${fn}', 'EXECUTE') as auth, has_function_privilege('anon', '${fn}', 'EXECUTE') as anon, has_function_privilege('service_role', '${fn}', 'EXECUTE') as service`);
    assert.deepEqual(p, { auth: true, anon: false, service: false }, fn);
  }
  for (const fn of ['home_tour_reflections_guard()', 'revoke_departed_reflection_shares()']) {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(db.admin(`select has_function_privilege('${role}', '${fn}', 'EXECUTE') as ok`)[0].ok, false, `${role} ${fn}`);
    }
  }
});

dbTest('clients cannot insert, delete, or write feeling, notes, tour times, identity or the ledger directly', async () => {
  const p = await household();
  const home = await addHome(p);
  const { record } = await start(p.owner, home, 0);
  const id = record.id;
  assert.equal((await as(p.owner).from('home_tour_reflections').insert({ home_id: home, user_id: p.owner, search_id: p.search, feeling: 'home' })).error.code, '42501');
  assert.equal((await as(p.owner).from('home_tour_reflections').delete().eq('id', id)).error.code, '42501');
  for (const patch of [{ feeling: 'home' }, { notes: 'x' }, { tour_started_at: null }, { reflected_at: '2020-01-01' }, { applied_ops: [] }, { user_id: p.coBuyer }, { home_id: home }]) {
    assert.equal((await as(p.owner).from('home_tour_reflections').update({ ...patch, revision: 2 }).eq('id', id)).error.code, '42501', JSON.stringify(patch));
  }
  assert.equal((await as(p.owner).from('home_tour_reflections').select('applied_ops').eq('id', id)).error.code, '42501', 'the ledger is not readable');
  const anon = db.admin(`select has_table_privilege('anon', 'public.home_tour_reflections', 'SELECT') as ok`)[0].ok;
  assert.equal(anon, false, 'anonymous access denied');
  assert.equal(row(home, p.owner).revision, 1, 'nothing changed');
});

/* ------------------------------ privacy and scope ------------------------------ */

dbTest('only the author reads their row; co-buyer, Realtor, outsider and removed participants see nothing and cannot start a tour', async () => {
  const p = await household();
  const home = await addHome(p);
  await start(p.owner, home, 0);
  await start(p.coBuyer, home, 0);
  const visible = async (viewer) => (await as(viewer).from('home_tour_reflections').select(TOUR_REFLECTION_COLUMNS).eq('home_id', home)).data.map((r) => r.user_id);
  assert.deepEqual(await visible(p.owner), [p.owner]);
  assert.deepEqual(await visible(p.coBuyer), [p.coBuyer]);
  assert.deepEqual(await visible(p.realtor), []);
  assert.deepEqual(await visible(p.outsider), []);
  for (const user of [p.realtor, p.outsider]) {
    await rejectsWith(start(user, home, 0), '42501');
    await rejectsWith(reflect(user, home, 0, 'home'), '42501');
    await rejectsWith(loadSharedTourReflections(as(user), p.search, [home]), '42501');
  }
  await removeMember(as(p.owner), p.search, p.coBuyer);
  assert.deepEqual(await visible(p.coBuyer), [], 'a removed co-buyer loses access; the row is kept');
  assert.ok(row(home, p.coBuyer));
  await rejectsWith(start(p.coBuyer, home, 1), '42501');
});

dbTest('cross-search homes and staged Realtor suggestions are rejected', async () => {
  const a = await household();
  const b = await household();
  const homeA = await addHome(a);
  await rejectsWith(start(b.owner, homeA, 0), '42501');
  await rejectsWith(reflect(b.owner, homeA, 0, 'home'), '42501');
  await rejectsWith(loadSharedTourReflections(as(b.owner), a.search, [homeA]), '42501');
  const suggestion = await createRealtorSuggestion(as(a.realtor), a.search, { address: `${seq} Staged Ct`, listingUrl: `https://example.com/staged-${seq}` });
  assert.equal(suggestion.result, 'created');
  await rejectsWith(start(a.owner, suggestion.home_id, 0), '42501');
  await rejectsWith(reflect(a.owner, suggestion.home_id, 0, 'home'), '42501');
  assert.equal(row(suggestion.home_id, a.owner), null);
});

/* ------------------------------- start and cancel ------------------------------- */

dbTest('start and cancel never touch Toured, Favorite, status or Match inputs; replay and stale revisions are safe', async () => {
  const p = await household();
  const home = await addHome(p);
  setHms(home, p.owner, { status: 'Want to Tour', is_favorite: true });
  const before = hms(home, p.owner);

  const op = randomUUID();
  const started = await start(p.owner, home, 0, true, op);
  assert.equal(started.result, 'applied');
  assert.equal(started.record.revision, 1);
  assert.ok(started.record.tourStartedAt);
  assert.deepEqual(hms(home, p.owner), before, 'starting a tour changes no lifecycle field');

  const replay = await start(p.owner, home, 0, true, op);
  assert.equal(replay.result, 'already_applied');
  assert.equal(row(home, p.owner).revision, 1, 'a replay writes nothing');

  assert.equal((await start(p.owner, home, 0)).result, 'conflict', 'a new op with a stale revision conflicts');

  const cancelOp = randomUUID();
  const cancelled = await start(p.owner, home, 1, false, cancelOp);
  assert.equal(cancelled.result, 'applied');
  assert.equal(cancelled.record.tourStartedAt, null);
  assert.equal(cancelled.record.revision, 2);

  // The original start is retried after the cancel: it must not restart the tour.
  const lateRetry = await start(p.owner, home, 0, true, op);
  assert.equal(lateRetry.result, 'already_applied');
  assert.equal(lateRetry.record.tourStartedAt, null);
  assert.equal(row(home, p.owner).tour_started_at, null);
  assert.deepEqual(hms(home, p.owner), before);

  // Starting again is a new action at the current revision.
  assert.equal((await start(p.owner, home, 2)).result, 'applied');
  assert.equal(row(home, p.owner).revision, 3);
  // The authoritative state reloads.
  assert.ok((await loadTourRecord(as(p.owner), p.owner, home)).tourStartedAt);
});

dbTest('a tour cannot be started on a home the caller archived; cancelling keeps any reflection', async () => {
  const p = await household();
  const home = await addHome(p);
  setHms(home, p.owner, { status: 'Archived' });
  await rejectsWith(start(p.owner, home, 0), 'archived');
  assert.equal(row(home, p.owner), null);

  const other = await addHome(p);
  await start(p.owner, other, 0);
  await reflect(p.owner, other, 1, 'unsure', 'kitchen smaller than photos');
  const cancelled = await start(p.owner, other, 2, false);
  assert.equal(cancelled.result, 'applied');
  const stored = row(other, p.owner);
  assert.equal(stored.feeling, 'unsure');
  assert.equal(stored.notes, 'kitchen smaller than photos');
  assert.ok(stored.reflected_at);
});

/* ------------------------- the atomic reflection transaction ------------------------- */

const TRANSITIONS = [
  // [description, legacy is_favorite, previous feeling, next feeling, expected is_favorite]
  ['none → home (first positive) adds the Favorite', false, null, 'home', true],
  ['none → home retains a legacy Favorite', true, null, 'home', true],
  ['none → unsure removes a legacy Favorite (first nonpositive)', true, null, 'unsure', false],
  ['none → not_home removes a legacy Favorite (first nonpositive)', true, null, 'not_home', false],
  ['none → unsure without a Favorite stays off', false, null, 'unsure', false],
  ['unsure → home adds', false, 'unsure', 'home', true],
  ['not_home → home adds', false, 'not_home', 'home', true],
  ['home → unsure removes', true, 'home', 'unsure', false],
  ['home → not_home removes', true, 'home', 'not_home', false],
  ['unsure → not_home unchanged', false, 'unsure', 'not_home', false],
  ['not_home → unsure unchanged', false, 'not_home', 'unsure', false],
];

dbTest('every §3.2 Favorite transition, with Toured set once and never archived', async () => {
  const p = await household();
  for (const [label, legacyFavorite, prev, next, expected] of TRANSITIONS) {
    const home = await addHome(p);
    let revision = 0;
    if (prev) {
      setHms(home, p.owner, { status: 'Saved', is_favorite: false });
      const first = await reflect(p.owner, home, 0, prev);
      revision = first.record.revision;
      db.exec(`update public.home_member_state set is_favorite = ${legacyFavorite} where home_id = '${home}' and user_id = '${p.owner}'`);
    } else {
      setHms(home, p.owner, { status: 'Want to Tour', is_favorite: legacyFavorite });
    }
    const outcome = await reflect(p.owner, home, revision, next, 'notes');
    assert.equal(outcome.result, 'applied', label);
    const state = hms(home, p.owner);
    assert.equal(state.is_favorite, expected, label);
    assert.ok(state.toured_at, `${label}: Toured`);
    assert.notEqual(state.status, 'Archived', `${label}: never archived`);
    assert.equal(outcome.lifecycle.favorite_removed, legacyFavorite && !expected, `${label}: removal reported`);
  }
});

dbTest('notes-only edits never restore a manually removed Favorite; toured_at is never overwritten or back-dated', async () => {
  const p = await household();
  const home = await addHome(p);
  const backfilled = '2026-09-09T12:00:00+00:00';
  setHms(home, p.owner, { status: 'Want to Tour', toured_at: backfilled });
  const first = await reflect(p.owner, home, 0, 'home');
  assert.equal(hms(home, p.owner).is_favorite, true);
  assert.equal(new Date(hms(home, p.owner).toured_at).toISOString(), new Date(backfilled).toISOString(), 'existing toured_at kept');

  db.exec(`update public.home_member_state set is_favorite = false where home_id = '${home}' and user_id = '${p.owner}'`); // L10 removal
  const edited = await reflect(p.owner, home, first.record.revision, 'home', 'loved the porch');
  assert.equal(edited.result, 'applied');
  assert.equal(hms(home, p.owner).is_favorite, false, 'same → same leaves the removal in place');

  const fresh = await addHome(p);
  const t0 = Date.now();
  await reflect(p.owner, fresh, 0, 'unsure');
  const touredAt = new Date(hms(fresh, p.owner).toured_at).getTime();
  assert.ok(touredAt >= t0 - 5000 && touredAt <= Date.now() + 5000, 'toured_at is the real completion time');
  assert.ok(hms(fresh, p.owner), 'a missing lifecycle row is created as Saved');
  assert.equal(hms(fresh, p.owner).status, 'Saved');
});

dbTest('legacy Favorites without a new reflection are untouched; nothing is backfilled', async () => {
  const p = await household();
  const home = await addHome(p);
  setHms(home, p.owner, { status: 'Saved', is_favorite: true });
  await start(p.owner, home, 0);
  await start(p.owner, home, 1, false);
  assert.equal(hms(home, p.owner).is_favorite, true);
  assert.equal(hms(home, p.owner).toured_at, null);
  assert.equal(db.admin(`select count(*)::int as n from public.home_tour_reflections where feeling is not null and home_id = '${home}'`)[0].n, 0);
});

dbTest('a failure after the reflection write rolls back both tables', async () => {
  const p = await household();
  const home = await addHome(p);
  setHms(home, p.owner, { status: 'Want to Tour', is_favorite: true });
  await start(p.owner, home, 0);
  const beforeRow = row(home, p.owner);
  const beforeHms = hms(home, p.owner);
  db.exec(`create function public.test_fail_hms() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$;
    create trigger test_fail_hms before update on public.home_member_state for each row when (new.toured_at is distinct from old.toured_at) execute function public.test_fail_hms();`);
  try {
    await assert.rejects(reflect(p.owner, home, 1, 'not_home', 'should not persist'));
  } finally {
    db.exec('drop trigger test_fail_hms on public.home_member_state; drop function public.test_fail_hms();');
  }
  assert.deepEqual(row(home, p.owner), beforeRow, 'reflection unchanged');
  assert.deepEqual(hms(home, p.owner), beforeHms, 'lifecycle unchanged');
});

dbTest('reflections never write the Realtor-readable reaction, ratings or shared homes.notes (D-8)', async () => {
  const p = await household();
  const home = await addHome(p, { notes: 'shared note' });
  setHms(home, p.owner, { status: 'Want to Tour' });
  const before = { hms: hms(home, p.owner), notes: db.admin(`select notes from public.homes where id = '${home}'`)[0].notes };
  await reflect(p.owner, home, 0, 'home', 'private thoughts');
  const after = hms(home, p.owner);
  assert.equal(after.reaction, before.hms.reaction);
  assert.deepEqual(after.ratings, before.hms.ratings);
  assert.equal(db.admin(`select notes from public.homes where id = '${home}'`)[0].notes, 'shared note');
  const realtorView = await as(p.realtor).from('home_member_state').select('reaction,ratings,is_favorite').eq('home_id', home);
  assert.equal(JSON.stringify(realtorView.data).includes('private thoughts'), false);
});

/* ------------------------------ the operation ledger ------------------------------ */

dbTest('lost response followed by another successful write: the retry returns already_applied and never overwrites', async () => {
  const p = await household();
  const home = await addHome(p);
  const opA = randomUUID();
  const a = await reflect(p.owner, home, 0, 'home', 'first take', opA); // response "lost"
  assert.equal(a.result, 'applied');
  const b = await reflect(p.owner, home, 1, 'unsure', 'second tab'); // another tab saves
  assert.equal(b.result, 'applied');
  const retry = await reflect(p.owner, home, 0, 'home', 'first take', opA);
  assert.equal(retry.result, 'already_applied');
  assert.equal(retry.record.revision, 2);
  assert.equal(retry.record.feeling, 'unsure', 'the current (later) state is returned');
  assert.equal(row(home, p.owner).notes, 'second tab');
  assert.equal(row(home, p.owner).revision, 2, 'nothing re-applied');
  assert.equal(hms(home, p.owner).is_favorite, false);
});

dbTest('the ledger keeps at most 16 entries; an evicted op with a stale revision conflicts instead of applying', async () => {
  const p = await household();
  const home = await addHome(p);
  const first = randomUUID();
  await start(p.owner, home, 0, true, first);
  let revision = 1;
  for (let i = 0; i < 17; i += 1) {
    const r = await start(p.owner, home, revision, i % 2 === 1);
    assert.equal(r.result, 'applied');
    revision = r.record.revision;
  }
  const ledger = db.admin(`select applied_ops from public.home_tour_reflections where home_id = '${home}' and user_id = '${p.owner}'`)[0].applied_ops;
  assert.equal(ledger.length, 16);
  assert.equal(ledger.at(-1).rev, revision, 'newest entry last');
  assert.equal(ledger.some((e) => e.op === first), false, 'the first op aged out');
  const before = row(home, p.owner);
  const evicted = await start(p.owner, home, 0, true, first);
  assert.equal(evicted.result, 'conflict');
  assert.deepEqual(row(home, p.owner), before, 'nothing written');
});

/* ----------------------------------- sharing ----------------------------------- */

dbTest('independent sharing flags, recipient-only projection, immediate revocation; Realtors never see shared items', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'not_home', 'the street was loud');
  let record = await loadTourRecord(as(p.owner), p.owner, home);

  let shared = await updateTourSharing(as(p.owner), p.owner, record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(shared.result, 'applied');
  let view = await loadSharedTourReflections(as(p.coBuyer), p.search, [home]);
  assert.equal(view.length, 1);
  assert.equal(view[0].feeling, 'not_home');
  assert.equal(view[0].notes, null, 'notes stay private');
  assert.equal(view[0].displayName, 'owner');

  shared = await updateTourSharing(as(p.owner), p.owner, shared.record, { shareFeeling: false, shareNotes: true, sharedWithUserId: p.coBuyer });
  view = await loadSharedTourReflections(as(p.coBuyer), p.search, [home]);
  assert.equal(view[0].feeling, null);
  assert.equal(view[0].notes, 'the street was loud');

  // The author's own projection is empty; Realtors are refused outright.
  assert.deepEqual(await loadSharedTourReflections(as(p.owner), p.search, [home]), []);
  await rejectsWith(loadSharedTourReflections(as(p.realtor), p.search, [home]), '42501');
  assert.deepEqual((await as(p.coBuyer).from('home_tour_reflections').select(TOUR_REFLECTION_COLUMNS).eq('user_id', p.owner)).data, [], 'never the raw row');

  // Revoke both: target cleared by the guard, effective on the next read.
  record = shared.record;
  const revoked = await updateTourSharing(as(p.owner), p.owner, record, { shareFeeling: false, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(revoked.result, 'applied');
  assert.equal(revoked.record.sharedWithUserId, null);
  assert.deepEqual(await loadSharedTourReflections(as(p.coBuyer), p.search, [home]), []);
});

dbTest('sharing targets only the other current decision-maker', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home');
  const record = await loadTourRecord(as(p.owner), p.owner, home);
  for (const target of [p.realtor, p.outsider, p.owner]) {
    const attempt = await as(p.owner).from('home_tour_reflections')
      .update({ share_feeling: true, share_notes: false, shared_with_user_id: target, revision: record.revision + 1 }).eq('id', record.id);
    assert.ok(['42501', '23514'].includes(attempt.error?.code), `target ${target === p.owner ? 'self' : 'non-decision-maker'} rejected (${attempt.error?.code})`);
  }
  const noTarget = await as(p.owner).from('home_tour_reflections').update({ share_feeling: true, revision: record.revision + 1 }).eq('id', record.id);
  assert.equal(noTarget.error?.code, '23514', 'a flag without a recipient is invalid');
  assert.equal(row(home, p.owner).revision, record.revision);
});

dbTest('sharing compare-and-swap is enforced in the database: missing or stale revisions conflict and write nothing', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home', 'n');
  const record = await loadTourRecord(as(p.owner), p.owner, home);
  const noRevision = await as(p.owner).from('home_tour_reflections').update({ share_feeling: true, shared_with_user_id: p.coBuyer }).eq('id', record.id);
  assert.equal(noRevision.error.code, 'PT409', 'non-retryable conflict (D1 guard hotfix)');
  assert.match(noRevision.error.message, /FLH_REFLECTION_CONFLICT/);
  const stale = await as(p.owner).from('home_tour_reflections').update({ share_feeling: true, shared_with_user_id: p.coBuyer, revision: record.revision }).eq('id', record.id);
  assert.equal(stale.error.code, 'PT409');
  const jump = await as(p.owner).from('home_tour_reflections').update({ share_feeling: true, shared_with_user_id: p.coBuyer, revision: record.revision + 5 }).eq('id', record.id);
  assert.equal(jump.error.code, 'PT409');
  assert.equal(row(home, p.owner).share_feeling, false);

  // A stale writer through the app path gets a conflict with the current row.
  const first = await updateTourSharing(as(p.owner), p.owner, record, { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer });
  assert.equal(first.result, 'applied');
  const second = await updateTourSharing(as(p.owner), p.owner, record, { shareFeeling: false, shareNotes: true, sharedWithUserId: p.coBuyer });
  assert.equal(second.result, 'conflict');
  assert.equal(second.record.shareFeeling, true, 'the first writer’s state is intact');
  assert.equal(second.record.shareNotes, false);
});

dbTest('concurrent-edit regression: two sessions share at the same revision — exactly one wins, and a later revocation still works', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home', 'n');
  const { id, revision } = row(home, p.owner);
  const update = (feeling, notes, guarded) => `update public.home_tour_reflections set share_feeling = ${feeling}, share_notes = ${notes}, shared_with_user_id = '${p.coBuyer}', revision = ${revision + 1} where id = '${id}'${guarded ? ` and revision = ${revision}` : ''}`;

  // Without the client's revision filter: the second session blocks on the row
  // lock, re-reads the committed row, and the guard raises the conflict.
  const [a, b] = await Promise.all([
    session(p.owner, update(true, false, false), { holdSeconds: 1 }),
    session(p.owner, update(false, true, false), { delayMs: 300 }),
  ]);
  assert.equal(a.ok, true, a.error);
  assert.equal(b.ok, false);
  assert.equal(b.code, 'PT409');
  let stored = row(home, p.owner);
  assert.deepEqual([stored.share_feeling, stored.share_notes, stored.revision], [true, false, revision + 1], 'A’s values and revision intact');

  // With the filter (the app path): the loser updates zero rows.
  const next = stored.revision;
  const guarded = (feeling, notes) => `with r as (update public.home_tour_reflections set share_feeling = ${feeling}, share_notes = ${notes}, shared_with_user_id = '${p.coBuyer}', revision = ${next + 1} where id = '${id}' and revision = ${next} returning 1) select count(*) from r`;
  const [c, d] = await Promise.all([
    session(p.owner, guarded(true, true), { holdSeconds: 1 }),
    session(p.owner, guarded(false, true), { delayMs: 300 }),
  ]);
  assert.deepEqual([c.ok, c.stdout], [true, '1']);
  assert.deepEqual([d.ok, d.stdout], [true, '0']);
  stored = row(home, p.owner);
  assert.deepEqual([stored.share_feeling, stored.share_notes, stored.revision], [true, true, next + 1]);

  // Revocation afterwards is still effective on the next projection read.
  const revoked = await updateTourSharing(as(p.owner), p.owner, await loadTourRecord(as(p.owner), p.owner, home), { shareFeeling: false, shareNotes: false });
  assert.equal(revoked.result, 'applied');
  assert.deepEqual(await loadSharedTourReflections(as(p.coBuyer), p.search, [home]), []);
});

dbTest('an uncertain sharing update is reconciled by reading, never resent; matching values confirm only the current state', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home', 'n');
  const record = await loadTourRecord(as(p.owner), p.owner, home);
  const intended = { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer };
  await updateTourSharing(as(p.owner), p.owner, record, intended); // response "lost"
  const revisionAfter = row(home, p.owner).revision;
  const reconciled = await reconcileSharingAfterUncertainFailure(as(p.owner), p.owner, home, intended);
  assert.equal(reconciled.state, 'matches_intended');
  assert.equal(row(home, p.owner).revision, revisionAfter, 'reconciling writes nothing');

  // Another tab changes it afterwards: the reconciliation reports the difference.
  await updateTourSharing(as(p.owner), p.owner, reconciled.record, { shareFeeling: false, shareNotes: true, sharedWithUserId: p.coBuyer });
  const later = await reconcileSharingAfterUncertainFailure(as(p.owner), p.owner, home, intended);
  assert.equal(later.state, 'differs');
  assert.equal(later.record.shareNotes, true);
});

/* ------------------------------ departures and cascades ------------------------------ */

dbTest('co-buyer removal clears shares both ways; the Realtor cleanup trigger still runs beside it; replacements see nothing', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home', 'owner notes');
  await reflect(p.coBuyer, home, 0, 'unsure', 'cobuyer notes');
  const ownerRec = await loadTourRecord(as(p.owner), p.owner, home);
  const coRec = await loadTourRecord(as(p.coBuyer), p.coBuyer, home);
  await updateTourSharing(as(p.owner), p.owner, ownerRec, { shareFeeling: true, shareNotes: true, sharedWithUserId: p.coBuyer });
  await updateTourSharing(as(p.coBuyer), p.coBuyer, coRec, { shareFeeling: true, shareNotes: true, sharedWithUserId: p.owner });
  const pending = await createRealtorSuggestion(as(p.realtor), p.search, { address: `${seq} Pending Way`, listingUrl: `https://example.com/pending-${seq}` });

  await removeMember(as(p.owner), p.search, p.coBuyer);
  for (const user of [p.owner, p.coBuyer]) {
    const r = row(home, user);
    assert.deepEqual([r.share_feeling, r.share_notes, r.shared_with_user_id], [false, false, null], `${user === p.owner ? 'owner' : 'co-buyer'} shares cleared`);
  }
  assert.equal(row(home, p.coBuyer).notes, 'cobuyer notes', 'the departed author’s row is kept, hidden');

  await removeMember(as(p.owner), p.search, p.realtor);
  assert.equal(db.admin(`select status from public.realtor_suggestions where id = '${pending.suggestion_id}'`)[0].status, 'withdrawn', 'Realtor cleanup still fires');

  // Re-invited: nothing reappears until shared again. A replacement sees nothing.
  await invite(p, p.coBuyer, 'co_buyer');
  assert.deepEqual(await loadSharedTourReflections(as(p.coBuyer), p.search, [home]), []);
  assert.deepEqual(await loadSharedTourReflections(as(p.owner), p.search, [home]), []);
  await removeMember(as(p.owner), p.search, p.coBuyer);
  const replacement = db.createUser({ email: `replacement.${seq}@example.com`, firstName: 'replacement' });
  await invite(p, replacement, 'co_buyer');
  assert.deepEqual(await loadSharedTourReflections(as(replacement), p.search, [home]), []);
});

dbTest('a co-buyer who leaves on their own also loses shares', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home');
  await updateTourSharing(as(p.owner), p.owner, await loadTourRecord(as(p.owner), p.owner, home), { shareFeeling: true, shareNotes: false, sharedWithUserId: p.coBuyer });
  await leaveSearch(as(p.coBuyer), p.coBuyer, p.search);
  assert.equal(row(home, p.owner).shared_with_user_id, null);
});

dbTest('account and property deletion: shares to a deleted account are cleared through the guard; rows cascade', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home');
  await reflect(p.coBuyer, home, 0, 'unsure');
  await updateTourSharing(as(p.owner), p.owner, await loadTourRecord(as(p.owner), p.owner, home), { shareFeeling: true, shareNotes: true, sharedWithUserId: p.coBuyer });
  const before = row(home, p.owner).revision;
  db.exec(`delete from public.search_members where user_id = '${p.coBuyer}'; delete from auth.users where id = '${p.coBuyer}'`);
  const after = row(home, p.owner);
  assert.deepEqual([after.shared_with_user_id, after.share_feeling, after.share_notes], [null, false, false]);
  assert.ok(after.revision > before);
  assert.equal(row(home, p.coBuyer), null, 'the deleted author’s row cascades');

  // Direct account deletion with the membership still present (FK set null path).
  const q = await household();
  const qHome = await addHome(q);
  await reflect(q.owner, qHome, 0, 'home');
  await updateTourSharing(as(q.owner), q.owner, await loadTourRecord(as(q.owner), q.owner, qHome), { shareFeeling: true, shareNotes: false, sharedWithUserId: q.coBuyer });
  db.exec(`delete from auth.users where id = '${q.coBuyer}'`);
  assert.equal(row(qHome, q.owner).shared_with_user_id, null);
  assert.equal(row(qHome, q.owner).share_feeling, false);

  const deleted = await as(q.owner).from('homes').delete().eq('id', qHome);
  assert.equal(deleted.error, null);
  assert.equal(row(qHome, q.owner), null, 'property deletion cascades');
});

/* ------------------------------------ concurrency ------------------------------------ */

dbTest('concurrent first-record creation: one applies, the other conflicts (or is already_applied for the same op)', async () => {
  const p = await household();
  const home = await addHome(p);
  const call = (op) => rpcSql('start_home_tour', `p_home_id => '${home}', p_expected_revision => 0, p_op_id => '${op}', p_active => true`);
  const [a, b] = await Promise.all([
    session(p.owner, call(randomUUID()), { holdSeconds: 1 }),
    session(p.owner, call(randomUUID()), { delayMs: 300 }),
  ]);
  assert.equal(a.ok, true, a.error);
  assert.equal(b.ok, true, b.error);
  assert.equal(JSON.parse(a.stdout)[0].result, 'applied');
  assert.equal(JSON.parse(b.stdout)[0].result, 'conflict');
  assert.equal(db.admin(`select count(*)::int as n from public.home_tour_reflections where home_id = '${home}'`)[0].n, 1);

  const other = await addHome(p);
  const op = randomUUID();
  const same = rpcSql('start_home_tour', `p_home_id => '${other}', p_expected_revision => 0, p_op_id => '${op}', p_active => true`);
  const [c, d] = await Promise.all([session(p.owner, same, { holdSeconds: 1 }), session(p.owner, same, { delayMs: 300 })]);
  assert.equal(JSON.parse(c.stdout)[0].result, 'applied');
  assert.equal(JSON.parse(d.stdout)[0].result, 'already_applied', 'a double-sent op is recognised');
  assert.equal(row(other, p.owner).revision, 1);
});

dbTest('concurrent first reflections serialize on the lifecycle row: one applies, the other conflicts and changes nothing', async () => {
  const p = await household();
  const home = await addHome(p);
  setHms(home, p.owner, { status: 'Want to Tour', is_favorite: true });
  const call = (feeling) => rpcSql('complete_home_reflection', `p_home_id => '${home}', p_expected_revision => 0, p_op_id => '${randomUUID()}', p_feeling => '${feeling}', p_notes => ''`);
  const [a, b] = await Promise.all([
    session(p.owner, call('home'), { holdSeconds: 1 }),
    session(p.owner, call('not_home'), { delayMs: 300 }),
  ]);
  assert.equal(JSON.parse(a.stdout)[0].result, 'applied');
  assert.equal(JSON.parse(b.stdout)[0].result, 'conflict');
  assert.equal(row(home, p.owner).feeling, 'home');
  assert.equal(hms(home, p.owner).is_favorite, true);
});

dbTest('the migration is safe to re-run and leaves data intact', async () => {
  const p = await household();
  const home = await addHome(p);
  await reflect(p.owner, home, 0, 'home', 'keep me');
  const before = row(home, p.owner);
  const result = db.applyFile('supabase/migrations/2026-12-11-home-tour-reflections.sql');
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(row(home, p.owner), before);
});
