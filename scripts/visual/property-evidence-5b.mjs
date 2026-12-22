#!/usr/bin/env node
// Package 5b browser QA: conflicts, the frozen allowlist and confirm-only
// evidence, driven in a real browser at 390 px (iPhone) and 1440 px.
// Development only; never runs against production and sends no RentCast
// request: /api/import-listing is answered with a fixture.
//
//   1. npm run dev                                   (serves /dev/home-facts)
//   2. node scripts/visual/property-evidence-5b.mjs <outDir> [baseUrl]
//
// Journeys (each fails the run on a wrong state, a console error or overflow):
//   add      Add Home: lookup → paste disagreeing text → conflict shown with
//            nothing preselected → Keep this one → Save (chose_in_conflict)
//   saved    Home Facts: choose in a conflict, confirm No HOA and layout, then
//            answer the property record's garage suggestion on Match Criteria
//   race     a choice refused because a co-buyer saved first (nothing overwritten)
//   moved    a choice refused because a co-buyer moved the home to another property
//   realtor  read-only: every disagreement shown, no controls
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const outDir = resolve(process.argv[2] || 'docs/property-evidence-screenshots');
const baseUrl = process.argv[3] || 'http://localhost:3100';
const WIDTHS = [{ name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }];
const IGNORED_CONSOLE = /Download the React DevTools|favicon|bad HTTP response code \(500\) was received when fetching the script/;

const IMPORT_RESPONSE = {
  found: true,
  fields: {
    address: '51613 Sass Rd, New Baltimore, MI 48047', price: '335000', beds: '5', baths: '2', sqft: '2080',
    lotSize: '0.29 acres', yearBuilt: '1993', propertyType: 'house', daysOnMarket: '23',
  },
  findings: [], resolutions: [],
  listingFacts: [{ key: 'stories', label: 'Stories / levels', value: 1, group: 'structure' }, { key: 'status', label: 'Listing status', value: 'Active', group: 'listing' }],
  descriptionFeatures: [], sources: { property: 'ok', listing: 'ok' },
};
const PASTE = '51613 Sass Rd, New Baltimore, MI 48047\n$335,000\n4 bd 2 ba 2,080 sqft\nNo HOA. Quiet street close to the marina.';

const expect = (condition, message) => { if (!condition) throw new Error(message); };
const checkedRadios = (scope) => scope.locator('input[type="radio"]:checked').count();
// A Design Foundation option: its radio input covers the label, so it is the input that is checked.
const option = (scope, text) => scope.locator('label.fdn-option').filter({ hasText: text }).locator('input[type="radio"]');

// Package 5c: a card is in the next three or under "Review more" (a Sheet).
async function card(page, role, name) {
  const review = page.getByTestId('property-evidence-review');
  const inline = review.getByRole(role, { name });
  if (await inline.count()) return inline;
  await review.getByRole('button', { name: /^Review more/ }).click();
  return page.locator('.fdn-sheet[role="dialog"]').getByRole(role, { name });
}
async function overflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

const JOURNEYS = [
  { name: 'add', query: 'view=add&state=found', act: async (page, shot) => {
    // Package 5d (F-5): a shared link makes no request until the buyer presses
    // the button that names its address.
    await page.getByRole('button', { name: /^Look up 51613 Sass Rd/ }).click();
    await page.getByText('We found your home').waitFor();
    await page.locator('summary', { hasText: 'Add more from the listing' }).click();
    await page.locator('#flh-listing-paste-text').fill(PASTE);
    await page.getByRole('button', { name: 'Fill in details' }).click();
    const card = page.getByRole('region', { name: 'Which bedroom count is right?' });
    await card.waitFor();
    expect(await checkedRadios(card) === 0, 'a conflict option was preselected');
    expect(await card.getByText('Property record').count() === 1 && await card.getByText('Listing you pasted').count() === 1, 'both sources are named');
    expect(await card.getByRole('button', { name: 'Keep this one' }).isDisabled(), 'Keep is disabled until a choice');
    await card.scrollIntoViewIfNeeded();
    await shot('1-add-home-conflict');
    await option(card, 'Listing you pasted').check();
    await card.getByRole('button', { name: 'Keep this one' }).click();
    await card.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Save Home' }).click();
    const saved = page.getByTestId('preview-saved');
    await saved.waitFor();
    expect(await saved.getAttribute('data-beds') === '4', 'the kept value is saved');
    const actions = JSON.parse(await saved.getAttribute('data-actions'));
    expect(actions.beds === 'chose_in_conflict', `beds recorded as ${actions.beds}`);
    expect(actions.price === 'filled_from_listing', 'agreeing basics still fill as before');
    expect(!('hasHoa' in actions), 'No HOA is never applied by the import');
  } },
  { name: 'saved', query: 'view=evidence', act: async (page, shot) => {
    const review = page.getByTestId('property-evidence-review');
    await review.waitFor();
    expect(await checkedRadios(review) === 0, 'nothing preselected on Home Facts');
    await review.scrollIntoViewIfNeeded();
    await shot('2-home-facts-review');
    const state = page.getByTestId('preview-evidence');
    expect(await state.getAttribute('data-beds') === '', 'beds Unknown while sources disagree');
    const beds = review.getByRole('region', { name: 'Which bedroom count is right?' });
    await option(beds, /5$/).check();
    await beds.getByRole('button', { name: 'Keep this one' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="preview-evidence"]').dataset.beds === '5');
    await review.getByText('Saved. Match uses it now.').first().waitFor();
    const hoa = await card(page, 'group', 'Is there no HOA?');
    await option(hoa, /^Yes$/).check();
    await page.waitForFunction(() => document.querySelector('[data-testid="preview-evidence"]').dataset.hasHoa === 'false');
    const layout = await card(page, 'group', 'Is this a single-story home?');
    await option(layout, /^Not sure$/).click();
    await page.waitForTimeout(200);
    expect(await state.getAttribute('data-layout') === '', 'Not sure writes nothing');
    if (await page.locator('.fdn-sheet[role="dialog"]').count()) await page.keyboard.press('Escape');
    const writes = JSON.parse(await state.getAttribute('data-writes'));
    expect(writes.length === 2 && writes[0].actions.beds === 'chose_in_conflict' && writes[1].actions.hasHoa === 'confirmed_from_listing', `writes: ${JSON.stringify(writes)}`);
    await review.scrollIntoViewIfNeeded();
    await shot('3-home-facts-after-choices');
    // The property record's personal suggestion on Match Criteria: Garage.
    const garage = page.locator('[data-criterion="exterior:Garage"]');
    await garage.getByText('County records suggest').waitFor();
    await garage.getByText('Why?').click();
    await garage.scrollIntoViewIfNeeded();
    await shot('4-match-garage-suggestion');
    expect(await state.getAttribute('data-garage-check') === '', 'a suggestion writes nothing');
    await garage.getByRole('radio', { name: /Yes/ }).first().check();
    await page.waitForFunction(() => document.querySelector('[data-testid="preview-evidence"]').dataset.garageCheck === 'true');
  } },
  { name: 'race', query: 'view=evidence&state=race', act: async (page, shot) => {
    const review = page.getByTestId('property-evidence-review');
    const beds = review.getByRole('region', { name: 'Which bedroom count is right?' });
    await option(beds, /4$/).check();
    await beds.getByRole('button', { name: 'Keep this one' }).click();
    await review.getByText(/Someone changed this while you were choosing/).waitFor();
    expect(await page.getByTestId('preview-evidence').getAttribute('data-beds') === '3', 'the co-buyer’s value stands');
    await review.scrollIntoViewIfNeeded();
    await shot('5-choice-refused-cobuyer-first');
  } },
  { name: 'moved', query: 'view=evidence&state=moved', act: async (page, shot) => {
    // 5b review #1: a co-buyer moved the home to another property before this
    // member's Yes landed. The write carried its basis and is refused; nothing saved.
    const review = page.getByTestId('property-evidence-review');
    const hoa = await card(page, 'group', 'Is there no HOA?');
    await option(hoa, /^Yes$/).check();
    await review.getByText(/changed to a different property/).first().waitFor();
    if (await page.locator('.fdn-sheet[role="dialog"]').count()) await page.keyboard.press('Escape');
    const state = page.getByTestId('preview-evidence');
    const basis = JSON.parse(await state.getAttribute('data-basis'));
    expect(basis?.address === '51613 Sass Rd, New Baltimore, MI 48047' && basis?.claim?.type === 'offer' && basis.claim.id === 'hasHoa:false', 'the write names its property and evidence');
    expect(await state.getAttribute('data-has-hoa') === '', 'nothing saved');
    expect(await review.getByRole('group', { name: 'Is there no HOA?' }).count() === 0, 'the old property’s offers are gone');
    await review.scrollIntoViewIfNeeded();
    await shot('7-choice-refused-property-changed');
  } },
  { name: 'realtor', query: 'view=evidence&state=realtor', act: async (page, shot) => {
    const review = page.getByTestId('property-evidence-review');
    await review.waitFor();
    // No answer or dismiss controls; 5c's "Review more" / "More we found" only open lists.
    expect(await review.locator('input').count() === 0, 'read-only view has no answer controls');
    expect(await review.locator('button').filter({ hasNotText: /^(Review more|More we found|The listing describes it as…) \(\d+\)$/ }).count() === 0, 'read-only view has no controls');
    await review.getByText('Sources disagree on bedroom count').waitFor();
    await review.scrollIntoViewIfNeeded();
    await shot('6-realtor-read-only');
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
    page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.route('**/api/import-listing', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(IMPORT_RESPONSE) }));
    // The dev server's own indicator is not part of the page.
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
      await journey.act(page, shot);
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
