// Home Discovery V9 drafts conflict fix
// (supabase/migrations/2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql,
//  which supersedes 2026-12-13-home-discovery-drafts-conflict-errcode.sql;
//  docs/home-discovery-v9/drafts-conflict-hotfix.md).
//
// Part 1b (real Postgres): both migration files under five client execution
// models (A–E). The 2026-12-13 file reproduces the Production incident under
// autocommit (replacements committed, then 42P01); the 2026-12-14 file is
// atomic under every model, including rollback of both functions when its
// preflight or its verification fails.
//
// Part 0 (no database): the client recognises the two RPCs' own conflicts
// under both the old (40001) and the new (PT409) SQLSTATE, and nothing else.
//
// Part 1 (real Postgres, FLH_TEST_PGHOST): the migration changes exactly the
// seven conflict SQLSTATEs (40001 → PT409) and nothing else in the schema or
// data; LF and CRLF bodies (before and after) are accepted, as are LF and CRLF
// copies of the migration itself; it is idempotent; its preflight refuses
// unexpected definitions, settings and privileges, changing nothing; a failed
// verification rolls back both functions; the read-only check reads every
// state; the client helpers work before and after the migration.
//
// Part 2 (real PostgREST, FLH_TEST_POSTGREST_BIN as well): the root cause on
// the 2026-12-09 definition (bounded: a private PostgREST on a throwaway
// database, stopped right after), then each of the seven corrected conflicts
// over HTTP — prompt 409 PT409 with the original message, one attempt, no
// retained connection, no database change — and the success paths, replay,
// concurrency, co-buyer independence, privacy, refusals and Match unchanged.
// Attempts are counted exactly by a test-only PostgREST db-pre-request
// function that bumps a sequence at the start of every transaction attempt
// (sequences ignore rollback, so every retry is counted).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { PostgrestClient } from '@supabase/postgrest-js';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { selectPreset, setImportantDestinations } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, savePriorities } = await import('../src/lib/supabase/collaboration.js');
const D = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ORIGINAL = 'supabase/migrations/2026-12-09-home-discovery-drafts.sql';
const FIX = 'supabase/migrations/2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql';
// Superseded; never replayed (it is not in POST_SNAPSHOT_MIGRATIONS). Kept to
// test the incident and the equivalence of the two forms.
const SUPERSEDED = 'supabase/migrations/2026-12-13-home-discovery-drafts-conflict-errcode.sql';
const CHECK = read('supabase/home-discovery-drafts-conflict-fix-check.sql').replace(/;\s*$/, '');
const DRAFTS_CHECK = read('supabase/home-discovery-drafts-check.sql').replace(/;\s*$/, '');
const crlf = (sql) => sql.replace(/\r?\n/g, '\r\n');

const SAVE = 'save_home_discovery_draft(uuid,integer,jsonb)';
const CONFIRM = 'confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)';
const FINGERPRINTS = {
  save: { before: '1d5b278c62778c37c99805cb88871a09', after: '80c6f91a26e23eb1320c3ab8bd9d1d61', raises: 3 },
  confirm: { before: '7f5ee3c23be300bf4f238aee8b672003', after: '71d769599157a3482bfb3f8a32080835', raises: 4 },
};
// The two CREATE OR REPLACE statements, verbatim from a migration file.
const definitions = (sql) => ({
  save: sql.match(/create or replace function public\.save_home_discovery_draft\([\s\S]*?\n\$\$;?\n/)[0],
  confirm: sql.match(/create or replace function public\.confirm_home_discovery_draft\([\s\S]*?\n\$\$;?\n/)[0],
});
const ORIGINAL_DEFS = definitions(read(ORIGINAL));
const FIXED_DEFS = definitions(read(FIX));
// Both forms carry the same two definitions (apart from the statement terminator).
const SUPERSEDED_DEFS = definitions(read(SUPERSEDED));

/* --------------------------- part 0: the client contract --------------------------- */

test('client: both SQLSTATEs map to the same conflict reasons; nothing else is a Discovery conflict', () => {
  for (const code of ['PT409', '40001']) {
    assert.equal(D.conflictReason({ code, message: 'home_discovery_draft_conflict' }), D.DRAFT_CONFLICT, code);
    assert.equal(D.conflictReason({ code, message: 'home_discovery_priorities_changed' }), D.PRIORITIES_CHANGED, code);
    assert.equal(D.conflictReason({ code, message: 'FLH_REFLECTION_CONFLICT' }), null, `${code}: another feature's conflict`);
    assert.equal(D.conflictReason({ code, message: 'could not serialize access due to concurrent update' }), null, `${code}: a genuine serialization failure`);
  }
  for (const error of [
    { code: '23505', message: 'duplicate key value violates unique constraint', status: 409 },
    { code: '409', message: 'home_discovery_draft_conflict' },
    { code: 'PT404', message: 'home_discovery_draft_conflict' },
    { code: '42501', message: 'not allowed to edit Home Discovery for this search' },
    { code: 'P0002', message: 'no Home Discovery draft to confirm' },
    { status: 409, message: 'home_discovery_draft_conflict' },
    null, undefined, {},
  ]) assert.equal(D.conflictReason(error), null, JSON.stringify(error));
});

test('client: saveHomeDiscoveryDraft and confirmHomeDiscoveryDraft translate either SQLSTATE identically', async () => {
  for (const code of ['PT409', '40001']) {
    const fake = (rpcError) => ({ rpc: async () => ({ data: null, error: rpcError }) });
    await assert.rejects(D.saveHomeDiscoveryDraft(fake({ code, message: 'home_discovery_draft_conflict' }), 's', {}, 1),
      (error) => error instanceof D.HomeDiscoveryConflictError && error.code === D.DRAFT_CONFLICT);
    const unrelated = { code, message: 'something else' };
    await assert.rejects(D.saveHomeDiscoveryDraft(fake(unrelated), 's', {}, 1), (error) => error === unrelated, 'other errors pass through unchanged');
  }
});

/* ------------------------------ part 1: the migration ------------------------------ */

const PG_ARGS = () => {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', process.env.FLH_TEST_PGHOST, '-U', process.env.FLH_TEST_PGUSER || 'postgres'];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  return args;
};
// Runs a script exactly as given (bytes, including CR) in one psql session.
function runSql(db, script) {
  const result = spawnSync('psql', [...PG_ARGS(), '-d', db.name, '-f', '-'], {
    input: script, encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c check_function_bodies=on -c client_min_messages=warning' },
  });
  const errorLine = (result.stderr || '').split('\n').find((line) => /ERROR:/.test(line)) || null;
  return { ok: result.status === 0, error: errorLine };
}

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const BEFORE_FIX = POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== FIX);
const databases = [];
const servers = [];
after(() => { for (const s of servers) s.kill('SIGKILL'); for (const d of databases) d.drop(); });
function database(steps = POST_SNAPSHOT_MIGRATIONS) {
  const db = createTestDatabase({ steps });
  databases.push(db);
  return db;
}

const catalog = (db) => ({
  functions: db.admin(`select p.oid::int as oid, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn, md5(p.prosrc) as body,
      p.prosecdef, p.proconfig, p.provolatile, p.proacl::text as acl, pg_get_userbyid(p.proowner) as owner,
      pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, obj_description(p.oid, 'pg_proc') as comment
    from pg_proc p where p.pronamespace = 'public'::regnamespace order by 2`),
  triggers: db.admin(`select c.relname as tbl, t.tgname, t.tgfoid::int as fn, t.tgtype, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where not t.tgisinternal order by 1, 2`),
  policies: db.admin(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies order by 1, 2`),
  tablePrivileges: db.admin(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`),
  columnPrivileges: db.admin(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' order by 1, 2, 3, 4`),
  columns: db.admin(`select table_name, column_name, data_type, column_default, is_nullable from information_schema.columns where table_schema = 'public' order by 1, 2`),
  constraints: db.admin(`select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`),
});
const data = (db) => ({
  drafts: db.admin('select * from public.home_discovery_drafts order by id'),
  privateContext: db.admin('select * from public.home_discovery_private_context order by id'),
  priorities: db.admin('select * from public.search_member_priorities order by search_id, user_id'),
});
const fn = (db, which) => db.admin(`select p.oid::int as oid, p.prosrc as src, md5(replace(p.prosrc, E'\\r\\n', E'\\n')) as norm, p.proacl::text as acl,
    pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig from pg_proc p where p.oid = to_regprocedure('public.${which === 'save' ? SAVE : CONFIRM}')`)[0];
const checkRows = (db) => db.admin(CHECK);
const checkOf = (db, which, prefix) => checkRows(db).find((row) => row.fn === `${which}_home_discovery_draft` && row.check_name.startsWith(prefix));

function seed(db) {
  const owner = db.createUser({ email: `seed.${randomUUID().slice(0, 8)}@example.com` });
  const search = db.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
  db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${owner}', '{"searchType":"purchase"}');
    insert into public.home_discovery_drafts (search_id, user_id, draft) values ('${search}', '${owner}', '{"step":2}');
    insert into public.home_discovery_private_context (search_id, user_id, important_destinations) values ('${search}', '${owner}', '[{"name":"Work"}]');`);
}

dbTest('the migration changes exactly the seven conflict SQLSTATEs; identity, privileges, every other object and all data are identical; re-running changes nothing', () => {
  const db = database(BEFORE_FIX);
  seed(db);
  const before = catalog(db);
  const beforeData = data(db);
  const original = { save: fn(db, 'save'), confirm: fn(db, 'confirm') };
  assert.equal(original.save.norm, FINGERPRINTS.save.before, 'the Production-confirmed 2026-12-09 save fingerprint');
  assert.equal(original.confirm.norm, FINGERPRINTS.confirm.before, 'the Production-confirmed 2026-12-09 confirm fingerprint');

  const pre = checkRows(db);
  for (const row of pre.filter((r) => r.fn !== 'info')) {
    if (row.check_name.startsWith('6 ')) {
      assert.equal(row.ok, false);
      assert.match(row.detail, /^still 40001 \(retried by PostgREST\): fix not applied/);
    } else assert.equal(row.ok, true, `${row.fn} ${row.check_name}: ${row.detail}`);
  }
  assert.match(checkOf(db, 'save', '5 ').detail, /^2026-12-09 body .*stored with LF/);

  const applied = db.applyFile(FIX);
  assert.equal(applied.ok, true, applied.error);
  const afterApply = catalog(db);
  const changed = afterApply.functions.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before.functions[i]));
  assert.deepEqual(changed.map((row) => row.fn).sort(),
    ['confirm_home_discovery_draft(p_search_id uuid, p_draft_revision integer, p_confirmation_id uuid, p_expected_priorities jsonb, p_priorities jsonb, p_private_context jsonb)',
      'save_home_discovery_draft(p_search_id uuid, p_expected_revision integer, p_draft jsonb)'], 'only the two bodies changed');
  for (const now of changed) {
    const was = before.functions.find((row) => row.fn === now.fn);
    assert.deepEqual({ ...now, body: null }, { ...was, body: null }, `${now.fn}: same OID, owner, ACL, settings, arguments, defaults and result`);
  }
  for (const key of ['triggers', 'policies', 'tablePrivileges', 'columnPrivileges', 'columns', 'constraints']) assert.deepEqual(afterApply[key], before[key], key);
  assert.deepEqual(data(db), beforeData, 'no row changed');

  // Source: identical apart from exactly seven errcodes.
  let replaced = 0;
  for (const which of ['save', 'confirm']) {
    const now = fn(db, which);
    assert.equal(now.norm, FINGERPRINTS[which].after, `${which}: corrected fingerprint`);
    assert.equal(now.src.includes("'40001'"), false);
    const count = now.src.split("errcode = 'PT409'").length - 1;
    assert.equal(count, FINGERPRINTS[which].raises);
    replaced += count;
    assert.equal(now.src.replaceAll("errcode = 'PT409'", "errcode = '40001'"), original[which].src, `${which}: nothing else differs`);
  }
  assert.equal(replaced, 7, 'exactly seven raises corrected');

  for (const row of checkRows(db).filter((r) => r.fn !== 'info')) assert.equal(row.ok, true, `${row.fn} ${row.check_name}: ${row.detail}`);
  assert.equal(checkRows(db).find((r) => r.fn === 'info').detail, 'none', 'no public function mentions 40001 any more');
  for (const row of db.admin(DRAFTS_CHECK).filter((r) => r.phase !== 'info')) assert.equal(row.ok, true, `drafts check after the fix: ${row.check_name}`);

  const again = db.applyFile(FIX);
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(catalog(db), afterApply, 're-running changes nothing');
  assert.deepEqual(data(db), beforeData);
});

dbTest('line endings: CRLF-stored originals are recognised and corrected; LF and CRLF copies of the migration both apply and re-apply', () => {
  const db = database(BEFORE_FIX);
  const ids = { save: fn(db, 'save').oid, confirm: fn(db, 'confirm').oid };
  const acl = { save: fn(db, 'save').acl, confirm: fn(db, 'confirm').acl };
  const storeOriginal = (eol) => { for (const which of ['save', 'confirm']) db.exec(eol(ORIGINAL_DEFS[which])); };

  for (const [label, migration] of [['LF', read(FIX)], ['CRLF', crlf(read(FIX))]]) {
    for (const [stored, eol] of [['LF', (s) => s], ['CRLF', crlf]]) {
      storeOriginal(eol);
      for (const which of ['save', 'confirm']) {
        const now = fn(db, which);
        assert.equal(now.src.includes('\r'), stored === 'CRLF');
        assert.equal(now.norm, FINGERPRINTS[which].before, `${which} stored with ${stored}: same normalised fingerprint`);
        assert.equal(checkOf(db, which, '5 ').ok, true);
        assert.match(checkOf(db, which, '5 ').detail, new RegExp(`^2026-12-09 body .*stored with ${stored}`));
        assert.match(checkOf(db, which, '6 ').detail, /^still 40001/);
      }
      const applied = runSql(db, migration);
      assert.equal(applied.ok, true, `${label} migration over ${stored} originals: ${applied.error}`);
      const rerun = runSql(db, migration);
      assert.equal(rerun.ok, true, `${label} migration re-run: ${rerun.error}`);
      for (const which of ['save', 'confirm']) {
        const now = fn(db, which);
        assert.equal(now.src.includes('\r'), label === 'CRLF', `${which}: body stored as sent`);
        assert.equal(now.norm, FINGERPRINTS[which].after, `${which}: ${label} migration over ${stored} originals`);
        assert.deepEqual([now.oid, now.acl], [ids[which], acl[which]], `${which}: same OID and privileges`);
        assert.equal(checkOf(db, which, '6 ').ok, true);
      }
      // The other copy re-applies over this one (LF over CRLF and vice versa).
      const other = runSql(db, label === 'LF' ? crlf(read(FIX)) : read(FIX));
      assert.equal(other.ok, true, other.error);
    }
  }
  // Only CRLF is normalised: a lone CR is not the same body.
  db.exec(ORIGINAL_DEFS.save.replace('begin\n', 'begin\r'));
  const loneCr = runSql(db, read(FIX));
  assert.equal(loneCr.ok, false);
  assert.match(loneCr.error, /save_home_discovery_draft.*unrecognised body/);
});

dbTest('preflight refuses unexpected definitions, settings, overloads and privileges, and changes nothing (neither function)', () => {
  const db = database(BEFORE_FIX);
  const snapshot = () => ({ save: fn(db, 'save'), confirm: fn(db, 'confirm'), catalog: catalog(db) });
  const restore = () => { for (const which of ['save', 'confirm']) db.exec(ORIGINAL_DEFS[which]); };
  const cases = [
    ['missing function', 'alter function public.save_home_discovery_draft(uuid, integer, jsonb) rename to save_home_discovery_draft_moved',
      `alter function public.save_home_discovery_draft_moved(uuid, integer, jsonb) rename to save_home_discovery_draft`, /public\.save_home_discovery_draft\(uuid,integer,jsonb\) is missing/],
    ['an extra overload', `create function public.confirm_home_discovery_draft(uuid) returns void language sql as $$ select $$`,
      `drop function public.confirm_home_discovery_draft(uuid)`, /confirm_home_discovery_draft has more than one overload/],
    ['SECURITY INVOKER', `alter function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) security invoker`,
      `alter function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) security definer`, /is not SECURITY DEFINER with only search_path/],
    ['a different search_path', `alter function public.save_home_discovery_draft(uuid, integer, jsonb) set search_path = public`,
      `alter function public.save_home_discovery_draft(uuid, integer, jsonb) set search_path = ''`, /is not SECURITY DEFINER with only search_path/],
    ['an extra setting', `alter function public.save_home_discovery_draft(uuid, integer, jsonb) set statement_timeout = '5s'`,
      `alter function public.save_home_discovery_draft(uuid, integer, jsonb) reset statement_timeout`, /is not SECURITY DEFINER with only search_path/],
    ['EXECUTE granted to anon', `grant execute on function public.save_home_discovery_draft(uuid, integer, jsonb) to anon`,
      `revoke execute on function public.save_home_discovery_draft(uuid, integer, jsonb) from anon`, /privileges are not authenticated-only/],
    ['EXECUTE granted to PUBLIC', `grant execute on function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) to public`,
      `revoke execute on function public.confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb) from public`, /privileges are not authenticated-only/],
    ['EXECUTE revoked from authenticated', `revoke execute on function public.save_home_discovery_draft(uuid, integer, jsonb) from authenticated`,
      `grant execute on function public.save_home_discovery_draft(uuid, integer, jsonb) to authenticated`, /privileges are not authenticated-only/],
    ['a whitespace-only body change (no broad normalisation)', ORIGINAL_DEFS.confirm.replace('begin\n', 'begin \n'), null, /confirm_home_discovery_draft.*unrecognised body/],
    ['a comment-only body change', ORIGINAL_DEFS.save.replace('begin\n', 'begin\n  -- edited\n'), null, /save_home_discovery_draft.*unrecognised body/],
    ['a changed message', ORIGINAL_DEFS.confirm.replace("'home_discovery_priorities_changed' using errcode = '40001';\n  end if;", "'priorities changed' using errcode = '40001';\n  end if;"), null, /confirm_home_discovery_draft.*unrecognised body/],
  ];
  for (const [label, tamper, undo, expected] of cases) {
    db.exec(tamper);
    const before = snapshot();
    const result = db.applyFile(FIX);
    assert.equal(result.ok, false, label);
    assert.match(result.error, expected, label);
    assert.deepEqual(snapshot(), before, `${label}: nothing changed, the other function included`);
    if (undo) db.exec(undo); else restore();
  }
  const final = db.applyFile(FIX);
  assert.equal(final.ok, true, `applies once restored: ${final.error}`);
});

dbTest('atomicity: a failed verification rolls back both functions; a mixed state (one already corrected) is completed', () => {
  const db = database(BEFORE_FIX);
  const before = { save: fn(db, 'save'), confirm: fn(db, 'confirm') };
  // A tampered copy whose confirm body is not the corrected one: preflight
  // passes, save is replaced, confirm is replaced wrongly, verify refuses.
  const tampered = read(FIX).replace("raise exception 'a confirmation id is required'", "raise exception 'a confirmation id is needed'");
  assert.notEqual(tampered, read(FIX));
  const result = runSql(db, tampered);
  assert.equal(result.ok, false);
  assert.match(result.error, /drafts conflict fix verify: public\.confirm_home_discovery_draft/);
  assert.deepEqual({ save: fn(db, 'save'), confirm: fn(db, 'confirm') }, before, 'save was not left corrected on its own');
  assert.equal(db.admin(`select count(*)::int as n from pg_class where relname = 'hd_conflict_fix_before'`)[0].n, 0, 'no temporary table left');

  // Mixed state: save already corrected by hand, confirm still 2026-12-09.
  db.exec(FIXED_DEFS.save);
  assert.equal(checkOf(db, 'save', '6 ').ok, true);
  assert.equal(checkOf(db, 'confirm', '6 ').ok, false);
  const applied = db.applyFile(FIX);
  assert.equal(applied.ok, true, applied.error);
  for (const which of ['save', 'confirm']) assert.equal(fn(db, which).norm, FINGERPRINTS[which].after);
});

dbTest('a function owned by another role keeps its owner and privileges', () => {
  const db = database(BEFORE_FIX);
  db.exec(`do $$ begin create role flh_drafts_fn_owner nologin; exception when duplicate_object then null; end $$;
    alter function public.save_home_discovery_draft(uuid, integer, jsonb) owner to flh_drafts_fn_owner;`);
  const before = fn(db, 'save');
  assert.equal(before.owner, 'flh_drafts_fn_owner');
  const applied = db.applyFile(FIX);
  assert.equal(applied.ok, true, applied.error);
  const now = fn(db, 'save');
  assert.deepEqual([now.oid, now.owner, now.acl], [before.oid, before.owner, before.acl]);
});

dbTest('client helpers recognise the conflict before the migration (40001) and after it (PT409)', async () => {
  for (const [steps, code] of [[BEFORE_FIX, '40001'], [POST_SNAPSHOT_MIGRATIONS, 'PT409']]) {
    const db = database(steps);
    const owner = db.createUser({ email: `compat.${randomUUID().slice(0, 8)}@example.com` });
    const search = db.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
    const client = db.clientFor(owner);
    const raw = await client.rpc('save_home_discovery_draft', { p_search_id: search, p_expected_revision: 5, p_draft: {} });
    assert.deepEqual([raw.error?.code, raw.error?.message], [code, 'home_discovery_draft_conflict']);
    await assert.rejects(D.saveHomeDiscoveryDraft(client, search, {}, 5), (error) => error instanceof D.HomeDiscoveryConflictError && error.code === D.DRAFT_CONFLICT);
    const opened = await D.openHomeDiscoveryDraft(client, search, owner);
    await D.saveHomeDiscoveryDraft(client, search, opened.draft, opened.revision); // another tab
    const recovered = await D.updateHomeDiscoveryDraft(client, search, owner, (d) => selectPreset(d, 'outdoor.patio-deck'));
    assert.equal(recovered.revision, opened.revision + 2, `${code}: the stale tab re-applies its change`);
    const review = await D.reviewHomeDiscoveryConfirmation(client, search, owner);
    const done = await D.confirmHomeDiscoveryDraft(client, search, owner, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() });
    assert.equal(done.outcome, 'confirmed');
  }
});

/* ------------------- part 1b: client execution models (A–E) ------------------- */

// Top-level statements of a script (dollar quotes and -- comments respected),
// as a client that sends one statement per round trip would split it.
function statements(text) {
  const out = [];
  let current = '';
  let tag = null;
  for (let i = 0; i < text.length; i += 1) {
    const rest = text.slice(i);
    if (!tag && rest.startsWith('--')) {
      const nl = text.indexOf('\n', i);
      const end = nl < 0 ? text.length : nl;
      current += text.slice(i, end);
      i = end - 1;
      continue;
    }
    const quote = rest.match(/^\$[A-Za-z_]*\$/);
    if (quote) {
      if (!tag) tag = quote[0]; else if (tag === quote[0]) tag = null;
      current += quote[0];
      i += quote[0].length - 1;
      continue;
    }
    if (!tag && text[i] === ';') { if (current.trim()) out.push(current.trim()); current = ''; continue; }
    current += text[i];
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
const isTxControl = (statement) => /^(begin|commit)$/i.test(statement.replace(/^(\s|--[^\n]*\n)*/g, '').trim());
const withoutTxControl = (sql) => statements(sql).filter((st) => !isTxControl(st)).map((st) => `${st};`).join('\n');
const psqlRun = (db, args, input) => {
  const result = spawnSync('psql', [...PG_ARGS(), '-d', db.name, ...args], { input, encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c check_function_bodies=on -c client_min_messages=warning' } });
  const errorLine = (result.stderr || '').split('\n').find((line) => /ERROR:/.test(line)) || null;
  return { ok: result.status === 0 && !errorLine, error: errorLine };
};
// How a SQL client may submit a script. Production's SQL Editor behaved like
// C or E for the 2026-12-13 file (the exact error, with the replacements
// already committed); which one it uses is not visible from here.
const MODELS = {
  A: { label: 'one session, statement by statement, BEGIN in effect', run: (db, sql) => psqlRun(db, ['-f', '-'], sql) },
  B: { label: 'whole script as one simple-query message', run: (db, sql) => psqlRun(db, ['-c', sql.replace(/^﻿/, '')]) },
  C: { label: 'each statement autocommitted on its own connection', run: (db, sql) => {
    for (const statement of statements(sql).filter((st) => !isTxControl(st))) {
      const result = psqlRun(db, ['-c', statement]);
      if (!result.ok) return result;
    }
    return { ok: true, error: null };
  } },
  D: { label: 'one message, BEGIN / COMMIT removed (implicit transaction)', run: (db, sql) => psqlRun(db, ['-c', withoutTxControl(sql)]) },
  E: { label: 'one session, statement by statement, BEGIN not in effect', run: (db, sql) => psqlRun(db, ['-f', '-'], withoutTxControl(sql)) },
};
const identity = (db) => db.admin(`select p.proname, p.oid::int as oid, pg_get_userbyid(p.proowner) as owner, p.proacl::text as acl, p.prosecdef, p.proconfig,
    md5(replace(p.prosrc, E'\\r\\n', E'\\n')) as norm from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft') order by 1`);
const norms = (db) => Object.fromEntries(identity(db).map((row) => [row.proname.split('_')[0], row.norm]));
const BEFORE = { save: FINGERPRINTS.save.before, confirm: FINGERPRINTS.confirm.before };
const AFTER = { save: FINGERPRINTS.save.after, confirm: FINGERPRINTS.confirm.after };

dbTest('both migration files define the same two functions (apart from the statement terminator)', () => {
  for (const which of ['save', 'confirm']) assert.equal(FIXED_DEFS[which].replace(/\$\$;?\n$/, '$$\n'), SUPERSEDED_DEFS[which].replace(/\$\$;?\n$/, '$$\n'), which);
  assert.equal(statements(read(FIX)).some((st) => /\bcreate\s+(temporary|temp)\b/i.test(st.replace(/--[^\n]*/g, ''))), false, 'no temporary table');
  assert.equal(statements(read(FIX)).filter((st) => !isTxControl(st)).length, 1, 'one statement');
  assert.equal(POST_SNAPSHOT_MIGRATIONS.some((step) => step.file === SUPERSEDED), false, 'the superseded file is never replayed');
});

dbTest('incident: the superseded 2026-12-13 file commits both replacements and then fails 42P01 under autocommit (C, E); A, B, D apply', () => {
  for (const [key, model] of Object.entries(MODELS)) {
    const db = database(BEFORE_FIX);
    const result = model.run(db, read(SUPERSEDED));
    if (key === 'C' || key === 'E') {
      assert.equal(result.ok, false, key);
      assert.match(result.error, /relation "hd_conflict_fix_before" does not exist/, key);
      assert.deepEqual(norms(db), AFTER, `${key}: replacements committed before verification`);
    } else {
      assert.equal(result.ok, true, `${key}: ${result.error}`);
      assert.deepEqual(norms(db), AFTER, key);
    }
    db.drop();
    databases.splice(databases.indexOf(db), 1);
  }
});

dbTest('the atomic 2026-12-14 file applies and re-applies under every model (A–E), keeping OID, owner, ACL and settings', () => {
  for (const [key, model] of Object.entries(MODELS)) {
    const db = database(BEFORE_FIX);
    const before = identity(db);
    for (const run of ['apply', 're-run']) {
      const result = model.run(db, read(FIX));
      assert.equal(result.ok, true, `${key} ${run} (${model.label}): ${result.error}`);
      assert.deepEqual(norms(db), AFTER, `${key} ${run}`);
      assert.deepEqual(identity(db).map(({ norm, ...rest }) => rest), before.map(({ norm, ...rest }) => rest), `${key} ${run}: identity unchanged`);
    }
    assert.equal(db.admin(`select count(*)::int as n from pg_class where relname = 'hd_conflict_fix_before'`)[0].n, 0);
    db.drop();
    databases.splice(databases.indexOf(db), 1);
  }
});

dbTest('autocommit rollback: under every model, a preflight refusal or a failed verification leaves both functions untouched; a mixed state is completed', () => {
  const tamperedMigration = read(FIX).replace("raise exception 'a confirmation id is required'", "raise exception 'a confirmation id is needed'");
  assert.notEqual(tamperedMigration, read(FIX));
  for (const [key, model] of Object.entries(MODELS)) {
    const db = database(BEFORE_FIX);
    const before = identity(db);

    // Preflight refusal: confirm carries an unrecognised (whitespace-only) change.
    db.exec(ORIGINAL_DEFS.confirm.replace('begin\n', 'begin \n'));
    const tampered = identity(db);
    const refused = model.run(db, read(FIX));
    assert.equal(refused.ok, false, key);
    assert.match(refused.error, /drafts conflict fix preflight: .*confirm_home_discovery_draft.*unrecognised body/, key);
    assert.deepEqual(identity(db), tampered, `${key}: preflight refusal changed nothing (save not replaced)`);
    db.exec(ORIGINAL_DEFS.confirm);

    // Failed verification after both replacements ran: both roll back.
    const failed = model.run(db, tamperedMigration);
    assert.equal(failed.ok, false, key);
    assert.match(failed.error, /drafts conflict fix verify: public\.confirm_home_discovery_draft is not the corrected definition/, key);
    assert.deepEqual(identity(db), before, `${key}: neither function was left replaced`);
    assert.deepEqual(norms(db), BEFORE, key);

    // Mixed state (save already corrected): completed atomically.
    db.exec(FIXED_DEFS.save);
    const mixed = model.run(db, read(FIX));
    assert.equal(mixed.ok, true, `${key}: ${mixed.error}`);
    assert.deepEqual(norms(db), AFTER, `${key}: mixed state completed`);
    db.drop();
    databases.splice(databases.indexOf(db), 1);
  }
});

dbTest('current Production state (corrected bodies stored with CRLF, from the 2026-12-13 run): every check passes; the atomic file is not required, and would only re-verify', () => {
  const db = database(BEFORE_FIX);
  for (const which of ['save', 'confirm']) db.exec(crlf(SUPERSEDED_DEFS[which]));
  const production = identity(db);
  for (const row of production) assert.equal(row.norm, AFTER[row.proname.split('_')[0]]);
  assert.equal(fn(db, 'save').src.includes('\r\n'), true, 'stored with CRLF');
  assert.deepEqual(db.admin(`select md5(prosrc) as raw from pg_proc where proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft') order by proname`).map((r) => r.raw),
    ['61b42e32a2d8d0cd590db1c26044bbea', 'f247f9aa9713a6edd504e9e4fb59e737'], 'the raw md5s the founder read in Production');
  for (const row of checkRows(db).filter((r) => r.fn !== 'info')) assert.equal(row.ok, true, `${row.fn} ${row.check_name}: ${row.detail}`);
  assert.equal(checkRows(db).find((r) => r.fn === 'info').detail, 'none');
  const result = MODELS.C.run(db, read(FIX));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(identity(db).map(({ norm, ...rest }) => rest), production.map(({ norm, ...rest }) => rest), 'OID, owner, ACL and settings unchanged');
  assert.deepEqual(norms(db), AFTER);
});

/* ------------------------------ part 2: over PostgREST ------------------------------ */

const BIN = process.env.FLH_TEST_POSTGREST_BIN;
const REST = DB_TESTS_ENABLED && Boolean(BIN);
const restTest = (name, fn) => test(name, { skip: REST ? false : (DB_TESTS_ENABLED ? 'set FLH_TEST_POSTGREST_BIN to a PostgREST binary' : DB_SKIP_REASON) }, fn);

const SECRET = `flh-test-${randomUUID()}-${randomUUID()}`;
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims) {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
}
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// A throwaway database (with or without the fix) behind its own PostgREST.
async function stack(steps) {
  const db = database(steps);
  db.exec(`
    do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
    grant anon, authenticated, service_role to authenticator;
    create or replace function auth.uid() returns uuid language sql stable as $f$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;
    -- Test-only attempt counter: PostgREST runs it at the start of every
    -- transaction attempt, retries included (a sequence survives rollback).
    create sequence public.qa_rpc_attempts;
    create function public.qa_count_attempt() returns void language plpgsql security definer set search_path = '' as $f$
      begin if current_setting('transaction_read_only') = 'off' then perform nextval('public.qa_rpc_attempts'); end if; end $f$;
    grant execute on function public.qa_count_attempt() to anon, authenticated;`);
  const port = await freePort();
  const host = process.env.FLH_TEST_PGHOST;
  const pgPort = process.env.FLH_TEST_PGPORT || '5432';
  const server = spawn(BIN, [], {
    env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: `postgres://authenticator@${host.startsWith('/') ? `/${db.name}?host=${encodeURIComponent(host)}&port=${pgPort}` : `${host}:${pgPort}/${db.name}`}`,
      PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_DB_POOL: '4',
      PGRST_DB_PRE_REQUEST: 'public.qa_count_attempt',
      PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(port), PGRST_LOG_LEVEL: 'crit',
    },
    stdio: 'ignore',
  });
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${base}/`)).status < 500) break; } catch { /* starting */ }
    if (i > 100) throw new Error('PostgREST did not start');
    await sleep(100);
  }
  const rest = (userId) => new PostgrestClient(base, { headers: { Authorization: `Bearer ${jwt(userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' })}` } });
  const attempts = () => Number(db.admin(`select last_value::int - (case when is_called then 0 else 1 end) as n from public.qa_rpc_attempts`)[0].n);
  const busy = () => db.admin(`select count(*)::int as n from pg_stat_activity where datname = current_database() and usename = 'authenticator' and state <> 'idle'`)[0].n;
  const stop = () => new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGKILL'); });
  const version = async () => (await fetch(`${base}/`)).headers.get('server') || 'unknown';
  return { db, rest, attempts, busy, stop, version };
}

// Holds `sql` open in its own session until `seconds` pass, then commits.
function holdThenCommit(db, sql, seconds) {
  const child = spawn('psql', [...PG_ARGS(), '-d', db.name, '-f', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
  child.stdin.end(`begin;\n${sql}\nselect pg_sleep(${seconds});\ncommit;\n`);
  const done = new Promise((resolve) => { child.once('exit', resolve); });
  const ready = (async () => {
    for (let i = 0; i < 100; i += 1) {
      if (db.admin(`select count(*)::int as n from pg_stat_activity where datname = current_database() and query like 'select pg_sleep(%' and state = 'active'`)[0].n) return;
      await sleep(25);
    }
    throw new Error('holder did not start');
  })();
  return { ready, done };
}

async function household(s) {
  const { db } = s;
  const user = (name) => db.createUser({ email: `${name}.${randomUUID().slice(0, 8)}@example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = db.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [member, role] of [[p.coBuyer, 'co_buyer'], [p.realtor, 'realtor']]) {
    const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
    const invitation = await createInvitation(db.clientFor(p.owner), p.search, p.owner, email, role);
    assert.equal((await acceptInvitation(db.clientFor(member), invitation.token)).success, true);
  }
  return p;
}
const state = (s, p) => s.db.admin(`select
    (select coalesce(json_agg(d order by d.user_id), '[]') from public.home_discovery_drafts d where d.search_id = '${p.search}') as drafts,
    (select coalesce(json_agg(m order by m.user_id), '[]') from public.search_member_priorities m where m.search_id = '${p.search}') as priorities,
    (select coalesce(json_agg(c order by c.user_id), '[]') from public.home_discovery_private_context c where c.search_id = '${p.search}') as private_context`)[0];
const timed = async (promise) => { const t = Date.now(); const value = await promise; return { value, ms: Date.now() - t }; };
const save = (s, user, p, revision, draft = { step: 1 }) => s.rest(user).rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: revision, p_draft: draft });
const confirm = (s, user, p, args) => s.rest(user).rpc('confirm_home_discovery_draft', {
  p_search_id: p.search, p_confirmation_id: randomUUID(), p_expected_priorities: null, p_priorities: { searchType: 'purchase' }, p_private_context: null, ...args,
});

// One corrected conflict over HTTP: prompt 409 PT409 with the original
// message, exactly one attempt, nothing retained, nothing written.
async function expectConflict(t, s, p, label, request, message, { maxMs = 1500, expectedState } = {}) {
  const before = s.attempts();
  const stateBefore = expectedState ? null : state(s, p);
  const { value: answer, ms } = await timed(request());
  assert.equal(answer.status, 409, `${label}: ${JSON.stringify(answer.error)}`);
  assert.equal(answer.error.code, 'PT409', label);
  assert.equal(answer.error.message, message, label);
  assert.ok(ms < maxMs, `${label}: answered in ${ms} ms`);
  assert.equal(s.attempts() - before, 1, `${label}: one attempt, no retry`);
  await sleep(300);
  assert.equal(s.attempts() - before, 1, `${label}: nothing retries afterwards`);
  assert.equal(s.busy(), 0, `${label}: no busy PostgREST connection`);
  assert.deepEqual(state(s, p), expectedState ?? stateBefore, `${label}: no database change`);
  assert.equal(D.conflictReason(answer.error), message, `${label}: the client recognises it`);
  t.diagnostic(`${label}: HTTP ${answer.status} ${answer.error.code} ${answer.error.message} in ${ms} ms, 1 attempt`);
  return answer;
}

restTest('root cause (2026-12-09 definition, isolated and bounded): a stale save never answers while PostgREST retries it', async (t) => {
  const s = await stack(BEFORE_FIX);
  t.diagnostic(`PostgREST: ${await s.version()}; ${s.db.admin('select version() as v')[0].v}`);
  const p = await household(s);
  const before = s.attempts();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  const answer = await s.rest(p.owner).rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: 5, p_draft: {} }).abortSignal(controller.signal);
  clearTimeout(timer);
  assert.match(String(answer.error?.message || ''), /abort/i, 'no HTTP answer within 2 s');
  await sleep(500);
  const during = s.attempts() - before;
  assert.ok(during > 50, `PostgREST retried the transaction ${during} times`);
  t.diagnostic(`2026-12-09 definition: ${during} attempts for one stale save in ~2.5 s; no HTTP answer`);
  await s.stop(); // bounded: this private PostgREST is stopped here
  assert.equal(s.db.admin(`select count(*)::int as n from public.home_discovery_drafts`)[0].n, 0, 'nothing written');
});

let fixed;
const fixedStack = async () => { fixed ||= await stack(POST_SNAPSHOT_MIGRATIONS); return fixed; };

restTest('fixed: all seven corrected conflicts answer 409 PT409 promptly, once, with their original messages and no change', async (t) => {
  const s = await fixedStack();
  t.diagnostic(`PostgREST: ${await s.version()}; ${s.db.admin('select version() as v')[0].v}`);
  const p = await household(s);

  // save #1: expected revision ≠ 0 but no draft.
  await expectConflict(t, s, p, 'save: no draft, expected 5', () => save(s, p.owner, p, 5), D.DRAFT_CONFLICT);

  // save #2: concurrent first save (unique_violation on insert).
  const holder = holdThenCommit(s.db, `insert into public.home_discovery_drafts (search_id, user_id, draft) values ('${p.search}', '${p.owner}', '{"step":9}');`, 1);
  await holder.ready;
  const pending = save(s, p.owner, p, 0);
  await holder.done;
  const afterHolder = state(s, p);
  await expectConflict(t, s, p, 'save: concurrent first save (timed from the competing commit)', () => pending, D.DRAFT_CONFLICT, { maxMs: 4000, expectedState: afterHolder });
  assert.deepEqual(afterHolder.drafts.map((d) => d.draft), [{ step: 9 }], 'the first save stands');

  // save #3: expected revision ≠ stored revision.
  await expectConflict(t, s, p, 'save: stale revision', () => save(s, p.owner, p, 0), D.DRAFT_CONFLICT);
  await expectConflict(t, s, p, 'save: future revision', () => save(s, p.owner, p, 7), D.DRAFT_CONFLICT);

  // confirm #2: draft revision mismatch.
  await expectConflict(t, s, p, 'confirm: draft revision mismatch', () => confirm(s, p.owner, p, { p_draft_revision: 0 }), D.DRAFT_CONFLICT);

  // confirm #3: confirmed priorities changed since the merge was computed.
  s.db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${p.search}', '${p.owner}', '{"searchType":"purchase","v":1}')`);
  await expectConflict(t, s, p, 'confirm: priorities changed (expected null, row exists)', () => confirm(s, p.owner, p, { p_draft_revision: 1 }), D.PRIORITIES_CHANGED);
  await expectConflict(t, s, p, 'confirm: priorities changed (expected differs)', () => confirm(s, p.owner, p, { p_draft_revision: 1, p_expected_priorities: { searchType: 'purchase', v: 0 } }), D.PRIORITIES_CHANGED);

  // confirm #1: draft already confirmed by another confirmation at another revision.
  const ok = await confirm(s, p.owner, p, { p_draft_revision: 1, p_expected_priorities: { searchType: 'purchase', v: 1 }, p_priorities: { searchType: 'purchase', v: 2 } });
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.data[0].outcome, 'confirmed');
  await expectConflict(t, s, p, 'confirm: already confirmed by another confirmation', () => confirm(s, p.owner, p, { p_draft_revision: 7, p_expected_priorities: { searchType: 'purchase', v: 2 } }), D.DRAFT_CONFLICT);

  // confirm #4: the participant's first confirmed row saved concurrently
  // (unique_violation), with a private context that must roll back too.
  const q = await household(s);
  assert.equal((await save(s, q.owner, q, 0)).status, 200);
  const hold = holdThenCommit(s.db, `insert into public.search_member_priorities (search_id, user_id, priorities) values ('${q.search}', '${q.owner}', '{"searchType":"purchase","elsewhere":true}');`, 1);
  await hold.ready;
  const racing = confirm(s, q.owner, q, { p_draft_revision: 1, p_private_context: { importantDestinations: [{ name: 'Office', address: '1 Main St' }] } });
  await hold.done;
  const afterRace = state(s, q);
  await expectConflict(t, s, q, 'confirm: first confirmed row saved concurrently (timed from the competing commit)', () => racing, D.PRIORITIES_CHANGED, { maxMs: 4000, expectedState: afterRace });
  assert.deepEqual(afterRace.drafts.map((d) => [d.status, d.revision]), [['in_progress', 1]], 'draft not closed');
  assert.deepEqual(afterRace.private_context, [], 'private context rolled back');
  assert.deepEqual(afterRace.priorities.map((r) => r.priorities), [{ searchType: 'purchase', elsewhere: true }], 'the concurrent row stands');
});

restTest('fixed: 30 stale saves and confirms (10 in parallel) → 30 × 409, 30 attempts, nothing retries, no busy connections', async () => {
  const s = await fixedStack();
  const p = await household(s);
  assert.equal((await save(s, p.owner, p, 0)).status, 200);
  const before = s.attempts();
  const stateBefore = state(s, p);
  const statuses = [];
  for (let round = 0; round < 3; round += 1) {
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? save(s, p.owner, p, 0) : confirm(s, p.owner, p, { p_draft_revision: 9 }))));
    statuses.push(...answers.map((a) => `${a.status} ${a.error?.code}`));
  }
  assert.deepEqual([...new Set(statuses)], ['409 PT409']);
  assert.equal(s.attempts() - before, 30);
  await sleep(1500);
  assert.equal(s.attempts() - before, 30, 'nothing keeps retrying afterwards');
  assert.equal(s.busy(), 0, 'no PostgREST connection left running');
  assert.deepEqual(state(s, p), stateBefore, 'nothing written');
});

restTest('fixed: valid creation and saving, concurrent first saves, stale tabs and missing drafts behave as before', async () => {
  const s = await fixedStack();
  const p = await household(s);
  const owner = s.rest(p.owner);
  // Concurrent first saves: exactly one creates the draft, the others conflict at once.
  const before = s.attempts();
  const { value: firsts, ms } = await timed(Promise.all(Array.from({ length: 5 }, (_, i) => save(s, p.owner, p, 0, { step: i }))));
  assert.deepEqual(firsts.map((a) => a.status).sort(), [200, 409, 409, 409, 409]);
  assert.ok(firsts.filter((a) => a.status === 409).every((a) => a.error.code === 'PT409' && a.error.message === D.DRAFT_CONFLICT));
  assert.equal(s.attempts() - before, 5);
  assert.ok(ms < 3000, `${ms} ms`);
  const winner = firsts.find((a) => a.status === 200).data[0];
  assert.deepEqual([winner.revision, winner.status], [1, 'in_progress']);

  // Valid saving through the app helpers.
  const opened = await D.openHomeDiscoveryDraft(owner, p.search, p.owner);
  const saved = await D.updateHomeDiscoveryDraft(owner, p.search, p.owner, (d) => selectPreset(d, 'outdoor.patio-deck'));
  assert.ok(saved.revision > opened.revision);

  // A stale tab: the raw save is refused as a conflict; the helper re-applies.
  await assert.rejects(D.saveHomeDiscoveryDraft(owner, p.search, opened.draft, opened.revision),
    (error) => error instanceof D.HomeDiscoveryConflictError && error.code === D.DRAFT_CONFLICT);
  let firstSave = true;
  const tab = { from: owner.from.bind(owner), rpc: async (name, args) => {
    if (name === 'save_home_discovery_draft' && firstSave) { firstSave = false; await save(s, p.owner, p, args.p_expected_revision, selectPreset(saved.draft, 'outdoor.fenced-yard')); }
    return owner.rpc(name, args);
  } };
  const recovered = await D.updateHomeDiscoveryDraft(tab, p.search, p.owner, (d) => selectPreset(d, 'outdoor.swimming-pool'));
  assert.equal(recovered.revision, saved.revision + 2, 'the other tab saved first; this change was re-applied on top');
  const kept = JSON.stringify((await D.loadHomeDiscoveryDraft(owner, p.search, p.owner)).draft);
  assert.ok(kept.includes('outdoor.fenced-yard') && kept.includes('outdoor.swimming-pool'), 'both tabs’ changes are kept');

  // Missing draft: unchanged classifications (not conflicts).
  const q = await household(s);
  const missing = await confirm(s, q.owner, q, { p_draft_revision: 1 });
  assert.equal(missing.error?.code, 'P0002');
  assert.equal(D.conflictReason(missing.error), null);
  await assert.rejects(D.confirmHomeDiscoveryDraft(s.rest(q.owner), q.search, q.owner, { reviewedRevision: 1, confirmationId: randomUUID() }),
    (error) => error.code === D.DRAFT_CONFLICT, 'the helper reports a missing draft as before');
  await expectConflict({ diagnostic() {} }, s, q, 'save onto a missing draft', () => save(s, q.owner, q, 3), D.DRAFT_CONFLICT);
});

restTest('fixed: confirmation succeeds, replays, survives a changed confirmed document, refuses a stale review, and is atomic', async () => {
  const s = await fixedStack();
  const p = await household(s);
  const owner = s.rest(p.owner);
  let base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  base = addCriterion(base, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  await savePriorities(s.db.clientFor(p.owner), { id: p.search }, p.owner, base);

  await D.openHomeDiscoveryDraft(owner, p.search, p.owner);
  await D.updateHomeDiscoveryDraft(owner, p.search, p.owner, (d) => selectPreset(d, 'outdoor.patio-deck'));
  await D.updateHomeDiscoveryDraft(owner, p.search, p.owner, (d) => setImportantDestinations(d, [{ label: 'Office', address: '1 Main St, Detroit, MI' }]));

  // Stale review: the draft changes after the buyer reviewed it.
  const reviewed = await D.reviewHomeDiscoveryConfirmation(owner, p.search, p.owner);
  await D.updateHomeDiscoveryDraft(owner, p.search, p.owner, (d) => selectPreset(d, 'outdoor.swimming-pool'));
  const beforeStale = state(s, p);
  await assert.rejects(D.confirmHomeDiscoveryDraft(owner, p.search, p.owner, { reviewedRevision: reviewed.reviewedRevision, confirmationId: randomUUID() }),
    (error) => error instanceof D.HomeDiscoveryConflictError && error.code === D.DRAFT_CONFLICT);
  assert.deepEqual(state(s, p), beforeStale, 'nothing written');

  // The confirmed document changes between the helper's read and its RPC:
  // the first RPC answers PT409 priorities_changed, the helper recomputes and confirms.
  const review = await D.reviewHomeDiscoveryConfirmation(owner, p.search, p.owner);
  const codes = [];
  let interfered = false;
  const racing = { from: owner.from.bind(owner), rpc: async (name, args) => {
    if (name === 'confirm_home_discovery_draft' && !interfered) {
      interfered = true;
      s.db.exec(`update public.search_member_priorities set priorities = priorities || '{"budget":{"value":"700000","tier":"important"}}'::jsonb where search_id = '${p.search}' and user_id = '${p.owner}'`);
    }
    const answer = await owner.rpc(name, args);
    if (name === 'confirm_home_discovery_draft') codes.push(answer.error?.code ?? answer.status);
    return answer;
  } };
  const confirmationId = randomUUID();
  const done = await D.confirmHomeDiscoveryDraft(racing, p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId });
  assert.deepEqual(codes, ['PT409', 200], 'one prompt conflict, then success');
  assert.equal(done.outcome, 'confirmed');
  const stored = state(s, p);
  const mine = stored.priorities.find((r) => r.user_id === p.owner).priorities;
  assert.equal(mine.budget.value, '700000', 'the edit made elsewhere is kept');
  assert.equal(mine.features.tiers.Fireplace, 'must');
  assert.ok(mine.exterior.tiers['Patio / deck'] && mine.exterior.tiers.Pool);
  assert.equal(JSON.stringify(mine).includes('1 Main St'), false, 'destinations never enter the shared document');
  assert.equal(stored.private_context.length, 1);

  // Replay: the same confirmation again is a no-op.
  const replay = await D.confirmHomeDiscoveryDraft(owner, p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId });
  assert.equal(replay.outcome, 'already_confirmed');
  assert.deepEqual(state(s, p), stored);
  assert.equal(await D.homeDiscoveryConfirmationStatus(owner, p.search, p.owner, confirmationId), 'confirmed');

  // Concurrent confirmation of one reviewed revision: one confirms, one replays.
  const q = await household(s);
  await D.openHomeDiscoveryDraft(s.rest(q.owner), q.search, q.owner);
  const r = await D.reviewHomeDiscoveryConfirmation(s.rest(q.owner), q.search, q.owner);
  const both = await Promise.all([1, 2].map(() => confirm(s, q.owner, q, { p_draft_revision: r.reviewedRevision })));
  assert.deepEqual(both.map((a) => a.data?.[0]?.outcome).sort(), ['already_confirmed', 'confirmed']);
  assert.equal(state(s, q).priorities.length, 1);

  // Atomic rollback on failure: an invalid document after the checks pass
  // (a CHECK violation on the private context) leaves everything as it was.
  const z = await household(s);
  assert.equal((await save(s, z.owner, z, 0)).status, 200);
  const beforeBad = state(s, z);
  const tooBig = { importantDestinations: [{ name: randomBytes(60000).toString('base64') }] };
  const bad = await confirm(s, z.owner, z, { p_draft_revision: 1, p_private_context: tooBig });
  assert.equal(bad.error?.code, '23514');
  assert.equal(D.conflictReason(bad.error), null);
  assert.deepEqual(state(s, z), beforeBad, 'no priorities row, draft still open, no private context');
});

restTest('fixed: co-buyers stay independent; Realtors, outsiders and anon are refused; private context stays private; Match unchanged', async () => {
  const s = await fixedStack();
  const p = await household(s);
  let base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  base = addCriterion(base, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  await savePriorities(s.db.clientFor(p.owner), { id: p.search }, p.owner, base);
  const inserted = await s.rest(p.owner).from('homes').insert({ user_id: p.owner, search_id: p.search, address: `${randomUUID().slice(0, 4)} Elm St, Ferndale, MI`, price: '500000' }).select('id').single();
  assert.equal(inserted.error, null, JSON.stringify(inserted.error));
  const home = s.db.admin(`select * from public.homes where id = '${inserted.data.id}'`)[0];
  const ownerDoc = () => s.db.admin(`select priorities from public.search_member_priorities where search_id = '${p.search}' and user_id = '${p.owner}'`)[0].priorities;
  const ownerMatch = computeMatch(home, normalizePriorities(ownerDoc()));
  const ownerBefore = ownerDoc();

  // The owner's stale save is refused without touching the co-buyer.
  const ownerDraft = await D.openHomeDiscoveryDraft(s.rest(p.owner), p.search, p.owner);
  const coDraft = await D.openHomeDiscoveryDraft(s.rest(p.coBuyer), p.search, p.coBuyer);
  assert.equal(coDraft.confirmed, null, 'the co-buyer starts from their own (empty) document');
  assert.equal((await save(s, p.owner, p, ownerDraft.revision + 3)).error?.code, 'PT409');
  assert.equal((await save(s, p.coBuyer, p, coDraft.revision)).status, 200, 'the co-buyer’s revision is their own');

  // The co-buyer confirms their own preferences, with a private destination.
  await D.updateHomeDiscoveryDraft(s.rest(p.coBuyer), p.search, p.coBuyer, (d) => setImportantDestinations(selectPreset(d, 'outdoor.fenced-yard'), [{ label: 'School', address: '9 Oak Ave, Ferndale, MI' }]));
  const review = await D.reviewHomeDiscoveryConfirmation(s.rest(p.coBuyer), p.search, p.coBuyer);
  assert.equal((await D.confirmHomeDiscoveryDraft(s.rest(p.coBuyer), p.search, p.coBuyer, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() })).outcome, 'confirmed');
  assert.deepEqual(ownerDoc(), ownerBefore, 'the owner’s confirmed document is untouched');
  assert.deepEqual(computeMatch(home, normalizePriorities(ownerDoc())), ownerMatch, 'the owner’s Match is unchanged');

  // Privacy: drafts and private context are visible to their participant only.
  for (const viewer of [p.owner, p.realtor, p.outsider]) {
    const drafts = await s.rest(viewer).from('home_discovery_drafts').select('user_id').eq('user_id', p.coBuyer);
    const context = await s.rest(viewer).from('home_discovery_private_context').select('important_destinations').eq('user_id', p.coBuyer);
    assert.deepEqual([drafts.data, context.data], [[], []], `viewer ${viewer === p.owner ? 'owner' : viewer === p.realtor ? 'realtor' : 'outsider'}`);
  }
  const own = await D.loadPrivateDiscoveryContext(s.rest(p.coBuyer), p.search, p.coBuyer);
  assert.equal(own.importantDestinations.length, 1);

  // Refusals are unchanged and answered once.
  for (const [label, user] of [['realtor', p.realtor], ['outsider', p.outsider]]) {
    const before = s.attempts();
    for (const answer of [await save(s, user, p, 0), await confirm(s, user, p, { p_draft_revision: 1 })]) {
      assert.equal(answer.status, 403, label);
      assert.equal(answer.error.code, '42501', label);
      assert.equal(answer.error.message, 'not allowed to edit Home Discovery for this search');
    }
    assert.equal(s.attempts() - before, 2, `${label}: one attempt each`);
  }
  const anon = await s.rest(null).rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: 0, p_draft: {} });
  assert.equal(anon.status, 401);
  assert.equal(anon.error.code, '42501');
  assert.equal(s.db.admin(`select count(*)::int as n from public.home_discovery_drafts where user_id in ('${p.realtor}', '${p.outsider}')`)[0].n, 0);
  assert.equal(s.busy(), 0);
});

// Integrity of the delivered files: the hashes the operator doc quotes.
test('the operator doc quotes the current SHA-256 of the migration and the check', () => {
  const doc = read('docs/home-discovery-v9/drafts-conflict-hotfix.md');
  const sha = (path) => createHash('sha256').update(readFileSync(new URL(`../${path}`, import.meta.url))).digest('hex');
  assert.ok(doc.includes(sha(FIX)), 'migration SHA-256');
  assert.ok(doc.includes(sha('supabase/home-discovery-drafts-conflict-fix-check.sql')), 'check SHA-256');
  for (const value of Object.values(FINGERPRINTS)) { assert.ok(doc.includes(value.before)); assert.ok(doc.includes(value.after)); }
});
