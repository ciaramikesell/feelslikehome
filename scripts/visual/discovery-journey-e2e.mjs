// Home Discovery V9 — the three-step journey, end to end, against the
// development preview (/dev/discovery, in-memory draft and confirmation with
// the same pure rules as the database path). Usage, with `next dev` running:
//   node scripts/visual/discovery-journey-e2e.mjs [baseUrl]
// Covers: exactly 24 standard features and the buyer's own; garage, basement and yard from Step 1;
// nothing inferred; dealbreakers, nice bonuses and Important by default; the
// final review by keyboard, drag and tap, with removal and undo; confirmation
// (once only, failure, retry, a lost response, conflicts); a returning
// buyer's preferences kept; a co-buyer; large collections; phones.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split('\n').slice(0, 4).join(' | ')}`); process.exitCode = 1; }
};
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const chip = (page, label, bucket) => page.getByRole('button', { name: new RegExp(`^${escape(label)}(, your own feature)?, in ${bucket}\\. Move or remove$`) });
const region = (page, name) => page.locator(`.nd-bucket[aria-label^="${name},"]`);
const box = (page, label) => page.getByRole('checkbox', { name: label, exact: true });
const confirmations = (page) => page.evaluate(() => Number(document.documentElement.dataset.ndPreviewConfirmations || 0));
const confirmed = (page) => page.evaluate(() => window.__flhPreviewConfirmed || null);
// Step 1's folded sections open where they are.
const unfold = async (page, title) => {
  const toggle = page.locator('.nd-disclosure-toggle', { hasText: title });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
};
const saved = (page) => page.getByText('Saved to your private draft').waitFor();
const go = async (page, button, url) => { await page.getByRole('button', { name: button }).click(); await page.waitForURL(url); };
const REVIEW = 'step=3&part=review';
const revealed = (page) => page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
const reveal = (page) => page.getByRole('button', { name: /Reveal my Home Profile/ });

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const api = [];
page.on('request', (request) => { const url = new URL(request.url()); if ((url.origin !== new URL(base).origin && !/^fonts\./.test(url.hostname)) || url.pathname.startsWith('/api/')) api.push(url.href); });

await check('Step 1 → Step 2', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  await page.getByLabel('Buy a home').check();
  await go(page, /Discover my preferences/, /step=1/);
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByLabel('Minimum bathrooms').fill('2.5');
  for (const [name, value] of [['garage-capacity', '2'], ['garage-type', 'attached'], ['basement', 'finished'], ['yard', 'privacy']]) await page.locator(`.nd-segment:has(input[name=${name}][value="${value}"])`).click();
  await unfold(page, 'Places that matter to you');
  await page.getByRole('button', { name: /Work/ }).click();
  await page.getByLabel('Address').fill('100 Main Street, Springfield');
  await page.getByLabel('Maximum drive').selectOption('45');
  await go(page, /^Continue/, /step=2/);
});
await check('Step 2: exactly 24 standard features with real pictures, six to a row, and no levels or collection', async () => {
  const cards = page.locator('.nd-gallery .nd-card');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 24);
  const groups = await page.locator('.nd-gallery .nd-group').evaluateAll((nodes) => nodes.map((node) => {
    const boxes = [...node.querySelectorAll('.nd-card')].map((card) => card.getBoundingClientRect());
    return [node.querySelector('legend').innerText, boxes.length, new Set(boxes.map((b) => Math.round(b.top))).size, Math.round(boxes[0].width), Math.round(boxes[0].top)];
  }));
  assert.deepEqual(groups.map(([title, count, rows]) => [title, count, rows]), [
    ['Functionality', 3, 1], ['Kitchen', 3, 1], ['Living Spaces', 6, 1], ['Outdoor Living', 3, 1], ['Architectural Details', 3, 1], ['Location & Neighborhood', 6, 1]]);
  const tops = groups.map((group) => group[4]);
  assert.ok(tops[0] === tops[1] && tops[1] < tops[2] && tops[2] < tops[3] && tops[3] === tops[4] && tops[4] < tops[5], `four rows: ${tops}`);
  const widths = groups.map(([, , , width]) => width);
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 2, `every card is the same size: ${widths}`);
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } });
  await page.waitForFunction(() => [...document.querySelectorAll('.nd-gallery .nd-card img')].filter((img) => img.complete && img.naturalWidth > 0).length === 24);
  assert.equal(await page.locator('.nd-gallery img[src*=".svg"], .nd-gallery .nd-card svg.nd-card-icon').count(), 0, 'photographs only');
  assert.equal(await page.getByText('4 selected', { exact: true }).count(), 0, 'Step 1 choices are not counted here');
  assert.equal(await page.getByText(/Must Have|Nice to Have|Fresh Pick|Home Collection/).count(), 0);
});
await check('Step 2: choosing by keyboard and mouse; a typed duplicate selects the card; the buyer’s own wording is kept', async () => {
  await box(page, 'Walk-in pantry').focus();
  await page.keyboard.press('Space');
  for (const label of ['Home office', 'Fireplace', 'Architectural character', 'Single-floor living', 'Swimming pool', 'No HOA', 'Nearby Parks & Trails']) await box(page, label).check();
  await page.getByText(/^\d+ selected$/).waitFor();
  await box(page, 'Swimming pool').uncheck();
  assert.equal(await box(page, 'Accessibility features').isChecked(), false, 'accessibility is never inferred');
  const add = async (text) => {
    await page.getByRole('button', { name: /Add your own/ }).click();
    await page.getByLabel('Describe a feature you’d love').fill(text);
    await page.keyboard.press('Enter');
    await page.locator('.nd-outcome').waitFor();
  };
  await add('Coffee bar');
  await box(page, 'Coffee bar').waitFor();
  await add('coffee  BAR');
  assert.equal(await box(page, 'Coffee bar').count(), 1);
  await add('Quiet street');
  await add('public transit');
  assert.equal(await box(page, 'Public transportation access').isChecked(), true, 'an earlier name selects the card');
  await box(page, 'Public transportation access').uncheck();
  await box(page, 'Quiet street').click();
  await add('patio / deck');
  assert.equal(await box(page, 'Patio/Deck').isChecked(), true);
  // A preference that is no longer a card is suggested before a custom one is made.
  await page.getByRole('button', { name: /Add your own/ }).click();
  await page.getByLabel('Describe a feature you’d love').fill('priva');
  const suggestions = page.getByRole('group', { name: 'Existing preferences' });
  await suggestions.getByRole('button', { name: /Privacy$/ }).click();
  assert.equal(await box(page, 'Privacy').isChecked(), true);
  await add('fenced yard');
  await page.locator('.nd-outcome').getByText(/The Basics/).waitFor();
  assert.equal(await box(page, 'Fenced yard').count(), 0, 'kept in The Basics, not repeated here');
  await box(page, 'Coffee bar').click();
  await page.locator('.nd-outcome').getByRole('button', { name: 'Undo' }).click();
  assert.equal(await box(page, 'Coffee bar').isChecked(), true);
  await saved(page);
});
await check('Step 3, dealbreakers: numbers, features and the buyer’s own; nothing preselected', async () => {
  await go(page, /^Continue/, /step=3/);
  await page.getByRole('heading', { name: 'Which of these are dealbreakers?' }).waitFor();
  const names = await page.locator('.nd-pick-label').allInnerTexts();
  for (const name of ['Budget up to $650,000', 'At least 2.5 baths', 'Garage for at least 2 cars', 'Attached garage', 'Finished basement', 'Privacy fence', 'Nearby Parks & Trails', 'Walk-in pantry', 'Home office', 'Fireplace', 'Architectural character', 'Single-floor living', 'Patio/Deck', 'Coffee bar']) assert.ok(names.includes(name), `${name} in ${names}`);
  assert.equal(names.filter((name) => /garage/i.test(name)).length, 2, 'the type is one entry; capacity is another');
  assert.ok(!names.some((name) => /^(Any|Either)/.test(name)), 'no preference is never ranked');
  assert.equal(new Set(names).size, names.length, 'nothing twice');
  assert.ok(!names.some((name) => /Work|Main Street/.test(name)));
  assert.equal(await page.locator('.nd-pick-input:checked').count(), 0);
  await box(page, 'Budget up to $650,000').check();
  await box(page, 'Walk-in pantry').focus();
  await page.keyboard.press('Space');
  await box(page, 'Fireplace').check();
  await box(page, 'Fireplace').uncheck();
  await page.getByText('2 dealbreakers', { exact: true }).waitFor();
});
await check('Step 3, bonuses: only what isn’t a dealbreaker; the rest is Important', async () => {
  await go(page, /^Continue/, /part=bonuses/);
  await page.getByRole('heading', { name: 'Which of the remaining preferences would simply be nice to have?' }).waitFor();
  assert.equal(await box(page, 'Walk-in pantry').count(), 0);
  assert.equal(await box(page, 'Budget up to $650,000').count(), 0);
  await box(page, 'Coffee bar').check();
  await box(page, 'Nearby Parks & Trails').check();
  await box(page, 'Privacy fence').check();
  await page.getByText('3 nice to have', { exact: true }).waitFor();
});
await check('Step 3, review: grouped; the place is shown privately; no Skip', async () => {
  await go(page, /^Continue/, /part=review/);
  await chip(page, 'Budget up to $650,000', 'Must Have').waitFor();
  await chip(page, 'Walk-in pantry', 'Must Have').waitFor();
  await chip(page, 'Coffee bar', 'Nice to Have').waitFor();
  for (const label of ['Home office', 'At least 2.5 baths', 'Architectural character', 'Patio/Deck']) await chip(page, label, 'Important').waitFor();
  await page.getByRole('region', { name: 'Your places' }).getByText(/Work/).waitFor();
  await page.getByText(/Unknown never counts against it/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Skip', exact: true }).count(), 0);
});
await check('review by keyboard: Enter opens the menu, Escape returns focus, a move lands and is announced', async () => {
  await chip(page, 'Home office', 'Important').focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('group', { name: 'Move or remove Home office' });
  await menu.waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => /Home office/.test(document.activeElement?.getAttribute('aria-label') || ''));
  await page.keyboard.press('Enter');
  await menu.getByRole('button', { name: 'Move to Nice to Have' }).focus();
  await page.keyboard.press('Enter');
  await chip(page, 'Home office', 'Nice to Have').waitFor();
  assert.match(await page.locator('.nd-collection [aria-live]').innerText(), /Home office moved to Nice to Have/);
});
await check('review: drag to another group; remove and undo, for a feature and a number', async () => {
  await chip(page, 'Fireplace', 'Important').dragTo(region(page, 'Must Have'));
  await chip(page, 'Fireplace', 'Must Have').waitFor();
  for (const [label, level] of [['Patio/Deck', 'Important'], ['Budget up to $650,000', 'Must Have']]) {
    await chip(page, label, level).click();
    await page.getByRole('group', { name: `Move or remove ${label}` }).getByRole('button', { name: 'Remove' }).click();
    await chip(page, label, level).waitFor({ state: 'detached' });
    await page.locator('.nd-undo').getByRole('button', { name: 'Undo' }).click();
    await chip(page, label, level).waitFor();
  }
});
await check('review: editing the features keeps every level', async () => {
  await go(page, 'Edit What Matters', /step=2/);
  await box(page, 'High ceilings').check();
  await go(page, /^Continue/, /step=3/);
  assert.equal(await box(page, 'Fireplace').isChecked(), true);
  await go(page, /^Continue/, /part=bonuses/);
  assert.equal(await box(page, 'Coffee bar').isChecked(), true);
  await go(page, 'Skip', /part=review/);
  await chip(page, 'High ceilings', 'Important').waitFor();
});
await check('confirm once, exactly as reviewed; the place stays out of the shared document', async () => {
  await reveal(page).dblclick();
  await revealed(page);
  assert.equal(await confirmations(page), 1);
  const doc = await confirmed(page);
  const { features, exterior } = doc.priorities;
  assert.deepEqual(features.tiers, {
    'Finished basement': 'important', 'Walk-in Pantry': 'must', 'Home office': 'nice', Fireplace: 'must', 'Architectural Character': 'important', 'Single-Floor Living': 'important', 'Coffee bar': 'nice', 'High Ceilings': 'important',
  });
  assert.deepEqual(exterior.tiers, { Garage: 'important', 'Privacy Fencing': 'nice', 'Fenced yard': 'important', 'Patio / deck': 'important' });
  assert.deepEqual(doc.priorities.location.tiers, { 'No HOA': 'important', 'Parks nearby': 'nice', Privacy: 'important' }, 'location features are ranked and stored like any other');
  assert.equal(exterior.garagePreference, 'attached');
  assert.deepEqual([doc.priorities.budget, doc.priorities.bathsMin, doc.priorities.garageSpacesMin], [{ value: '650000', tier: 'must' }, { value: '2.5', tier: 'important' }, { value: '2', tier: 'important' }]);
  assert.ok(!JSON.stringify(doc.priorities).includes('Main Street'));
  assert.equal(doc.privateContext.importantDestinations[0].label, 'Work');
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft === '/profile?reveal=1');
});

await check('returning buyer: confirming without changes changes nothing', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=3`);
  assert.equal(await box(page, 'Budget up to $650,000').isChecked(), true);
  assert.equal(await box(page, 'At least 2 baths').isChecked(), false);
  // A mistaken tap, taken back, restores the confirmed level.
  await box(page, 'At least 2 baths').check();
  await box(page, 'At least 2 baths').uncheck();
  await go(page, /^Continue/, /part=bonuses/);
  assert.equal(await box(page, 'At least 2 baths').isChecked(), true);
  await go(page, /^Continue/, /part=review/);
  await reveal(page).click();
  await revealed(page);
  const doc = await confirmed(page);
  assert.deepEqual([doc.priorities.budget, doc.priorities.bedsMin, doc.priorities.bathsMin, doc.priorities.garageSpacesMin],
    [{ value: '650000', tier: 'must' }, { value: '3', tier: 'must' }, { value: '2', tier: 'nice' }, { value: '1', tier: 'nice' }]);
  assert.equal(doc.priorities.features.tiers['Guest Bedroom'], 'important');
  assert.equal(doc.priorities.exterior.tiers['Garden Space'], 'nice', 'an earlier feature that is no longer a standard card is kept');
});
await check('failed confirmation: explained, nothing confirmed, retry succeeds', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&${REVIEW}`);
  await reveal(page).waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-confirm-fails', ''));
  await reveal(page).click();
  await page.getByText(/We couldn’t confirm your choices\. Nothing has changed/).waitFor();
  assert.equal(await confirmations(page), 0);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-confirm-fails'));
  await reveal(page).click();
  await revealed(page);
  assert.equal(await confirmations(page), 1);
});
await check('lost response: the retry shows success without confirming twice', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&${REVIEW}`);
  await reveal(page).waitFor();
  const flags = ['data-nd-preview-confirm-response-lost', 'data-nd-preview-status-fails'];
  await page.evaluate((names) => names.forEach((name) => document.documentElement.setAttribute(name, '')), flags);
  await reveal(page).click();
  await page.getByText(/We couldn’t hear back about your confirmation, so it may already be done/).waitFor();
  assert.equal(await page.getByText(/Nothing has changed/).count(), 0);
  await page.evaluate((names) => names.forEach((name) => document.documentElement.removeAttribute(name)), flags);
  await reveal(page).click();
  await revealed(page);
  assert.equal(await confirmations(page), 1, 'no second confirmation');
});
await check('failed save before confirming: held on the review with a retry', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&${REVIEW}`);
  await reveal(page).waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-save-fails', ''));
  await chip(page, 'Swimming pool', 'Important').click();
  await page.getByRole('button', { name: 'Move to Nice to Have' }).click();
  await reveal(page).click();
  await page.locator('.nd-save-blocked').waitFor();
  assert.match(await page.locator('.nd-save-blocked').innerText(), /save and reveal your Home Profile/);
  assert.equal(await confirmations(page), 0);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await revealed(page);
  assert.equal((await confirmed(page)).priorities.exterior.tiers.Pool, 'nice');
});
await check('conflict: choose which change to keep, or go back with nothing changed', async () => {
  await page.goto(`${base}/dev/discovery?state=conflict&${REVIEW}`);
  await reveal(page).click();
  await page.getByRole('heading', { name: 'Choose which change to keep' }).waitFor();
  assert.equal(await page.locator('input[type=radio]:checked').count(), 0, 'nothing preselected');
  assert.match(await page.locator('.nd-conflict').innerText(), /\$650,000 · Must Have[\s\S]*\$700,000 · Important/);
  await page.getByRole('button', { name: 'Back to review' }).click();
  await page.getByText(/One change needs your choice/).waitFor();
  assert.equal(await confirmations(page), 0);
  await reveal(page).click();
  await page.getByLabel(/Confirmed Home Profile/).check();
  await page.getByRole('button', { name: 'Keep selected value' }).click();
  await page.getByText(/Your choice is saved/).waitFor();
  await chip(page, 'Budget up to $650,000', 'Must Have').waitFor();
  await reveal(page).click();
  await revealed(page);
  assert.deepEqual((await confirmed(page)).priorities.budget, { value: '650000', tier: 'must' });
});
await check('co-buyer: their own journey; skipping everything else is fine', async () => {
  await page.goto(`${base}/dev/discovery?state=cobuyer`);
  await go(page, /Discover my preferences/, /step=1/);
  await go(page, /^Continue/, /step=2/);
  await box(page, 'Eat-in kitchen').check();
  await go(page, /^Continue/, /step=3/);
  for (const url of [/part=bonuses/, /part=review/]) await go(page, 'Skip', url);
  await reveal(page).click();
  await revealed(page);
  assert.deepEqual((await confirmed(page)).priorities.features.tiers, { 'Eat-in Kitchen': 'important' });
});
await check('nothing chosen: every screen of Step 3 says so and still finishes', async () => {
  await page.goto(`${base}/dev/discovery?state=new&step=3`);
  await page.getByText(/You haven’t chosen anything yet/).waitFor();
  await go(page, /^Continue/, /part=bonuses/);
  await go(page, /^Continue/, /part=review/);
  await page.getByText(/You haven’t chosen anything yet/).waitFor();
  await reveal(page).click();
  await revealed(page);
});
await check('no page errors and no API or outside requests', async () => { assert.deepEqual(errors, []); assert.deepEqual(api, []); });
await page.close();

for (const width of [320, 390]) {
  const phone = await browser.newPage({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });
  phone.setDefaultTimeout(10000);
  await check(`${width}px: two cards to a row, tap to choose and move; no overflow with 30 long features`, async () => {
    await phone.goto(`${base}/dev/discovery?state=returning&step=2`);
    await phone.locator('.nd-card').first().waitFor();
    const tops = await phone.locator('.nd-group[data-size="6"]').first().locator('.nd-card').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
    assert.equal(new Set(tops).size, 3, 'six cards in three rows');
    await box(phone, 'Laundry room').tap();
    for (let i = 1; i <= 30; i += 1) {
      await phone.getByRole('button', { name: /Add your own/ }).tap();
      await phone.getByLabel('Describe a feature you’d love').fill(i % 5 ? `My own feature number ${i}` : `Averyveryverylongunbrokenfeaturename${i}thatneverstops`);
      await phone.keyboard.press('Enter');
    }
    // Against the phone's own width: an overflowing page widens innerWidth too.
    const overflow = () => phone.evaluate((own) => Math.max(document.documentElement.scrollWidth, window.innerWidth) - own, width);
    assert.equal(await overflow(), 0, 'gallery');
    for (const [name, url] of [['dealbreakers', /step=3/], ['bonuses', /part=bonuses/], ['review', /part=review/]]) {
      await phone.getByRole('button', { name: /^Continue/ }).tap();
      await phone.waitForURL(url);
      await phone.waitForTimeout(200);
      assert.equal(await overflow(), 0, name);
    }
    await chip(phone, 'Laundry room', 'Important').tap();
    await phone.getByRole('button', { name: 'Move to Must Have' }).tap();
    await chip(phone, 'Laundry room', 'Must Have').waitFor();
    await region(phone, 'Important').locator('.nd-bucket-toggle').tap();
    assert.equal(await region(phone, 'Important').locator('.nd-bucket-toggle').getAttribute('aria-expanded'), 'false');
  });
  await phone.close();
}
await browser.close();
console.log(results.join('\n'));
