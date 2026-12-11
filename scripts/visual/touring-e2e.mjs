// The Touring Experience D1, end to end, against the development preview
// (/dev/touring and /dev/profile?touring=1: deterministic fixtures, an
// in-memory tour store with the same ledger / compare-and-swap rules as
// start_home_tour, persisted in localStorage so reloads and a second tab see it).
// Usage, with `next dev` running (dummy Supabase env is enough):
//   node scripts/visual/touring-e2e.mjs [baseUrl]
// Covers: Saved Homes views, counts and overlap; personal Want to Tour; strips
// and their links; Before Your Visit content and empty states; start, reload,
// cancel; duplicate taps; a failed write; a lost response recovered; a
// conflict from another tab; archived homes; the Home Profile section;
// the flag-off board; keyboard use and 44px targets.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const results = [];
const errors = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split('\n').slice(0, 4).join(' ')}`); process.exitCode = 1; }
};
const ID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
async function open(path, ctx = context) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(`${path}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(`${path}: ${message.text()}`); });
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  return page;
}
const writes = (page) => page.evaluate(() => Number(JSON.parse(window.localStorage.getItem('flh-dev-touring-store') || '{}').writes || 0));
const setFlag = (page, name, on = true) => page.evaluate(([n, v]) => (v ? document.documentElement.setAttribute(n, '') : document.documentElement.removeAttribute(n)), [name, on]);
const resetStore = (page) => page.evaluate(() => window.localStorage.removeItem('flh-dev-touring-store'));
const filter = (page, label) => page.locator('.tx-filter', { hasText: label });
const cardTitles = (page) => page.locator('.hh-home-card h3, .hh-home-card [class*="card-title"]').allInnerTexts();

/* ------------------------------- Saved Homes ------------------------------- */

let page = await open('/dev/touring?screen=board');
await resetStore(page);
await page.reload({ waitUntil: 'networkidle' });

await check('views: five filters with personal counts; All selected', async () => {
  const labels = await page.locator('.tx-filter').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')));
  assert.deepEqual(labels, ['All homes, 7 homes', 'Want to Tour, 3 homes', 'Toured, 2 homes', 'Favorites, 2 homes', 'Archived, 1 home']);
  assert.equal(await filter(page, 'All homes').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: /^Want to Tour \(/ }).count(), 0, 'the old Want to Tour chip is replaced by the view');
});

await check('Want to Tour is personal: a co-buyer’s interest never adds a home', async () => {
  await filter(page, 'Want to Tour').click();
  await page.waitForURL(/view=tour/);
  assert.match(page.url(), /\/dev\/touring\?screen=board&view=tour$/, 'the path is kept');
  const text = await page.locator('main, body').first().innerText();
  for (const address of ['418 Linden Avenue', '27 Orchard Lane', '15 Quarry Road']) assert.ok(text.includes(address), address);
  assert.ok(!text.includes('1102 Maple Ridge Road'), 'co-buyer interest only');
  assert.ok(!text.includes('9 Harbor View Court'), 'Toured ends Want to Tour');
});

await check('overlap: a toured Favorite is in Toured and Favorites; Archived holds only archived', async () => {
  await filter(page, 'Toured').click();
  let text = await page.locator('body').innerText();
  assert.ok(text.includes('350 Willow Bend') && text.includes('9 Harbor View Court'));
  await filter(page, 'Favorites').click();
  text = await page.locator('body').innerText();
  assert.ok(text.includes('350 Willow Bend') && text.includes('78 Cedar Street') && !text.includes('9 Harbor View Court'));
  await filter(page, 'Archived').click();
  await page.waitForURL(/view=archived/);
  text = await page.locator('body').innerText();
  assert.ok(text.includes('64 Birch Hollow') && !text.includes('350 Willow Bend'));
});

await check('views: ?view preselects on load; keyboard reaches and activates a view', async () => {
  const preselected = await open('/dev/touring?screen=board&view=favorites');
  assert.equal(await filter(preselected, 'Favorites').getAttribute('aria-pressed'), 'true');
  await filter(preselected, 'Favorites').focus();
  await preselected.keyboard.press('Shift+Tab');
  await preselected.keyboard.press('Shift+Tab');
  await preselected.keyboard.press('Enter');
  assert.equal(await filter(preselected, 'Want to Tour').getAttribute('aria-pressed'), 'true');
  const outline = await filter(preselected, 'Want to Tour').evaluate((n) => getComputedStyle(n).outlineStyle);
  assert.notEqual(outline, 'none', 'visible focus');
  await preselected.close();
});

await check('strips: Want to Tour links to Before Your Visit; no reflection links anywhere', async () => {
  await filter(page, 'All homes').click();
  const link = page.locator('.tx-strip-action', { hasText: 'Get ready for your visit' }).first();
  assert.match(await link.getAttribute('href'), /^\/tour\/[0-9a-f-]{36}$/);
  const states = await page.locator('.tx-strip:not(.is-compact)').evaluateAll((nodes) => nodes.map((n) => n.dataset.state).sort());
  assert.deepEqual(states, ['favorite', 'favorite', 'standard', 'toured', 'want', 'want', 'want']);
  assert.equal(await page.locator('a[href*="reflect"], a[href*="impression"]').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /Share your impressions|How did it feel/);
  // Existing entry points remain (D1 retires nothing).
  assert.ok(await page.getByRole('button', { name: /Edit my thoughts|Record your take/ }).count() > 0);
});
await page.close();

await check('flag off: the board is exactly as before (chips, no views, no strips)', async () => {
  const off = await open('/dev/touring?screen=board&flag=off');
  assert.equal(await off.locator('.tx-filters, .tx-strip').count(), 0);
  assert.equal(await off.getByRole('button', { name: /^Want to Tour/ }).filter({ hasText: '(' }).count(), 1, 'the Want to Tour chip');
  await off.close();
});

/* ----------------------------- Before Your Visit ----------------------------- */

page = await open(`/dev/touring?screen=visit&home=1`);

await check('Before Your Visit: heading, Must Haves, up to five Important, no checklists or numbers', async () => {
  assert.equal(await page.locator('h1').innerText(), 'Worth a closer look.');
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'no focus jump on load');
  const must = await page.locator('#tx-must ~ ul li, .tx-must-list li').allInnerTexts();
  assert.ok(must.length >= 1 && must.length <= 10);
  assert.ok(must[0].startsWith('Home Office'));
  assert.ok(!must.some((t) => /Fireplace/.test(t)), 'a known answer is not a prompt');
  const important = await page.locator('.tx-important-list li').count();
  assert.ok(important <= 5, `important ${important}`);
  assert.equal(await page.locator('input[type="checkbox"], progress, [role="progressbar"]').count(), 0);
  const content = await page.locator('.tx-content').innerText();
  assert.doesNotMatch(content, /\d+\s?%|\d+ of \d+/, 'no percentages or progress');
  assert.doesNotMatch(content, /already toured/i, 'the D2 boundary is not offered');
  await page.getByText('Put your phone away and enjoy the visit. You can tell us what you thought afterward.').waitFor();
});

await check('start: one tap, one write; the tour-started state; reload shows it', async () => {
  const button = page.getByRole('button', { name: 'I’m starting my tour' });
  await button.dblclick();
  await page.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  assert.equal(await writes(page), 1, 'a double tap writes once');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Enjoy your visit.', 'focus moves to the new heading');
  await page.getByText('Not touring after all?').waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  const store = await page.evaluate(() => window.__flhTourStore.rows);
  const row = Object.values(store)[0];
  assert.ok(row.tour_started_at && !row.reflected_at && row.revision === 1);
});

await check('the board shows the tour in progress', async () => {
  const board = await open('/dev/touring?screen=board&view=tour');
  const strip = board.locator('.tx-strip:not(.is-compact)[data-state="started"]');
  assert.equal(await strip.count(), 1);
  assert.match(await strip.innerText(), /Touring today/);
  await board.close();
});

await check('cancel: back to Before Your Visit; nothing else changes', async () => {
  await page.getByRole('button', { name: 'Cancel tour' }).click();
  await page.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
  assert.equal(await writes(page), 2);
});

await check('a failed write claims nothing and can be retried', async () => {
  await setFlag(page, 'data-tx-preview-fails');
  await page.getByRole('button', { name: 'I’m starting my tour' }).click();
  await page.locator('.tx-notice.is-error', { hasText: 'We couldn’t confirm that.' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Enjoy your visit.' }).count(), 0);
  assert.equal(await writes(page), 2);
  await setFlag(page, 'data-tx-preview-fails', false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  assert.equal(await writes(page), 3);
});

await check('a lost response, then Try again: the same operation, applied once', async () => {
  await setFlag(page, 'data-tx-preview-response-lost');
  await page.getByRole('button', { name: 'Cancel tour' }).click();
  await page.locator('.tx-notice.is-error').waitFor();
  assert.equal(await writes(page), 4, 'the write committed');
  assert.equal(await page.getByRole('heading', { name: 'Enjoy your visit.' }).count(), 1, 'not shown as cancelled before an answer');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
  assert.equal(await writes(page), 4, 'the retry is recognised, not applied twice');
});

await check('two tabs: a stale tab gets a conflict and shows the current state', async () => {
  const other = await open(`/dev/touring?screen=visit&home=1`);
  await other.getByRole('button', { name: 'I’m starting my tour' }).click();
  await other.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  const before = await writes(page);
  await page.getByRole('button', { name: 'I’m starting my tour' }).click();
  await page.getByText('This changed on another device or tab.', { exact: false }).waitFor();
  await page.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  assert.equal(await writes(page), before, 'no write from the stale tab');
  await other.close();
});
await page.close();

await check('empty states: no priorities, nothing unanswered, only listing facts unknown, missing listing facts', async () => {
  const none = await open('/dev/touring?screen=visit&home=empty');
  await none.getByText('Tell us what matters to you first.').waitFor();
  await none.close();
  const complete = await open('/dev/touring?screen=visit&home=complete');
  await complete.getByText('You already know a lot about this home.').waitFor();
  await complete.close();
  const listing = await open('/dev/touring?screen=visit&home=listing');
  await listing.getByText('Nothing here needs checking in person.').waitFor();
  assert.equal(await listing.getByText('You already know a lot about this home.').count(), 0);
  await listing.close();
  const gaps = await open('/dev/touring?screen=visit&home=8');
  await gaps.getByText(/Some listing details aren’t on file yet \(price\)/).waitFor();
  assert.match(await gaps.getByRole('link', { name: 'Open Home Facts' }).getAttribute('href'), /^\/homes\//);
  await gaps.close();
});

await check('archived home: no start button; Restore points to Archived', async () => {
  const archived = await open('/dev/touring?screen=visit&home=7');
  assert.equal(await archived.getByRole('button', { name: 'I’m starting my tour' }).count(), 0);
  assert.equal(await archived.getByRole('link', { name: 'Restore it' }).getAttribute('href'), '/homes?view=archived');
  await archived.close();
});

/* -------------------------------- Home Profile -------------------------------- */

await check('Home Profile: Before your visit lists own Want to Tour homes and replaces the placeholder', async () => {
  const profile = await open('/dev/profile?touring=1');
  const section = profile.locator('.tx-profile-visit');
  await section.getByRole('heading', { name: 'Before your visit' }).waitFor();
  assert.equal(await section.locator('li').count(), 3);
  assert.equal(await section.locator('a').first().getAttribute('href'), `/tour/${ID(1)}`);
  assert.equal(await profile.getByLabel('My touring guide: coming later').count(), 0);
  await profile.close();
  const none = await open('/dev/profile?touring=none');
  assert.equal(await none.locator('.tx-profile-visit').count(), 0, 'absent with no Want to Tour homes');
  assert.equal(await none.getByLabel('My touring guide: coming later').count(), 0);
  await none.close();
  const off = await open('/dev/profile');
  assert.equal(await off.getByLabel('My touring guide: coming later').count(), 1, 'flag off keeps the placeholder');
  await off.close();
});

/* ---------------------------------- targets ---------------------------------- */

await check('touch targets: every touring control is at least 44px tall at 375px', async () => {
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
  for (const path of ['/dev/touring?screen=board', '/dev/touring?screen=visit&home=2', '/dev/profile?touring=1']) {
    const p = await open(path, phone);
    const small = await p.locator('.tx button, .tx a, .tx-filters button, .tx-strip a, .tx-profile-visit a').evaluateAll((nodes) => nodes
      .filter((n) => n.offsetParent !== null && !n.closest('.tx-gaps, .tx-notice, .tx-empty'))
      .map((n) => ({ t: n.textContent.trim().slice(0, 30), h: n.getBoundingClientRect().height }))
      .filter((r) => r.h < 44));
    assert.deepEqual(small, [], `${path}: ${JSON.stringify(small)}`);
    // The board in the preview has no app shell; its existing chip row is
    // 16px wider than the window with or without touring. Touring adds none.
    const width = await p.evaluate(() => document.documentElement.scrollWidth);
    let limit = 375;
    if (path.includes('screen=board')) {
      const off = await open(`${path}&flag=off`, phone);
      limit = await off.evaluate(() => document.documentElement.scrollWidth);
      await off.close();
    }
    assert.ok(width <= limit, `${path}: page is ${width}px wide (limit ${limit})`);
    await p.close();
  }
  await phone.close();
});

await browser.close();
console.log(results.join('\n'));
const relevant = errors.filter((e) => !/favicon|sw\.js|supabase|127\.0\.0\.1:9/i.test(e));
if (relevant.length) { console.log(`\nconsole/page errors:\n${relevant.join('\n')}`); process.exitCode = 1; }
console.log(`\n${results.filter((r) => r.startsWith('ok')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
