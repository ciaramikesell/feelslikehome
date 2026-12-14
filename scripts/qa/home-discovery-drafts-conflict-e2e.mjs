#!/usr/bin/env node
// Home Discovery V9 drafts conflict fix, full stack. DEVELOPMENT ONLY.
// (docs/home-discovery-v9/drafts-conflict-hotfix.md)
//
// Drives the real /discovery route (server components, the Supabase client,
// src/lib/supabase/homeDiscoveryDrafts.js) in Chromium as the signed-in owner
// against an isolated Postgres built from the repository's migrations — the
// conflict fix included — through scripts/qa/supabase-standin.mjs, which
// answers PTxyz errors with HTTP xyz as PostgREST does.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. V9 on (this local process only):
//        FLH_HOME_DISCOVERY_V9=on NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
//          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa npx next dev -p 3200   (or next build && next start)
//        FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/home-discovery-drafts-conflict-e2e.mjs standin.json on [baseUrl]
//   3. V9 off: restart without FLH_HOME_DISCOVERY_V9, run with `off`.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, phase, base = 'http://localhost:3200'] = process.argv.slice(2);
if (!infoPath || !['on', 'off'].includes(phase)) throw new Error('Usage: home-discovery-drafts-conflict-e2e.mjs <standin.json> on|off [baseUrl]');
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const OWNER = info.users.owner.id;
const SEARCH = info.search;
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|places|Failed to load resource|404 \(Not Found\)|409 \(Conflict\)/i;

function psql(sql) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-U', 'postgres', '-d', info.database, '-f', '-'];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  const result = spawnSync('psql', args, { input: sql, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const q = (sql) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t`));
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; }
};
const waitFor = async (fn, message, timeout = 15000) => {
  const until = Date.now() + timeout;
  for (;;) { if (await fn()) return; if (Date.now() > until) throw new Error(message); await new Promise((r) => setTimeout(r, 150)); }
};
const draftRow = () => q(`select status, revision, draft::text as draft from public.home_discovery_drafts where search_id = '${SEARCH}' and user_id = '${OWNER}'`)[0] || null;
const confirmedDoc = () => psql(`select priorities::text from public.search_member_priorities where search_id = '${SEARCH}' and user_id = '${OWNER}'`);
// Another device saves the draft at its current revision, through the same
// RPC and as the same signed-in user (one ordinary save; never a hand-made
// invalid request).
const otherDeviceSave = (revision) => psql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${OWNER}';
  select revision from public.save_home_discovery_draft('${SEARCH}', ${revision}, (select draft from public.home_discovery_drafts where search_id = '${SEARCH}' and user_id = '${OWNER}')); commit;`);

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users.owner.session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
const errors = [];
const saves = [];
async function open(path) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(`${path}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(`${path}: ${message.text().slice(0, 300)}`); });
  page.on('response', async (response) => {
    if (!/\/rest\/v1\/rpc\/save_home_discovery_draft/.test(response.url())) return;
    let body = null;
    try { body = await response.json(); } catch { /* none */ }
    saves.push({ status: response.status(), code: body?.code ?? null, message: body?.message ?? null });
  });
  const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle', timeout: 120000 });
  page.status = response?.status();
  return page;
}

psql(`delete from public.home_discovery_drafts where search_id = '${SEARCH}' and user_id = '${OWNER}'`);
const confirmedBefore = confirmedDoc();

if (phase === 'on') {
  let page;
  await check('Welcome → Step 1 opens the owner’s private draft through save_home_discovery_draft', async () => {
    page = await open('/discovery');
    assert(page.status === 200 && new URL(page.url()).pathname === '/discovery', `status ${page.status} at ${page.url()}`);
    await page.getByRole('button', { name: /Discover my preferences/ }).click();
    await page.waitForURL(/step=1/);
    await page.getByLabel('Maximum budget').waitFor();
    await waitFor(() => draftRow()?.revision >= 1, 'draft created');
    assert(saves.length >= 1 && saves.every((s) => s.status === 200), `saves ${JSON.stringify(saves)}`);
  });

  await check('a save after another device saved: one prompt 409 PT409, recovered by re-applying the change; nothing lost', async () => {
    // The race: the browser has read the draft and sent its save; another
    // device saves first; then the browser's save reaches the database.
    const revision = draftRow().revision;
    let raced = false;
    await page.route(/\/rest\/v1\/rpc\/save_home_discovery_draft/, async (route) => {
      if (!raced) {
        raced = true;
        assert(JSON.parse(route.request().postData()).p_expected_revision === revision, 'the browser saves at the revision it read');
        otherDeviceSave(revision);
      }
      await route.continue();
    });
    saves.length = 0;
    await page.getByLabel('Maximum budget').fill('650000');
    await page.getByLabel('Maximum budget').blur();
    await page.getByText('Saved to your private draft').waitFor();
    await waitFor(() => saves.some((s) => s.status === 200), `saves ${JSON.stringify(saves)}`);
    const conflicts = saves.filter((s) => s.status === 409);
    assert(conflicts.length === 1, `one conflict answer, got ${JSON.stringify(saves)}`);
    assert(conflicts[0].code === 'PT409' && conflicts[0].message === 'home_discovery_draft_conflict', `conflict ${JSON.stringify(conflicts[0])}`);
    assert(saves.every((s) => [200, 409].includes(s.status)), `no other status: ${JSON.stringify(saves)}`);
    const row = draftRow();
    assert(row.revision >= revision + 2 && /650000/.test(row.draft), `stored ${row.revision} ${row.draft.slice(0, 200)}`);
    assert(raced, 'the other device saved in between');
    await page.unroute(/\/rest\/v1\/rpc\/save_home_discovery_draft/);
    assert(await page.locator('[role=alert]').filter({ hasText: /couldn’t|could not|try again|went wrong/i }).count() === 0, 'no error shown');
  });

  await check('the stored draft survives a reload; confirmed preferences untouched by draft saves', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByLabel('Maximum budget').waitFor();
    assert(/650/.test(await page.getByLabel('Maximum budget').inputValue()), 'budget restored');
    assert(confirmedDoc() === confirmedBefore, 'Match still reads the unchanged confirmed document');
  });
  await page?.close();
} else {
  await check('V9 off: /discovery does not exist and no draft is written', async () => {
    const page = await open('/discovery');
    await page.getByText('This page could not be found.').waitFor();
    assert(saves.length === 0 && draftRow() === null, 'no draft RPC');
    await page.close();
  });
}

await check('no page errors', async () => { assert(errors.length === 0, errors.join(' | ')); });
await browser.close();
psql(`delete from public.home_discovery_drafts where search_id = '${SEARCH}' and user_id = '${OWNER}'`);
for (const line of results) console.log(line);
console.log(`${results.filter((r) => r.startsWith('ok')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
