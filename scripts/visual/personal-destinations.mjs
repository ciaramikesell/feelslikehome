// Package 6 browser QA (docs/personal-destinations-spec.md): the buyer's own
// destinations on Home Detail, My Homes and Compare, against the development
// preview with fixtures only. /api/commute is answered here, in the browser;
// no geocoding or routing provider is ever called.
//
//   1. npx next dev -p 3100                          (serves /dev/destinations)
//   2. node scripts/visual/personal-destinations.mjs <outDir> [baseUrl]
//
// Each journey runs at 320, 390 and 1440 px and fails the run on a wrong
// state, a console error, horizontal overflow, or an unexpected request.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const outDir = resolve(process.argv[2] || 'docs/personal-destinations-screenshots');
const baseUrl = process.argv[3] || 'http://localhost:3100';
const WIDTHS = [{ name: '320', width: 320, height: 720 }, { name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }];
const IGNORED_CONSOLE = /Download the React DevTools|favicon|bad HTTP response code \(500\) was received when fetching the script|Failed to load resource: the server responded with a status of 503/;

const SASS = '51613 Sass Rd, New Baltimore, MI 48047';
const MOVED = '51620 Sass Rd, New Baltimore, MI 48047';
const LAKE = '214 Lakeview Dr, Chesterfield, MI 48051';
const VAGUE = '9 Harbor Point';
const WORK = '500 Woodward Ave, Detroit, MI 48226';
const SCHOOL = '27 Anchor Bay Rd, New Baltimore, MI 48047';
const MOM = '1840 Gratiot Ave, Marine City, MI 48039';
const GYM = '33 Hall Rd, Macomb, MI 48044';
const norm = (a) => String(a).trim().replace(/\s+/g, ' ').toLowerCase();
const ok = (minutes) => ({ status: 'ok', minutes });
const FIXTURE = {
  [norm(SASS)]: { [norm(WORK)]: ok(38), [norm(SCHOOL)]: ok(12), [norm(MOM)]: ok(34), [norm(GYM)]: ok(20) },
  [norm(MOVED)]: { [norm(WORK)]: ok(39), [norm(SCHOOL)]: ok(11), [norm(MOM)]: ok(29), [norm(GYM)]: ok(19) },
  [norm(LAKE)]: { [norm(WORK)]: ok(47), [norm(SCHOOL)]: { status: 'no_route', minutes: null }, [norm(MOM)]: ok(25), [norm(GYM)]: ok(22) },
};

const expect = (condition, message) => { if (!condition) throw new Error(message); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const settle = (page, ms = 700) => page.waitForTimeout(ms);

function answer(body) {
  const results = {};
  for (const group of body.groups) {
    for (const home of group.homes) {
      for (const destination of group.destinations) {
        results[home.id] ||= {};
        results[home.id][destination.id] = FIXTURE[norm(home.address)]?.[norm(destination.address)] || { status: 'unavailable', minutes: null };
      }
    }
  }
  return { results, coordinates: { homes: {}, destinations: {} }, privatePoints: {} };
}

async function rows(page) {
  return page.locator('.flh-destination-row').evaluateAll((items) => items.map((row) => [
    row.querySelector('.flh-destination-name')?.textContent.trim(),
    row.querySelector('.flh-destination-time')?.innerText.replace(/\s+/g, ' ').trim(),
    row.querySelector('.flh-mc2-state')?.textContent.trim(),
  ]));
}

const JOURNEYS = [
  { name: 'detail', query: 'view=detail', act: async (page, shot, calls, control) => {
    await page.waitForFunction(() => document.querySelectorAll('.flh-destination-row .hh-mono').length >= 4);
    expect(calls.length === 1, `detail: one request on open, got ${calls.length}`);
    const [first] = calls;
    expect(first.scope && first.groups.length === 1 && first.groups[0].homes.length === 1, 'detail: one home, one group');
    expect(first.groups[0].destinations.length === 4, 'detail: the overlapping place is routed once (4, not 5)');
    expect(!/Maya|Climbing|maxDrive|limit/.test(JSON.stringify(first)), 'detail: no label or limit leaves the page');
    const shown = await rows(page);
    expect(JSON.stringify(shown) === JSON.stringify([
      ['Work', '38 min limit 40 min', 'Met'],
      ["Maya's school", '12 min limit 15 min', 'Met'],
      ["Mom's house", '34 min limit 30 min', 'Not met'],
      ['Climbing gym', '20 min', 'For reference'],
    ]), `detail rows: ${JSON.stringify(shown)}`);
    // Must beds (4×), Important property type, baths and three destinations
    // (2× each), one destination missed: 12 / 14.
    expect((await page.locator('[data-qa="pct"]').textContent()) === '86% Match', 'detail: three Important destinations, two met');
    expect(await page.getByText('Drive to Work').count() === 1, 'detail: Work is one criterion');
    expect(await page.getByText('Drive to Climbing gym').count() === 0, 'detail: an untimed place is not a criterion');
    await shot('detail');

    // A limit-only edit reuses the results: no request, new statuses.
    await page.locator('[data-qa="tighten"]').click();
    await settle(page);
    expect(calls.length === 1, 'tighten: no request for a limit-only edit');
    const tightened = await rows(page);
    expect(tightened[1][2] === 'Not met' && tightened[1][1] === '12 min limit 10 min', `tighten: ${JSON.stringify(tightened[1])}`);
    expect((await page.locator('[data-qa="pct"]').textContent()) === '71% Match', 'tighten: Match follows the new limits');
    await shot('detail-tightened');

    // An address change while an older answer is still in flight: the late
    // answer is never shown for the new address.
    control.delayNext = 1500;
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.flh-destination-row').length === 4);
    await settle(page, 500); // the first (delayed) request is now in flight
    const before = calls.length;
    await page.locator('[data-qa="move"]').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.flh-destination-time')].some((el) => el.textContent.includes('39 min')), null, { timeout: 8000 })
      .catch(async (error) => { console.error(JSON.stringify(calls.slice(-3)), await page.locator('[data-qa="address"]').textContent(), JSON.stringify(await rows(page))); throw error; });
    await settle(page, 1800);
    const moved = await rows(page);
    expect(moved[0][1].startsWith('39 min') && moved[2][2] === 'Met', `move: rows for the new address only ${JSON.stringify(moved)}`);
    expect((await page.locator('[data-qa="pct"]').textContent()) === '100% Match', 'move: Match from the new address only');
    expect(calls.length === before + 1 && calls.at(-1).groups[0].homes[0].address === MOVED, 'move: the new address is asked for, once');
    await shot('detail-moved');
  } },
  { name: 'homes', query: 'view=homes', act: async (page, shot, calls) => {
    await page.waitForSelector('.hh-card-commute-route');
    await page.mouse.wheel(0, 4000);
    await settle(page, 900);
    await page.mouse.wheel(0, -4000);
    await settle(page);
    const homesAsked = calls.flatMap((c) => c.groups.flatMap((g) => g.homes.map((h) => h.address)));
    expect(!homesAsked.includes(VAGUE), 'homes: an unestablished address is never requested');
    expect(new Set(homesAsked).size === homesAsked.length, 'homes: no home asked twice');
    const vague = page.locator('article', { hasText: VAGUE }).first();
    expect(await vague.getByText('Address not confirmed').count() > 0, 'homes: unestablished home reads Unknown, plainly');
    await page.locator('article', { hasText: '51613 Sass Rd' }).first().scrollIntoViewIfNeeded();
    await shot('homes');
  } },
  { name: 'compare', query: 'view=compare', act: async (page, shot, calls) => {
    await page.waitForFunction(() => document.body.textContent.includes('47 min'));
    expect(calls.length === 1, `compare: one request, got ${calls.length}`);
    const elements = calls[0].groups.reduce((sum, g) => sum + g.homes.length * g.destinations.length, 0);
    expect(elements === 8, `compare: 2 homes × 4 places, got ${elements}`);
    expect(await page.getByText('Leaves out private drive times').count() >= 1, 'compare: the co-buyer Match is labelled');
    expect(await page.getByText('Over by 7 min').count() >= 1, 'compare: over-limit drive shown');
    await page.locator('.hh-commute-section').scrollIntoViewIfNeeded();
    await shot('compare');
  } },
];

const browser = await chromium.launch({ executablePath: process.env.FLH_CHROMIUM || undefined });
const report = [];
await mkdir(outDir, { recursive: true });
try {
  for (const journey of JOURNEYS) {
    for (const size of WIDTHS) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const errors = [];
      page.on('console', (msg) => { if (msg.type() === 'error' && !IGNORED_CONSOLE.test(msg.text())) errors.push(msg.text()); });
      page.on('pageerror', (err) => errors.push(err.message));
      const calls = [];
      const control = { delayNext: 0 };
      await page.route('**/api/commute', async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        calls.push(body);
        const delay = control.delayNext;
        control.delayNext = 0;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer(body)) });
      });
      await page.route(/maps\.googleapis\.com|routes\.googleapis\.com/, (route) => { errors.push(`provider request: ${route.request().url()}`); return route.abort(); });
      await page.goto(`${baseUrl}/dev/destinations?${journey.query}`, { waitUntil: 'networkidle' });
      const shot = async (label) => {
        const over = await overflow(page);
        expect(over <= 0, `${journey.name}/${label} @${size.name}: horizontal overflow ${over}px`);
        const file = `${label}-${size.name}.png`;
        await page.screenshot({ path: join(outDir, file), fullPage: false });
        report.push(file);
      };
      await journey.act(page, shot, calls, control);
      expect(!errors.length, `${journey.name} @${size.name}: ${errors.join(' | ')}`);
      console.log(`ok ${journey.name} @${size.name} (${calls.length} request${calls.length === 1 ? '' : 's'})`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(join(outDir, 'report.json'), JSON.stringify({ screenshots: report }, null, 2));
console.log(`${report.length} screenshots in ${outDir}`);
