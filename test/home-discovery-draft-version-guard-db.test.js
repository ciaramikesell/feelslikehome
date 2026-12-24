// An older app version never overwrites, confirms or deletes a newer draft
// (supabase/migrations/2026-12-27-home-discovery-draft-version-guard.sql and
// src/lib/supabase/homeDiscoveryDrafts.js; docs/home-discovery-vnext/draft-version-guard.md).
// The database tests skip unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { createHomeDiscoveryDraft, HOME_DISCOVERY_DRAFT_VERSION, isNewerHomeDiscoveryDraft, markProfileEditDraft, normalizeHomeDiscoveryDraft, selectPreset, setImportantDestinations } from '../src/lib/homeDiscoveryDraft.js';
import * as Confirmation from '../src/lib/homeDiscoveryConfirmation.js';
import { discoveryDraftKind, PROFILE_SAVE_OUTCOMES, runProfileSave } from '../src/lib/homeProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const D = await import('../src/lib/supabase/homeDiscoveryDrafts.js');
const { acceptInvitation, createInvitation } = await import('../src/lib/supabase/collaboration.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const MIGRATION = 'supabase/migrations/2026-12-27-home-discovery-draft-version-guard.sql';
const CHECK = readFileSync(new URL('../supabase/home-discovery-draft-version-guard-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const VNEXT = { version: 4, path: 'full', lifestyle: ['gardening'], board: { 'exterior:Garden Space': 'must' } };

test('only a higher version is newer; a newer draft is never turned into a partial one', async () => {
  for (const raw of [null, {}, { version: 1 }, { version: HOME_DISCOVERY_DRAFT_VERSION }, { version: '4' }, { version: null }]) assert.equal(isNewerHomeDiscoveryDraft(raw), false);
  for (const version of [HOME_DISCOVERY_DRAFT_VERSION + 1, 4, 2.5]) assert.equal(isNewerHomeDiscoveryDraft({ version }), true);
  await assert.rejects(() => D.saveHomeDiscoveryDraft({ rpc: () => assert.fail('nothing is sent') }, 's', VNEXT, 1), { code: D.NEWER_DRAFT });
  assert.equal(Confirmation.NEWER_DRAFT, D.NEWER_DRAFT);
});

test('confirming: a newer draft is its own outcome, not a connection problem', async () => {
  const newer = () => Promise.reject(new D.HomeDiscoveryNewerDraftError());
  const run = (services) => Confirmation.runDiscoveryConfirmation({ services, flush: async () => true, attempt: {} });
  assert.deepEqual(await run({ review: newer }), { outcome: 'newer_version' });
  assert.deepEqual(await run({ review: async () => ({ reviewedRevision: 1, conflicts: [] }), confirm: newer }), { outcome: 'newer_version' });
});

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
function buyer(target = db) {
  seq += 1;
  const user = target.createUser({ email: `guard.${seq}@example.com`, firstName: 'Buyer' });
  return { user, search: target.admin(`select id from public.searches where user_id = '${user}'`)[0].id, client: target.clientFor(user) };
}
const put = (target, p, draft, status = 'in_progress') => target.exec(`insert into public.home_discovery_drafts (search_id, user_id, draft, revision, status, confirmed_at, confirmation_id, confirmed_revision)
  values ('${p.search}', '${p.user}', '${JSON.stringify(draft)}', 5, '${status}', ${status === 'confirmed' ? `now(), '${randomUUID()}', 4` : 'null, null, null'})`);
const row = (target, p) => target.admin(`select * from public.home_discovery_drafts where user_id = '${p.user}'`)[0] ?? null;
const everything = (target, p) => [row(target, p), target.admin(`select * from public.search_member_priorities where user_id = '${p.user}'`), target.admin(`select * from public.home_discovery_private_context where user_id = '${p.user}'`)];
// Exactly what the app that is live today sends for a draft it read: every
// field it does not know dropped, and its own version stamped on.
const rawSave = (p, draft, revision = 5) => p.client.rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: revision, p_draft: draft });
const rawConfirm = (p, revision = 5) => p.client.rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: revision, p_confirmation_id: randomUUID(), p_expected_priorities: null, p_priorities: { searchType: 'purchase' }, p_private_context: { importantDestinations: [{ name: 'Work' }] } });
const refused = ({ error }) => assert.deepEqual([error?.code, error?.message.includes(D.NEWER_DRAFT)], ['PT409', true]);

dbTest('the problem: without the guard, today’s app erases a VNext draft', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const p = buyer(old);
    put(old, p, VNEXT);
    assert.equal((await rawSave(p, normalizeHomeDiscoveryDraft(VNEXT))).error, null);
    assert.equal(row(old, p).draft.lifestyle, undefined, 'answers gone');
    // The check before and after, a re-run, and nothing else changed.
    const snapshot = () => old.admin(`select (select json_agg(json_build_array(p.proname, md5(p.prosrc), p.proacl::text) order by p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> 'guard_home_discovery_draft_version') as functions,
      (select json_agg(d order by d.id) from public.home_discovery_drafts d) as drafts, (select json_agg(json_build_array(tablename, policyname, cmd, qual) order by tablename, policyname) from pg_policies) as policies`);
    const before = snapshot();
    let rows = old.admin(CHECK);
    assert.deepEqual(rows.filter((r) => r.phase === 'preflight' && r.ok !== true), []);
    assert.deepEqual(rows.filter((r) => r.phase === 'verification' && r.ok !== false), []);
    for (const run of ['apply', 're-run']) {
      assert.equal(old.applyFile(MIGRATION).error, null, run);
      rows = old.admin(CHECK);
      assert.deepEqual(rows.filter((r) => r.phase !== 'info' && r.ok !== true), [], run);
      assert.deepEqual(snapshot(), before, run);
    }
  } finally {
    old.drop();
  }
});

dbTest('with it: every older save, confirmation and delete is refused by direct call, and nothing changes', async () => {
  const p = buyer();
  put(db, p, VNEXT);
  const before = everything(db, p);
  for (const draft of [normalizeHomeDiscoveryDraft(VNEXT), { ...VNEXT, version: 3 }, { ...VNEXT, version: 1 }, { ...VNEXT, version: '4' }, { ...VNEXT, version: null }, {}]) refused(await rawSave(p, draft));
  refused(await rawConfirm(p));
  refused(await p.client.from('home_discovery_drafts').delete().eq('search_id', p.search).select('revision'));
  assert.deepEqual(everything(db, p), before);
  // A stale revision is still the ordinary conflict.
  assert.match((await rawSave(p, {}, 4)).error.message, /home_discovery_draft_conflict/);
  // The writer that understands it can save, and start a higher version.
  assert.equal((await rawSave(p, { ...VNEXT, lifestyle: [] })).error, null);
  assert.equal((await rawSave(p, { ...VNEXT, version: 5 }, 6)).error, null);
  refused(await rawSave(p, VNEXT, 7));
});

dbTest('a function written for newer drafts declares its version; nothing else can', async () => {
  const p = buyer();
  put(db, p, VNEXT);
  const confirm = (setting) => db.runAs(p.user, `${setting} select coalesce(json_agg(t), '[]'::json) from public.confirm_home_discovery_draft('${p.search}', 5, '${randomUUID()}', null, '{"searchType":"purchase"}', null) t`, { rollback: true });
  for (const value of ['', '3', '-4', '4; drop', 'x', '99999']) refused(confirm(`set local flh.discovery_writer_version = '${value}';`));
  assert.equal(confirm("set local flh.discovery_writer_version = '4';").error, null);
  refused(await rawConfirm(p));
  // The declaration cannot be made through a function the API exposes.
  assert.notEqual((await p.client.rpc('set_config', { setting_name: 'flh.discovery_writer_version', new_value: '4', is_local: false })).error, null);
});

dbTest('this app version, with or without the database guard, opens, changes, confirms and discards nothing of a newer draft', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    for (const target of [db, old]) {
      const p = buyer(target);
      put(target, p, VNEXT);
      const before = everything(target, p);
      const args = [p.client, p.search, p.user];
      const loaded = await D.loadHomeDiscoveryDraft(...args);
      assert.deepEqual([loaded.newerVersion, loaded.draft, loaded.status], [true, null, 'in_progress']);
      for (const attempt of [
        () => D.openHomeDiscoveryDraft(...args), () => D.reviewHomeDiscoveryConfirmation(...args),
        () => D.updateHomeDiscoveryDraft(...args, () => assert.fail('never applied')),
        () => D.resolveHomeDiscoveryConflict(...args, 'budget', 'keep_current'),
        () => D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: 5, confirmationId: randomUUID() }),
      ]) await assert.rejects(attempt, { code: D.NEWER_DRAFT });
      assert.deepEqual(everything(target, p), before);
    }
  } finally {
    old.drop();
  }
});

dbTest('Home Profile: a newer draft is an unfinished Discovery; a places edit waits and writes nothing', async () => {
  for (const draft of [VNEXT, { ...VNEXT, profileEdit: { id: 'x' } }]) {
    const p = buyer();
    put(db, p, draft);
    const before = everything(db, p);
    const load = async () => {
      const current = await D.loadHomeDiscoveryDraft(p.client, p.search, p.user);
      return { confirmed: null, updatedAt: null, privateContext: { importantDestinations: [] }, discovery: { status: current.status, revision: current.revision, draft: current.draft } };
    };
    assert.equal(discoveryDraftKind((await load()).discovery), 'discovery');
    const editDraft = setImportantDestinations(createHomeDiscoveryDraft(null), [{ label: 'Work', address: '1 Main St' }]);
    const services = { load, saveDraft: () => assert.fail('not saved'), confirm: () => assert.fail('not confirmed') };
    assert.equal((await runProfileSave({ services, editDraft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
    assert.equal(await D.discardProfileEditDraft(p.client, p.search, p.user, 5), false);
    assert.deepEqual(everything(db, p), before);
  }
});

dbTest('today’s drafts work exactly as before: save, version 1 upgrade, confirm, new round, profile edit, delete', async () => {
  const p = buyer();
  const args = [p.client, p.search, p.user];
  put(db, p, { version: 1, progress: { step: 3, visited: [1, 2, 3] } });
  const opened = await D.openHomeDiscoveryDraft(...args);
  assert.equal(opened.draft.version, 2);
  const changed = await D.updateHomeDiscoveryDraft(...args, (draft) => selectPreset(draft, 'kitchen.walk-in-pantry'));
  assert.equal((await D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: changed.revision, confirmationId: randomUUID() })).outcome, 'confirmed');
  const again = await D.openHomeDiscoveryDraft(...args);
  await D.discardHomeDiscoveryDraft(...args);
  assert.equal(row(db, p), null);
  assert.ok(again.revision > changed.revision);
  const edit = await D.saveHomeDiscoveryDraft(p.client, p.search, markProfileEditDraft(createHomeDiscoveryDraft(null), 'edit'), 0);
  assert.equal(await D.discardProfileEditDraft(...args, edit.revision), true);
  // Drafts with no version, as an old tab might hold.
  assert.equal((await rawSave(p, {}, 0)).error, null);
  assert.equal((await rawSave(p, {}, 1)).error, null);
  assert.equal((await rawSave(p, { version: 2 }, 2)).error, null);
  for (const [draft, revision] of [[{ version: 1 }, 3], [{ version: 2 }, 4], [{}, 5]]) assert.equal((await rawSave(p, draft, revision)).error, null, 'nothing is refused on versions 1 and 2');
});

dbTest('a confirmed newer draft is finished: a new round may replace it, and what it confirmed stays', async () => {
  const p = buyer();
  put(db, p, VNEXT, 'confirmed');
  db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${p.search}', '${p.user}', '{"searchType":"purchase"}')`);
  assert.equal((await D.openHomeDiscoveryDraft(p.client, p.search, p.user)).draft.version, 2);
  assert.deepEqual(db.admin(`select priorities from public.search_member_priorities where user_id = '${p.user}'`)[0].priorities, { searchType: 'purchase' });
});

dbTest('two people on one search are guarded separately; deleting an account or a search still removes its drafts', async () => {
  const p = buyer();
  const other = db.createUser({ email: `guard.co.${seq}@example.com`, firstName: 'Co' });
  const invitation = await createInvitation(p.client, p.search, p.user, `guard.co.${seq}@example.com`, 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(other), invitation.token)).success, true);
  put(db, p, VNEXT);
  const co = { user: other, search: p.search, client: db.clientFor(other) };
  put(db, co, normalizeHomeDiscoveryDraft(null));
  assert.equal((await rawSave(co, normalizeHomeDiscoveryDraft(null))).error, null);
  refused(await rawSave(p, normalizeHomeDiscoveryDraft(null)));
  db.exec(`delete from auth.users where id = '${other}'`);
  assert.equal(row(db, co), null);
  // As a signed-in person deleting their own search (the cascade, not a direct delete).
  db.exec(`grant delete on public.searches to authenticated; create policy test_delete on public.searches for delete using (auth.uid() = user_id)`);
  assert.equal((await p.client.from('searches').delete().eq('id', p.search).select('id')).data.length, 1);
  assert.equal(row(db, p), null);
});

dbTest('the operator check fails when the guard is missing, off, altered or callable', () => {
  const failing = (change) => db.adminAfter(change, CHECK).filter((r) => r.ok === false).length;
  const T = 'public.home_discovery_drafts', G = 'home_discovery_drafts_version_guard', F = 'public.guard_home_discovery_draft_version()';
  assert.equal(failing(''), 0);
  for (const change of [
    `drop trigger ${G} on ${T};`, `alter table ${T} disable trigger ${G};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update on ${T} for each row execute function ${F};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update or delete on ${T} for each row when (old.revision > 3) execute function ${F};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update of status or delete on ${T} for each row execute function ${F};`,
    `create or replace function ${F} returns trigger language plpgsql set search_path = '' as 'begin return new; end';`,
    `alter function ${F} security definer;`, `alter function ${F} reset search_path;`, `alter function ${F} owner to service_role;`,
    `grant execute on function ${F} to authenticated;`, `grant execute on function ${F} to public;`, `grant update on ${T} to authenticated;`,
  ]) assert.ok(failing(change) > 0, change);
});
