#!/usr/bin/env node
// The Touring Experience D1, full stack. DEVELOPMENT ONLY.
//
// Drives the real app (real routes, server components, Supabase client) in
// Chromium as signed-in participants against an isolated real-Postgres
// database built from the repository's migrations (scripts/qa/supabase-standin.mjs:
// every request runs as `authenticated` with RLS, grants, triggers and the
// D1 functions). Checks the database's ground truth after each step.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. Flag on:
//        FLH_TOURING_EXPERIENCE=on NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
//          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa npx next dev -p 3200
//        FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/touring-d1-e2e.mjs standin.json on [baseUrl]
//   3. Flag off: restart the same dev server WITHOUT FLH_TOURING_EXPERIENCE, then
//        FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/touring-d1-e2e.mjs standin.json off [baseUrl]
//      (also run against a production build: `next build && next start`).
//   4. Both flags (Home Profile + Before Your Visit): restart with
//      FLH_TOURING_EXPERIENCE=on FLH_HOME_DISCOVERY_V9=on, then run `on` and `both`.
//   5. Home Profile alone: restart with only FLH_HOME_DISCOVERY_V9=on, run `profile`.
//
// Flags are set only in this local process's environment.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, phase, base = 'http://localhost:3200'] = process.argv.slice(2);
if (!infoPath || !['on', 'off', 'both', 'profile'].includes(phase)) throw new Error('Usage: touring-d1-e2e.mjs <standin.json> on|off|both|profile [baseUrl]');
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const OWNER = info.users.owner.id;
const CO = info.users.coBuyer.id;
const HOME = info.legacyHomeId;
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|places|Failed to load resource|404 \(Not Found\)/i;

function psql(sql) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-U', 'postgres', '-d', info.database, '-c', sql];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  const result = spawnSync('psql', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const q = (sql) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t`));
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; }
};
const waitFor = async (fn, message, timeout = 10000) => {
  const until = Date.now() + timeout;
  for (;;) { if (await fn()) return; if (Date.now() > until) throw new Error(message); await new Promise((r) => setTimeout(r, 150)); }
};

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const contexts = new Map();
async function contextFor(who) {
  if (contexts.has(who)) return contexts.get(who);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users[who].session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => { try { localStorage.setItem('flh-mobile-tour-dismissed', '1'); } catch { /* ignore */ } });
  contexts.set(who, context);
  return context;
}
const errors = [];
async function open(who, path, { context = null } = {}) {
  const page = await (context || await contextFor(who)).newPage();
  page.setDefaultTimeout(15000);
  page.tourReads = 0; // browser-side reads of the tour table (server reads are not counted)
  page.on('request', (request) => { if (/\/rest\/v1\/home_tour_reflections/.test(request.url()) && request.method() === 'GET') page.tourReads += 1; });
  page.on('pageerror', (error) => errors.push(`${who} ${path}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(`${who} ${path}: ${message.text().slice(0, 300)}`); });
  const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  page.status = response?.status();
  return page;
}
const stripOf = (page) => page.locator(`.tx-strip:not(.is-compact)`).first().getAttribute('data-state', { timeout: 5000 }).catch(() => null);
const cardStrip = async (page) => {
  // The seeded legacy home is the only home on this board.
  await page.locator('.tx-strip:not(.is-compact)').first().waitFor({ timeout: 10000 });
  return stripOf(page);
};
// Every distinct strip state, frame by frame, from now on (client navigations
// keep the window): proves an older state is never painted, not just that the
// final state is right.
const recordStrip = (page) => page.evaluate(() => {
  window.__strip = [];
  const tick = () => {
    const el = document.querySelector('.tx-strip:not(.is-compact)');
    const state = el ? el.getAttribute('data-state') : null;
    if (state && window.__strip[window.__strip.length - 1] !== state) window.__strip.push(state);
    requestAnimationFrame(tick);
  };
  tick();
});
const stripFrames = (page) => page.evaluate(() => window.__strip);
// notFound() inside the streamed (app) layout renders the 404 page with HTTP
// 200 (as every page in this group does); assert what is rendered.
async function notFoundShown(page) {
  await page.getByText('This page could not be found.').waitFor();
  const html = await page.content();
  assert(!/Worth a closer look|I’m starting my tour|tx-content/.test(html), 'no touring content in the response');
}
// pg_stat counts every scan of the table in this isolated database (server and
// browser reads alike).
const tableScans = () => {
  psql('select pg_stat_force_next_flush()');
  return Number(psql(`select coalesce(seq_scan, 0) + coalesce(idx_scan, 0) from pg_stat_user_tables where relname = 'home_tour_reflections'`));
};
const settle = () => new Promise((r) => setTimeout(r, 1200));
const tourRow = () => q(`select tour_started_at is not null as started, reflected_at, feeling, revision from public.home_tour_reflections where home_id = '${HOME}' and user_id = '${OWNER}'`)[0] || null;
const ownerState = () => q(`select status, toured_at, is_favorite, reaction from public.home_member_state where home_id = '${HOME}' and user_id = '${OWNER}'`)[0];

// Fresh, deterministic starting point (this isolated database only).
psql(`delete from public.home_tour_reflections`);
psql(`update public.home_member_state set status = 'Saved', toured_at = null, is_favorite = false, reaction = null where home_id = '${HOME}'`);
const ownerPriorities = psql(`select priorities::text from public.search_member_priorities where user_id = '${OWNER}'`);
const coPriorities = psql(`select priorities::text from public.search_member_priorities where user_id = '${CO}'`);
const restorePriorities = () => {
  psql(`update public.search_member_priorities set priorities = '${ownerPriorities.replace(/'/g, "''")}'::jsonb where user_id = '${OWNER}'`);
  psql(`update public.search_member_priorities set priorities = '${coPriorities.replace(/'/g, "''")}'::jsonb where user_id = '${CO}'`);
};

if (phase === 'on') {
  let board = await open('owner', '/homes');

  await check('eligible owner: Saved Homes shows the five personal views', async () => {
    assert(await board.locator('.tx-filter').count() === 5, 'five views');
    assert(await stripOf(board) === 'standard', `strip ${await stripOf(board)}`);
  });

  await check('marks Want to Tour through the existing card action; the view is personal', async () => {
    await board.locator('.hh-home-card').getByRole('button', { name: /^Want to Tour$/ }).first().click();
    await waitFor(() => ownerState().status === 'Want to Tour', 'home_member_state not updated');
    await waitFor(async () => (await stripOf(board)) === 'want', 'strip did not become Want to Tour');
    await board.locator('.tx-filter', { hasText: 'Want to Tour' }).click();
    await board.waitForURL(/view=tour/);
    assert((await board.locator('.tx-filter[aria-pressed="true"]').getAttribute('aria-label')).startsWith('Want to Tour, 1'), 'one home in my Want to Tour');
    const co = await open('coBuyer', '/homes?view=tour');
    assert((await co.locator('.tx-filter[aria-pressed="true"]').getAttribute('aria-label')).startsWith('Want to Tour, 0'), 'the co-buyer’s Want to Tour is empty: interest is personal');
    await co.close();
  });

  await check('card → the real Before Your Visit route', async () => {
    await board.locator('.tx-strip-action', { hasText: 'Get ready for your visit' }).click();
    await board.waitForURL(new RegExp(`/tour/${HOME}$`));
    await board.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    const text = await board.locator('.tx-content').innerText();
    // Seed: Must Haves (budget, beds, Garage) are all answered by the listing;
    // Important: condition unknown (listed), Finished basement answered (not
    // listed), preferred property type unknown (a listing fact: Home Facts note).
    assert(!/Your Must Haves/.test(text), 'no unknown Must Have');
    assert(/Condition: Move-in Ready/.test(text), 'the owner’s unknown Important item is listed');
    assert(!/Finished Basement|Garage/i.test(text), 'answered criteria are not prompts');
    assert(/Some listing details aren’t on file yet \(property type\)/.test(text), 'listing facts are a note, not a prompt');
    assert(await board.locator('input[type="checkbox"]').count() === 0, 'no checklist');
    assert(!/already toured/i.test(text), 'no D2 entry');
  });

  const before = ownerState();
  await check('start: start_home_tour persists; nothing else changes', async () => {
    await board.getByRole('button', { name: 'I’m starting my tour' }).click();
    await board.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
    const row = tourRow();
    assert(row?.started && row.revision === 1 && row.reflected_at === null && row.feeling === null, `row ${JSON.stringify(row)}`);
    assert(JSON.stringify(ownerState()) === JSON.stringify(before), `hms changed: ${JSON.stringify(ownerState())}`);
  });

  await check('return by link: the card shows the tour in progress from the first frame', async () => {
    // `next dev` renders the board afresh; a production build may reuse the
    // board layout from this tab's first visit (pre-start records). Either
    // way no frame may show the older state.
    await recordStrip(board);
    await board.getByRole('link', { name: 'Back to my homes' }).click();
    await board.waitForURL(/\/homes$/);
    await waitFor(async () => (await cardStrip(board)) === 'started', `strip ${await stripOf(board)}`);
    await settle();
    const frames = await stripFrames(board);
    assert(JSON.stringify(frames) === '["started"]', `painted ${JSON.stringify(frames)}`);
  });

  await check('Back / Forward replays are reconciled with the database', async () => {
    await board.goBack(); await board.waitForURL(/\/tour\//);
    await board.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
    await recordStrip(board);
    await board.goBack(); await board.waitForURL(/view=tour/);
    await waitFor(async () => (await cardStrip(board)) === 'started', `after Back the strip is ${await stripOf(board)}`);
    await settle();
    assert(JSON.stringify(await stripFrames(board)) === '["started"]', `after Back painted ${JSON.stringify(await stripFrames(board))}`);
    await board.goForward(); await board.waitForURL(/\/tour\//);
    await board.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  });

  await check('reopen shows the persisted state after a reload', async () => {
    await board.reload({ waitUntil: 'networkidle' });
    await board.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  });

  await check('cancel: persisted; the card returns to Want to Tour (link and Back)', async () => {
    await board.getByRole('button', { name: 'Cancel tour' }).click();
    await board.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    const row = tourRow();
    assert(row && !row.started && row.revision === 2, `row ${JSON.stringify(row)}`);
    assert(JSON.stringify(ownerState()) === JSON.stringify(before), 'hms unchanged by cancel');
    await recordStrip(board);
    await board.goBack(); await board.waitForURL(/\/homes/);
    await waitFor(async () => (await cardStrip(board)) === 'want', `after Back the strip is ${await stripOf(board)}`);
    await settle();
    assert(JSON.stringify(await stripFrames(board)) === '["want"]', `after Back painted ${JSON.stringify(await stripFrames(board))}`);
    await board.goForward(); await board.waitForURL(/\/tour\//);
    await board.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    await recordStrip(board);
    await board.locator('a.tx-back').click(); await board.waitForURL(/\/homes$/);
    await waitFor(async () => (await cardStrip(board)) === 'want', `after the link the strip is ${await stripOf(board)}`);
    await settle();
    assert(JSON.stringify(await stripFrames(board)) === '["want"]', `after the link painted ${JSON.stringify(await stripFrames(board))}`);
  });

  await check('a second tab updates without reloading; a second device gets a conflict, not an overwrite', async () => {
    const ownerContext = await contextFor('owner');
    const tabB = await open('owner', '/homes', { context: ownerContext });
    const tabA = await open('owner', `/tour/${HOME}`, { context: ownerContext });
    await tabA.getByRole('button', { name: 'I’m starting my tour' }).click();
    await tabA.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
    await waitFor(async () => (await stripOf(tabB)) === 'started', 'tab B did not update after tab A started');
    await waitFor(async () => (await stripOf(board)) === 'want' || (await stripOf(board)) === 'started', 'board');
    // Another device (a separate browser) cancels; tab A still shows "touring".
    const device = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await device.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users.owner.session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
    const phone = await open('owner', `/tour/${HOME}`, { context: device });
    await phone.getByRole('button', { name: 'Cancel tour' }).click();
    await phone.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    const revision = tourRow().revision;
    // Tab A acts from its stale view: the database answers conflict.
    await tabA.getByRole('button', { name: 'Cancel tour' }).click();
    await tabA.getByText('This changed on another device or tab.', { exact: false }).waitFor();
    await tabA.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    assert(tourRow().revision === revision, 'the stale tab wrote nothing');
    await waitFor(async () => (await stripOf(tabB)) === 'want', 'tab B took the conflict’s current state');
    await device.close();
    await tabA.close(); await tabB.close();
  });

  await check('race: an older replay read that lands after a newer broadcast does not overwrite it', async () => {
    const ownerContext = await contextFor('owner');
    // Start from "not touring".
    if (tourRow()?.started) psql(`update public.home_tour_reflections set tour_started_at = null where home_id = '${HOME}' and user_id = '${OWNER}'`);
    const before = tourRow().revision;
    const tabB = await open('owner', '/homes', { context: ownerContext });
    await waitFor(async () => (await stripOf(tabB)) === 'want', `tab B strip ${await stripOf(tabB)}`);
    await tabB.locator('.tx-strip-action', { hasText: 'Get ready for your visit' }).click();
    await tabB.waitForURL(/\/tour\//);
    await tabB.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    // Hold tab B's next browser read of the tour table: fetch it now (the
    // database still says "not touring", revision `before`), answer later.
    let release; const gate = new Promise((r) => { release = r; });
    let held; const intercepted = new Promise((r) => { held = r; });
    await tabB.route(/\/rest\/v1\/home_tour_reflections/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      held(body);
      await gate;
      await route.fulfill({ response, body });
    }, { times: 1 });
    try {
    await tabB.goBack(); await tabB.waitForURL(/\/homes/);         // 1. replay read begins
    const staleBody = await intercepted;
    const staleRow = JSON.parse(staleBody).find((row) => row.home_id === HOME);
    assert(staleRow && staleRow.revision === before && staleRow.tour_started_at === null, `the held read is the older state: ${JSON.stringify(staleRow && { revision: staleRow.revision, started: staleRow.tour_started_at })} (expected revision ${before}, not started)`);
    const tabA = await open('owner', `/tour/${HOME}`, { context: ownerContext });
    await tabA.getByRole('button', { name: 'I’m starting my tour' }).click();          // 2. newer revision broadcast
    await tabA.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
    assert(tourRow().revision === before + 1, 'tab A wrote the newer revision');
    await waitFor(async () => (await stripOf(tabB)) === 'started', 'tab B adopted the broadcast');
    release();                                                                         // 3. the older read completes
    await tabB.waitForTimeout(1500);
    assert((await stripOf(tabB)) === 'started', `4. tab B must still show the newer state, shows ${await stripOf(tabB)}`);
    await tabA.close();
    } finally {
      release(); await tabB.close();
      // Leave the owner not touring for the checks that follow.
      psql(`update public.home_tour_reflections set tour_started_at = null where home_id = '${HOME}' and user_id = '${OWNER}'`);
    }
  });

  await check('the co-buyer has their own record; the owner’s stays private', async () => {
    const co = await open('coBuyer', `/tour/${HOME}`);
    await co.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    assert(/Fireplace/.test(await co.locator('.tx-content').innerText()), 'the co-buyer’s own Must Have');
    assert(q(`select 1 from public.home_tour_reflections where user_id = '${CO}'`).length === 0, 'nothing written for the co-buyer by viewing');
    await co.close();
  });

  await check('no priorities: a co-buyer with an empty document (intent from the owner)', async () => {
    psql(`update public.search_member_priorities set priorities = '{"searchType": ""}'::jsonb where user_id = '${CO}'`);
    try {
      const co = await open('coBuyer', `/tour/${HOME}`);
      assert(co.status === 200, `status ${co.status}`);
      await co.getByText('Tell us what matters to you first.').waitFor();
      await co.close();
    } finally { restorePriorities(); }
  });

  await check('only listing facts unknown: "Nothing here needs checking in person"', async () => {
    psql(`update public.search_member_priorities set priorities = jsonb_build_object('searchType', 'purchase', 'budget', jsonb_build_object('value', '400000', 'tier', 'must')) where user_id = '${OWNER}'`);
    psql(`update public.homes set price = '' where id = '${HOME}'`);
    try {
      const page = await open('owner', `/tour/${HOME}`);
      await page.getByText('Nothing here needs checking in person.').waitFor();
      await page.getByText(/Some listing details aren’t on file yet \(price\)/).waitFor();
      await page.close();
    } finally { restorePriorities(); psql(`update public.homes set price = '289000' where id = '${HOME}'`); }
  });

  await check('ineligible: the Realtor is denied the route and sees no touring', async () => {
    const realtor = await open('realtor', `/tour/${HOME}`);
    await notFoundShown(realtor);
    await realtor.close();
  });

  await check('ineligible: a rental search keeps today’s behavior', async () => {
    psql(`update public.search_member_priorities set priorities = jsonb_set(priorities, '{searchType}', '"rent_home"') where user_id = '${OWNER}'`);
    try {
      const page = await open('owner', `/tour/${HOME}`);
      await notFoundShown(page);
      const homes = await open('owner', '/homes');
      assert(await homes.locator('.tx-filters, .tx-strip').count() === 0, 'no touring on a rental board');
      await page.close(); await homes.close();
    } finally { restorePriorities(); }
  });

  await check('the touring table is unreadable to the Realtor and a stranger (through the app’s API)', async () => {
    for (const who of ['realtor', 'coBuyer']) {
      const page = await open(who, '/homes');
      const rows = await page.evaluate(async ([url, token, owner]) => {
        const response = await fetch(`${url}/rest/v1/home_tour_reflections?select=id&user_id=eq.${owner}`, { headers: { apikey: 'qa', authorization: `Bearer ${token}` } });
        return response.json();
      }, [info.url, info.users[who].session.access_token, OWNER]);
      assert(q(`select 1 from public.home_tour_reflections where user_id = '${OWNER}'`).length === 1, 'the owner’s row exists');
      assert(Array.isArray(rows) && rows.length === 0, `${who} read ${JSON.stringify(rows).slice(0, 120)}`);
      await page.close();
    }
  });
  await board.close();
} else if (phase === 'both') {
  // FLH_TOURING_EXPERIENCE and FLH_HOME_DISCOVERY_V9 both on: the Home
  // Profile's "Before your visit" and the route it opens, as the signed-in
  // owner and co-buyer, measured against each one's own confirmed profile.
  psql(`update public.home_member_state set status = 'Want to Tour' where home_id = '${HOME}' and user_id = '${OWNER}'`);
  const visitItems = (page) => page.locator('.tx-profile-visit li');
  let profile = await open('owner', '/profile');

  await check('both flags: the Home Profile lists the owner’s own Want to Tour home in place of the placeholder', async () => {
    assert(profile.status === 200 && new URL(profile.url()).pathname === '/profile', `status ${profile.status} at ${profile.url()}`);
    await profile.getByRole('heading', { name: 'Before your visit' }).waitFor();
    assert(await profile.locator('.nd-profile-soon', { hasText: 'My touring guide' }).count() === 0, 'the "My touring guide" placeholder is replaced');
    assert(await profile.locator('.nd-profile-soon', { hasText: 'Share my Home Profile' }).count() === 1, 'unrelated placeholders untouched');
    assert(await visitItems(profile).count() === 1, `items ${await visitItems(profile).count()}`);
    const text = await visitItems(profile).first().innerText();
    assert(/208 Linden Ave/.test(text), `item ${text}`);
    assert(!/Touring today/.test(text) && text.split('\n').filter(Boolean).length >= 2, `a preparation summary is shown: ${text}`);
    assert(profile.tourReads === 0, 'read on the server, not the browser');
  });

  await check('Home Profile → the real Before Your Visit route, measured against the same profile', async () => {
    await visitItems(profile).first().getByRole('link').click();
    await profile.waitForURL(new RegExp(`/tour/${HOME}$`));
    await profile.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    const text = await profile.locator('.tx-content').innerText();
    assert(/Condition: Move-in Ready/.test(text) && !/Fireplace/.test(text), 'the owner’s own unknowns, not the co-buyer’s');
  });

  await check('start from Before Your Visit: the Home Profile shows "Touring today" (Back and fresh render)', async () => {
    await profile.getByRole('button', { name: 'I’m starting my tour' }).click();
    await profile.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
    assert(tourRow()?.started === true, 'persisted');
    const fresh = await open('owner', '/profile');
    assert(/Touring today/.test(await visitItems(fresh).first().innerText()), 'fresh render');
    await fresh.close();
    await profile.goBack(); await profile.waitForURL(/\/profile/);
    await profile.reload({ waitUntil: 'networkidle' });
    assert(/Touring today/.test(await visitItems(profile).first().innerText()), 'after Back and reload');
  });

  await check('cancel: the Home Profile returns to the preparation summary', async () => {
    const page = await open('owner', `/tour/${HOME}`);
    await page.getByRole('button', { name: 'Cancel tour' }).click();
    await page.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    assert(tourRow()?.started === false, 'persisted');
    await page.close();
    const fresh = await open('owner', '/profile');
    assert(!/Touring today/.test(await visitItems(fresh).first().innerText()), 'summary again');
    await fresh.close();
  });

  await check('co-buyer: only their own Want to Tour homes; none means no section', async () => {
    const co = await open('coBuyer', '/profile');
    assert(co.status === 200 && new URL(co.url()).pathname === '/profile', `status ${co.status} at ${co.url()}`);
    await co.locator('.nd-profile').first().waitFor().catch(() => {});
    assert(await co.locator('.tx-profile-visit').count() === 0, 'the owner’s interest is not the co-buyer’s');
    await co.close();
    psql(`insert into public.home_member_state (home_id, user_id, status) values ('${HOME}', '${CO}', 'Want to Tour')
      on conflict (home_id, user_id) do update set status = 'Want to Tour'`);
    try {
      const co2 = await open('coBuyer', '/profile');
      assert(await visitItems(co2).count() === 1, 'their own mark lists it');
      await visitItems(co2).first().getByRole('link').click();
      await co2.waitForURL(new RegExp(`/tour/${HOME}$`));
      assert(/Fireplace/.test(await co2.locator('.tx-content').innerText()), 'measured against the co-buyer’s own profile');
      assert(q(`select 1 from public.home_tour_reflections where user_id = '${CO}'`).length === 0, 'viewing writes nothing');
      await co2.close();
    } finally { psql(`delete from public.home_member_state where home_id = '${HOME}' and user_id = '${CO}'`); }
  });

  await check('a Realtor has no Home Profile and no touring section', async () => {
    const realtor = await open('realtor', '/profile');
    assert(new URL(realtor.url()).pathname !== '/profile' || await realtor.locator('.tx-profile-visit').count() === 0, `realtor at ${realtor.url()}`);
    assert(await realtor.locator('.tx-profile-visit').count() === 0, 'no section');
    await realtor.close();
  });
  await profile.close();
} else if (phase === 'profile') {
  // FLH_HOME_DISCOVERY_V9 on, FLH_TOURING_EXPERIENCE off: the Home Profile is
  // exactly WPC's, with the placeholder, and nothing reads the touring table.
  psql(`update public.home_member_state set status = 'Want to Tour' where home_id = '${HOME}' and user_id = '${OWNER}'`);
  await check('Home Profile with touring off: the placeholder stays; no touring section; no table reads', async () => {
    const before = tableScans();
    const page = await open('owner', '/profile');
    assert(page.status === 200 && new URL(page.url()).pathname === '/profile', `status ${page.status} at ${page.url()}`);
    await page.locator('.nd-profile-soon', { hasText: 'My touring guide' }).waitFor();
    assert(await page.locator('.tx-profile-visit').count() === 0, 'no touring section');
    await page.close();
    for (const path of [`/tour/${HOME}`, '/homes']) await (await open('owner', path)).close();
    await settle();
    assert(tableScans() === before, `scans ${before} → ${tableScans()}`);
  });
  await check('Home Profile with touring off: /tour/[homeId] does not exist', async () => {
    const page = await open('owner', `/tour/${HOME}`);
    await notFoundShown(page);
    await page.close();
  });
} else {
  await check('flag off: /tour/[homeId] does not exist', async () => {
    const page = await open('owner', `/tour/${HOME}`);
    await notFoundShown(page);
    await page.close();
  });
  await check('flag off: Saved Homes is unchanged (chips, no views, no strips, no touring reads)', async () => {
    psql(`update public.home_member_state set status = 'Want to Tour' where home_id = '${HOME}' and user_id = '${OWNER}'`);
    const page = await open('owner', '/homes');
    assert(await page.locator('.tx-filters, .tx-strip').count() === 0, 'no touring UI');
    assert(await page.getByRole('button', { name: /^Want to Tour \(/ }).count() === 1, 'the Want to Tour chip is there');
    assert(page.tourReads === 0, 'no browser reads of the touring table');
    await page.close();
  });
  await check('flag off: /tour, /favorites, /archive are the existing pages (no redirect)', async () => {
    for (const path of ['/tour', '/favorites', '/archive']) {
      const page = await open('owner', path);
      assert(new URL(page.url()).pathname === path, `${path} → ${page.url()}`);
      assert(await page.locator('.tx-filters').count() === 0, `${path}: no views`);
      await page.close();
    }
  });
  await check('flag off: the server never reads the touring table', async () => {
    // Every page a buyer, co-buyer or Realtor can reach, including the gated
    // routes, with a Want to Tour home present.
    psql(`update public.home_member_state set status = 'Want to Tour' where home_id = '${HOME}' and user_id = '${OWNER}'`);
    const beforeScans = tableScans();
    const paths = ['/homes', '/homes?view=tour', '/tour', '/favorites', '/archive', `/tour/${HOME}`, '/profile', `/homes/${HOME}`];
    for (const who of ['owner', 'coBuyer', 'realtor']) for (const path of paths) await (await open(who, path)).close();
    await settle();
    assert(tableScans() === beforeScans, `scans ${beforeScans} → ${tableScans()}`);
  });
}

await browser.close();
console.log(results.join('\n'));
const relevant = errors.filter((e) => !IGNORED_CONSOLE.test(e));
if (relevant.length) { console.log(`\nconsole/page errors:\n${relevant.join('\n')}`); process.exitCode = 1; }
console.log(`\n${phase}: ${results.filter((r) => r.startsWith('ok')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
