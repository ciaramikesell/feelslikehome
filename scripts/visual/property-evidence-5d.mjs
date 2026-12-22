// Package 5d browser QA (docs/property-evidence-match-spec.md §4, §5, AC-H2):
// conditional RentCast enrichment in Add Home and on a saved home, against
// the dev preview with fixtures only. /api/import-listing is answered here,
// in the browser, with bodies built by the app's own composer
// (src/lib/rentcastParts.js) from documented RentCast shapes, so the client's
// per-endpoint path runs for real. Nothing reaches the app server's RentCast
// call, and no RentCast request is made.
//
//   1. npx next dev -p 3100                          (serves /dev/home-facts)
//   2. node scripts/visual/property-evidence-5d.mjs <outDir> [baseUrl]
//
// Journeys (each fails the run on a wrong state, a console error or overflow):
//   link       a shared link opens Add Home with NO request; the button names the
//              address; pressing it is the one lookup (both endpoints)
//   history    an Inactive listing: no current price, "no current listing on file",
//              Paste the listing opens the paste box
//   stale      an Active listing last seen 30 days ago: the same, history only
//   paste      pasted text with a current price and status, then Find: only the
//              property record is asked for
//   complete   a buyer with only the basics, and pasted text that already gives
//              them with a current price and status: Find makes no request
//   unclear    an address FLH cannot identify strictly: no request, plain message
//   budget     the route's budget stop: no lookup, the manual path
//   saved      opening a saved home's Home Facts makes no request, and there is no
//              "Check property records" control (not activated, F-1)
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { lookupResponse, rentCastRecord } from '../../src/lib/rentcastParts.js';

const outDir = resolve(process.argv[2] || 'docs/property-evidence-screenshots/5d');
const baseUrl = process.argv[3] || 'http://localhost:3100';
const WIDTHS = [{ name: '320', width: 320, height: 720 }, { name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }];
const IGNORED_CONSOLE = /Download the React DevTools|favicon|bad HTTP response code \(500\) was received when fetching the script|Failed to load resource: the server responded with a status of 503/;
const ADDRESS = '51613 Sass Rd, New Baltimore, MI 48047';
const DAY = 24 * 60 * 60 * 1000;

// Documented RentCast shapes (Property Data / Property Listings schemas); invented values.
const PROPERTY = {
  formattedAddress: ADDRESS, bedrooms: 5, bathrooms: 2, squareFootage: 2080, lotSize: 12632, yearBuilt: 1993, propertyType: 'Single Family',
  latitude: 42.68, longitude: -82.73, hoa: { fee: 0 },
  features: { heating: true, heatingType: 'Forced Air', cooling: true, exteriorType: 'Vinyl Siding', roofType: 'Asphalt Shingle', garage: true, garageType: 'Attached Garage', garageSpaces: 2, floorCount: 2 },
  propertyTaxes: { 2025: { year: 2025, total: 4210 } },
};
const listing = (overrides = {}) => ({
  formattedAddress: ADDRESS, latitude: 42.68, longitude: -82.73, price: 335000, bedrooms: 5, bathrooms: 2, squareFootage: 2080,
  status: 'Active', listedDate: new Date(Date.now() - 20 * DAY).toISOString(), removedDate: null, lastSeenDate: new Date(Date.now() - DAY).toISOString(),
  daysOnMarket: 20, mlsName: 'QA MLS', mlsNumber: '20261076983', ...overrides,
});
// The route's answer for exactly the parts asked, as lookupRentCast builds it.
function answer(parts, listingRaw) {
  const requestedAt = new Date().toISOString();
  const records = {
    property: parts.includes('property') ? { status: 'ok', record: rentCastRecord(PROPERTY, 'property'), requestedAt } : { status: 'skipped' },
    listing: parts.includes('listing') ? { status: 'ok', record: rentCastRecord(listingRaw, 'listing'), requestedAt } : { status: 'skipped' },
  };
  const { status, body } = lookupResponse(records, { address: ADDRESS, mode: 'sale', now: Date.now() });
  return { status, body: status === 200 ? { ...body, records, requestedAt } : body };
}
const RICH = `${ADDRESS}\n$335,000\nStatus: Active\n4 bd 2 ba 2,080 sqft\nQuiet street close to the marina.`;
const COMPLETE = `${ADDRESS}\n$335,000\nStatus: Active\n5 bd 2 ba 2,080 sqft\nYear built: 1993\nLot size: 0.29 acres\nProperty type: Single Family`;

const expect = (condition, message) => { if (!condition) throw new Error(message); };
async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}
const settle = (page, ms = 600) => page.waitForTimeout(ms);
async function pasteFirst(page, text) {
  await page.locator('summary', { hasText: 'No link? Paste the listing details' }).click();
  await page.locator('.hh-manual-fallback textarea').fill(text);
  await page.getByRole('button', { name: 'Fill in details' }).click();
}
async function findAddress(page, address) {
  if (await page.getByRole('button', { name: 'Change the listing link or address' }).count()) await page.getByRole('button', { name: 'Change the listing link or address' }).click();
  await page.locator('#add-home-find').fill(address);
  await page.locator('.hh-find-home-row button').click();
}

const JOURNEYS = [
  { name: 'link', query: 'view=add&state=found', act: async (page, shot, calls) => {
    const button = page.getByRole('button', { name: /^Look up 51613 Sass Rd/ });
    await button.waitFor();
    await settle(page, 1000);
    expect(calls.length === 0, `a shared link made ${calls.length} request(s) before the import action`);
    await page.getByText(/From the link:/).waitFor();
    await shot('1-link-names-the-address');
    await button.click();
    await page.getByText('We found your home').waitFor();
    expect(calls.length === 1, `${calls.length} requests for one import action`);
    expect(JSON.stringify(calls[0].parts) === '["property","listing"]', `asked ${JSON.stringify(calls[0].parts)}`);
    expect(await page.getByText('$335,000').count() > 0, 'the current price is shown');
    expect(!(await page.getByText('There’s no current listing on file').count()), 'a current listing is not history');
    await shot('2-link-looked-up');
  } },
  { name: 'history', query: 'view=add&state=found', listing: listing({ bedrooms: 6, squareFootage: 3100, status: 'Inactive', removedDate: new Date(Date.now() - 400 * DAY).toISOString(), lastSeenDate: new Date(Date.now() - 400 * DAY).toISOString() }), act: async (page, shot, calls) => {
    await page.getByRole('button', { name: /^Look up 51613 Sass Rd/ }).click();
    const note = page.locator('.flh-no-listing');
    await note.waitFor();
    expect(/There’s no current listing on file for this address\./.test(await note.innerText()), 'plain message');
    expect(!(await page.locator('.flh-found-price').innerText()).includes('335,000'), 'history shown as a current price');
    // Review fix: history fills nothing; the county record's 5 bd / 2,080 sq ft stay.
    expect(!(await page.getByText(/6 bd|3,100 sq ft/).count()), 'a historical listing filled a Home Fact');
    expect(await page.getByText(/5 bd/).count() > 0, 'the county record’s bedrooms are kept');
    await note.scrollIntoViewIfNeeded();
    await shot('3-history-no-current-listing');
    await note.getByRole('button', { name: 'Paste the listing' }).click();
    await page.waitForFunction(() => document.activeElement?.id === 'flh-listing-paste-text');
    await shot('4-history-paste-the-listing');
    expect(calls.length === 1, `${calls.length} requests`);
  } },
  { name: 'stale', query: 'view=add&state=found', listing: listing({ bedrooms: 6, squareFootage: 3100, lastSeenDate: new Date(Date.now() - 30 * DAY).toISOString() }), act: async (page, shot) => {
    await page.getByRole('button', { name: /^Look up 51613 Sass Rd/ }).click();
    await page.locator('.flh-no-listing').waitFor();
    expect(!(await page.locator('.flh-found-price').innerText()).includes('335,000'), 'a listing last seen 30 days ago gave a current price');
    expect((await page.locator('.flh-found-price').innerText()).includes('No current asking price'), 'a stale listing reads as no longer listed');
    expect(!(await page.getByText(/6 bd|3,100 sq ft/).count()), 'a stale listing filled a Home Fact');
    await page.locator('.flh-no-listing').scrollIntoViewIfNeeded();
    await shot('5-stale-listing-is-history');
  } },
  { name: 'paste', query: 'view=add&state=manual', act: async (page, shot, calls) => {
    await pasteFirst(page, RICH);
    await settle(page);
    await findAddress(page, ADDRESS);
    await page.waitForFunction(() => !document.querySelector('.hh-find-home-row button')?.textContent.includes('Finding'));
    await settle(page);
    expect(calls.length === 1, `${calls.length} requests`);
    expect(JSON.stringify(calls[0].parts) === '["property"]', `asked ${JSON.stringify(calls[0].parts)}: the pasted price and status are current, so no listing request`);
    await shot('6-paste-then-find-record-only');
  } },
  { name: 'complete', query: 'view=add&state=plain', act: async (page, shot, calls) => {
    await pasteFirst(page, COMPLETE);
    await settle(page);
    await findAddress(page, ADDRESS);
    await settle(page, 1000);
    expect(calls.length === 0, `${calls.length} requests: the paste already gives what a lookup would add`);
    expect(!(await page.getByText('Finding…').count()), 'stuck on Finding…');
    await shot('7-complete-paste-no-request');
  } },
  { name: 'unclear', query: 'view=add&state=manual', act: async (page, shot, calls) => {
    await findAddress(page, '12 Oak St');
    await page.getByText(/Add the full address \(street number and name, city and state or ZIP\)/).waitFor();
    await settle(page);
    expect(calls.length === 0, `${calls.length} requests for an unclear address`);
    await shot('8-unclear-address-no-request');
  } },
  { name: 'budget', query: 'view=add&state=found', budget: true, act: async (page, shot, calls) => {
    await page.getByRole('button', { name: /^Look up 51613 Sass Rd/ }).click();
    await page.getByText(/Property lookups are paused right now\. Add this home by its address now/).waitFor();
    expect(calls.length === 1, 'one refused call');
    expect(await page.locator('#found-home-address').count() === 1, 'the manual path (address) is offered');
    await shot('9-budget-stop-manual-path');
  } },
  { name: 'saved', query: 'view=evidence', act: async (page, shot, calls) => {
    await page.getByTestId('property-evidence-review').waitFor();
    await settle(page, 1000);
    expect(calls.length === 0, `opening a saved home made ${calls.length} request(s)`);
    expect(!(await page.getByText(/Check property records/).count()), '"Check property records" is not activated (F-1)');
    await shot('10-saved-home-no-request');
  } },
];

await mkdir(outDir, { recursive: true });
// FLH_CHROMIUM: a Chromium binary when the installed Playwright has none of its own.
const browser = await chromium.launch(process.env.FLH_CHROMIUM ? { executablePath: process.env.FLH_CHROMIUM } : {});
const results = [];
let failed = false;
for (const size of WIDTHS) {
  for (const journey of JOURNEYS) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    const calls = [];
    page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.route('**/api/import-listing', (route) => {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      if (journey.budget) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Property lookups are paused right now.', reason: 'budget' }) });
      const { status, body: payload } = answer(body.parts || ['property', 'listing'], journey.listing || listing());
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    await page.addInitScript(() => { const style = document.createElement('style'); style.textContent = 'nextjs-portal { display: none !important; }'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style)); });
    const shots = [];
    const shot = async (name) => {
      const file = `${name}-${size.name}.png`;
      await page.screenshot({ path: join(outDir, file), fullPage: false });
      shots.push(file);
    };
    let error = null;
    try {
      await page.goto(`${baseUrl}/dev/home-facts?${journey.query}`, { waitUntil: 'networkidle', timeout: 120000 });
      await journey.act(page, shot, calls);
      const over = await overflow(page);
      if (over > 0) throw new Error(`horizontal overflow ${over}px`);
      if (errors.length) throw new Error(`console: ${errors.join(' | ')}`);
    } catch (caught) { error = String(caught?.message || caught); failed = true; }
    results.push({ journey: journey.name, width: size.width, ok: !error, error, requests: calls.map((call) => call.parts || ['property', 'listing']), shots });
    console.log(`${error ? 'FAIL' : 'ok  '} ${journey.name} @ ${size.width}px${error ? ` — ${error}` : ''}`);
    await context.close();
  }
}
await browser.close();
await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify({ baseUrl: 'local dev (fixtures)', results }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
