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
import { randomUUID } from 'node:crypto';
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
const checkRows = (target) => target.admin(CHECK);
const verdict = (target) => checkRows(target).find((row) => row.kind === 'verdict');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db; let old;
before(() => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
});
after(() => { db?.drop(); old?.drop(); });

/* -------------------------------- fixtures -------------------------------- */

const SENTINEL = /ZZ-(OWNER|COBUYER)-|zz-(owner|cobuyer)-/;
// Private Your Life answers and Home Personality, planted beside the places.
const vision = (who) => ({ key: `zz-${who.toLowerCase()}-personality`, themes: [`zz-${who.toLowerCase()}-theme`], mentions: [], ruleVersion: 1 });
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
    const planted = await target.clientFor(id).rpc('save_home_vision', { p_search_id: p.search, p_expected_revision: 0, p_changes: { lifestyle: ['aging-in-place'], personality: vision(who) } });
    assert.equal(planted.error, null, planted.error?.message);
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

// The Realtor workspace's real loader, not a stand-in: it must succeed, bring
// both buyers' priorities, and carry nobody's places, limits or coordinates.
async function assertRealtorContext(target, p) {
  const context = await getRealtorSearchContext(target.clientFor(p.realtor), p.realtor, p.search);
  assert.deepEqual(Object.keys(context).sort(), ['homes', 'people', 'priorities', 'search', 'states', 'suggestions', 'viewerId']);
  assert.equal(context.search.id, p.search);
  assert.deepEqual(context.people.map((person) => person.user_id).sort(), [p.owner, p.coBuyer].sort());
  assert.deepEqual(context.homes.map((home) => home.id), [p.home.id]);
  assert.deepEqual(context.priorities.map((row) => row.user_id).sort(), [p.owner, p.coBuyer].sort());
  for (const [id, who] of [[p.owner, 'OWNER'], [p.coBuyer, 'COBUYER']]) {
    const expected = document(who);
    delete expected.location.commuteDestinations;
    assert.deepEqual(context.priorities.find((row) => row.user_id === id).priorities, expected, 'only the places are missing');
  }
  assert.doesNotMatch(text(context), SENTINEL);
  assert.doesNotMatch(text(context), /41\.7654321|83\.7654321/);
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
  await assertRealtorContext(old, p);
});

/* ------------------------------ direct database ------------------------------ */

dbTest('direct reads: nobody but the person who entered a place can find it in any table', async () => {
  const p = await household();
  for (const [name, id] of [['co-buyer', p.coBuyer], ['Realtor', p.realtor], ['removed Realtor', p.removedRealtor], ['outsider', p.outsider]]) {
    assert.doesNotMatch(text(readEverything(db, id)), /ZZ-OWNER-/i, `owner's places hidden from the ${name}`);
  }
  for (const [name, id] of [['owner', p.owner], ['Realtor', p.realtor], ['removed Realtor', p.removedRealtor], ['outsider', p.outsider]]) {
    assert.doesNotMatch(text(readEverything(db, id)), /ZZ-COBUYER-/i, `co-buyer's places hidden from the ${name}`);
  }
  for (const id of [p.realtor, p.removedRealtor, p.outsider]) {
    assert.deepEqual(readEverything(db, id).commute_destinations, []);
    assert.deepEqual(readEverything(db, id).home_discovery_private_context, []);
  }
  // The planted answers are really there, for their own person.
  assert.match(text(readEverything(db, p.owner).home_discovery_private_context), /zz-owner-personality/);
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

// Every function in public that is not part of an extension, whatever its
// arguments. A new or changed signature fails this test until it is listed.
// `leaves` marks calls that end someone's access, run last.
const API_FUNCTIONS = {
  accept_invitation: ['p_token'], approve_realtor_connection: ['p_token', 'p_search_id'],
  can_access_home: ['p_home_id', 'p_user_id'], can_access_search: ['p_search_id', 'p_user_id'],
  can_edit_home_floor_plans: ['p_home_id'], can_read_home_floor_plan_object: ['p_name'], can_upload_home_floor_plan_object: ['p_name'], can_view_home_floor_plans: ['p_home_id'],
  claim_match_reveal: ['p_home_id', 'p_token'], claim_prospective_search: ['p_token', 'p_confirmed_priorities', 'p_search_id'],
  complete_home_reflection: ['p_home_id', 'p_expected_revision', 'p_op_id', 'p_feeling', 'p_notes'],
  confirm_home_discovery_draft: ['p_search_id', 'p_draft_revision', 'p_confirmation_id', 'p_expected_priorities', 'p_priorities', 'p_private_context'],
  confirm_home_discovery_vnext: ['p_search_id', 'p_draft_revision', 'p_confirmation_id', 'p_expected_priorities', 'p_priorities', 'p_private_context', 'p_vision_revision', 'p_vision'],
  create_buyer_invitation: ['p_invited_email'], create_client_record: ['p_client_name', 'p_draft_priorities', 'p_contact_email', 'p_contact_phone', 'p_preferred_locations', 'p_notes'],
  create_prospective_search: ['p_draft_priorities', 'p_client_name'], create_realtor_connection_request: ['p_invited_email'],
  create_realtor_suggestion: ['p_search_id', 'p_home'], create_search_realtor_invitation: ['p_search_id', 'p_invited_email'],
  delete_realtor_note: ['p_note_id'], dismiss_realtor_suggestion: ['p_suggestion_id', 'p_reasons', 'p_other_text'],
  get_realtor_client_roster: ['p_search_ids'], get_realtor_connection_target: [], get_search_people: ['p_search_id'],
  home_floor_plan_object_home_id: ['p_name'], invite_prospective_client: ['p_prospective_search_id', 'p_invited_email'],
  is_search_decision_maker: ['p_search_id', 'p_user_id'], is_search_member: ['p_search_id', 'p_user_id'], is_search_owner: ['p_search_id', 'p_user_id'], is_search_realtor: ['p_search_id', 'p_user_id'],
  list_search_realtor_invitations: ['p_search_id'], open_connected_client_record: ['p_search_id'], preview_invitation: ['p_token'], promote_realtor_suggestion: ['p_suggestion_id'],
  remove_search_realtor: ['p_search_id', 'p_realtor_id'], resolve_cobuyer_compare_perspectives: ['p_search_id', 'p_home_ids'], resolve_cobuyer_lifecycle_signals: ['p_search_id', 'p_home_ids'],
  resolve_collaborator_search_context: ['p_search_id'], resolve_display_name: ['p_user_id', 'p_fallback'], resolve_realtor_buyer_priorities: ['p_search_ids'],
  resolve_shared_fact_priority_awareness: ['p_search_id'], resolve_shared_tour_reflections: ['p_search_id', 'p_home_ids'], revoke_search_invitation: ['p_invitation_id'],
  save_home_discovery_draft: ['p_search_id', 'p_expected_revision', 'p_draft'], save_home_vision: ['p_search_id', 'p_expected_revision', 'p_changes'], save_realtor_note: ['p_search_id', 'p_home_id', 'p_content'],
  start_home_tour: ['p_home_id', 'p_expected_revision', 'p_op_id', 'p_active'], suggest_home_tour: ['p_search_id', 'p_home_id'], suggestion_listing_identity: ['p_url', 'p_address'],
};
// Not callable by any API role: trigger bodies and internal helpers.
const INTERNAL_FUNCTIONS = ['apply_home_vision', 'home_floor_plan_role_sees_all_objects', 'home_to_buy_document', 'lock_home_vision', 'priorities_without_personal_places', 'realtor_connection_target_for', 'require_home_to_buy'];
const LEAVES = new Set(['remove_search_realtor']);

dbTest('every function in the API is known, whatever its signature; no view exists; internals are not callable', () => {
  const functions = db.admin(`select p.proname as name, coalesce(p.proargnames[1:p.pronargs], '{}') as args, p.prorettype = 'trigger'::regtype as is_trigger,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated, has_function_privilege('anon', p.oid, 'execute') as anon
    from pg_proc p where p.pronamespace = 'public'::regnamespace
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e') order by 1`);
  const direct = functions.filter((fn) => !fn.is_trigger);
  assert.deepEqual(direct.filter((fn) => fn.authenticated || fn.anon).map((fn) => [fn.name, fn.args]), Object.entries(API_FUNCTIONS).sort(([a], [b]) => (a < b ? -1 : 1)));
  assert.deepEqual(direct.filter((fn) => !fn.authenticated && !fn.anon).map((fn) => fn.name), INTERNAL_FUNCTIONS);
  // Signed out: only yes/no membership tests and a text helper.
  assert.deepEqual(direct.filter((fn) => fn.anon).map((fn) => fn.name), ['is_search_decision_maker', 'is_search_realtor', 'suggestion_listing_identity']);
  assert.deepEqual(db.admin(`select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('v','m','f') and n.nspname not in ('pg_catalog','information_schema')`), []);
});

dbTest('calling every API function as every person returns, raises and leaves behind no one else\'s places', async () => {
  const p = await household();
  // Live tokens, a Realtor's own client record, a pending suggestion and a
  // draft, so functions get real rows to work on rather than refusing early.
  const realtor = db.clientFor(p.realtor);
  const record = (await realtor.rpc('create_client_record', { p_client_name: 'Client' }));
  assert.equal(record.error, null, record.error?.message);
  const recordId = db.admin(`select id from public.prospective_searches where started_by = '${p.realtor}' order by created_at desc limit 1`)[0].id;
  const outsiderEmail = db.admin(`select email from auth.users where id = '${p.outsider}'`)[0].email;
  const invited = await realtor.rpc('invite_prospective_client', { p_prospective_search_id: recordId, p_invited_email: outsiderEmail });
  assert.equal(invited.error, null, invited.error?.message);
  const suggested = await realtor.rpc('create_realtor_suggestion', { p_search_id: p.search, p_home: { address: '10 Suggested Rd' } });
  assert.equal(suggested.error, null, suggested.error?.message);
  const values = (id, fn) => ({
    p_token: invited.data[0].token, p_search_id: p.search, p_search_ids: [p.search], p_home_id: p.home.id, p_home_ids: [p.home.id], p_user_id: p.owner, p_realtor_id: p.realtor,
    p_name: `${p.home.id}/x.png`, p_confirmed_priorities: {}, p_expected_revision: 0, p_draft_revision: 1, p_op_id: randomUUID(), p_confirmation_id: randomUUID(), p_feeling: 'love', p_notes: 'n',
    p_expected_priorities: {}, p_priorities: { searchType: 'purchase' }, p_private_context: null, p_invited_email: `new.${id}@example.com`, p_client_name: 'C', p_draft_priorities: {},
    p_contact_email: null, p_contact_phone: null, p_preferred_locations: [], p_home: { address: '11 Other Rd' }, p_note_id: randomUUID(), p_suggestion_id: suggested.data[0].suggestion_id,
    p_reasons: [], p_other_text: null, p_prospective_search_id: recordId, p_fallback: 'x', p_invitation_id: randomUUID(), p_draft: {}, p_content: 'note', p_vision_revision: 1, p_vision: { lifestyle: [] }, p_changes: { lifestyle: [] }, p_active: true, p_url: '', p_address: '1 A St', fn,
  });
  const people = [[p.outsider, null, 'outsider'], [p.removedRealtor, null, 'former Realtor'], [p.realtor, null, 'Realtor'], [p.coBuyer, 'COBUYER', 'co-buyer'], [p.owner, 'OWNER', 'owner']];
  const clean = (value, own, where) => {
    const seen = text(value).replaceAll(own ? `ZZ-${own}-` : '\u0000', '').replaceAll(own ? `zz-${own.toLowerCase()}-` : '\u0000', '');
    if (!own) assert.doesNotMatch(seen, /aging-in-place/, where);
    assert.doesNotMatch(seen, SENTINEL, where);
    if (!own) assert.doesNotMatch(seen, /41\.7654321|83\.7654321/, where);
  };
  const answered = new Set();
  const order = Object.keys(API_FUNCTIONS).sort((a, b) => LEAVES.has(a) - LEAVES.has(b));
  for (const name of order) {
    for (const [id, own, who] of people) {
      const all = values(id, name);
      const args = Object.fromEntries(API_FUNCTIONS[name].map((arg) => { assert.ok(arg in all, arg); return [arg, all[arg]]; }));
      const { data, error } = await db.clientFor(id).rpc(name, args);
      clean({ data, error }, own, `${name} as ${who}`);
      if (error) assert.ok(!['42883', '22P02', '42804', '42601'].includes(error.code), `${name} was not really called: ${error.message}`);
      else if (data?.length) answered.add(name);
    }
  }
  // Real answers, not only refusals, from everything that reads priorities.
  for (const name of ['resolve_collaborator_search_context', 'resolve_realtor_buyer_priorities', 'resolve_cobuyer_compare_perspectives', 'resolve_shared_fact_priority_awareness',
    'open_connected_client_record', 'preview_invitation', 'claim_prospective_search', 'get_realtor_client_roster', 'get_search_people']) assert.ok(answered.has(name), `${name} answered nobody`);
  // Nothing those calls wrote moved a place somewhere another person can read.
  for (const [id, own, who] of people) clean(readEverything(db, id), own, `tables after every call, as ${who}`);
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

dbTest('the Realtor workspace loads after the migration, through the function alone', async () => {
  const p = await household();
  await assertRealtorContext(db, p);
  assert.deepEqual((await db.clientFor(p.realtor).from('search_member_priorities').select('*').eq('search_id', p.search)).data, [], 'the older direct read is closed');
  for (const id of [p.owner, p.coBuyer, p.removedRealtor, p.outsider]) assert.equal(await getRealtorSearchContext(db.clientFor(id), id, p.search), null);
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

const beforeSteps = () => POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION);

dbTest('the migration rewrites no data, is re-runnable, and the read-only check reports both states', async () => {
  const target = createTestDatabase({ steps: beforeSteps() });
  try {
    await household(target);
    const snapshot = () => ['commute_destinations', 'search_member_priorities', 'searches', 'home_member_state', 'search_members'].map((table) => target.admin(`select * from public.${table} order by id`));
    const kinds = (kind) => checkRows(target).filter((row) => row.kind === kind);
    const data = snapshot();
    assert.deepEqual([verdict(target).ok, verdict(target).detail], [true, 'READY TO APPLY'], text(checkRows(target)));
    assert.ok(kinds('state').length === 6 && kinds('state').every((row) => row.ok === false));
    assert.doesNotMatch(text(checkRows(target)), SENTINEL, 'counts only');
    for (let run = 0; run < 2; run += 1) {
      const applied = target.applyFile(MIGRATION);
      assert.equal(applied.ok, true, applied.error);
      assert.deepEqual(snapshot(), data, 'every row unchanged');
      assert.deepEqual([verdict(target).ok, verdict(target).detail], [true, 'APPLIED AND VERIFIED'], text(checkRows(target)));
    }
    assert.ok([...kinds('required'), ...kinds('state'), ...kinds('review')].every((row) => row.ok === true));
    // It is one SELECT that runs in a read-only transaction.
    target.exec(`begin transaction read only; ${CHECK}; rollback;`);
  } finally { target.drop(); }
});

dbTest('ambiguous ownership stops the release, before and after, and nothing is reassigned or exposed', async () => {
  const target = createTestDatabase({ steps: beforeSteps() });
  try {
    const p = await household(target);
    target.exec(`update public.search_member_priorities set priorities = jsonb_set(priorities, '{location,commuteDestinations}', '[{"name":"x","address":"${place('OWNER').address}"}]') where user_id = '${p.coBuyer}'`);
    const owners = () => target.admin('select id, user_id from public.commute_destinations order by id');
    const before = owners();
    const review = () => checkRows(target).find((row) => row.kind === 'review');
    assert.deepEqual([review().ok, review().detail], [false, '1']);
    assert.match(verdict(target).detail, /^STOP: ownership needs a person/);
    assert.equal(verdict(target).ok, false);
    assert.equal(target.applyFile(MIGRATION).ok, true);
    assert.deepEqual(owners(), before);
    assert.match(verdict(target).detail, /^STOP: ownership needs a person/, 'still a stop afterwards');
    assert.doesNotMatch(text(readEverything(target, p.coBuyer).commute_destinations), /ZZ-OWNER-/);
  } finally { target.drop(); }
});

dbTest('the check stops on every missing, loosened or altered policy, function, grant or reader', () => {
  const own = '(auth.uid() = user_id)';
  const drop = (table, policy) => `drop policy "${policy}" on public.${table};`;
  const DEST = ['commute_destinations', 'commute_destinations_select_own'];
  const SMP = ['search_member_priorities', 'smp_own_select'];
  const redefine = (name, change) => `do $x$ declare d text; begin
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${name}'; execute ${change}; end $x$;`;
  const recreate = ([table, policy], rest) => `${drop(table, policy)} create policy "${policy}" on public.${table} ${rest};`;
  const cases = {
    'places read policy missing': drop(...DEST),
    'priorities read policy missing': drop(...SMP),
    'same name, everyone allowed': recreate(DEST, 'for select using (true)'),
    'same name, priorities open to everyone': recreate(SMP, 'for select using (true)'),
    'same name, wrong column': recreate(DEST, 'for select using (auth.uid() = search_id)'),
    'same name, co-buyers added without naming a helper': recreate(DEST, `for select using (${own} or exists (select 1 from public.search_members m where m.search_id = commute_destinations.search_id and m.user_id = auth.uid()))`),
    'same name, negated': recreate(SMP, 'for select using (auth.uid() <> user_id)'),
    'same name, limited to another role': recreate(DEST, `for select to service_role using ${own}`),
    'same name, for all commands': recreate(SMP, `for all using ${own}`),
    'same name, restrictive': recreate(DEST, `as restrictive for select using ${own}`),
    'extra permissive read policy': `create policy extra on public.commute_destinations for select using (user_id is not null);`,
    'extra permissive policy for all': `create policy extra on public.search_member_priorities for all using (true);`,
    'older Realtor policy back beside the new one': `create policy "smp_participant_or_realtor_select" on public.search_member_priorities for select using (${own} or (public.is_search_realtor(search_id, auth.uid()) and public.is_search_decision_maker(search_id, user_id)));`,
    'write policy opened': recreate(['commute_destinations', 'commute_destinations_decision_maker_update'], 'for update using (true) with check (true)'),
    'write policy missing': drop('search_member_priorities', 'smp_decision_maker_insert'),
    'row level security off': 'alter table public.commute_destinations disable row level security;',
    'context body altered': redefine('resolve_collaborator_search_context', `replace(d, $q$'[]'::jsonb,$q$, $q$(select jsonb_agg(c.address) from public.commute_destinations c),$q$)`),
    'context body altered only by a comment': redefine('resolve_collaborator_search_context', `replace(d, 'declare', '-- edited' || chr(10) || 'declare')`),
    'Realtor function body altered': redefine('resolve_realtor_buyer_priorities', `replace(d, 'public.priorities_without_personal_places(smp.priorities)', 'smp.priorities')`),
    'helper body altered': `create or replace function public.priorities_without_personal_places(p_priorities jsonb) returns jsonb language sql immutable set search_path = '' as $f$ select p_priorities $f$;`,
    'access rule altered': `create or replace function public.is_search_realtor(p_search_id uuid, p_user_id uuid) returns boolean language sql stable security definer set search_path = '' as $f$ select true $f$;`,
    'another reader altered': redefine('resolve_shared_fact_priority_awareness', `regexp_replace(d, 'begin', 'begin  ', 'i')`),
    'context missing': 'drop function public.resolve_collaborator_search_context(uuid);',
    'Realtor function missing': 'drop function public.resolve_realtor_buyer_priorities(uuid[]);',
    'helper missing': 'drop function public.priorities_without_personal_places(jsonb);',
    'extra overload': `create function public.resolve_realtor_buyer_priorities(p_search_id uuid) returns jsonb language sql as $f$ select '{}'::jsonb $f$;`,
    'context runs as the caller': 'alter function public.resolve_collaborator_search_context(uuid) security invoker;',
    'Realtor function without a fixed search_path': 'alter function public.resolve_realtor_buyer_priorities(uuid[]) reset search_path;',
    'Realtor function marked volatile': 'alter function public.resolve_realtor_buyer_priorities(uuid[]) volatile;',
    'context runnable signed out': 'grant execute on function public.resolve_collaborator_search_context(uuid) to anon;',
    'Realtor function runnable by everyone': 'grant execute on function public.resolve_realtor_buyer_priorities(uuid[]) to public;',
    'Realtor function not runnable by signed-in people': 'revoke execute on function public.resolve_realtor_buyer_priorities(uuid[]) from authenticated;',
    'another priorities reader runnable signed out': 'grant execute on function public.claim_prospective_search(uuid, jsonb, uuid) to anon;',
    'helper runnable by signed-in people': 'grant execute on function public.priorities_without_personal_places(jsonb) to authenticated;',
    'function owned by another role': 'alter function public.resolve_realtor_buyer_priorities(uuid[]) owner to service_role;',
    'Home to Buy rule runnable by signed-in people': 'grant execute on function public.require_home_to_buy(uuid, uuid, jsonb) to authenticated;',
    'Home to Buy rule altered': redefine('require_home_to_buy', `replace(d, 'declare', '-- edited' || chr(10) || 'declare')`),
    'a new function reads places': `create function public.shared_places(p_search_id uuid) returns setof text language sql security definer as $f$ select address from public.commute_destinations $f$;`,
    'a new SQL-body function reads places': `create function public.shared_places() returns bigint language sql security definer return (select count(*) from public.commute_destinations);`,
    'a view reads places': 'create view public.shared_places as select label from public.commute_destinations;',
    'a view reads priorities': 'create materialized view public.shared_priorities as select user_id from public.search_member_priorities;',
    'searches.priorities selectable again': 'grant select on public.searches to authenticated;',
  };
  const target = createTestDatabase();
  try {
    assert.equal(verdict(target).detail, 'APPLIED AND VERIFIED');
    for (const [name, change] of Object.entries(cases)) {
      const rows = target.adminAfter(change, CHECK);
      const [first] = rows;
      assert.equal(first.kind, 'verdict', name);
      assert.ok(first.ok === false && /^STOP/.test(first.detail), `${name}: ${first.detail}`);
      assert.ok(rows.some((row) => ['required', 'state'].includes(row.kind) && row.ok !== true), `${name}: a row says why`);
    }
    assert.equal(verdict(target).detail, 'APPLIED AND VERIFIED', 'each change was rolled back');
  } finally { target.drop(); }

  // Before the migration too: an altered old state is never "ready to apply".
  const earlier = createTestDatabase({ steps: beforeSteps() });
  try {
    assert.equal(verdict(earlier).detail, 'READY TO APPLY');
    for (const change of [
      drop('commute_destinations', 'commute_destinations_participant_or_realtor_select'),
      recreate(['search_member_priorities', 'smp_participant_or_realtor_select'], 'for select using (true)'),
      redefine('resolve_collaborator_search_context', `replace(d, 'declare', '-- edited' || chr(10) || 'declare')`),
      `create function public.priorities_without_personal_places(p_priorities jsonb) returns jsonb language sql as $f$ select p_priorities $f$;`,
    ]) assert.match(earlier.adminAfter(change, CHECK)[0].detail, /^STOP/, change);
  } finally { earlier.drop(); }
});

dbTest('the check accepts production\'s CRLF copies of the same functions', () => {
  const target = createTestDatabase({ steps: beforeSteps() });
  try {
    target.exec(`do $x$ declare d text; begin select replace(pg_get_functiondef(p.oid), chr(10), chr(13) || chr(10)) into d from pg_proc p where p.proname = 'resolve_collaborator_search_context'; execute d; end $x$;`);
    assert.equal(verdict(target).detail, 'READY TO APPLY');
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
