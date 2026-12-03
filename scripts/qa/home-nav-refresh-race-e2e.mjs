#!/usr/bin/env node
// Issue #208 — a home tapped shortly after a save must open. DEVELOPMENT ONLY.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. The build under test, `next build && next start` (default :3311), with
//      NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa
//   3. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/home-nav-refresh-race-e2e.mjs standin.json <outDir> [baseUrl]
//
// For every timing window it saves Want to Tour (or Remove from Want to Tour,
// or Archive) on a My Homes card, waits, then taps a card. The tapped home must
// open in Home Details and stay open; the save must be in Postgres and survive
// a reload. Website card (390 and 1280) and the native iPhone card (390, inside
// the real Capacitor bridge script). Then the adversarial cases: a slow
// network, rapid repeated saves, a failed save, and a tap followed by Close
// (the save must never reopen Home Details afterwards). Last, pages restored
// by Back/Forward or reached through a prefetch must still show each save.
//
// Environment:
//   FLH_RACE_DELAYS   comma list of ms between save and tap (default 0,200,300,400,500,700)
//   FLH_RACE_TRIALS   trials per delay (default 4)
//   FLH_RACE_ONLY     comma list of scenario names to run (default: all)
//   FLH_RACE_ASSERT   0 = only report the failure rate, exit 0 (for the baseline)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { base, context, info, lit, sql } from './saved-experience-support.mjs';

const out = process.argv[3]; mkdirSync(out, { recursive: true });
const delays = (process.env.FLH_RACE_DELAYS || '0,200,300,400,500,700').split(',').map(Number);
const trials = Number(process.env.FLH_RACE_TRIALS || 4);
const only = process.env.FLH_RACE_ONLY ? new Set(process.env.FLH_RACE_ONLY.split(',')) : null;
const enforce = process.env.FLH_RACE_ASSERT !== '0';
const owner = info.users.owner.id;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});

// A second QA home: the tap can go to the saved home itself or to another one.
const OTHER = '4127 Maple Ridge Dr, Berkley, MI 48072';
let otherId = sql(`select id from public.homes where address=${lit(OTHER)} and search_id=${lit(info.search)}`);
if (!otherId) {
  otherId = sql(`insert into public.homes (user_id, search_id, address, price, beds, baths, sqft) values (${lit(owner)}, ${lit(info.search)}, ${lit(OTHER)}, '412000', '4', '2.5', '2140') returning id`).split('\n')[0];
  sql(`insert into public.home_member_state (home_id, user_id, status) values (${lit(otherId)}, ${lit(owner)}, 'Saved')`);
}
const savedId = info.legacyHomeId;
const statusOf = (id) => sql(`select status from public.home_member_state where home_id=${lit(id)} and user_id=${lit(owner)}`);
const resetStatuses = () => sql(`update public.home_member_state set status='Saved' where user_id=${lit(owner)} and home_id in (${lit(savedId)}, ${lit(otherId)})`);
const until = async (fn, label, ms = 8000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw Error(`timed out: ${label}`); await new Promise((r) => setTimeout(r, 50)); } };

async function open({ native, width, slow = 0 }) {
  const c = await context(browser, width, { native });
  if (slow) {
    // Slower responses everywhere the race lives: the Supabase writes and every
    // App Router request (the refresh, the navigation and its data).
    await c.route(`${info.url}/**`, async (route) => { await new Promise((r) => setTimeout(r, slow)); await route.continue(); });
    await c.route(`${base}/**`, async (route) => { if (route.request().headers().rsc) await new Promise((r) => setTimeout(r, slow * 3)); await route.continue(); });
  }
  const p = await c.newPage(); p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(`${base}/homes`);
  await p.locator(native ? '.hh-native-card-link' : '.hh-home-identity-link').first().waitFor({ state: 'visible' });
  await p.waitForLoadState('networkidle');
  return { c, p };
}

const cardLink = (p, native, address) => (native
  ? p.locator('.hh-native-card-link', { hasText: address.split(',')[0] })
  : p.locator('.hh-home-card', { has: p.locator('.hh-address', { hasText: address.split(',')[0] }) }).locator('.hh-home-identity-link'));
const card = (p, address) => p.locator('.hh-home-card', { has: p.locator('.hh-address', { hasText: address.split(',')[0] }) });
const SAVED_ADDRESS = '208 Linden Ave, Royal Oak, MI 48073';

// The save, through the card's own control (website button, or the native ⋯ sheet).
async function save(p, native, action) {
  const label = action === 'remove' ? 'Remove from Want to Tour' : action === 'archive' ? 'Archive' : 'Want to Tour';
  if (native) {
    await p.getByRole('button', { name: /^Actions for 208 Linden Ave/ }).click();
    await p.getByRole('dialog', { name: '208 Linden Ave' }).getByRole('button', { name: label, exact: true }).click();
  } else if (action === 'archive') {
    await card(p, SAVED_ADDRESS).getByRole('button', { name: 'Archive', exact: true }).click();
  } else if (action === 'remove') {
    await card(p, SAVED_ADDRESS).getByRole('button', { name: /Remove from Want to Tour/ }).first().click();
  } else {
    await card(p, SAVED_ADDRESS).getByRole('button', { name: 'Want to Tour', exact: true }).click();
  }
  if (action === 'archive') await p.getByRole('button', { name: 'Archive home', exact: true }).click();
}

// The website overlay's Close; the compact native Home Details' back button.
const closeDetails = (p, native) => p.getByRole('button', { name: native ? 'Back to My Homes' : 'Close', exact: true }).click();
const overlayFor = async (p, id) => {
  const path = new URL(p.url()).pathname;
  return path === `/homes/${id}` && await p.locator('.flh-overlay').isVisible().catch(() => false);
};

const results = [];
function record(scenario, delay, ok, note = '') {
  results.push({ scenario, delay, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scenario} delay=${delay}ms${note ? ` — ${note}` : ''}`);
}

// One trial: save, wait, tap; the tapped home must open and stay open; the
// save must be in Postgres and survive a reload.
async function trial({ scenario, native, width, delay, action = 'tour', tap = 'other', slow = 0, closeAfter = false }) {
  resetStatuses();
  if (action === 'remove') sql(`update public.home_member_state set status='Want to Tour' where user_id=${lit(owner)} and home_id=${lit(savedId)}`);
  const { c, p } = await open({ native, width, slow });
  const target = tap === 'same' && action !== 'archive' ? { id: savedId, address: SAVED_ADDRESS } : { id: otherId, address: OTHER };
  const expected = action === 'remove' ? 'Saved' : action === 'archive' ? 'Archived' : 'Want to Tour';
  let ok = true; let note = '';
  try {
    await save(p, native, action);
    if (delay) await p.waitForTimeout(delay);
    await cardLink(p, native, target.address).click();
    // Opened within 6s, and still open 2.5s later (no late refresh overrides it).
    try { await until(() => overlayFor(p, target.id), 'overlay', 6000); } catch { ok = false; note = `ended on ${new URL(p.url()).pathname}`; }
    if (ok) { await p.waitForTimeout(2500); if (!await overlayFor(p, target.id)) { ok = false; note = `closed itself; ended on ${new URL(p.url()).pathname}`; } }
    if (ok && closeAfter) {
      await closeDetails(p, native);
      await until(async () => new URL(p.url()).pathname === '/homes' && !await p.locator('.flh-overlay').isVisible().catch(() => false), 'closed');
      await p.waitForTimeout(3000);
      if (new URL(p.url()).pathname !== '/homes' || await p.locator('.flh-overlay').isVisible().catch(() => false)) { ok = false; note = `reopened after Close: ${new URL(p.url()).pathname}`; }
    }
    await until(() => statusOf(savedId) === expected, `persisted ${expected}`).catch(() => { ok = false; note += ` status=${statusOf(savedId)} (expected ${expected})`; });
    if (p.errors.length) { ok = false; note += ` page errors: ${p.errors.join(' | ')}`; }
  } catch (error) { ok = false; note = error.message.split('\n')[0]; }
  record(scenario, delay, ok, note);
  // After a reload the board shows the saved state (the cache is not stale).
  if (ok && !closeAfter) {
    await p.goto(`${base}/homes`);
    const visibleState = action === 'archive'
      ? (await cardLink(p, native, SAVED_ADDRESS).count()) === 0
      : native
        ? (await p.locator('.hh-native-card-link', { hasText: '208 Linden Ave' }).locator('..').locator('.hh-native-card-tag', { hasText: 'Want to Tour' }).count()) === (expected === 'Want to Tour' ? 1 : 0)
        : (await card(p, SAVED_ADDRESS).locator('.hh-card-primary-action.is-selected').count()) === (expected === 'Want to Tour' ? 1 : 0);
    if (!visibleState) { results.at(-1).ok = false; results.at(-1).note = 'reload showed a stale state'; console.log('  ^ reload showed a stale state'); }
  }
  await c.close();
}

const scenarios = [
  { name: 'website-390', native: false, width: 390 },
  { name: 'website-1280', native: false, width: 1280 },
  { name: 'native-390', native: true, width: 390 },
];
const want = (name) => !only || only.has(name);

try {
  for (const s of scenarios) {
    if (!want(s.name)) continue;
    for (const delay of delays) for (let i = 0; i < trials; i += 1) {
      await trial({ scenario: s.name, native: s.native, width: s.width, delay, tap: i % 2 ? 'same' : 'other' });
    }
  }
  if (want('remove-from-tour')) for (const native of [false, true]) for (const delay of [200, 400]) await trial({ scenario: `remove-from-tour-${native ? 'native' : 'website'}`, native, width: 390, delay, action: 'remove', tap: 'same' });
  if (want('archive')) for (const native of [false, true]) for (const delay of [200, 400]) await trial({ scenario: `archive-${native ? 'native' : 'website'}`, native, width: 390, delay, action: 'archive' });
  if (want('slow-network')) for (const native of [false, true]) for (const delay of [200, 500, 900]) await trial({ scenario: `slow-network-${native ? 'native' : 'website'}`, native, width: 390, delay, slow: 300 });
  if (want('close-after-open')) for (const native of [false, true]) for (const delay of [0, 300, 500]) await trial({ scenario: `close-after-open-${native ? 'native' : 'website'}`, native, width: 390, delay, closeAfter: true, slow: delay === 500 ? 300 : 0 });

  // Rapid repeated saves: Want to Tour / Remove three times, then a tap.
  if (want('rapid-repeat')) for (const native of [false, true]) for (const delay of [0, 300]) {
    resetStatuses();
    const { c, p } = await open({ native, width: 390 });
    let ok = true; let note = '';
    try {
      for (const action of ['tour', 'remove', 'tour']) { await save(p, native, action); await p.waitForTimeout(120); }
      if (delay) await p.waitForTimeout(delay);
      await cardLink(p, native, OTHER).click();
      await until(() => overlayFor(p, otherId), 'overlay', 6000).catch(() => { ok = false; note = `ended on ${new URL(p.url()).pathname}`; });
      if (ok) { await p.waitForTimeout(2500); if (!await overlayFor(p, otherId)) { ok = false; note = 'closed itself'; } }
      await until(() => statusOf(savedId) === 'Want to Tour', 'last save wins').catch(() => { ok = false; note += ` status=${statusOf(savedId)}`; });
    } catch (error) { ok = false; note = error.message.split('\n')[0]; }
    record(`rapid-repeat-${native ? 'native' : 'website'}`, delay, ok, note);
    await c.close();
  }

  // A failed save: the write errors, the tap still opens, the card rolls back
  // and the error is shown, and nothing is persisted.
  if (want('network-error')) for (const native of [false, true]) for (const delay of [0, 300]) {
    resetStatuses();
    const { c, p } = await open({ native, width: 390 });
    await c.route(`${info.url}/rest/v1/home_member_state**`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort('failed')));
    let ok = true; let note = '';
    try {
      await save(p, native, 'tour');
      if (delay) await p.waitForTimeout(delay);
      await cardLink(p, native, OTHER).click();
      await until(() => overlayFor(p, otherId), 'overlay', 6000).catch(() => { ok = false; note = `ended on ${new URL(p.url()).pathname}`; });
      if (ok) { await p.waitForTimeout(2500); if (!await overlayFor(p, otherId)) { ok = false; note = 'closed itself'; } }
      if (statusOf(savedId) !== 'Saved') { ok = false; note += ` persisted ${statusOf(savedId)} despite the failure`; }
      await closeDetails(p, native);
      await until(() => new URL(p.url()).pathname === '/homes', 'closed');
      if (!await p.getByText("Couldn't save that change. Try again.").isVisible().catch(() => false)) { ok = false; note += ' no save error shown'; }
    } catch (error) { ok = false; note = error.message.split('\n')[0]; }
    record(`network-error-${native ? 'native' : 'website'}`, delay, ok, note);
    await c.close();
  }

  // Cached pages: without a refresh after a save, a page restored by
  // Back/Forward (or reached through a prefetch) must still show the save.
  if (want('cached-pages')) {
    const settle = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(800); };
    const onTour = async (p) => (await card(p, SAVED_ADDRESS).locator('.hh-card-primary-action.is-selected').count()) === 1;
    const listed = async (p) => (await card(p, SAVED_ADDRESS).count()) === 1;
    const step = (name, ok) => record(`cached-pages: ${name}`, 0, ok);
    const fresh = async (path = '/homes') => {
      const c = await context(browser, 1280, {}); const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message));
      await p.goto(`${base}${path}`); await settle(p); return { c, p };
    };
    try {
      resetStatuses();
      let { c, p } = await fresh();
      await save(p, false, 'tour'); await settle(p);
      await p.locator('a[href="/tour"]').first().click(); await p.waitForURL('**/tour'); await settle(p);
      step('Want to Tour, then the Tour tab lists it', await listed(p));
      await p.goBack(); await p.waitForURL('**/homes'); await settle(p);
      step('Back to My Homes still shows Want to Tour', await onTour(p));
      await p.goForward(); await p.waitForURL('**/tour'); await settle(p);
      step('Forward to Tour still lists it', await listed(p));
      await p.locator('a[href="/homes"]').first().click(); await p.waitForURL('**/homes'); await settle(p);
      step('Homes tab (prefetched) still shows Want to Tour', await onTour(p));
      step('no page errors', !p.errors.length);
      await c.close();

      resetStatuses();
      ({ c, p } = await fresh());
      await cardLink(p, false, SAVED_ADDRESS).click(); await until(() => overlayFor(p, savedId), 'overlay'); await settle(p);
      await p.getByRole('button', { name: 'Close', exact: true }).click(); await p.waitForURL('**/homes'); await settle(p);
      await save(p, false, 'tour'); await settle(p);
      await p.goForward(); await until(() => overlayFor(p, savedId), 'overlay again'); await settle(p);
      await p.goBack(); await p.waitForURL('**/homes'); await settle(p);
      step('Forward to a cached Home Details does not undo Want to Tour', await onTour(p));
      await c.close();

      resetStatuses(); sql(`update public.home_member_state set status='Want to Tour' where user_id=${lit(owner)} and home_id=${lit(savedId)}`);
      ({ c, p } = await fresh('/tour'));
      await card(p, SAVED_ADDRESS).getByRole('button', { name: /Remove from Want to Tour/ }).first().click(); await settle(p);
      step('Remove on Tour drops it from the list', !(await listed(p)));
      await p.locator('a[href="/homes"]').first().click(); await p.waitForURL('**/homes'); await settle(p);
      step('My Homes shows it off the tour list', !(await onTour(p)));
      await p.goBack(); await p.waitForURL('**/tour'); await settle(p);
      step('Back to Tour does not list it again', !(await listed(p)));
      await c.close();

      resetStatuses();
      ({ c, p } = await fresh());
      await save(p, false, 'archive'); await settle(p);
      step('Archive removes it from My Homes', !(await listed(p)));
      await p.goto(`${base}/archive`); await settle(p);
      await card(p, SAVED_ADDRESS).getByRole('button', { name: /Restore/ }).click(); await settle(p);
      await p.goBack(); await p.waitForURL('**/homes'); await settle(p);
      step('Restore, then Back to My Homes shows it', await listed(p));
      await p.goForward(); await p.waitForURL('**/archive'); await settle(p);
      step('Forward to Archive does not list it', !(await listed(p)));
      await p.reload(); await settle(p);
      step('after a reload, Archive does not list it', !(await listed(p)) && statusOf(savedId) === 'Saved');
      await c.close();
    } catch (error) { record('cached-pages', 0, false, error.message.split('\n')[0]); }
  }

  // Archive / restore across Homes, Tour, Compare and Map, with the pages
  // reached by in-app links and browser Back/Forward (so cached and prefetched
  // payloads are used): membership, counts, personal Match, co-buyer and
  // Realtor views.
  // A third home, so Compare still has two to compare once one is archived
  // (with fewer than two it shows its "Add another home" state instead).
  const THIRD = '17 Catalpa Dr, Clawson, MI 48017';
  const thirdId = want('compare-map') ? sql(`insert into public.homes (user_id, search_id, address, price, beds, baths, sqft) values (${lit(owner)}, ${lit(info.search)}, ${lit(THIRD)}, '365000', '3', '2', '1710') returning id`).split('\n')[0] : null;
  if (thirdId) sql(`insert into public.home_member_state (home_id, user_id, status) values (${lit(thirdId)}, ${lit(owner)}, 'Saved')`);
  if (want('compare-map')) for (const native of [false, true]) {
    const tag = native ? 'native-390' : 'website-1280';
    const settle = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(800); };
    const nav = async (p, path) => { await p.locator(`a[href="${path}"]:visible`).first().click(); await p.waitForURL(`**${path}`); await settle(p); };
    const step = (name, ok, note = '') => record(`compare-map ${tag}: ${name}`, 0, ok, note);
    const short = SAVED_ADDRESS.split(',')[0];
    const activeCount = () => Number(sql(`select count(*) from public.home_member_state s join public.homes h on h.id=s.home_id where s.user_id=${lit(owner)} and h.search_id=${lit(info.search)} and s.status not in ('Archived','Passed')`));
    const compareIds = (p) => p.locator('.hh-compare-picker-chip .hh-compare-picker-name').allTextContents();
    const mapIds = async (p) => [...await p.locator('.hh-map-home-list button span').allTextContents(), ...(await p.locator('.hh-map-unresolved a').allTextContents()).map((text) => text.replace(/\s*Check home$/, ''))];
    const onCompare = async (p) => (await compareIds(p)).includes(short);
    const onMap = async (p) => (await mapIds(p)).some((text) => text.startsWith(short));
    const cardMatch = async (p) => (/(\d+)% Match/.exec((native
      ? await cardLink(p, true, SAVED_ADDRESS).first().getAttribute('aria-label').catch(() => '')
      : await card(p, SAVED_ADDRESS).locator('.hh-match-panel').first().textContent().catch(() => '')) || '') || [])[1] || null;
    const chipMatch = async (p) => (/(\d+)% Match/.exec(await p.locator('.hh-compare-picker-chip', { hasText: short }).locator('.hh-compare-picker-match').textContent().catch(() => '') || '') || [])[1] || null;
    let c;
    try {
      resetStatuses();
      c = await context(browser, native ? 390 : 1280, { native });
      const p = await c.newPage(); p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message));
      await p.goto(`${base}/homes`); await settle(p);
      const homesMatch = await cardMatch(p);
      // Visit Compare and Map first, so both are in the client cache with the home active.
      await nav(p, '/compare');
      step('Compare lists it before archiving', await onCompare(p));
      const compareMatch = await chipMatch(p);
      step('Compare shows the same personal Match as the card', compareMatch === homesMatch, `card ${homesMatch} / compare ${compareMatch}`);
      await nav(p, '/map');
      step('Map lists it before archiving', await onMap(p));
      await nav(p, '/homes');
      await save(p, native, 'archive'); await settle(p);
      step('Archive: gone from My Homes, persisted', (await cardLink(p, native, SAVED_ADDRESS).count()) === 0 && statusOf(savedId) === 'Archived');
      await nav(p, '/compare');
      step('Archive: Compare leaves it out; count = active homes', !(await onCompare(p)) && (await compareIds(p)).length === activeCount(), `${(await compareIds(p)).length} chips, ${activeCount()} active`);
      await nav(p, '/map');
      step('Archive: Map leaves it out; count = active homes', !(await onMap(p)) && (await mapIds(p)).length === activeCount(), `${(await mapIds(p)).length} listed, ${activeCount()} active`);
      await nav(p, '/tour');
      step('Archive: Tour does not list it', (await card(p, SAVED_ADDRESS).count()) === 0);

      // The co-buyer keeps their own view: the owner's archive is personal.
      const cb = await context(browser, 1280, { who: 'coBuyer' });
      const q = await cb.newPage(); await q.goto(`${base}/compare`); await settle(q);
      step('co-buyer Compare still lists it (owner archive is personal)', await onCompare(q));
      await q.goto(`${base}/map`); await settle(q);
      step('co-buyer Map still lists it', await onMap(q));
      await cb.close();

      // Restore from Archive (reached by an in-app link), then Back/Forward
      // through pages that were read while it was archived.
      await p.goto(`${base}/homes`); await settle(p);
      await nav(p, '/compare'); await nav(p, '/map');
      step('Archive: freshly read Compare/Map still leave it out', !(await onMap(p)));
      await nav(p, '/archive');
      await card(p, SAVED_ADDRESS).getByRole('button', { name: /Restore/ }).click(); await settle(p);
      step('Restore: persisted', statusOf(savedId) === 'Saved');
      await p.goBack(); await p.waitForURL('**/map'); await settle(p);
      step('Restore, Back to Map (read while archived) lists it', await onMap(p));
      step('Restore, Back to Map: count = active homes', (await mapIds(p)).length === activeCount(), `${(await mapIds(p)).length} listed, ${activeCount()} active`);
      await p.goBack(); await p.waitForURL('**/compare'); await settle(p);
      step('Restore, Back to Compare (read while archived) lists it', await onCompare(p));
      step('Restore, Back to Compare: count = active homes', (await compareIds(p)).length === activeCount());
      step('Restore, Back to Compare: same personal Match as before', (await chipMatch(p)) === compareMatch, `${await chipMatch(p)} vs ${compareMatch}`);
      await p.goForward(); await p.waitForURL('**/map'); await settle(p);
      step('Restore, Forward to Map lists it', await onMap(p));
      await nav(p, '/homes');
      step('Restore: My Homes lists it with the same Match', (await cardMatch(p)) === homesMatch);
      await nav(p, '/tour'); await nav(p, '/compare');
      step('Restore: Compare via links lists it', await onCompare(p));
      await p.reload(); await settle(p);
      step('Restore: Compare after a reload lists it', await onCompare(p));

      // A newer change elsewhere wins over this tab's restore: archived again
      // directly in the database (another device), then a fresh read.
      sql(`update public.home_member_state set status='Archived' where user_id=${lit(owner)} and home_id=${lit(savedId)}`);
      await nav(p, '/map');
      step('a newer archive made elsewhere wins on the next fresh read (Map)', !(await onMap(p)));
      step('no page errors', !p.errors.length, p.errors.join(' | '));
    } catch (error) { step('run', false, error.message.split('\n')[0]); }
    await c?.close();
    resetStatuses();
  }

  // The Realtor's read-only Compare is unchanged.
  if (want('compare-map')) {
    const c = await context(browser, 1280, { who: 'realtor' });
    const p = await c.newPage(); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${base}/people/${info.search}/compare`); await p.waitForLoadState('networkidle');
    const heading = await p.getByRole('heading', { name: 'Compare contenders' }).isVisible().catch(() => false);
    const chips = await p.locator('.hh-compare-picker-chip').count();
    record('compare-map realtor: read-only Compare loads with the buyer\'s homes', heading && chips > 0 && !errors.length, `${chips} chips ${errors.join(' | ')}`);
    await c.close();
  }
  if (thirdId) sql(`delete from public.homes where id=${lit(thirdId)}`);
} finally {
  resetStatuses();
  await browser.close();
}

const summary = {};
for (const r of results) {
  const key = `${r.scenario} @ ${r.delay}ms`;
  summary[key] ||= { opened: 0, trials: 0 };
  summary[key].trials += 1; if (r.ok) summary[key].opened += 1;
}
const failed = results.filter((r) => !r.ok).length;
writeFileSync(join(out, 'home-nav-refresh-race.json'), JSON.stringify({ base, results, summary }, null, 2));
console.log(`\n${results.length - failed}/${results.length} trials opened and stayed correct (${failed} failed)`);
for (const [key, v] of Object.entries(summary)) console.log(`  ${key}: ${v.opened}/${v.trials}`);
if (enforce && failed) process.exit(1);
