#!/usr/bin/env node
// Package 5c browser QA: the ordered confirmation queue and private dismissals
// on Home Facts, driven in a real browser at 320, 375 and 390 px and 1440 px.
// Development only, local fixtures (/dev/home-facts); no network request.
//
//   1. npx next dev -p 3100
//   2. node scripts/visual/property-evidence-5c.mjs <outDir> [baseUrl]
//
// Journeys (each fails the run on a wrong state, a console error, an inline
// fold-out in Home Facts or horizontal overflow):
//   order     the same home for two buyers: different first questions
//   sheets    Review more, More we found and the listing's words open in a Sheet
//   answer    a personal Yes is the member's own answer; Not sure sets it aside
//   dismiss   dismiss → reload → Dismissed (1) "Dismissed on this device" → undo
//   storage   storage refused or full: nothing dismissed, the item stays listed
//   accounts  another account's dismissal on this device is not shown
//   fact      an offered Home Fact confirmed through the guarded path (basis, action)
//   fact-moved  the same, refused after a concurrent move to another property
//   realtor   read-only: the queue without controls, nothing dismissable written
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const outDir = resolve(process.argv[2] || 'docs/property-evidence-screenshots/5c');
const baseUrl = process.argv[3] || 'http://localhost:3100';
const WIDTHS = [
  { name: '320', width: 320, height: 700 },
  { name: '375', width: 375, height: 812 },
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
];
const IGNORED_CONSOLE = /Download the React DevTools|favicon|bad HTTP response code \(500\) was received when fetching the script/;
const USER_ID = '00000000-0000-4000-8000-000000000001';
const HOME_ID = '00000000-0000-4000-8000-000000000010';
const KEY = `flh:evidence-dismissals:v1:${USER_ID}:${HOME_ID}`;

const expect = (condition, message) => { if (!condition) throw new Error(message); };
const queueOf = (page) => page.locator('[data-testid="property-evidence-review"]');
const nextKeys = (page) => queueOf(page).locator('.flh-cq-next > li').evaluateAll((els) => els.map((el) => el.dataset.item));
const state = async (page, name) => page.getByTestId('preview-evidence').getAttribute(`data-${name}`);
async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}
async function showQueue(page) {
  await queueOf(page).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.waitForTimeout(300);
}

const JOURNEYS = [
  { name: 'order', query: 'view=evidence&state=queue', act: async (page, shot) => {
    const a = await nextKeys(page);
    expect(a.length === 3, `three next cards: ${a}`);
    expect(a[0] === 'personal:features:First-Floor Primary', `buyer A first: ${a[0]}`);
    expect(await queueOf(page).locator('.flh-cq-next input[type="radio"]:checked').count() === 0, 'something preselected');
    await showQueue(page);
    await shot('1-queue-buyer-a');
    await page.goto(`${baseUrl}/dev/home-facts?view=evidence&state=queue-b`, { waitUntil: 'networkidle' });
    const b = await nextKeys(page);
    expect(JSON.stringify(a) !== JSON.stringify(b), 'the same order for different priorities');
    expect(b.includes('offer:hasHoa:false'), `buyer B is asked No HOA first: ${b}`);
    await showQueue(page);
    await shot('2-queue-buyer-b');
  } },
  { name: 'sheets', query: 'view=evidence&state=queue', act: async (page, shot) => {
    const queue = queueOf(page);
    for (const [button, file, expectText] of [
      [/^Review more \(\d+\)$/, '3-review-more', /Garage|bedroom|HOA|layout|Laundry/i],
      [/^More we found \(\d+\)$/, '4-more-we-found', /Property record|Listing you pasted/],
      [/^The listing describes it as… \(\d+\)$/, '5-listing-words', /Gorgeous, sun-filled kitchen\./],
    ]) {
      await queue.getByRole('button', { name: button }).click();
      const sheet = page.locator('.fdn-sheet[role="dialog"]');
      await sheet.waitFor();
      expect(expectText.test(await sheet.innerText()), `${file}: ${(await sheet.innerText()).slice(0, 120)}`);
      await shot(file);
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
    }
  } },
  { name: 'answer', query: 'view=evidence&state=queue', act: async (page, shot) => {
    const queue = queueOf(page);
    const first = queue.locator('.flh-cq-next > li').first();
    expect(await first.getAttribute('data-item') === 'personal:features:First-Floor Primary', 'first card');
    await first.locator('label.fdn-option').filter({ hasText: 'Yes' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="preview-evidence"]').dataset.checks.includes('First-Floor Primary'));
    expect(JSON.parse(await state(page, 'checks'))['features:First-Floor Primary'] === true, 'personal answer saved as Yes');
    expect(!(await nextKeys(page)).includes('personal:features:First-Floor Primary'), 'asked again after answering');
    // Not sure: set aside for this visit, still reachable in Review more.
    const garage = queue.locator('.flh-cq-next > li[data-item="personal:exterior:Garage"]');
    await garage.locator('label.fdn-option').filter({ hasText: 'Not sure' }).click();
    await page.waitForTimeout(100);
    expect(!(await nextKeys(page)).includes('personal:exterior:Garage'), 'Not sure stays a next card');
    expect(JSON.parse(await state(page, 'checks'))['exterior:Garage'] === undefined, 'Not sure wrote an answer');
    await queue.getByRole('button', { name: /^Review more/ }).click();
    expect(await page.locator('.fdn-sheet li[data-item="personal:exterior:Garage"]').count() === 1, 'set-aside item not in Review more');
    await page.keyboard.press('Escape');
    await showQueue(page);
    await shot('6-after-answers');
  } },
  { name: 'fact', query: 'view=evidence&state=queue', act: async (page, shot) => {
    // An offered Home Fact is confirmed through the guarded 5b path: the write
    // names its property and evidence, records the member's action, and the
    // success message comes only after it is saved.
    const queue = queueOf(page);
    await queue.getByRole('button', { name: /^More we found/ }).click();
    const sheet = page.locator('.fdn-sheet[role="dialog"]');
    const laundry = sheet.locator('li[data-item="fact:laundryLocation:first_floor"]');
    await laundry.waitFor();
    expect(/Laundry room on the main floor\./.test(await laundry.innerText()), 'the listing’s own sentence');
    await laundry.locator('label.fdn-option').filter({ hasText: 'Yes' }).click();
    await sheet.getByText('Saved. Match uses it now.').waitFor();
    expect(await state(page, 'laundry') === 'first_floor', 'not saved');
    const basis = JSON.parse(await state(page, 'basis'));
    expect(basis?.address === '51613 Sass Rd, New Baltimore, MI 48047' && basis?.claim?.type === 'fact' && basis.claim.field === 'laundryLocation', `basis: ${JSON.stringify(basis)}`);
    const writes = JSON.parse(await state(page, 'writes'));
    expect(writes.at(-1)?.actions?.laundryLocation === 'confirmed_from_listing', `writes: ${JSON.stringify(writes)}`);
    await shot('12-fact-confirmed');
  } },
  { name: 'fact-moved', query: 'view=evidence&state=queue-moved', act: async (page, shot) => {
    // A co-buyer moved the home to another property before this Yes landed: refused, nothing saved.
    const queue = queueOf(page);
    await queue.getByRole('button', { name: /^More we found/ }).click();
    const sheet = page.locator('.fdn-sheet[role="dialog"]');
    await sheet.locator('li[data-item="fact:laundryLocation:first_floor"]').locator('label.fdn-option').filter({ hasText: 'Yes' }).click();
    // The move takes the old property's evidence with it, so the sheet closes and the refusal shows in the panel.
    await queue.getByText(/changed to a different property/).first().waitFor();
    expect(await state(page, 'laundry') === '', 'saved despite the property change');
    expect(!(await page.getByText('Saved. Match uses it now.').count()), 'success shown for a refused save');
    if (await sheet.count()) await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await queue.getByText(/changed to a different property/).first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(800);
    await shot('13-fact-refused-property-changed');
    expect(!(await page.locator('li[data-item^="fact:"]').count()), 'the old property’s offer is still offered');
  } },
  { name: 'dismiss', query: 'view=evidence&state=queue', act: async (page, shot) => {
    const queue = queueOf(page);
    const first = await nextKeys(page);
    const matchBefore = await state(page, 'match');
    await queue.locator(`.flh-cq-next > li[data-item="${first[0]}"]`).getByRole('button', { name: /^Dismiss:/ }).click();
    await queue.getByText(/Dismissed on this device\./).waitFor();
    expect(!(await nextKeys(page)).includes(first[0]), 'dismissed item still asked');
    expect(await state(page, 'match') === matchBefore && await state(page, 'checks') === '{}', 'a dismissal changed Match or answers');
    const stored = await page.evaluate((key) => localStorage.getItem(key), KEY);
    expect(stored && JSON.parse(stored)[first[0]]?.at, `stored under the member + home key: ${stored}`);
    await showQueue(page);
    await shot('7-dismissed-notice');
    // Reload: still dismissed on this device.
    await page.reload({ waitUntil: 'networkidle' });
    await queue.getByRole('button', { name: 'Dismissed (1)' }).click();
    const sheet = page.locator('.fdn-sheet[role="dialog"]');
    await sheet.getByText('Dismissed on this device', { exact: true }).waitFor();
    await shot('8-dismissed-sheet');
    await sheet.getByRole('button', { name: /^Undo dismiss:/ }).click();
    await sheet.waitFor({ state: 'detached' });
    expect(!(await queue.getByRole('button', { name: /^Dismissed/ }).count()), 'Dismissed still shown after undo');
    expect((await nextKeys(page))[0] === first[0], 'undo did not restore the order');
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY) === null, 'undo left the key');
  } },
  { name: 'storage', query: 'view=evidence&state=queue', init: () => {
    // Storage refused for this module (blocked, or full on write). Only these keys,
    // so the rest of the page (which reads localStorage unguarded) still loads.
    const { getItem, setItem } = Storage.prototype;
    Storage.prototype.getItem = function get(key) { if (String(key).startsWith('flh:evidence-dismissals')) throw new Error('SecurityError'); return getItem.call(this, key); };
    Storage.prototype.setItem = function set(key, value) { if (String(key).startsWith('flh:evidence-dismissals')) { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; } return setItem.call(this, key, value); };
  }, act: async (page, shot) => {
    const queue = queueOf(page);
    const first = (await nextKeys(page))[0];
    await queue.locator(`.flh-cq-next > li[data-item="${first}"]`).getByRole('button', { name: /^Dismiss:/ }).click();
    await queue.getByText(/couldn’t remember that/).waitFor();
    expect(!(await queue.getByRole('button', { name: /^Dismissed/ }).count()), 'dismissed without storage');
    await queue.getByRole('button', { name: /^Review more/ }).click();
    expect(await page.locator(`.fdn-sheet li[data-item="${first}"]`).count() === 1, 'the item is no longer listed');
    await page.keyboard.press('Escape');
    await showQueue(page);
    await shot('9-storage-unavailable');
  } },
  { name: 'accounts', query: 'view=evidence&state=queue', init: (homeId) => {
    // Another account on this device dismissed the first card of this home.
    localStorage.setItem(`flh:evidence-dismissals:v1:00000000-0000-4000-8000-0000000000aa:${homeId}`, JSON.stringify({ 'personal:features:First-Floor Primary': { at: '2026-12-20T10:00:00.000Z', captureId: null, address: '51613 Sass Rd, New Baltimore, MI 48047' } }));
    // And this member's dismissal recorded for another property this id named.
    localStorage.setItem(`flh:evidence-dismissals:v1:00000000-0000-4000-8000-000000000001:${homeId}`, JSON.stringify({ 'personal:exterior:Garage': { at: '2026-12-20T10:00:00.000Z', captureId: null, address: '51700 Sass Rd, New Baltimore, MI 48047' } }));
  }, initArg: HOME_ID, act: async (page, shot) => {
    const keys = await nextKeys(page);
    expect(keys[0] === 'personal:features:First-Floor Primary' && keys.includes('personal:exterior:Garage'), `another account's or property's dismissal applied: ${keys}`);
    expect(!(await queueOf(page).getByRole('button', { name: /^Dismissed/ }).count()), 'Dismissed shown');
    await showQueue(page);
    await shot('10-other-account-not-shown');
  } },
  { name: 'realtor', query: 'view=evidence&state=realtor', act: async (page, shot) => {
    const queue = queueOf(page);
    expect(await queue.locator('input[type="radio"]').count() === 0, 'a realtor can answer');
    expect(await queue.locator('.flh-cq-item').count() > 0, 'nothing shown to the realtor');
    await showQueue(page);
    await shot('11-realtor-read-only');
  } },
];

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch(process.env.FLH_CHROMIUM ? { executablePath: process.env.FLH_CHROMIUM } : {});
const results = [];
let failed = false;
for (const size of WIDTHS) {
  for (const journey of JOURNEYS) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.addInitScript(() => { const style = document.createElement('style'); style.textContent = 'nextjs-portal { display: none !important; }'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style)); });
    // Every journey starts with nothing dismissed on this device.
    await page.addInitScript(() => { try { if (!sessionStorage.getItem('flh-qa-cleared')) { localStorage.clear(); sessionStorage.setItem('flh-qa-cleared', '1'); } } catch { /* storage off */ } });
    if (journey.init) await page.addInitScript(journey.init, journey.initArg);
    const shots = [];
    const shot = async (name) => {
      const file = `${name}-${size.name}.png`;
      await page.screenshot({ path: join(outDir, file), fullPage: false });
      shots.push(file);
    };
    let error = null;
    try {
      await page.goto(`${baseUrl}/dev/home-facts?${journey.query}`, { waitUntil: 'networkidle', timeout: 120000 });
      await queueOf(page).waitFor({ timeout: 30000 });
      await journey.act(page, shot);
      expect(!(await page.locator('.flh-hf2 details').count()), 'Home Facts has an inline fold-out');
      const over = await overflow(page);
      if (over > 0) throw new Error(`horizontal overflow ${over}px`);
      if (errors.length) throw new Error(`console: ${errors.join(' | ')}`);
    } catch (caught) { error = String(caught?.message || caught); failed = true; }
    results.push({ journey: journey.name, width: size.width, ok: !error, error, shots });
    console.log(`${error ? 'FAIL' : 'ok  '} ${journey.name} @ ${size.width}px${error ? ` — ${error}` : ''}`);
    await context.close();
  }
}
await browser.close();
await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify({ baseUrl: 'local dev (fixtures)', results }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
