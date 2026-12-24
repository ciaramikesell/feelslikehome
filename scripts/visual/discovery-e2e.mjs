// Home Discovery V9 — the introduction, Step 1 and navigation, against the
// development preview (/dev/discovery, in-memory draft). Usage, with
// `next dev` running: node scripts/visual/discovery-e2e.mjs [baseUrl]
// Covers: nothing preselected; renters handed to the existing setup; the
// shell (rail, steps, focus); all fields
// optional, invalid and fractional numbers; lot size in acres and square
// feet; the Yes / No questions; private places (add, edit, remove, a form
// left open); Back / Skip / Continue, browser history, refresh and resume;
// failed saves; and that none of it calls an address, routing or other API.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const step = (page) => new URL(page.url()).searchParams.get('step');
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split('\n').slice(0, 4).join(' | ')}`); process.exitCode = 1; }
};
const saved = (page) => page.getByText('Saved to your private draft').waitFor();
// Step 1's folded sections open where they are.
const unfold = async (page, title) => {
  const toggle = page.locator('.nd-disclosure-toggle', { hasText: title });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
};
const headingFocused = (page, text) => page.waitForFunction((title) => document.activeElement?.textContent === title, text);
const BASICS = 'Let’s start with the basics.';

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
// Everything requested except the app's own pages, code, pictures and web fonts.
const outside = [];
page.on('request', (request) => {
  const url = new URL(request.url());
  if ((url.origin !== new URL(base).origin && !/^fonts\./.test(url.hostname)) || url.pathname.startsWith('/api/')) outside.push(`${request.method()} ${url.origin}${url.pathname}`);
});

await check('introduction: nothing preselected; a choice is required', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  assert.equal(await page.locator('input[name=welcome-search]:checked').count(), 0);
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.getByText('Choose what you’re looking for to continue.').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.name), 'welcome-search');
  assert.equal(step(page), null);
});
for (const rental of ['Rent a home', 'Rent an apartment']) {
  await check(`introduction: "${rental}" continues in the existing rental setup, which starts with monthly rent`, async () => {
    await page.goto(`${base}/dev/discovery?state=new`);
    await page.getByLabel(rental).check();
    await page.getByText(/starting with your monthly rent/).waitFor();
    await page.getByRole('button', { name: /^Continue/ }).click();
    await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.ndPreviewLeft), '/onboarding?from=discovery');
  });
}
await check('introduction: Save a home first leaves for My Homes', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  await page.getByLabel('Buy a home').check();
  await page.getByRole('button', { name: 'Save a home first' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft);
  assert.match(await page.evaluate(() => document.documentElement.dataset.ndPreviewLeft), /^\/homes\?add=1/);
});
await check('Discover opens Step 1 in the shell, by keyboard: its heading is focused, the choice is kept', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  await page.getByLabel('Buy a home').focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: /Discover my preferences/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/step=1/);
  await headingFocused(page, BASICS);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(await page.getByLabel('Buy a home').isChecked(), true);
  const rail = page.getByRole('navigation', { name: 'Home Discovery steps' });
  assert.deepEqual(await rail.locator('.nd-step-name').evaluateAll((nodes) => nodes.map((node) => node.lastChild.textContent)), ['The Basics', 'What Matters', 'Rank Priorities']);
  assert.equal(await rail.locator('[aria-current=step]').innerText().then((text) => /The Basics/.test(text)), true);
  assert.equal(await rail.getByRole('button').count(), 0, 'a step not reached yet is not a button');
  assert.equal(await page.locator('.nd-rail .nd-wordmark, .nd-rail [class*=brand]').first().isVisible(), true);
});
await check('Step 1: every field starts blank, with no Firm / Flexible anywhere', async () => {
  const labels = ['Maximum budget', 'Minimum bedrooms', 'Minimum bathrooms', 'Minimum home square footage', 'Minimum lot size'];
  for (const label of labels) assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), '', label);
  assert.equal(await page.getByText(/\b(Firm|Flexible)\b/).count(), 0);
  assert.equal(await page.locator('.nd-disclosure input[type=radio]:checked').count(), 0);
  assert.deepEqual(await page.locator('.nd-segment input:checked').evaluateAll((nodes) => nodes.map((node) => `${node.name}:${node.value}`)), ['garage-capacity:any', 'basement:any', 'yard:any'], 'no preference anywhere');
  assert.equal(await page.getByText(/home type|layout|condition|single-family/i).count(), 0, 'not asked, not assumed');
});
await check('Step 1: invalid numbers are explained and not saved; fractions work where they mean something', async () => {
  await page.getByLabel('Minimum bedrooms').fill('2.5');
  await page.getByLabel('Minimum bedrooms').blur();
  await page.getByText('Enter a whole number, like 3.').waitFor();
  await page.getByLabel('Minimum bedrooms').fill('3');
  assert.equal(await page.getByText('Enter a whole number, like 3.').count(), 0);
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByLabel('Maximum budget').blur();
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  for (const [label, value] of [['Minimum bathrooms', '2.5']]) {
    await page.getByLabel(label).fill(value);
    await page.getByLabel(label).blur();
    assert.equal(await page.getByLabel(label).inputValue(), value);
  }
  assert.equal(await page.locator('.nd-field-error').count(), 0);
  await saved(page);
});
await check('Step 1: plus and minus: bedrooms by one, baths by a half; minus at the smallest clears', async () => {
  const beds = page.getByLabel('Minimum bedrooms');
  await page.getByRole('button', { name: 'More bedrooms' }).click();
  assert.equal(await beds.inputValue(), '4');
  await page.getByRole('button', { name: 'Fewer bedrooms' }).click();
  await page.getByRole('button', { name: 'More bathrooms' }).click();
  assert.equal(await page.getByLabel('Minimum bathrooms').inputValue(), '3');
  await page.getByRole('button', { name: 'Fewer bathrooms' }).click();
  await page.getByLabel('Minimum bathrooms').fill('1');
  await page.getByRole('button', { name: /Clear / }).click();
  assert.equal(await page.getByLabel('Minimum bathrooms').inputValue(), '', 'cleared: no requirement');
  await saved(page);
});
const pressed = (name) => page.locator(`input[name=${name}]:checked`).evaluateAll((nodes) => nodes.map((node) => node.value));
const seg = (name, value) => page.locator(`.nd-segment:has(input[name=${name}][value="${value}"])`);
await check('Step 1: garage capacity reveals the type; a type can be asked for on its own; keyboard works', async () => {
  assert.deepEqual(await page.locator('.nd-segment:has(input[name=garage-capacity])').allInnerTexts(), ['Any', 'None', '1', '1.5', '2', '2.5', '3+']);
  assert.equal(await page.locator('input[name=garage-type]').count(), 0);
  // The type alone, with no capacity.
  await page.getByRole('button', { name: 'Prefer attached or detached?' }).click();
  await page.waitForFunction(() => document.activeElement?.name === 'garage-type');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual([await pressed('garage-type'), await pressed('garage-capacity')], [['attached'], ['any']]);
  await seg('garage-type', 'any').click();
  await seg('garage-capacity', '1.5').click();
  assert.deepEqual(await page.locator('.nd-segment:has(input[name=garage-type])').allInnerTexts(), ['Either', 'Attached', 'Detached']);
  assert.deepEqual([await pressed('garage-capacity'), await pressed('garage-type')], [['1.5'], ['any']]);
  await saved(page);
});
await check('Step 1: None stands alone for garage and basement; leaving it by keyboard loses no garage type', async () => {
  await seg('garage-type', 'detached').click();
  await seg('garage-capacity', 'none').click();
  assert.deepEqual([await pressed('garage-capacity'), await page.locator('input[name=garage-type]').count()], [['none'], 0]);
  assert.equal(await page.getByRole('button', { name: 'Prefer attached or detached?' }).count(), 0);
  await page.keyboard.press('ArrowRight');
  assert.deepEqual([await pressed('garage-capacity'), await pressed('garage-type')], [['1'], ['detached']]);
  await seg('garage-type', 'any').click();
  await seg('garage-capacity', '1.5').click();
  for (const value of ['full', 'walkout', 'none']) await seg('basement', value).click();
  assert.deepEqual(await pressed('basement'), ['none']);
  await seg('basement', 'finished').click();
  assert.deepEqual(await pressed('basement'), ['finished']);
  await seg('basement', 'any').click();
  await saved(page);
});
await check('Step 1: basement choices combine and Any clears them; Unfenced excludes the fences', async () => {
  for (const value of ['full', 'finished', 'walkout']) await seg('basement', value).click();
  assert.deepEqual(await pressed('basement'), ['full', 'finished', 'walkout']);
  await seg('basement', 'any').click();
  assert.deepEqual(await pressed('basement'), ['any']);
  for (const value of ['fenced', 'privacy']) await seg('yard', value).click();
  assert.deepEqual(await pressed('yard'), ['fenced', 'privacy']);
  await seg('yard', 'unfenced').click();
  assert.deepEqual(await pressed('yard'), ['unfenced']);
  await seg('yard', 'any').click();
  assert.deepEqual(await pressed('yard'), ['any']);
  await saved(page);
});
await check('Step 1: each control fills its panel with equal segments of one height', async () => {
  const rows = await page.locator('.nd-segments').evaluateAll((nodes) => nodes.map((node) => {
    const boxes = [...node.children].map((child) => child.getBoundingClientRect());
    return { full: Math.round(node.getBoundingClientRect().width - node.closest('.nd-basics-features').getBoundingClientRect().width), widths: Math.max(...boxes.map((b) => b.width)) - Math.min(...boxes.map((b) => b.width)), height: Math.round(boxes[0].height) };
  }));
  assert.ok(rows.length >= 4 && rows.every((row) => row.full === 0 && row.widths < 1.5 && row.height >= 44), JSON.stringify(rows));
  assert.equal(new Set(rows.map((row) => row.height)).size, 1);
});
await check('Step 1: lot size in acres or square feet; changing the unit converts what is shown', async () => {
  const lot = page.getByLabel('Minimum lot size', { exact: true });
  const unit = page.getByLabel('Lot size unit');
  assert.equal(await unit.inputValue(), 'acres');
  await lot.fill('0.25');
  await page.getByText(/10,890 sq ft/).waitFor();
  await unit.selectOption('sqft');
  assert.equal(await lot.inputValue(), '10,890');
  await unit.selectOption('acres');
  assert.equal(await lot.inputValue(), '0.25', 'back exactly');
  await unit.selectOption('sqft');
  await lot.fill('8000');
  await lot.blur();
  assert.equal(await lot.inputValue(), '8,000');
  await saved(page);
});
await check('Step 1: the two Yes / No questions', async () => {
  await unfold(page, 'Your search team');
  const someone = page.getByRole('group', { name: 'Are you searching with someone?' });
  const realtor = page.getByRole('group', { name: 'Are you working with a Realtor?' });
  assert.deepEqual(await someone.locator('label').allInnerTexts(), ['Yes', 'No']);
  assert.deepEqual(await realtor.locator('label').allInnerTexts(), ['Yes', 'No']);
  await someone.getByLabel('Yes').check();
  await realtor.getByLabel('No').check();
  assert.equal(await page.getByText(/eventually|you’ll need a Realtor|not yet/i).count(), 0);
  await saved(page);
});
await check('Places: nothing to fill in until one is chosen; add, edit, remove; no drive time is invented', async () => {
  await unfold(page, 'Places that matter to you');
  assert.equal(await page.getByLabel('Address').count(), 0);
  await page.getByRole('button', { name: 'Work', exact: false }).first().click();
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Work');
  await page.waitForFunction(() => document.activeElement?.id === 'destination-address');
  await page.getByRole('button', { name: 'Add place' }).click();
  await page.getByText('Enter an address.').waitFor();
  await page.getByLabel('Address').fill('100 Main Street, Springfield');
  await page.getByLabel('Maximum drive').selectOption('30');
  await page.getByRole('button', { name: 'Add place' }).click();
  await page.getByText('Within 30 minutes').waitFor();
  await page.getByRole('button', { name: 'Edit Work' }).click();
  await page.getByLabel('Maximum drive').selectOption('45');
  await page.getByRole('button', { name: 'Save place' }).click();
  await page.getByText('Within 45 minutes').waitFor();
  await page.getByRole('button', { name: /Other/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Gym');
  await page.getByLabel('Address').fill('5 Elm Road');
  await page.keyboard.press('Enter');
  await page.getByText('No maximum drive').waitFor();
  await page.getByRole('button', { name: 'Remove Gym' }).click();
  assert.equal(await page.getByText('5 Elm Road').count(), 0);
  assert.equal(await page.getByText(/minutes away|\d+ min drive|aren’t available yet/).count(), 0);
  await page.getByText(/Only you can see these places/).waitFor();
  await saved(page);
});
await check('Places: leaving with a half-filled place keeps the buyer there; a finished one is kept; an untouched one closes', async () => {
  await page.getByRole('button', { name: /School/ }).click();
  await page.getByLabel('Maximum drive').selectOption('15');
  await page.locator('.nd-disclosure-toggle', { hasText: 'Places that matter' }).click(); // folded: Continue opens it again
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.getByText('Enter an address.').waitFor();
  assert.equal(step(page), '1');
  await page.waitForFunction(() => document.activeElement?.id === 'destination-address');
  await page.getByLabel('Address').fill('9 Oak Avenue');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=2/);
  await headingFocused(page, 'What feels like home to you?');
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForURL(/step=1/);
  await unfold(page, 'Places that matter to you');
  await page.getByText('9 Oak Avenue').waitFor();
  await page.getByRole('button', { name: /Family & friends/ }).click();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=2/);
});
await check('navigation: Back and the browser’s Back / Forward; answers stay', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=3/);
  await headingFocused(page, 'Which of these are dealbreakers?');
  await page.goBack(); await page.waitForURL(/step=2/);
  await page.goBack(); await page.waitForURL(/step=1/);
  await page.getByLabel('Maximum budget').waitFor();
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  assert.equal(await page.getByLabel('Minimum lot size', { exact: true }).inputValue(), '8,000', 'and the unit chosen');
  assert.match(await page.locator('.nd-disclosure-toggle', { hasText: 'Your search team' }).innerText(), /Searching together, no Realtor yet/);
  // The rail opens a step already reached.
  await page.getByRole('navigation', { name: 'Home Discovery steps' }).getByRole('button', { name: /What Matters/ }).click();
  await page.waitForURL(/step=2/);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForURL(/step=1/);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForURL((url) => !url.searchParams.get('step'));
  await headingFocused(page, 'Home looks a little different to everyone.');
});
await check('resume: Discover returns to where the buyer left off, including inside Step 3', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=3&part=bonuses`);
  await page.getByRole('heading', { name: 'Which of the remaining preferences would simply be nice to have?' }).waitFor();
  await page.waitForTimeout(900);
  await page.evaluate(() => window.history.pushState(null, '', '/dev/discovery?state=returning'));
  await page.getByRole('heading', { name: /Home looks a little different/ }).waitFor();
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=3&part=bonuses/);
});
await check('refresh: each screen opens on its own address; old six-step links still work', async () => {
  for (const [query, title] of [['step=1', BASICS], ['step=2', 'What feels like home to you?'], ['step=3', 'Which of these are dealbreakers?'],
    ['step=3&part=bonuses', 'Which of the remaining preferences would simply be nice to have?'], ['step=3&part=review', 'Here’s what home looks like to you.'], ['step=6', 'Which of these are dealbreakers?']]) {
    await page.goto(`${base}/dev/discovery?state=returning&${query}`);
    await page.getByRole('heading', { name: title }).waitFor();
  }
});
await check('Step 1, then "Rent": the way to the rental setup; choosing Buy brings them back with the answers', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=1`);
  await page.getByLabel('Maximum budget').waitFor();
  await page.getByLabel('Rent a home').check();
  assert.equal(await page.getByLabel('Maximum budget').count(), 0);
  await page.getByText(/Rentals have their own short setup/).waitFor();
  await page.getByLabel('Buy a home').check();
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  await page.getByLabel('Rent an apartment').check();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft === '/onboarding?from=discovery');
});
await check('co-buyer: not asked the kind of search or whether they search with someone', async () => {
  await page.goto(`${base}/dev/discovery?state=cobuyer`);
  assert.equal(await page.locator('input[name=welcome-search]').count(), 0);
  await page.getByText(/You’re searching with/).waitFor();
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=1/);
  await page.getByText(/You joined Jordan’s search/).waitFor();
  assert.equal(await page.locator('input[name=participation]').count(), 0);
  assert.equal(await page.locator('input[name=realtor]').count(), 2);
});
await check('no address, routing or other API request from any of it', async () => { assert.deepEqual(outside, []); });
await check('draft failure: explained, with Try again', async () => {
  await page.goto(`${base}/dev/discovery?state=error&step=1`);
  await page.getByText(/couldn’t open your private draft/).waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
});
await check('failed save: Back and Continue keep the buyer there, with answers and a retry', async () => {
  await page.goto(`${base}/dev/discovery?state=savefail&step=1`);
  await page.getByLabel('Maximum budget').waitFor();
  // Record every save status shown, to prove "Saved" never appears before a save succeeds.
  await page.evaluate(() => {
    window.__ndStatuses = [];
    new MutationObserver(() => { window.__ndStatuses.push(document.querySelector('.nd-save-status')?.textContent || ''); })
      .observe(document.querySelector('.nd-save-status').parentElement, { subtree: true, childList: true, characterData: true });
  });
  await page.getByLabel('Maximum budget').fill('650000');
  await page.locator('.nd-save-status[data-state=error]').waitFor();
  for (const name of ['Back', /^Continue/]) {
    await page.getByRole('button', { name }).click();
    await page.locator('.nd-save-blocked').waitFor();
    assert.equal(step(page), '1', `${name} stays on Step 1`);
    assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  }
  assert.equal(await page.locator('.nd-save-blocked').getAttribute('role'), 'alert');
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await page.waitForTimeout(400);
  assert.equal(step(page), '1');
  assert.ok(!(await page.evaluate(() => window.__ndStatuses)).some((text) => /Saved/.test(text)), 'never claims Saved while failing');
  // Leaving for the rental setup is held too, so nothing typed is lost.
  await page.getByLabel('Rent a home').check();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.locator('.nd-save-blocked').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ndPreviewLeft), undefined);
  await page.getByLabel('Buy a home').check();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForTimeout(500);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await page.waitForURL(/step=2/);
  await saved(page);
  assert.equal(await page.locator('.nd-save-blocked').count(), 0);
});
await check('failed save: closing the tab asks first while a change is unsaved', async () => {
  await page.goto(`${base}/dev/discovery?state=savefail&step=1`);
  await page.getByLabel('Minimum bathrooms').waitFor();
  await page.getByLabel('Minimum bathrooms').fill('2');
  await page.locator('.nd-save-status[data-state=error]').waitFor();
  const prompts = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(await prompts(), true);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-status[data-state=error]').getByRole('button', { name: 'Try again' }).click();
  await saved(page);
  assert.equal(await prompts(), false, 'no prompt once saved');
});
await check('no page errors', async () => { assert.deepEqual(errors, []); });
await page.close();

for (const [width, height] of [[320, 720], [390, 844]]) {
  const phone = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
  phone.setDefaultTimeout(10000);
  await check(`${width}px touch: a compact Step 1 with the compact progress, no rail; no overflow`, async () => {
    await phone.goto(`${base}/dev/discovery?state=new`);
    await phone.getByLabel('Buy a home').tap();
    await phone.getByRole('button', { name: /Discover my preferences/ }).tap();
    await phone.waitForURL(/step=1/);
    await headingFocused(phone, BASICS);
    assert.equal(await phone.locator('.nd-rail').isVisible(), false);
    assert.match(await phone.locator('.nd-progress-row').innerText(), /The Basics\s+Step 1 of 3/);
    await phone.locator('.nd-segment:has(input[name=garage-capacity][value="2.5"])').tap();
    for (const title of ['Places that matter to you', 'Your search team']) await unfold(phone, title);
    await phone.getByLabel('Minimum home square footage').tap();
    await phone.keyboard.type('1500');
    await phone.getByRole('button', { name: /Work/ }).tap();
    await phone.getByLabel('Address').fill('100 Main Street');
    const audit = await phone.evaluate(() => ({
      overflow: Math.max(document.documentElement.scrollWidth, window.innerWidth) - window.screen.width,
      small: [...document.querySelectorAll('.nd-basics button, .nd-basics select, .nd-basics input')].filter((node) => { const box = (node.closest('.nd-segment') || node).getBoundingClientRect(); return box.width && box.height < 43.5; }).map((node) => node.outerHTML.slice(0, 80)),
      zoom: [...document.querySelectorAll('.nd-basics input:not([type=radio]):not([type=checkbox]), .nd-basics select')].filter((node) => parseFloat(getComputedStyle(node).fontSize) < 16).length,
    }));
    assert.deepEqual(audit, { overflow: 0, small: [], zoom: 0 }, 'no overflow, 44px targets, 16px fields');
  });
  await phone.close();
}
await browser.close();
console.log(results.join('\n'));
