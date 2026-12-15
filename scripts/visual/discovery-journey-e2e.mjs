// Home Discovery V9 — the six-step journey, end to end, against the
// development preview (/dev/discovery, in-memory draft and confirmation with
// the same pure rules as the database path). Usage, with `next dev` running:
//   node scripts/visual/discovery-journey-e2e.mjs [baseUrl]
// Covers: Step 2 settings and amenities (exclusive "No preference", custom
// amenity, dedupe), private destinations (add, edit, remove); Steps 3–5
// select/deselect into Fresh Picks, custom features and dedupe, garage
// alternatives, the Mudroom gate, no inferred accessibility; the Home
// Collection by keyboard, drag and drop, tap-to-move on a phone, removal and
// undo, expansion kept between steps; the final review (Firm/Flexible, Edit
// without losing levels, unsorted Fresh Picks → Important); confirmation
// (once only, failure and retry, a lost response recovered, conflict
// resolution); co-buyer.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const step = (page) => new URL(page.url()).searchParams.get('step');
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split('\n')[0]}`); process.exitCode = 1; }
};
const chip = (page, label, bucket) => page.getByRole('button', { name: new RegExp(`^${label}(, your own feature)?, in ${bucket}\\. Move or remove$`) });
const region = (page, name) => page.locator(`.nd-bucket[aria-label^="${name},"]`);
const levelToggle = (page, name) => region(page, name).locator('.nd-bucket-toggle');
const confirmations = (page) => page.evaluate(() => Number(document.documentElement.dataset.ndPreviewConfirmations || 0));
const confirmed = (page) => page.evaluate(() => window.__flhPreviewConfirmed || null);
const saved = (page) => page.getByText('Saved to your private draft').waitFor();

/* ------------------------------ desktop journey ------------------------------ */

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

await check('new solo buyer: Welcome → Step 1 → Step 2', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  await page.getByLabel('Buy a home').check();
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=1/);
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').check();
  await page.getByLabel('Minimum garage capacity').fill('2');
  await page.getByLabel('On my own').check();
  await saved(page);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=2/);
  await page.getByRole('heading', { name: 'Where could you see yourself living?' }).waitFor();
});

await check('Step 2: settings in three columns; "No preference" is exclusive both ways', async () => {
  const cards = page.locator('.nd-cards[data-layout=settings] .nd-card');
  assert.equal(await cards.count(), 6);
  const tops = await cards.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 2, 'two rows of three');
  const settings = page.locator('.nd-cards[data-layout=settings]');
  await settings.getByRole('checkbox', { name: 'Suburban', exact: true }).check();
  await settings.getByRole('checkbox', { name: 'Urban', exact: true }).check();
  await settings.getByRole('checkbox', { name: 'No preference', exact: true }).check();
  assert.equal(await settings.getByRole('checkbox', { name: 'Suburban', exact: true }).isChecked(), false);
  assert.equal(await settings.getByRole('checkbox', { name: 'Urban', exact: true }).isChecked(), false);
  await settings.getByRole('checkbox', { name: 'Rural', exact: true }).check();
  await settings.getByRole('checkbox', { name: 'Small town', exact: true }).check();
  assert.equal(await settings.getByRole('checkbox', { name: 'No preference', exact: true }).isChecked(), false);
});

await check('Step 2: amenities wrap as chips; "No preference" exclusive; custom and dedupe', async () => {
  const chips = page.locator('.nd-toggles');
  await chips.getByRole('checkbox', { name: 'Parks and walking trails', exact: true }).check();
  await chips.getByRole('checkbox', { name: 'Groceries and everyday errands', exact: true }).check();
  await chips.getByRole('checkbox', { name: 'No preference', exact: true }).check();
  assert.equal(await chips.getByRole('checkbox', { name: 'Parks and walking trails', exact: true }).isChecked(), false);
  assert.equal(await chips.getByRole('checkbox', { name: 'Groceries and everyday errands', exact: true }).isChecked(), false);
  await chips.getByRole('checkbox', { name: 'Parks and walking trails', exact: true }).check();
  assert.equal(await chips.getByRole('checkbox', { name: 'No preference', exact: true }).isChecked(), false);
  // A typed amenity that matches the list selects it; anything else is the buyer's own.
  await chips.getByRole('button', { name: /Something else/ }).click();
  await page.getByLabel('What would you like nearby?').fill('public transportation');
  await page.getByLabel('What would you like nearby?').press('Enter');
  assert.equal(await chips.getByRole('checkbox', { name: 'Public transportation', exact: true }).isChecked(), true);
  await chips.getByRole('button', { name: /Something else/ }).click();
  await page.getByLabel('What would you like nearby?').fill('A good bakery');
  await page.getByLabel('What would you like nearby?').press('Enter');
  assert.equal(await chips.getByRole('checkbox', { name: 'A good bakery', exact: true }).isChecked(), true);
  await chips.getByRole('button', { name: /Something else/ }).click();
  await page.getByLabel('What would you like nearby?').fill('a good  BAKERY');
  await page.getByLabel('What would you like nearby?').press('Enter');
  await page.getByText(/already chosen/).waitFor();
  assert.equal(await chips.getByRole('checkbox', { name: 'A good bakery', exact: true }).count(), 1, 'no duplicate');
  // Chip targets are at least 44px tall.
  const heights = await chips.locator('.nd-toggle-input').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
  assert.ok(Math.min(...heights) >= 44, `chip targets ${Math.min(...heights)}px`);
});

await check('Step 2: destinations add, edit and remove; no driving-time result is invented', async () => {
  await page.getByRole('button', { name: /Add an important destination/ }).click();
  await page.getByRole('button', { name: 'Add destination' }).click();
  await page.getByText(/Give this place a name/).waitFor();
  await page.getByLabel('Name').fill('Work');
  await page.getByLabel('Address or place').fill('100 Main Street, Springfield');
  await page.getByLabel('Maximum driving time').selectOption('30');
  await page.getByRole('button', { name: 'Add destination' }).click();
  await page.getByText('Within 30 minutes · not checked yet').waitFor();
  await page.getByRole('button', { name: 'Edit Work' }).click();
  await page.getByLabel('Maximum driving time').selectOption('45');
  await page.getByRole('button', { name: 'Save destination' }).click();
  await page.getByText('Within 45 minutes · not checked yet').waitFor();
  await page.getByRole('button', { name: /Add an important destination/ }).click();
  await page.getByLabel('Name').fill('Gym');
  await page.getByLabel('Address or place').fill('5 Elm Road');
  await page.getByRole('button', { name: 'Add destination' }).click();
  await page.getByText('No driving-time limit').waitFor();
  await page.getByRole('button', { name: 'Remove Gym' }).click();
  assert.equal(await page.getByText('5 Elm Road').count(), 0);
  assert.equal(await page.getByText(/minutes away|min drive|\d+ min$/).count(), 0, 'no fabricated drive times');
  await saved(page);
});

await check('Step 3: a selection lands in Fresh Picks at once; deselecting takes it out', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=3/);
  const tops = await page.locator('.nd-group').first().locator('.nd-card').evaluateAll((nodes) => nodes.slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1, 'three photo cards in a row');
  await page.getByRole('checkbox', { name: 'Countertop seating', exact: true }).check();
  await chip(page, 'Countertop seating', 'Fresh Picks').waitFor();
  await page.getByRole('checkbox', { name: 'Walk-in pantry', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Home office', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Countertop seating', exact: true }).uncheck();
  assert.equal(await chip(page, 'Countertop seating', 'Fresh Picks').count(), 0);
  await page.getByRole('checkbox', { name: 'Countertop seating', exact: true }).check();
  assert.equal(await region(page, 'Fresh Picks').locator('.nd-chip').count(), 3);
});

await check('Step 3: "Add something that’s missing" keeps the wording; a duplicate is not added twice', async () => {
  await page.getByRole('button', { name: /Add something that’s missing/ }).click();
  await page.getByLabel('Describe a feature you’d love').fill('Coffee bar');
  await page.getByLabel('Describe a feature you’d love').press('Enter');
  await chip(page, 'Coffee bar', 'Fresh Picks').waitFor();
  await page.getByRole('button', { name: /Add something that’s missing/ }).click();
  await page.getByLabel('Describe a feature you’d love').fill('walk-in PANTRY');
  await page.getByLabel('Describe a feature you’d love').press('Enter');
  await page.locator('.nd-outcome').waitFor();
  assert.equal(await page.getByRole('button', { name: /^Walk-in pantry, in/ }).count(), 1, 'deduplicated canonically');
});

await check('collection by keyboard: Enter opens the menu, a move lands in the level, Escape returns focus', async () => {
  await chip(page, 'Coffee bar', 'Fresh Picks').focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('group', { name: 'Move or remove Coffee bar' });
  await menu.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Move to Must Have');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => /Coffee bar/.test(document.activeElement?.getAttribute('aria-label') || ''));
  await page.keyboard.press('Enter');
  await menu.getByRole('button', { name: 'Move to Nice to Have' }).focus();
  await page.keyboard.press('Enter');
  await chip(page, 'Coffee bar', 'Nice to Have').waitFor();
  await page.waitForFunction(() => /in Nice to Have/.test(document.activeElement?.getAttribute('aria-label') || ''));
  assert.match(await page.locator('.nd-collection [aria-live]').innerText(), /Coffee bar moved to Nice to Have/);
});

await check('collection by drag and drop (desktop)', async () => {
  await chip(page, 'Walk-in pantry', 'Fresh Picks').dragTo(region(page, 'Must Have'));
  await chip(page, 'Walk-in pantry', 'Must Have').waitFor();
});

await check('collection: removal is undoable and is not a dislike', async () => {
  await chip(page, 'Home office', 'Fresh Picks').click();
  await page.getByRole('group', { name: 'Move or remove Home office' }).getByRole('button', { name: 'Remove from collection' }).click();
  assert.equal(await page.getByRole('button', { name: /^Home office, in/ }).count(), 0);
  assert.equal(await page.getByRole('checkbox', { name: 'Home office', exact: true }).isChecked(), false, 'the card follows the collection');
  await page.locator('.nd-undo').getByRole('button', { name: 'Undo' }).click();
  await chip(page, 'Home office', 'Fresh Picks').waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Home office', exact: true }).isChecked(), true);
});

await check('Step 4: garage types are alternatives (one feature); capacity stays separate; Mudroom gated; nothing inferred', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=4/);
  await page.getByText('Choose both if either garage works for you; you don’t need both.').waitFor();
  await page.getByRole('checkbox', { name: 'Attached garage', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Detached garage', exact: true }).check();
  assert.equal(await page.getByRole('button', { name: /^Garage, in/ }).count(), 1, 'one garage feature');
  assert.equal(await page.getByLabel(/Mudroom/).count(), 0, 'Mudroom stays behind its gate');
  await page.getByRole('checkbox', { name: 'Single-floor living', exact: true }).check();
  assert.equal(await page.getByLabel(/ADA accessibility/).isChecked(), false, 'accessibility is never inferred');
  assert.equal(await page.getByRole('checkbox', { name: 'Main floor bedroom', exact: true }).isChecked(), false);
  await page.getByText(/ADA accessibility must be verified/).waitFor();
});

await check('Step 5: outdoor spaces and architectural details on one screen', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=5/);
  await page.getByRole('group', { name: 'Outdoor spaces' }).waitFor();
  await page.getByRole('group', { name: 'Architectural details' }).waitFor();
  await page.getByRole('checkbox', { name: 'Fireplace', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Patio or deck', exact: true }).check();
  await chip(page, 'Fireplace', 'Fresh Picks').waitFor();
});

await check('final review: essentials with Firm/Flexible, location, collection, the unsorted note; no Skip', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=6/);
  const essentials = page.locator('.nd-essentials-review');
  assert.match(await essentials.innerText(), /\$650,000[\s\S]*Firm/);
  assert.match(await essentials.innerText(), /2 cars[\s\S]*(Flexible|Firm)?/);
  const location = page.locator('.nd-location-review');
  assert.match(await location.innerText(), /Rural[\s\S]*Small town|Small town[\s\S]*Rural/);
  assert.match(await location.innerText(), /A good bakery/);
  assert.match(await location.innerText(), /Work/);
  await page.getByText('Any Fresh Picks you leave unsorted become Important when you reveal your Home Profile.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Skip for now' }).count(), 0);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).waitFor();
});

await check('final review: Edit returns to a step without losing levels', async () => {
  await page.getByRole('button', { name: 'Edit neighborhood settings' }).click();
  await page.waitForURL(/step=2/);
  assert.equal(await page.locator('.nd-cards[data-layout=settings]').getByRole('checkbox', { name: 'Rural', exact: true }).isChecked(), true);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=3/);
  for (const next of [4, 5, 6]) {
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.waitForURL(new RegExp(`step=${next}`));
  }
  await chip(page, 'Coffee bar', 'Nice to Have').waitFor();
  await chip(page, 'Walk-in pantry', 'Must Have').waitFor();
});

await check('confirm once: a double click confirms one time; Fresh Picks become Important; destinations stay private', async () => {
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).dblclick();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('confirmed'), '1');
  assert.equal(await confirmations(page), 1);
  const doc = await confirmed(page);
  const tiers = { ...doc.priorities.features?.tiers, ...doc.priorities.exterior?.tiers };
  const tierOf = (pattern) => Object.entries(tiers).find(([label]) => pattern.test(label))?.[1];
  assert.equal(tierOf(/^Countertop seating$/i), 'important', 'unsorted Fresh Pick → Important');
  assert.equal(tierOf(/^Fireplace$/i), 'important');
  assert.equal(tierOf(/Walk-in pantry/i), 'must', 'a sorted level is kept');
  assert.equal(tierOf(/^Coffee bar$/), 'nice', 'custom wording kept');
  assert.equal(doc.priorities.budget.value, '650000');
  assert.equal(doc.priorities.budget.tier, 'must');
  assert.equal(String(doc.priorities.garageSpacesMin?.value), '2');
  assert.deepEqual([...doc.priorities.discoveryContext.neighborhoodSettings].sort(), ['rural', 'small_town']);
  assert.ok(!JSON.stringify(doc.priorities).includes('Main Street'), 'no destination in the shared document');
  assert.equal(doc.privateContext.importantDestinations[0].label, 'Work');
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewOnboarded === 'personalize');
  // Work package C: once confirmed (and onboarding finished), Discovery hands
  // off to the Home Profile reveal on its own; the button stays as a fallback.
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft === '/profile?reveal=1');
  await page.evaluate(() => { delete document.documentElement.dataset.ndPreviewLeft; });
  await page.getByRole('button', { name: /See my Home Profile/ }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ndPreviewLeft), '/profile?reveal=1');
});

await check('failed confirmation: explained, nothing confirmed, retry succeeds', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-confirm-fails', ''));
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByText(/We couldn’t confirm your choices\. Nothing has changed/).waitFor();
  assert.equal(await confirmations(page), 0);
  assert.equal(step(page), '6');
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-confirm-fails'));
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  assert.equal(await confirmations(page), 1);
});

await check('lost response: confirmed in the database, answer lost; the retry shows success without confirming twice', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).waitFor();
  // The write succeeds, the response is lost, and the follow-up check fails too.
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-nd-preview-confirm-response-lost', '');
    document.documentElement.setAttribute('data-nd-preview-status-fails', '');
  });
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByText(/We couldn’t hear back about your confirmation, so it may already be done/).waitFor();
  assert.equal(await page.getByText(/Nothing has changed/).count(), 0, 'never claims nothing changed');
  assert.equal(await confirmations(page), 1, 'the database confirmed once');
  // The connection is back: Try again (Reveal) recognises the confirmation.
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-nd-preview-confirm-response-lost');
    document.documentElement.removeAttribute('data-nd-preview-status-fails');
  });
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  assert.equal(await confirmations(page), 1, 'no second confirmation');
  await page.getByText(/Choosing a feature doesn’t mean a home has it/).waitFor();
  // 24 features: unsorted Fresh Picks are counted as the Important they became.
  assert.deepEqual(await page.locator('.nd-confirmed-stats li').allInnerTexts(), ['24 features', '5 Must Have', '12 Important', '7 Nice to Have']);
});

await check('lost response, checked at once: straight to the confirmed view', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-confirm-response-lost', ''));
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  assert.equal(await confirmations(page), 1);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-confirm-response-lost'));
});

await check('failed save before confirming: held on the review with a retry', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).waitFor();
  await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-save-fails', ''));
  await chip(page, 'Swimming pool', 'Fresh Picks').click();
  await page.getByRole('button', { name: 'Move to Nice to Have' }).click();
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.locator('.nd-save-blocked').waitFor();
  assert.match(await page.locator('.nd-save-blocked').innerText(), /save and reveal your Home Profile/);
  assert.equal(await confirmations(page), 0);
  await chip(page, 'Swimming pool', 'Nice to Have').waitFor();
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  const doc = await confirmed(page);
  assert.equal(doc.priorities.exterior.tiers.Pool, 'nice');
});

await check('returning buyer conflict: choose which change to keep, then confirm', async () => {
  await page.goto(`${base}/dev/discovery?state=conflict&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Choose which change to keep' }).waitFor();
  await page.getByText('Your confirmed preferences changed while you were in Discovery. Choose which budget to keep; the rest of your answers stay as they are.').waitFor();
  assert.equal(await page.locator('input[type=radio]:checked').count(), 0, 'nothing preselected');
  assert.equal(await page.getByRole('button', { name: 'Keep selected value' }).isDisabled(), true);
  assert.match(await page.locator('.nd-conflict').innerText(), /Confirmed Home Profile\s*\$650,000 · Firm[\s\S]*Discovery draft\s*\$700,000 · Flexible/);
  assert.equal(await confirmations(page), 0);
  await page.getByLabel(/Confirmed Home Profile/).check();
  await page.getByRole('button', { name: 'Keep selected value' }).click();
  await page.getByText(/Your choice is saved/).waitFor();
  assert.match(await page.locator('.nd-essentials-review').innerText(), /\$650,000[\s\S]*Firm/);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  const doc = await confirmed(page);
  assert.equal(doc.priorities.budget.value, '650000');
  assert.equal(doc.priorities.budget.tier, 'must');
});

await check('conflict: "Back to review" changes nothing', async () => {
  await page.goto(`${base}/dev/discovery?state=conflict&step=6`);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await page.getByText(/One change needs your choice/).waitFor();
  assert.equal(await confirmations(page), 0);
});

await check('co-buyer: their own journey to confirmation', async () => {
  await page.goto(`${base}/dev/discovery?state=cobuyer`);
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=1/);
  for (const next of [2, 3]) { await page.getByRole('button', { name: 'Skip for now' }).click(); await page.waitForURL(new RegExp(`step=${next}`)); }
  await page.getByRole('checkbox', { name: 'Eat-in kitchen or nook', exact: true }).check();
  for (const next of [4, 5, 6]) { await page.getByRole('button', { name: 'Skip for now' }).click(); await page.waitForURL(new RegExp(`step=${next}`)); }
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.getByRole('heading', { name: 'Your choices are confirmed.' }).waitFor();
  const doc = await confirmed(page);
  const eatIn = Object.entries(doc.priorities.features?.tiers || {}).find(([label]) => /eat-in/i.test(label));
  assert.equal(eatIn?.[1], 'important', 'their own pick, as an unsorted Fresh Pick');
});
await check('no page errors (desktop)', async () => { assert.deepEqual(errors, []); });
await page.close();

/* ------------------------------ phone ------------------------------ */

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
phone.setDefaultTimeout(10000);
await check('phone: the compact collection shows totals and expands in place', async () => {
  await phone.goto(`${base}/dev/discovery?state=returning&step=3`);
  const toggle = phone.getByRole('button', { name: /Home Collection/ });
  await toggle.waitFor();
  assert.match(await toggle.innerText(), /24 features · 4 Fresh Picks/);
  await toggle.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  // A large collection opens with Fresh Picks expanded and the levels collapsed.
  assert.equal(await levelToggle(phone, 'Must Have').getAttribute('aria-expanded'), 'false');
});
await check('phone: tap to move; the level opens to show it; totals update', async () => {
  await chip(phone, 'Swimming pool', 'Fresh Picks').tap();
  await phone.getByRole('button', { name: 'Move to Nice to Have' }).tap();
  await chip(phone, 'Swimming pool', 'Nice to Have').waitFor();
  assert.equal(await levelToggle(phone, 'Nice to Have').getAttribute('aria-expanded'), 'true');
  assert.match(await phone.getByRole('button', { name: /^Home Collection/ }).innerText(), /24 features · 3 Fresh Picks/);
});
await check('phone: remove and undo', async () => {
  await chip(phone, 'Large windows', 'Fresh Picks').tap();
  await phone.getByRole('button', { name: 'Remove from collection' }).tap();
  assert.match(await phone.getByRole('button', { name: /^Home Collection/ }).innerText(), /23 features/);
  await phone.locator('.nd-undo').getByRole('button', { name: 'Undo' }).tap();
  await chip(phone, 'Large windows', 'Fresh Picks').waitFor();
});
await check('phone: the collection stays open, levels as left, on the next step', async () => {
  await saved(phone);
  await phone.getByRole('button', { name: /^Continue/ }).tap();
  await phone.waitForURL(/step=4/);
  const toggle = phone.getByRole('button', { name: /^Home Collection/ });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await levelToggle(phone, 'Nice to Have').getAttribute('aria-expanded'), 'true');
  assert.equal(await levelToggle(phone, 'Must Have').getAttribute('aria-expanded'), 'false');
  await phone.getByRole('button', { name: 'Done' }).tap();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
});
await check('phone: photo cards three across; no horizontal overflow on any step', async () => {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await phone.goto(`${base}/dev/discovery?state=returning&step=${n}`);
    await phone.locator('.nd-title').waitFor();
    await phone.waitForFunction(() => !document.querySelector('.nd-skeleton'));
    await phone.waitForTimeout(300);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `step ${n}`);
  }
  await phone.goto(`${base}/dev/discovery?state=returning&step=3`);
  await phone.locator('.nd-card').first().waitFor();
  const tops = await phone.locator('.nd-group').first().locator('.nd-card').evaluateAll((nodes) => nodes.slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 1);
});
await check('phone: amenity chips use the short wording and keep the full name for assistive tech', async () => {
  await phone.goto(`${base}/dev/discovery?state=new&step=2`);
  await phone.getByText('Dining & nightlife').waitFor();
  await phone.getByRole('checkbox', { name: 'Restaurants and nightlife' }).tap();
  assert.equal(await phone.getByRole('checkbox', { name: 'Restaurants and nightlife' }).isChecked(), true);
  await phone.getByText('Add my own').waitFor();
});
await phone.close();

const small = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
small.setDefaultTimeout(10000);
await check('320px: two photo columns; settings stay three across; no overflow', async () => {
  await small.goto(`${base}/dev/discovery?state=returning&step=3`);
  await small.locator('.nd-card').first().waitFor();
  const tops = await small.locator('.nd-group').first().locator('.nd-card').evaluateAll((nodes) => nodes.slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 2, 'two columns at 320');
  await small.goto(`${base}/dev/discovery?state=returning&step=2`);
  await small.locator('.nd-cards[data-layout=settings] .nd-card').first().waitFor();
  const settings = await small.locator('.nd-cards[data-layout=settings] .nd-card').evaluateAll((nodes) => nodes.slice(0, 3).map((node) => Math.round(node.getBoundingClientRect().top)));
  assert.equal(new Set(settings).size, 1, 'three settings across');
  assert.equal(await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});
await small.close();

await browser.close();
console.log(results.join('\n'));
