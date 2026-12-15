// Home Discovery V9 interaction check against the development preview
// (/dev/discovery, in-memory draft). Usage, with `next dev` running:
//   node scripts/visual/discovery-e2e.mjs [baseUrl]
// Covers: nothing preselected; Welcome requires a choice; renters are handed
// to the existing onboarding; Back/Forward and refresh-free step URLs;
// blank, invalid, flexible and firm numbers; lot size in square feet;
// keyboard-only radio choice; touch (tap) at 320px; draft restoration;
// failed saves holding Back/Skip/Continue, retry, and recovery.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const step = (page) => new URL(page.url()).searchParams.get('step');
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split('\n')[0]}`); process.exitCode = 1; }
};

// Desktop, keyboard and mouse.
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await check('welcome: nothing preselected, a choice is required', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  assert.equal(await page.locator('input[name=welcome-search]:checked').count(), 0);
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.getByText('Choose what you’re looking for to continue.').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.name), 'welcome-search');
  assert.equal(step(page), null);
});
await check('welcome: renters go to the existing onboarding, unchanged', async () => {
  await page.getByLabel('Rent a home').check();
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForFunction(() => document.documentElement.dataset.ndPreviewLeft);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ndPreviewLeft), '/onboarding?from=discovery');
});
await check('welcome → Step 1 by keyboard', async () => {
  await page.goto(`${base}/dev/discovery?state=new`);
  await page.getByLabel('Buy a home').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.getByLabel('Buy a home').isChecked(), true);
  await page.getByRole('button', { name: /Discover my preferences/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/step=1/);
  await page.getByRole('heading', { name: 'Set your search essentials.' }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1');
  assert.match(await page.locator('.nd-progress-row').innerText(), /Search essentials\s+Step 1 of 6/);
});
await check('Step 1: blank fields show no Firm/Flexible and nothing is selected', async () => {
  assert.equal(await page.locator('.nd-firmness').count(), 0);
  assert.equal(await page.locator('.nd input[type=radio]:checked').count(), 0);
});
await check('Step 1: invalid numbers are explained and not saved', async () => {
  await page.getByLabel('Minimum bedrooms').fill('2.5');
  await page.getByLabel('Minimum bedrooms').blur();
  await page.getByText('Enter a whole number, like 3.').waitFor();
  assert.equal(await page.locator('.nd-firmness').count(), 0);
  await page.getByLabel('Minimum bedrooms').fill('3');
  assert.equal(await page.getByText('Enter a whole number, like 3.').count(), 0);
});
await check('Step 1: Firm / Flexible appears with a valid value, none preselected', async () => {
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByLabel('Maximum budget').blur();
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  const group = page.getByRole('group', { name: 'Maximum budget: firm or flexible' });
  await group.waitFor();
  assert.equal(await group.locator('input:checked').count(), 0);
  await group.getByLabel('Firm').check();
  await page.getByRole('group', { name: 'Minimum bedrooms: firm or flexible' }).getByLabel('Flexible').check();
  await page.getByLabel('Minimum bathrooms').fill('2.5');
  await page.getByLabel('Minimum lot size').fill('8000');
  await page.getByLabel('Minimum lot size').blur();
  assert.equal(await page.getByLabel('Minimum lot size').inputValue(), '8,000');
  await page.getByLabel('Minimum garage capacity').fill('2');
  await page.getByLabel('With a co-buyer').check();
  await page.getByText('Saved to your private draft').waitFor();
});
await check('navigation: Continue, Skip, Back and browser Back/Forward', async () => {
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.waitForURL(/step=2/);
  assert.match(await page.locator('.nd-progress-row').innerText(), /Neighborhood\s+Step 2 of 6/);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(/step=3/);
  await page.goBack(); await page.waitForURL(/step=2/);
  await page.goBack(); await page.waitForURL(/step=1/);
  // The draft is kept across screens.
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  assert.equal(await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').isChecked(), true);
  assert.equal(await page.getByLabel('Minimum lot size').inputValue(), '8,000');
  assert.equal(await page.getByLabel('With a co-buyer').isChecked(), true);
  await page.goForward(); await page.waitForURL(/step=2/);
  await page.getByRole('button', { name: /Back/ }).click();
  await page.waitForURL(/step=1/);
  await page.getByRole('button', { name: /Back/ }).click();
  await page.waitForURL((url) => !url.searchParams.get('step'));
  await page.getByRole('heading', { name: /Home looks a little different/ }).waitFor();
});
await check('progress: six steps, Final review last; Back from review returns to Step 5', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=6`);
  await page.getByRole('heading', { name: 'Your home is taking shape.' }).waitFor();
  assert.equal(await page.locator('.nd-progress-segment').count(), 6);
  assert.match(await page.locator('.nd-progress-row').innerText(), /Final review\s+Step 6 of 6/);
  await page.getByRole('button', { name: /Back/ }).click();
  await page.waitForURL(/step=5/);
  assert.match(await page.locator('.nd-progress-row').innerText(), /Character & outdoor living\s+Step 5 of 6/);
});
await check('returning buyer: confirmed values show with their firmness; collection expands in place', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=1`);
  await page.getByLabel('Maximum budget').waitFor();
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  assert.equal(await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').isChecked(), true);
  assert.equal(await page.getByRole('group', { name: 'Minimum bathrooms: firm or flexible' }).getByLabel('Flexible').isChecked(), true);
  await page.evaluate(() => window.scrollTo(0, 400));
  const before = await page.evaluate(() => window.scrollY);
  await page.getByRole('button', { name: /Home Collection/ }).click();
  assert.equal(await page.getByRole('button', { name: /Home Collection/ }).getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => window.scrollY), before, 'scroll position is kept');
  await page.getByRole('region', { name: 'Fresh Picks, 4' }).waitFor();
});
await check('draft restoration: Discover resumes at the saved step', async () => {
  await page.goto(`${base}/dev/discovery?state=returning&step=4`);
  await page.getByRole('heading', { name: 'Make it work for you.' }).waitFor();
  await page.waitForTimeout(900);
  // Back to the Welcome in the same session (no reload), then Discover.
  await page.evaluate(() => window.history.pushState(null, '', '/dev/discovery?state=returning'));
  await page.getByRole('heading', { name: /Home looks a little different/ }).waitFor();
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=4/);
  await page.getByRole('heading', { name: 'Make it work for you.' }).waitFor();
});
await check('co-buyer: not asked the kind of search or the co-buyer question', async () => {
  await page.goto(`${base}/dev/discovery?state=cobuyer`);
  assert.equal(await page.locator('input[name=welcome-search]').count(), 0);
  await page.getByText(/You’re searching with/).waitFor();
  await page.getByRole('button', { name: /Discover my preferences/ }).click();
  await page.waitForURL(/step=1/);
  assert.equal(await page.locator('input[name=participation]').count(), 0);
  await page.getByText(/you joined Jordan’s search/).waitFor();
  assert.equal(await page.locator('input[name=realtor]').count(), 2);
});
await check('draft failure: explained, with Try again', async () => {
  await page.goto(`${base}/dev/discovery?state=error&step=1`);
  await page.getByText(/couldn’t open your private draft/).waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
});
await check('failed save: Back, Skip and Continue keep the buyer on the step, with answers and a retry', async () => {
  await page.goto(`${base}/dev/discovery?state=savefail&step=1`);
  await page.getByLabel('Maximum budget').waitFor();
  // Record every save status shown, to prove "Saved" never appears before a save succeeds.
  await page.evaluate(() => {
    window.__ndStatuses = [];
    const target = document.querySelector('.nd-save-status');
    new MutationObserver(() => { window.__ndStatuses.push(document.querySelector('.nd-save-status')?.textContent || ''); })
      .observe(target.parentElement, { subtree: true, childList: true, characterData: true });
  });
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').check();
  await page.locator('.nd-save-status[data-state=error]').waitFor();
  for (const name of [/Back/, 'Skip for now', /^Continue/]) {
    await page.getByRole('button', { name }).click();
    await page.locator('.nd-save-blocked').waitFor();
    assert.equal(step(page), '1', `${name} stays on Step 1`);
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Set your search essentials.');
    assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000', 'the unsaved answer is still on screen');
    assert.equal(await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').isChecked(), true);
  }
  assert.match(await page.locator('.nd-save-blocked').innerText(), /still on this step[\s\S]*try again to save and continue/i);
  assert.equal(await page.locator('.nd-save-blocked').getAttribute('role'), 'alert');
  // Retrying while saves still fail stays put.
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await page.waitForTimeout(400);
  assert.equal(step(page), '1');
  await page.locator('.nd-save-blocked').waitFor();
  assert.ok(!(await page.evaluate(() => window.__ndStatuses)).some((text) => /Saved/.test(text)), 'never claims Saved while failing');
  // Recovery: the connection is back; Try again saves, then continues to Step 2.
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Try again' }).click();
  await page.waitForURL(/step=2/);
  await page.getByText('Saved to your private draft').waitFor();
  assert.equal(await page.locator('.nd-save-blocked').count(), 0);
  // The saved answers come back with the screen.
  await page.getByRole('button', { name: /Back/ }).click();
  await page.waitForURL(/step=1/);
  assert.equal(await page.getByLabel('Maximum budget').inputValue(), '650,000');
  assert.equal(await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Firm').isChecked(), true);
});
await check('failed save: the status Try again saves in place; navigation then works', async () => {
  await page.goto(`${base}/dev/discovery?state=savefail&step=1`);
  await page.getByLabel('Minimum bedrooms').waitFor();
  await page.getByLabel('Minimum bedrooms').fill('3');
  await page.locator('.nd-save-status[data-state=error]').waitFor();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.locator('.nd-save-blocked').waitFor();
  assert.equal(step(page), '1', 'Back is held');
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  // A later edit retries in the background; once saved the warning clears.
  await page.getByLabel('Minimum bedrooms').fill('4');
  await page.getByText('Saved to your private draft').waitFor();
  assert.equal(await page.locator('.nd-save-blocked').count(), 0);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(/step=2/);
});
await check('failed save: closing the tab asks first while a change is unsaved', async () => {
  await page.goto(`${base}/dev/discovery?state=savefail&step=1`);
  await page.getByLabel('Minimum bathrooms').waitFor();
  await page.getByLabel('Minimum bathrooms').fill('2');
  await page.locator('.nd-save-status[data-state=error]').waitFor();
  const cancelled = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(cancelled, true);
  await page.evaluate(() => document.documentElement.removeAttribute('data-nd-preview-save-fails'));
  await page.locator('.nd-save-status[data-state=error]').getByRole('button', { name: 'Try again' }).click();
  await page.getByText('Saved to your private draft').waitFor();
  const after = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(after, false, 'no prompt once saved');
});
await page.close();

// Phone, touch.
const phone = await browser.newPage({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
await check('320px touch: tap through Welcome to Step 1 without overflow', async () => {
  await phone.goto(`${base}/dev/discovery?state=new`);
  await phone.getByLabel('Buy a home').tap();
  await phone.getByRole('button', { name: /Discover my preferences/ }).tap();
  await phone.waitForURL(/step=1/);
  await phone.getByLabel('Minimum square footage').tap();
  await phone.keyboard.type('1500');
  await phone.getByRole('group', { name: 'Minimum square footage: firm or flexible' }).getByLabel('Flexible').tap();
  assert.equal(await phone.getByRole('group', { name: 'Minimum square footage: firm or flexible' }).getByLabel('Flexible').isChecked(), true);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});
await phone.close();
await browser.close();
console.log(results.join('\n'));
