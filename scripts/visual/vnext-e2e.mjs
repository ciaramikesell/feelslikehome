// Home Discovery VNext in a real browser, on the development preview.
//   npx next dev -p 3111, then: node scripts/visual/vnext-e2e.mjs [baseUrl]
// CHROMIUM_PATH may name a browser. Each journey is independent; all run at once.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = `${process.argv[2] || 'http://localhost:3111'}/dev/discovery-vnext`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const button = (page, name) => page.getByRole('button', { name });
const heading = (page, name) => page.getByRole('heading', { name }).waitFor();
const left = (page) => page.waitForFunction(() => document.documentElement.dataset.vnLeft).then((h) => h.jsonValue());
const fails = (page, on) => page.evaluate((value) => document.documentElement.toggleAttribute('data-vn-preview-fails', value), on);
const column = (page, level) => page.locator(`.vn-board [data-level=${level}]`);

const JOURNEYS = {
  async 'Full, from an empty start to My Homes'(page) {
    await page.goto(`${base}?state=new`);
    await heading(page, 'Let’s start with the basics.');
    await button(page, /Start Full/).click();
    await page.getByText('Choose what you’re looking for to continue.').waitFor();
    await page.getByLabel('Home to buy').check();
    const budget = page.getByLabel('Maximum budget');
    await budget.fill('lots');
    await button(page, /Start Full/).click();
    await page.getByText(/Enter a whole dollar amount/).waitFor();
    assert.equal(await budget.inputValue(), 'lots', 'what was typed stays');
    await budget.fill('650,000');
    await budget.blur();
    assert.equal(await budget.inputValue(), '$650,000');
    for (let i = 0; i < 4; i += 1) await button(page, 'Raise minimum bathrooms').click();
    await page.getByRole('group', { name: 'Minimum bathrooms' }).getByText('2.5+').waitFor();
    const capacity = page.getByRole('group', { name: /Garage capacity/ });
    await capacity.getByLabel('None', { exact: true }).check();
    assert.ok(await page.getByRole('group', { name: 'Garage type' }).getByLabel('Attached').isDisabled());
    await capacity.getByLabel('1.5').check();
    const basement = page.getByRole('group', { name: 'Basement' });
    await basement.getByLabel('Finished').check();
    await basement.getByLabel('Walkout').check();
    assert.deepEqual(await basement.locator('input:checked').evaluateAll((all) => all.map((i) => i.value)), ['finished', 'walkout']);
    await page.getByText('Places Important to Me').click();
    await button(page, 'Add a place').click();
    await page.getByLabel('Name').fill('Work');
    await page.getByLabel('Address or place').fill('100 Main Street');
    await button(page, 'Add place').click();
    await button(page, /Start Full/).click();

    await heading(page, 'What does home make room for?');
    for (const name of ['Working from Home', 'Crafting & Making Things', 'Raising a family']) await page.getByLabel(name).check();
    await button(page, /Continue/).click();

    await heading(page, 'What feels like home to you?');
    await page.getByText('0 selected').waitFor();
    assert.ok(await page.locator('.vn-suggested').count(), 'suggestions are marked');
    await page.getByLabel(/^Dedicated Home Office/).check();
    await page.getByLabel(/^Flexible Bonus Room/).check();
    const rooms = page.getByRole('region', { name: 'Functionality & Floor Plan' });
    await button(rooms, /More options.*2 suggested/).click();
    await rooms.getByLabel(/^Open-Concept Living/).check();
    await rooms.getByLabel(/^Defined Living Spaces/).check();
    assert.ok(await rooms.getByLabel(/^Open-Concept Living/).isChecked(), 'one home can have both');
    const yard = page.getByRole('region', { name: 'Indoor-Outdoor Living' });
    await yard.getByLabel(/^Fenced Yard/).check();
    await button(yard, /More options/).click();
    await yard.getByLabel(/^Unfenced Yard/).click();
    await heading(page, 'These don’t go together');
    await button(page, 'Switch, and remove Fenced Yard').click();
    assert.equal(await yard.getByLabel(/^Fenced Yard/).isChecked(), false);
    const kitchen = page.getByRole('region', { name: 'Kitchen & Dining' });
    await button(kitchen, 'Add your own').click();
    await kitchen.getByLabel(/Add your own/).fill('breakfast nook');
    await page.keyboard.press('Enter');
    assert.ok(await kitchen.getByLabel(/^Eat-in Kitchen/).isChecked(), 'an existing feature, not a duplicate');
    await button(kitchen, 'Add your own').click();
    await kitchen.getByLabel(/Add your own/).fill('Pizza oven');
    await page.keyboard.press('Enter');
    await button(kitchen, 'Remove Pizza oven').waitFor();
    await page.getByText('7 selected').waitFor();
    await button(page, /Continue/).click();

    await heading(page, 'Rank your priorities');
    assert.equal(await column(page, 'important').locator('.vn-chip').count(), 12, 'everything new starts in Important');
    assert.equal(await page.locator('.vn-chip', { hasText: /Working|Raising|Work$/ }).count(), 0, 'no answer or place is ranked');
    // Keyboard: open the sheet, choose a level, and focus is not lost to the page.
    await button(page, /^Pizza oven/).focus();
    await page.keyboard.press('Enter');
    await heading(page, 'Move preference');
    await page.locator('.vn-dialog').getByRole('button', { name: 'Must Have' }).press('Enter');
    await column(page, 'must').getByText('Pizza oven').waitFor();
    await button(page, 'Undo').click();
    await column(page, 'important').getByText('Pizza oven').waitFor();
    await button(page, /^Dedicated Home Office/).dragTo(column(page, 'must'));
    await column(page, 'must').getByText('Dedicated Home Office').waitFor();
    await button(page, /^Pizza oven/).click();
    await button(page, 'Remove preference').click();
    await page.getByText('Pizza oven removed.').waitFor();

    await page.goBack();
    await heading(page, 'What feels like home to you?');
    await page.goForward();
    await heading(page, 'Rank your priorities');
    await column(page, 'must').getByText('Dedicated Home Office').waitFor();
    await button(page, /Confirm preferences/).click();

    await heading(page, 'Creative Nest');
    assert.doesNotMatch(await page.locator('.vn-narrative').innerText(), /you chose|famil/i);
    const { confirmed, saved } = await page.evaluate(() => window.__vnPreview);
    assert.deepEqual([confirmed.budget, confirmed.bathsMin.value, confirmed.garageSpacesMin.value], [{ value: '650000', tier: 'important' }, '2.5', '1.5']);
    assert.doesNotMatch(JSON.stringify(confirmed), /raising-a-family|100 Main|creative-nest/, 'private answers stay out of the shared document');
    assert.equal(saved.places[0].label, 'Work');
    await button(page, /Go to My Homes/).click();
    assert.equal(await left(page), '/homes');
  },
  async 'Quick goes straight to My Homes, with no lifestyle step or suggestions'(page) {
    await page.goto(`${base}?state=quick&stage=selections`);
    await heading(page, 'What feels like home to you?');
    assert.equal(await page.locator('.vn-steps li').count(), 3);
    assert.equal(await page.locator('.vn-suggested, .vn-badge, .vn-tip').count(), 0);
    await button(page, /Continue/).click();
    await button(page, /Confirm preferences/).click();
    assert.equal(await left(page), '/homes');
  },
  async 'A failed save keeps the person and their answers where they are'(page) {
    await page.goto(`${base}?state=full&stage=selections`);
    await heading(page, 'What feels like home to you?');
    await fails(page, true);
    await page.getByLabel(/^Sunroom/).check();
    await button(page, /Continue/).click();
    await page.getByText(/couldn’t save your latest change/).waitFor();
    assert.ok(await page.getByLabel(/^Sunroom/).isChecked());
    await fails(page, false);
    await button(page, /Continue/).click();
    await column(page, 'important').getByText('Sunroom').waitFor();
    await fails(page, true);
    await button(page, /Confirm preferences/).click();
    await page.getByRole('alert').getByText(/Nothing has changed|couldn’t/).waitFor();
    await fails(page, false);
    await button(page, /Confirm preferences/).click();
    await heading(page, 'Creative Nest');
  },
  async 'A competing change is put to the person'(page) {
    await page.goto(`${base}?state=conflict&stage=rank`);
    await button(page, /Confirm preferences/).click();
    await heading(page, 'Which one should we keep?');
    assert.ok(await button(page, 'Keep this one').isDisabled());
    await page.getByLabel(/Chosen here/).check();
    await button(page, 'Keep this one').click();
    await page.getByText(/Your choice is saved/).waitFor();
    await button(page, /Confirm preferences/).click();
    await left(page);
    assert.equal(await page.evaluate(() => window.__vnPreview.confirmed.budget.value), '700000');
  },
  async 'Little to go on: the neutral result, and it survives reduced motion'(page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${base}?state=sparse&stage=rank`);
    await button(page, /Confirm preferences/).click();
    await heading(page, 'A vision in the making');
    assert.equal(await page.locator('.vn-themes').count(), 0);
    assert.deepEqual(await page.locator('.vn-cottage-light').first().evaluate((node) => [getComputedStyle(node).animationName, getComputedStyle(node).opacity]), ['none', '1']);
  },
  async 'Renting leaves for its own setup; Explore First is for co-buyers only'(page) {
    await page.goto(`${base}?state=new`);
    await page.getByLabel('Apartment to rent').check();
    assert.equal(await button(page, 'Explore First').count(), 0);
    await button(page, /Continue to rental setup/).click();
    assert.equal(await left(page), '/onboarding?from=discovery');
    await page.goto(`${base}?state=cobuyer`);
    await button(page, 'Explore First').click();
    assert.equal(await left(page), '/homes');
    assert.equal(await page.getByText('What are you looking for?').count(), 0);
  },
  async 'Home Profile: tabs, saving, cancelling, and a personality that only changes if kept'(page) {
    await page.goto(`${base}?screen=profile&state=profile`);
    await heading(page, 'Creative Nest');
    await button(page, 'See if my Home Personality has changed').click();
    await page.getByText('Your Home Personality still fits.').waitFor();
    await button(page, 'Edit lifestyle').click();
    for (const name of ['Working from Home', 'Crafting & Making Things', 'Gardening', 'Life with Pets']) await page.getByLabel(name).uncheck();
    for (const name of ['Hosting Outdoor Get-Togethers', 'Hosting Holidays & Parties']) await page.getByLabel(name).check();
    await button(page, /Save/).click();
    await heading(page, 'Creative Nest');
    await button(page, 'See if my Home Personality has changed').click();
    await page.getByText('Keep whichever feels right.').waitFor();
    await button(page, 'Keep the one I have').click();
    assert.equal(await page.locator('.vn-personality').count(), 1);
    await page.getByRole('tab', { name: 'My Vision' }).press('ArrowRight');
    await button(page, 'Edit basics').click();
    await button(page, 'Raise minimum bedrooms').click();
    await button(page, /Cancel/).click();
    await page.locator('.vn-facts').getByText('3+ bedrooms').waitFor();
    await button(page, 'Edit basics').click();
    await button(page, 'Raise minimum bedrooms').click();
    await button(page, /Save/).click();
    await page.locator('.vn-facts').getByText('4+ bedrooms').waitFor();
    await button(page, 'Edit features').click();
    await page.getByLabel(/^Fireplace/).check();
    await column(page, 'important').getByText('Fireplace').waitFor();
    await button(page, /Save/).click();
    await page.locator('.vn-ranked').getByText('Fireplace').waitFor();
  },
  async 'Quick buyers can add Your Life later; their priorities do not move'(page) {
    await page.goto(`${base}?screen=profile&state=quick-profile`);
    await button(page, 'Explore Your Life').click();
    await page.getByLabel('Crafting & Making Things').check();
    await button(page, /Save/).click();
    await button(page, 'Reveal my Home Personality').click();
    await heading(page, 'Creative Nest');
    await button(page, 'Keep it').click();
    await button(page, 'See if my Home Personality has changed').waitFor();
    await page.getByRole('tab', { name: 'My Priorities' }).click();
    assert.equal(await page.locator('.vn-ranked li').count(), 7);
  },

  async 'The install banner on an iPhone: elsewhere, never during Discovery'(page) {
    const banner = page.getByText('Add to your home screen');
    await page.goto(new URL('/', base).href);
    await banner.waitFor();
    await page.goto(`${base}?state=new`);
    await heading(page, 'Let’s start with the basics.');
    await banner.waitFor({ state: 'detached' });
    await page.goto(new URL('/', base).href);
    await banner.waitFor();
  },
};
const IPHONE = { viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' };

const results = await Promise.all(Object.entries(JOURNEYS).map(async ([name, run]) => {
  const context = await browser.newContext(name.includes('iPhone') ? IPHONE : { viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try { await run(page); assert.deepEqual(errors, []); console.log(`ok   ${name}`); return true; } catch (error) { console.log(`FAIL ${name}\n     ${String(error.stack).slice(0, 700)}`); return false; } finally { await context.close(); }
}));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
