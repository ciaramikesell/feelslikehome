#!/usr/bin/env node
// Signed-in browser QA for personal-places privacy. DEVELOPMENT ONLY: local
// Postgres, the local Supabase stand-in, no provider keys, no hosted service.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//      (FLH_QA_WITHOUT=personal-places-privacy: the new code on the old database)
//   2. NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa \
//        NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=qa NEXT_PUBLIC_GOOGLE_MAP_ID=qa npx next build && … npx next start -p 3200
//   3. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/personal-places-privacy-e2e.mjs standin.json <outDir> [baseUrl]
//
// Owner, co-buyer and Realtor each open Map, My Search, a home, Compare and
// (Realtor) the client's priorities. Every place carries marked values, and
// every byte the app sends the browser (HTML, server-component data, JSON) is
// searched for someone else's, as well as what the page shows and every marker
// the map draws. Google Maps is a small local stand-in that records markers.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { addressFingerprint } from '../../src/lib/commute.js';

const [infoPath, outArg, base = 'http://localhost:3200'] = process.argv.slice(2);
if (!infoPath || !outArg) throw new Error('Usage: personal-places-privacy-e2e.mjs <standin.json> <outDir> [baseUrl]');
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const outDir = resolve(outArg);
mkdirSync(outDir, { recursive: true });
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const lit = (value) => `'${String(value).replace(/'/g, "''")}'`;
function psql(sql) {
  const result = spawnSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-p', process.env.FLH_TEST_PGPORT || '5432', '-U', 'postgres', '-d', info.database, '-c', sql], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

/* ---------------------------------- data ---------------------------------- */

const PEOPLE = { owner: { mark: 'OWNER', lat: 42.4911111, lng: -83.1411111 }, coBuyer: { mark: 'COBUYER', lat: 42.5022222, lng: -83.1522222 } };
const HOMES = [info.legacyHomeId, '7b1f6a52-2f0e-4c4b-9a65-0d6d4f7c1e01'];
psql(`insert into public.homes (id, user_id, search_id, address, price, beds, baths) values ('${HOMES[1]}', '${info.users.owner.id}', '${info.search}', '14 Second Ave, Royal Oak, MI 48067', '310000', '3', '2') on conflict (id) do nothing;`);
for (const [index, id] of HOMES.entries()) {
  const address = psql(`select address from public.homes where id = '${id}'`);
  psql(`update public.homes set latitude = ${42.48 + index / 100}, longitude = -83.14, coordinate_status = 'resolved', coordinate_address_fingerprint = ${lit(await addressFingerprint(address))} where id = '${id}'`);
}
for (const [who, { mark, lat, lng }] of Object.entries(PEOPLE)) {
  const user = info.users[who].id;
  const address = `ZZ-${mark}-ADDRESS 1 Main St`;
  psql(`delete from public.commute_destinations where user_id = '${user}'; insert into public.commute_destinations (search_id, user_id, label, address, max_drive_minutes, latitude, longitude, coordinate_status, coordinate_address_fingerprint)
    values ('${info.search}', '${user}', 'ZZ-${mark}-LABEL', ${lit(address)}, 23, ${lat}, ${lng}, 'resolved', ${lit(await addressFingerprint(address))})`);
  psql(`update public.search_member_priorities set priorities = jsonb_set(priorities, '{location}', coalesce(priorities -> 'location', '{}'::jsonb) || jsonb_build_object('commuteDestinations', jsonb_build_array(jsonb_build_object('name', 'ZZ-${mark}-OLD-LABEL', 'address', 'ZZ-${mark}-OLD-ADDRESS', 'maxDriveMinutes', 37)))) where user_id = '${user}'`);
  psql(`insert into public.home_member_state (home_id, user_id, status) select h, '${user}', 'Saved' from unnest(array['${HOMES.join("','")}']::uuid[]) h on conflict (home_id, user_id) do nothing`);
}

/* --------------------------------- browser --------------------------------- */

const MAPS_STUB = `(() => {
  window.__markers = [];
  class Marker { constructor(o) { Object.assign(this, o); window.__markers.push({ title: o.title, position: o.position }); } addListener() {} }
  class GMap { setCenter() {} setZoom() {} fitBounds() {} getBounds() { return null; } panTo() {} addListener() {} }
  class Bounds { extend() {} contains() { return true; } }
  const maps = { importLibrary: async (name) => (name === 'maps' ? { Map: GMap } : { AdvancedMarkerElement: Marker }), Map: GMap, LatLngBounds: Bounds, marker: { AdvancedMarkerElement: Marker }, event: { addListener() {}, trigger() {} } };
  window.google = Object.assign(window.google || {}, { maps });
  const callback = new URL(document.currentScript.src).searchParams.get('callback');
  if (callback) setTimeout(() => callback.split('.').reduce((o, k) => o && o[k], window)?.(), 0);
})();`;
const others = (who) => Object.entries(PEOPLE).filter(([key]) => key !== who).map(([, person]) => person);
const foreign = (who) => new RegExp(others(who).flatMap(({ mark, lat, lng }) => [`ZZ-${mark}-`, String(lat).replace('.', '\\.'), String(lng).replace('.', '\\.')]).join('|'));

const IGNORED_CONSOLE = /React DevTools|favicon|Failed to load resource/i;
async function signedIn(browser, who, width) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 } });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users[who].session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => { try { localStorage.setItem('flh-mobile-tour-dismissed', '1'); } catch { /* ignore */ } });
  // Nothing leaves this machine; the map script is the stand-in above.
  await context.route((url) => url.hostname !== 'localhost', (route) => (/maps\.googleapis\.com$/.test(new URL(route.request().url()).hostname)
    ? route.fulfill({ contentType: 'text/javascript', body: MAPS_STUB }) : route.abort()));
  const page = await context.newPage();
  page.received = []; page.errors = []; page.pending = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) page.errors.push(message.text().slice(0, 300)); });
  page.on('response', (response) => {
    if (!response.url().startsWith('http://localhost') || /\/_next\/static\/|\.(png|webp|jpg|svg|ico|woff2)/.test(response.url())) return;
    page.pending.push(response.text().then((body) => page.received.push({ url: response.url(), status: response.status(), body }), () => {}));
  });
  return page;
}

const log = [];
let bytes = 0;
async function visit(page, who, width, name, path, check) {
  const label = `${who} ${name} ${width}`;
  try {
    page.received.length = 0; page.errors.length = 0;
    const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    assert(response.status() === 200, `HTTP ${response.status()}`);
    assert(new URL(page.url()).pathname === path, `landed on ${page.url()}`);
    await check(page);
    await page.waitForTimeout(400);
    await Promise.all(page.pending.splice(0));
    const pattern = foreign(who);
    assert(page.received.length > 0, 'nothing captured');
    for (const { url, body } of page.received) { bytes += body.length; const hit = body.match(pattern); assert(!hit, `${hit?.[0]} sent to the browser by ${url}`); }
    const shown = await page.evaluate(() => document.documentElement.outerHTML);
    assert(!pattern.test(shown), 'someone else\'s place in the page');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 0, `horizontal overflow ${overflow}px`);
    assert(!page.errors.length, `console: ${page.errors.join(' | ')}`);
    log.push({ step: label, ok: true }); console.log('ok  ', label);
  } catch (error) { log.push({ step: label, ok: false, error: error.message }); console.error('FAIL', label, '-', error.message); }
  await page.screenshot({ path: join(outDir, `${who}-${name.replace(/\W+/g, '-')}-${width}.png`), fullPage: true }).catch(() => {});
}
const body = (page) => page.locator('body').innerText();
const sees = async (page, pattern, message) => { const shown = await body(page); assert(pattern.test(shown), `${message}: ${shown.slice(0, 300).replace(/\n/g, ' / ')}`); };

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
try {
  for (const width of [1440, 390]) {
    await Promise.all(Object.entries(PEOPLE).map(async ([who, { mark }]) => {
      const page = await signedIn(browser, who, width);
      await visit(page, who, width, 'map', '/map', async () => {
        await page.waitForFunction(() => window.__markers?.length >= 3, null, { timeout: 10000 });
        const markers = await page.evaluate(() => window.__markers);
        const places = [...new Set(markers.map((marker) => marker.title).filter((title) => /^ZZ-/.test(title)))];
        assert(JSON.stringify(places) === JSON.stringify([`ZZ-${mark}-LABEL`]), `place markers: ${places}`);
        assert(new Set(markers.map((marker) => marker.title)).size === 3, 'both homes and the one place are drawn');
        await sees(page, new RegExp(`ZZ-${mark}-LABEL`), 'own place listed');
      });
      await visit(page, who, width, 'my search', '/search', () => sees(page, /priorities/i, 'My Search'));
      await visit(page, who, width, 'my places', '/search/places', async () => {
        const html = await page.content();
        assert(html.includes(`ZZ-${mark}-LABEL`), 'own place is there to edit');
      });
      await visit(page, who, width, 'my homes', '/homes', () => sees(page, /208 Linden/, 'homes listed'));
      await visit(page, who, width, 'home detail', `/homes/${HOMES[0]}`, async () => {
        await page.locator('.flh-overlay[role="dialog"]:not(.is-loading)').waitFor({ timeout: 15000 });
        const html = await page.locator('.flh-overlay[role="dialog"]').innerHTML();
        assert(html.includes(`ZZ-${mark}-LABEL`), 'own drive-time row is there');
      });
      await visit(page, who, width, 'compare', '/compare', () => sees(page, /Compare/i, 'Compare'));
      // Asking for the other buyer's place by id, signed in as this one.
      const [other] = Object.keys(PEOPLE).filter((key) => key !== who);
      const placeId = psql(`select id from public.commute_destinations where user_id = '${info.users[other].id}'`);
      const answer = await page.evaluate(async ([home, destination]) => {
        const response = await fetch('/api/commute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ groups: [{ homes: [home], destinations: [destination] }] }) });
        return { status: response.status, body: await response.text() };
      }, [HOMES[0], placeId]);
      const ok = answer.status === 200 && !answer.body.includes(placeId) && !foreign(who).test(answer.body);
      log.push({ step: `${who} drive times by another person's place id ${width}`, ok, ...(ok ? {} : { error: JSON.stringify(answer) }) });
      console[ok ? 'log' : 'error'](ok ? 'ok  ' : 'FAIL', `${who} drive times by another person's place id ${width}`, ok ? '' : JSON.stringify(answer));
      await page.context().close();
    }));
    const page = await signedIn(browser, 'realtor', width);
    await visit(page, 'realtor', width, 'clients', '/people', () => sees(page, /Ciara/, 'client listed'));
    await visit(page, 'realtor', width, 'client priorities', `/people/${info.search}`, async () => {
      await sees(page, /Ciara/, 'the owner'); await sees(page, /Andrew/, 'the co-buyer');
      await sees(page, /Fireplace/, 'saved priorities still shown'); await sees(page, /Garage/, 'the owner\'s own priority');
    });
    await visit(page, 'realtor', width, 'client home', `/people/${info.search}/homes/${HOMES[0]}`, () => sees(page, /208 Linden/, 'the home'));
    await visit(page, 'realtor', width, 'client compare', `/people/${info.search}/compare`, () => sees(page, /Compare/i, 'Compare'));
    await visit(page, 'realtor', width, 'map', '/map', () => sees(page, /map|home/i, 'their own map'));
    await page.context().close();
  }
} finally { await browser.close(); }
writeFileSync(join(outDir, 'results.json'), JSON.stringify(log, null, 2));
const failed = log.filter((entry) => !entry.ok);
console.log(`${log.length - failed.length} passed, ${failed.length} failed; ${bytes} characters of responses searched`);
process.exit(failed.length ? 1 : 0);
