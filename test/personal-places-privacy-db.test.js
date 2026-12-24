// Personal places are private to the person who entered them, proven against
// real Postgres as real signed-in users: owner, co-buyer, connected Realtor,
// removed Realtor, departed co-buyer, outsider, and signed out.
//
// Every place carries unmistakable sentinel values (label, address,
// coordinates, limit), planted in all three places the data exists: the
// commute_destinations row, the older copy inside a saved priorities document,
// and searches.priorities. A leak anywhere is a sentinel in someone else's read.
//
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createCommuteDestination, createInvitation, deleteCommuteDestination, getClientSearchPriorities, getCommuteDestinations,
  getRealtorSearchContext, leaveSearch, removeMember, resolveCoBuyerComparePerspectives, resolveCollaboratorSearchContext,
  resolvePriorities, saveHomePersonalAndShared, savePriorities, updateCommuteDestination,
} = await import('../src/lib/supabase/collaboration.js');
const { getPersonalDestinations } = await import('../src/lib/supabase/personalDestinations.js');
const { computeCommute } = await import('../src/lib/commuteRouting.js');
const { normalizePriorities } = await import('../src/lib/constants.js');

const MIGRATION = 'supabase/migrations/2026-12-24-personal-places-privacy.sql';
const CHECK = readFileSync(new URL('../supabase/personal-places-privacy-check.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '').trim().replace(/;$/, '');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db; let old;
before(() => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
});
after(() => { db?.drop(); old?.drop(); });

/* -------------------------------- fixtures -------------------------------- */

const SENTINEL = /ZZ-(OWNER|COBUYER)-/;
const place = (who, kind = 'ROW') => ({ label: `ZZ-${who}-${kind}-LABEL`, address: `ZZ-${who}-${kind}-ADDRESS 1 Main St` });
const document = (who) => ({
  ...normalizePriorities({ searchType: 'purchase' }),
  bedsMin: { value: '3', tier: 'must' },
  location: {
    customItems: [], tiers: { 'No HOA': 'important' }, order: ['No HOA'], hiddenCore: [],
    commuteDestinations: [{ name: place(who, 'JSON').label, address: place(who, 'JSON').address, maxDriveMinutes: 37 }],
  },
});

let seq = 0;
async function household(target = db) {
  seq += 1;
  const user = (name) => target.createUser({ email: `${name}.${seq}@example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), removedRealtor: user('formerrealtor'), departed: null, outsider: user('outsider') };
  p.search = target.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  const invite = async (invitee, role) => {
    const { email } = target.admin(`select email from auth.users where id = '${invitee}'`)[0];
    const invitation = await createInvitation(target.clientFor(p.owner), p.search, p.owner, email, role);
    assert.equal((await acceptInvitation(target.clientFor(invitee), invitation.token)).success, true);
  };
  p.invite = invite;
  await invite(p.removedRealtor, 'realtor');
  await removeMember(target.clientFor(p.owner), p.search, p.removedRealtor);
  await invite(p.coBuyer, 'co_buyer');
  await invite(p.realtor, 'realtor');
  p.home = await saveHomePersonalAndShared(target.clientFor(p.owner), { address: '9 Shared Home Rd', status: 'Saved' }, p.owner, p.search);
  for (const [who, id] of [['OWNER', p.owner], ['COBUYER', p.coBuyer]]) {
    p[`${who}Place`] = await createCommuteDestination(target.clientFor(id), p.search, id, { ...place(who), maxDriveMinutes: 23 });
    target.exec(`update public.commute_destinations set latitude = 41.7654321, longitude = -83.7654321, coordinate_status = 'resolved', coordinate_address_fingerprint = 'ZZ-${who}-FINGERPRINT' where user_id = '${id}'`);
    await savePriorities(target.clientFor(id), { id: p.search }, id, document(who));
  }
  target.exec(`update public.searches set priorities = '${JSON.stringify(document('OWNER'))}'::jsonb where id = '${p.search}'`);
  return p;
}
const text = (value) => JSON.stringify(value ?? null);
const foreign = (who) => new RegExp(`ZZ-${who}-|41\\.7654321|-83\\.7654321`);

// Everything `userId` can select, over every table and view in public, by the
// columns they hold a grant on. This is what PostgREST exposes to them.
function readEverything(target, userId) {
  const relations = target.admin(`select c.relname as name, array_agg(a.attname order by a.attnum) as columns
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p') and has_column_privilege('authenticated', c.oid, a.attnum, 'select')
    group by c.relname`);
  assert.ok(relations.length > 10);
  return Object.fromEntries(relations.map(({ name, columns }) => {
    const { data, error } = target.runAs(userId, `select coalesce(json_agg(t), '[]'::json) from (select ${columns.map((c) => `"${c}"`).join(', ')} from public."${name}") t`);
    assert.equal(error, null, `${name}: ${error?.message}`);
    return [name, data];
  }));
}

/* ----------------------------- the gap, before ----------------------------- */

dbTest('before the migration the database does leak (this suite can see the gap it closes)', async () => {
  const p = await household(old);
  assert.match(text(readEverything(old, p.realtor).commute_destinations), foreign('OWNER'));
  assert.match(text(readEverything(old, p.realtor).search_member_priorities), /ZZ-OWNER-JSON-ADDRESS/);
  const { data } = await old.clientFor(p.coBuyer).rpc('resolve_collaborator_search_context', { p_search_id: p.search });
  assert.match(text(data[0].commute_destinations), /ZZ-OWNER-ROW-ADDRESS/);
  assert.match(text(data[0].priorities), /ZZ-OWNER-JSON-ADDRESS/);
});

dbTest('the new server code strips places even while the old database still returns them', async () => {
  const p = await household(old);
  const collaborator = await resolveCollaboratorSearchContext(old.clientFor(p.coBuyer), { id: p.search });
  assert.doesNotMatch(text(collaborator), SENTINEL);
  assert.equal('commuteDestinations' in collaborator, false);
  assert.equal(collaborator.priorities.bedsMin.value, '3', 'shared priorities still arrive');
  const realtor = await getRealtorSearchContext(old.clientFor(p.realtor), p.realtor, p.search).catch((error) => error);
  const rows = realtor instanceof Error ? await getClientSearchPriorities(old.clientFor(p.realtor), [p.search]) : realtor.priorities;
  assert.equal(rows.length, 2, 'falls back to the direct read');
  assert.doesNotMatch(text(rows), SENTINEL);
});

/* ------------------------------ direct database ------------------------------ */

dbTest('direct reads: nobody but the person who entered a place can find it in any table', async () => {
  const p = await household();
  for (const [name, id] of [['co-buyer', p.coBuyer], ['Realtor', p.realtor], ['removed Realtor', p.removedRealtor], ['outsider', p.outsider]]) {
    assert.doesNotMatch(text(readEverything(db, id)), /ZZ-OWNER-/, `owner's places hidden from the ${name}`);
  }
  for (const [name, id] of [['owner', p.owner], ['Realtor', p.realtor], ['removed Realtor', p.removedRealtor], ['outsider', p.outsider]]) {
    assert.doesNotMatch(text(readEverything(db, id)), /ZZ-COBUYER-/, `co-buyer's places hidden from the ${name}`);
  }
  for (const id of [p.realtor, p.removedRealtor, p.outsider]) assert.deepEqual(readEverything(db, id).commute_destinations, []);
});

dbTest('direct reads by known id, by search, or by user id return nothing to anyone else', async () => {
  const p = await household();
  for (const id of [p.coBuyer, p.realtor, p.removedRealtor, p.outsider]) {
    for (const [column, value] of [['id', p.OWNERPlace.id], ['user_id', p.owner]]) {
      assert.deepEqual((await db.clientFor(id).from('commute_destinations').select('*').eq(column, value)).data, []);
    }
    assert.deepEqual((await db.clientFor(id).from('search_member_priorities').select('*').eq('user_id', p.owner)).data, []);
    assert.ok((await db.clientFor(id).from('searches').select('priorities').eq('id', p.search)).error, 'searches.priorities is not selectable at all');
  }
});

dbTest('nobody else can change, delete, plant or take over a place', async () => {
  const p = await household();
  const before = db.admin(`select * from public.commute_destinations where search_id = '${p.search}' order by id`);
  for (const id of [p.coBuyer, p.realtor, p.outsider]) {
    const client = db.clientFor(id);
    assert.deepEqual((await client.from('commute_destinations').update({ label: 'taken' }).eq('id', p.OWNERPlace.id).select('*')).data, []);
    assert.deepEqual((await client.from('commute_destinations').delete().eq('id', p.OWNERPlace.id).select('*')).data, []);
    const planted = await client.from('commute_destinations').insert({ search_id: p.search, user_id: p.owner, label: 'planted', address: 'x' }).select('*');
    assert.equal(planted.error?.code, '42501');
  }
  const given = await db.clientFor(p.owner).from('commute_destinations').update({ user_id: p.coBuyer }).eq('id', p.OWNERPlace.id).select('*');
  assert.equal(given.error?.code, '42501', 'ownership cannot be reassigned');
  assert.deepEqual(db.admin(`select * from public.commute_destinations where search_id = '${p.search}' order by id`), before);
});

dbTest('signed out: no rows and no function', async () => {
  const p = await household();
  for (const table of ['commute_destinations', 'search_member_priorities']) {
    assert.throws(() => db.exec(`begin; set local role anon; do $$ begin if exists (select 1 from public.${table}) then raise exception 'LEAK'; end if; raise exception 'NONE'; end $$; rollback;`), /NONE|permission denied/);
  }
  for (const call of [`resolve_collaborator_search_context('${p.search}')`, `resolve_realtor_buyer_priorities(array['${p.search}']::uuid[])`]) {
    assert.throws(() => db.exec(`begin; set local role anon; select * from public.${call}; rollback;`), /permission denied/);
  }
});

/* ---------------------------- functions (the API) ---------------------------- */

dbTest('every read function a signed-in person can call returns no one else\'s places', async () => {
  const p = await household();
  // Every callable function in public taking only a search id, or a search id
  // and home ids: new ones are covered the day they are added.
  const functions = db.admin(`select p.proname as name, pg_get_function_identity_arguments(p.oid) as args from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.provolatile in ('s','i') and has_function_privilege('authenticated', p.oid, 'execute')
      and pg_get_function_identity_arguments(p.oid) in ('p_search_id uuid', 'p_search_ids uuid[]', 'p_search_id uuid, p_home_ids uuid[]')`);
  for (const expected of ['resolve_collaborator_search_context', 'resolve_realtor_buyer_priorities', 'resolve_cobuyer_compare_perspectives', 'resolve_shared_fact_priority_awareness', 'get_realtor_client_roster']) {
    assert.ok(functions.some((fn) => fn.name === expected), expected);
  }
  let answered = 0;
  for (const { name, args } of functions) {
    const values = { 'p_search_id uuid': { p_search_id: p.search }, 'p_search_ids uuid[]': { p_search_ids: [p.search] } }[args] || { p_search_id: p.search, p_home_ids: [p.home.id] };
    for (const [id, own] of [[p.owner, 'OWNER'], [p.coBuyer, 'COBUYER'], [p.realtor, null], [p.removedRealtor, null], [p.outsider, null]]) {
      const { data } = await db.clientFor(id).rpc(name, values);
      if (data?.length) answered += 1;
      const seen = text(data).replaceAll(own ? `ZZ-${own}-` : '\u0000', '');
      assert.doesNotMatch(seen, SENTINEL, name);
      assert.doesNotMatch(seen, /41\.7654321|83\.7654321/, name);
    }
  }
  assert.ok(answered >= 5);
  const helper = await db.clientFor(p.coBuyer).rpc('priorities_without_personal_places', { p_priorities: {} });
  assert.equal(helper.error?.code, '42501');
});

dbTest('co-buyer context keeps everything else it shared', async () => {
  const p = await household();
  const { data } = await db.clientFor(p.coBuyer).rpc('resolve_collaborator_search_context', { p_search_id: p.search });
  assert.deepEqual(data[0].commute_destinations, []);
  const expected = document('OWNER');
  delete expected.location.commuteDestinations;
  assert.deepEqual(data[0].priorities, expected, 'priorities differ only by the places');
  assert.equal(data[0].home_states[0].homeId, p.home.id);
  assert.equal(data[0].display_name, 'owner');
  for (const id of [p.outsider, p.removedRealtor]) {
    assert.equal((await db.clientFor(id).rpc('resolve_collaborator_search_context', { p_search_id: p.search })).error.code, '42501');
  }
});

dbTest('a connected Realtor still reads current buyers\' priorities, and only those', async () => {
  const p = await household();
  const rows = await getClientSearchPriorities(db.clientFor(p.realtor), [p.search]);
  assert.deepEqual(rows.map((row) => row.user_id).sort(), [p.owner, p.coBuyer].sort());
  const expected = document('OWNER');
  delete expected.location.commuteDestinations;
  assert.deepEqual(rows.find((row) => row.user_id === p.owner).priorities, expected);
  // Not a Realtor on this search: no rows, whichever search they ask about.
  for (const id of [p.owner, p.coBuyer, p.removedRealtor, p.outsider]) {
    assert.deepEqual((await db.clientFor(id).rpc('resolve_realtor_buyer_priorities', { p_search_ids: [p.search] })).data, []);
  }
  await leaveSearch(db.clientFor(p.coBuyer), p.coBuyer, p.search);
  assert.deepEqual((await getClientSearchPriorities(db.clientFor(p.realtor), [p.search])).map((row) => row.user_id), [p.owner], 'a departed co-buyer drops out');
});

dbTest('stripping handles any shape of saved document', () => {
  const strip = (value) => db.admin(`select public.priorities_without_personal_places(${value === null ? 'null' : `'${JSON.stringify(value)}'`}::jsonb) as v`)[0].v;
  assert.deepEqual(strip(null), {});
  assert.deepEqual(strip([1]), {});
  assert.deepEqual(strip('x'), {});
  assert.deepEqual(strip({ a: 1 }), { a: 1 });
  assert.deepEqual(strip({ a: 1, location: [{ address: 'x' }] }), { a: 1 });
  assert.deepEqual(strip({ location: { tiers: {}, commuteDestinations: 'x', importantDestinations: [1] }, commuteDestinations: [], importantDestinations: [] }), { location: { tiers: {} } });
});

/* ----------------------------------- map ----------------------------------- */

dbTest('shared map: each person loads only their own places', async () => {
  const p = await household();
  for (const [id, who] of [[p.owner, 'OWNER'], [p.coBuyer, 'COBUYER']]) {
    const client = db.clientFor(id);
    const places = await getPersonalDestinations(client, p.search, id, resolvePriorities(client, { id: p.search }, id), { includePrivate: true });
    assert.deepEqual(places.map((entry) => entry.label), [`ZZ-${who}-ROW-LABEL`]);
  }
  // Asking for someone else's by passing their id is still answered as the caller.
  for (const id of [p.coBuyer, p.realtor, p.outsider]) assert.deepEqual(await getCommuteDestinations(db.clientFor(id), p.search, p.owner), []);
});

/* ------------------------------- /api/commute ------------------------------- */

dbTest('drive times: another person\'s place id is never read, geocoded, routed or logged', async () => {
  const p = await household();
  const ask = async (userId) => {
    const calls = []; const logs = [];
    const record = (...args) => logs.push(args);
    const { status, body } = await computeCommute({ groups: [{ homes: [p.home.id], destinations: [p.OWNERPlace.id] }] }, {
      supabase: db.clientFor(userId), user: { id: userId }, search: { id: p.search }, includePrivate: true,
      env: { GOOGLE_ROUTES_API_KEY: 'test', GOOGLE_GEOCODING_API_KEY: 'test' },
      fetchImpl: async (url) => { calls.push(String(url)); return { ok: false, status: 500, json: async () => ({}) }; },
      log: { info: record, error: record, warn: record },
    });
    return { status, body, calls, logs };
  };
  for (const id of [p.coBuyer, p.realtor, p.removedRealtor, p.outsider]) {
    const answer = await ask(id);
    assert.equal(answer.status, 200);
    assert.equal(Object.keys(answer.body.results).length, 0);
    assert.deepEqual(answer.calls, [], 'no provider request');
    assert.doesNotMatch(text([answer.body, answer.logs]), SENTINEL);
  }
  const own = await ask(p.owner);
  assert.ok(own.body.results[p.home.id][p.OWNERPlace.id], 'the owner is still answered');
  assert.doesNotMatch(text(own.logs), SENTINEL);
});

/* ------------------------------ the owner keeps ------------------------------ */

dbTest('the owner keeps full use of their own places and their whole document', async () => {
  const p = await household();
  const client = db.clientFor(p.coBuyer);
  assert.deepEqual(await resolvePriorities(client, { id: p.search }, p.coBuyer), document('COBUYER'), 'own document unchanged, older copy included');
  const updated = await updateCommuteDestination(client, p.COBUYERPlace.id, { label: 'Gym', maxDriveMinutes: 15 });
  assert.equal(updated.label, 'Gym');
  assert.equal(updated.latitude, 41.7654321, 'coordinates still theirs');
  const second = await createCommuteDestination(client, p.search, p.coBuyer, { label: 'Work', address: '5 Work St', maxDriveMinutes: null });
  await deleteCommuteDestination(client, second.id);
  assert.equal((await getCommuteDestinations(client, p.search, p.coBuyer)).length, 1);
  // Leaving hides the search, not their own data, exactly as before.
  await leaveSearch(client, p.coBuyer, p.search);
  assert.equal((await getCommuteDestinations(client, p.search, p.coBuyer)).length, 1);
});

dbTest('co-buyer Compare Match is identical before and after the migration', async () => {
  const results = [];
  for (const target of [old, db]) {
    const p = await household(target);
    const compare = await resolveCoBuyerComparePerspectives(target.clientFor(p.coBuyer), { id: p.search }, [p.home.id]);
    results.push(compare.get(p.home.id));
  }
  assert.ok(results[0]);
  assert.deepEqual(results[1], results[0]);
});

/* --------------------------------- migration --------------------------------- */

dbTest('the migration rewrites no data, is re-runnable, and the read-only check reports both states', async () => {
  const target = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const p = await household(target);
    const snapshot = () => ['commute_destinations', 'search_member_priorities', 'searches', 'home_member_state', 'search_members'].map((table) => target.admin(`select * from public.${table} order by id`));
    const check = () => {
      const rows = target.admin(`${CHECK}`);
      assert.doesNotMatch(text(rows), SENTINEL, 'counts only');
      return (kind) => rows.filter((row) => row.kind === kind);
    };
    const data = snapshot();
    let rows = check();
    assert.ok(rows('required').every((row) => row.ok), text(rows('required')));
    assert.ok(rows('state').every((row) => row.ok === false));
    assert.equal(rows('info').find((row) => /^AMBIGUOUS/.test(row.item)).detail, '0');
    // An older copy held by the co-buyer that matches only the owner's place.
    target.exec(`update public.search_member_priorities set priorities = jsonb_set(priorities, '{location,commuteDestinations}', '[{"name":"x","address":"${place('OWNER').address}"}]') where user_id = '${p.coBuyer}'`);
    assert.equal(check()('info').find((row) => /^AMBIGUOUS/.test(row.item)).detail, '1');
    target.exec(`update public.search_member_priorities set priorities = '${JSON.stringify(document('COBUYER'))}' where user_id = '${p.coBuyer}'`);
    const settled = snapshot();
    for (let run = 0; run < 2; run += 1) {
      const applied = target.applyFile(MIGRATION);
      assert.equal(applied.ok, true, applied.error);
      assert.deepEqual(snapshot(), settled, 'every row unchanged');
    }
    assert.equal(data.length, settled.length);
    rows = check();
    assert.ok([...rows('required'), ...rows('state')].every((row) => row.ok), text([...rows('required'), ...rows('state')]));
  } finally { target.drop(); }
});

dbTest('a leftover read policy aborts the migration completely', () => {
  const target = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    target.exec(`create policy "old_shared_places" on public.commute_destinations for select using (public.can_access_search(search_id, auth.uid()))`);
    const applied = target.applyFile(MIGRATION);
    assert.equal(applied.ok, false);
    assert.match(applied.error, /old_shared_places/);
    assert.equal(target.admin(`select count(*)::int as n from pg_policies where policyname = 'smp_participant_or_realtor_select'`)[0].n, 1, 'nothing half-applied');
    assert.equal(target.admin(`select count(*)::int as n from pg_proc where proname = 'resolve_realtor_buyer_priorities'`)[0].n, 0);
  } finally { target.drop(); }
});
