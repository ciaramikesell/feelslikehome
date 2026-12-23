// Home Discovery V9 — work package C: the permanent Home Profile, end to end,
// against the development preview (/dev/profile: deterministic fixtures, an
// in-memory compare-and-swap store with the same pure rules as the database
// path). Usage, with `next dev` running:
//   node scripts/visual/profile-e2e.mjs [baseUrl]
// Covers: the reveal after Discovery; returning, empty ("Save a home first"),
// unfinished-Discovery and co-buyer states; personalization; essentials edit,
// Firm/Flexible, blank = no requirement, Cancel; location and private
// destinations; the collection (add from the catalog, custom wording, dedupe,
// keyboard, drag and drop, phone tap-to-move, removal and undo, 40 features);
// one section at a time; failed save and retry; a lost response recovered;
// conflicts (competing and non-competing); the Search Team; no dead buttons.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.argv[2] || 'http://localhost:3000';
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.message.split("\n").slice(0, 4).join(" ")}`); process.exitCode = 1; }
};
const chip = (page, label, bucket) => page.getByRole('button', { name: new RegExp(`^${label}(, your own feature)?, in ${bucket}\\. Move or remove$`) });
const region = (page, name) => page.locator(`.nd-bucket[aria-label^="${name},"]`);
const stored = (page) => page.evaluate(() => window.__flhPreviewProfile);
const writes = (page) => page.evaluate(() => Number(document.documentElement.dataset.ndPreviewWrites || 0));
const left = (page) => page.evaluate(() => document.documentElement.dataset.ndPreviewLeft || null);
const setFlag = (page, name, on = true) => page.evaluate(([n, v]) => (v ? document.documentElement.setAttribute(n, '') : document.documentElement.removeAttribute(n)), [name, on]);
const savedNote = (page) => page.getByText('Saved. Match now uses these preferences.');
const errors = [];
async function open(state, viewport = { width: 1280, height: 900 }) {
  const page = await browser.newPage({ viewport, hasTouch: viewport.width < 768 });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(`${state}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`${state}: ${message.text()}`); });
  await page.goto(`${base}/dev/profile?state=${state}`, { waitUntil: 'networkidle' });
  return page;
}

/* -------------------------------- the reveal -------------------------------- */

let page = await open('revealed');

await check('reveal: name, description, one photo, Save a home, the Unknown explanation; dismissible', async () => {
  assert.equal(await page.locator('h1').innerText(), 'The gathering place');
  assert.match(await page.locator('.nd-profile-description').innerText(), /^A home with room to .+\.$/);
  assert.equal(await page.locator('.nd-profile-photo img').count(), 1);
  await page.getByText('A little inspiration for your search. This home is not a listing.').waitFor();
  await page.getByText(/Unknown never counts against a home/).waitFor();
  const text = await page.locator('.nd-profile-hero').innerText();
  assert.doesNotMatch(text, /\d+\s?%/, 'no percentages');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await page.getByText(/Unknown never counts against a home/).count(), 0);
  await page.getByRole('button', { name: /Save a home/ }).click();
  assert.equal(await left(page), '/homes?add=1');
});

await check('reveal: "Why this name?" explains the rule, not a score', async () => {
  await page.getByText('Why this name?').click();
  await page.getByText(/weighted by level/).waitFor();
  await page.getByText(/never changes your Match/).waitFor();
});

await check('secondary actions: touring guide and sharing are labelled "Coming later", not buttons', async () => {
  for (const name of ['My touring guide: coming later', 'Share my Home Profile: coming later']) {
    const soon = page.getByLabel(name);
    assert.equal(await soon.count(), 1);
    assert.equal(await soon.evaluate((node) => node.tagName), 'SPAN');
  }
  assert.equal(await page.getByRole('link', { name: /share/i }).count(), 0, 'no public link');
});
await page.close();

/* ------------------------------ returning buyer ------------------------------ */

page = await open('returning');

await check('returning: every section shows confirmed values; Discovery is optional', async () => {
  assert.match(await page.locator('.nd-profile-essentials').innerText(), /\$650,000[\s\S]*Must Have/);
  await page.getByText('Small town · Lakeside').waitFor();
  await page.getByText(/Only you can see these places/).waitFor();
  await chip(page, 'Walk-in pantry', 'Important').waitFor();
  assert.equal(await page.locator('.nd-bucket[aria-label^="Fresh Picks"]').count(), 0, 'no Fresh Picks tier');
  await page.getByRole('button', { name: 'Walk through Home Discovery again' }).click();
  assert.equal(await left(page), '/dev/discovery?step=1');
});

await check('essentials: Cancel changes nothing', async () => {
  const before = await writes(page);
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Maximum budget', { exact: true }).fill('900000');
  await page.getByRole('button', { name: 'Cancel' }).click();
  assert.match(await page.locator('.nd-profile-essentials').innerText(), /\$650,000/);
  assert.equal(await writes(page), before);
});

await check('essentials: a level and a blank are saved as such; Match uses them', async () => {
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Maximum budget', { exact: true }).fill('700000');
  await page.getByLabel('How much maximum budget matters').selectOption('important');
  await page.getByLabel('Minimum home square footage', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await savedNote(page).waitFor();
  const doc = await stored(page);
  assert.deepEqual(doc.priorities.budget, { value: '700000', tier: 'important' });
  assert.ok(!doc.priorities.sqftTarget?.value, 'blank = no requirement');
  assert.match(await page.locator('.nd-profile-essentials').innerText(), /\$700,000[\s\S]*Important/);
});

await check('one section at a time: other Edit buttons step aside while editing', async () => {
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  assert.equal(await page.getByRole('button', { name: 'Edit location preferences' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Add feature/ }).count(), 0);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Edit location preferences' }).waitFor();
});

await check('location: settings and destinations; private, unscored', async () => {
  await page.getByRole('button', { name: 'Edit location preferences' }).click();
  await page.locator('.nd-cards[data-layout=settings]').getByRole('checkbox', { name: 'Suburban', exact: true }).check();
  await page.getByRole('button', { name: 'Remove Family' }).click();
  await page.getByRole('button', { name: /Other/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('School');
  await page.getByLabel('Address').fill('12 Oak Lane');
  await page.getByLabel('Maximum drive').selectOption('15');
  await page.getByRole('button', { name: 'Add place' }).click();
  await page.getByRole('button', { name: 'Save location' }).click();
  await savedNote(page).waitFor();
  const doc = await stored(page);
  assert.deepEqual([...doc.priorities.discoveryContext.neighborhoodSettings].sort(), ['lakeside', 'small_town', 'suburban']);
  assert.deepEqual(doc.privateContext.importantDestinations.map((d) => d.label), ['Work', 'School']);
  assert.ok(!JSON.stringify(doc.priorities).includes('Oak Lane'), 'destinations never enter the shared document');
  assert.match(await page.locator('.nd-profile-location').innerText(), /School/);
});

await check('collection: add from the catalog lands in Important; dedupe; custom wording kept', async () => {
  await page.getByRole('button', { name: /Add feature/ }).click();
  await page.getByRole('heading', { name: 'Add features' }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Mudroom', exact: true }).count(), 0, 'Mudroom stays behind its gate');
  await page.getByRole('checkbox', { name: 'Fireplace', exact: true }).waitFor();
  assert.equal(await page.getByRole('checkbox', { name: 'Fireplace', exact: true }).isChecked(), true, 'already in the collection');
  await page.getByRole('checkbox', { name: 'Laundry room', exact: true }).check();
  await chip(page, 'Laundry room', 'Important').waitFor();
  await page.getByRole('button', { name: 'Add something that’s missing' }).click();
  await page.getByLabel('Describe a feature you’d love').fill('A sunny reading nook');
  await page.getByLabel('Describe a feature you’d love').press('Enter');
  await chip(page, 'A sunny reading nook', 'Important').waitFor();
  await page.getByRole('button', { name: 'Add something that’s missing' }).click();
  await page.getByLabel('Describe a feature you’d love').fill('walk-in pantry');
  await page.getByLabel('Describe a feature you’d love').press('Enter');
  assert.equal(await page.getByRole('button', { name: /^Walk-in pantry, in/ }).count(), 1, 'deduplicated');
});

await check('collection: keyboard move, drag and drop, removal with undo; then saved once', async () => {
  await chip(page, 'A sunny reading nook', 'Important').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('group', { name: 'Move or remove A sunny reading nook' }).getByRole('button', { name: 'Move to Nice to Have' }).focus();
  await page.keyboard.press('Enter');
  await chip(page, 'A sunny reading nook', 'Nice to Have').waitFor();
  // Start the drag clear of the sticky masthead, as a person would.
  await region(page, 'Must Have').evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - 140));
  await chip(page, 'Walk-in pantry', 'Important').dragTo(region(page, 'Must Have'));
  await chip(page, 'Walk-in pantry', 'Must Have').waitFor();
  await chip(page, 'Fireplace', 'Important').click();
  await page.getByRole('group', { name: 'Move or remove Fireplace' }).getByRole('button', { name: 'Remove' }).click();
  assert.equal(await page.getByRole('button', { name: /^Fireplace, in/ }).count(), 0);
  await page.locator('.nd-undo').getByRole('button', { name: 'Undo' }).click();
  await chip(page, 'Fireplace', 'Important').waitFor();
  await chip(page, 'Space for gardening', 'Nice to Have').click();
  await page.getByRole('group', { name: 'Move or remove Space for gardening' }).getByRole('button', { name: 'Remove' }).click();
  const before = await writes(page);
  await page.getByRole('button', { name: 'Save collection' }).click();
  await savedNote(page).waitFor();
  assert.equal(await writes(page), before + 1);
  const tiers = (await stored(page)).priorities;
  const all = { ...tiers.features.tiers, ...tiers.exterior.tiers };
  assert.equal(all['Walk-in Pantry'], 'must');
  assert.equal(all.Fireplace, 'important');
  assert.equal(all['A sunny reading nook'], 'nice', 'custom wording kept');
  assert.ok(!all['Garden Space'] || all['Garden Space'] === 'dontcare', 'removed, not disliked');
  assert.ok(!JSON.stringify(tiers).includes('"avoid"'), 'no negative preference');
});

await check('failed save: work kept, nothing changed, retry succeeds', async () => {
  await setFlag(page, 'data-nd-preview-save-fails');
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Minimum bedrooms', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await page.getByText(/We couldn’t save your changes. Nothing has changed/).waitFor();
  assert.equal(await page.getByLabel('Minimum bedrooms', { exact: true }).inputValue(), '4');
  assert.equal((await stored(page)).priorities.bedsMin.value, '3');
  await setFlag(page, 'data-nd-preview-save-fails', false);
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await savedNote(page).waitFor();
  assert.equal((await stored(page)).priorities.bedsMin.value, '4');
});

await check('lost response: recovered on its own, saved once', async () => {
  await setFlag(page, 'data-nd-preview-save-response-lost');
  const before = await writes(page);
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Minimum bathrooms', { exact: true }).fill('3');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await page.getByText('Already saved. Match uses these preferences.').waitFor();
  assert.equal(await writes(page), before + 1, 'one write');
  assert.equal((await stored(page)).priorities.bathsMin.value, '3');
});

await check('lost response and the connection stays down: "may already be saved"; the retry never saves twice', async () => {
  await setFlag(page, 'data-nd-preview-save-response-lost');
  await setFlag(page, 'data-nd-preview-offline-after-loss');
  const before = await writes(page);
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Minimum bathrooms', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await page.getByText(/We couldn’t hear back, so your changes may already be saved/).waitFor();
  assert.equal(await page.getByLabel('Minimum bathrooms', { exact: true }).inputValue(), '2', 'the edit is still here');
  await setFlag(page, 'data-nd-preview-offline-after-loss', false);
  await setFlag(page, 'data-nd-preview-save-fails', false);
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await page.getByText('Already saved. Match uses these preferences.').waitFor();
  assert.equal(await writes(page), before + 1, 'no second write');
});

await check('concurrent edit, different preference: merged, nothing overwritten', async () => {
  await setFlag(page, 'data-nd-preview-other-edit-elsewhere');
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Maximum budget', { exact: true }).fill('710000');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await savedNote(page).waitFor();
  const doc = (await stored(page)).priorities;
  assert.equal(doc.budget.value, '710000');
  assert.equal(doc.features.tiers.Fireplace, 'must', 'the other tab’s change survives');
  await setFlag(page, 'data-nd-preview-other-edit-elsewhere', false);
});

await check('concurrent edit, same preference: the buyer chooses; nothing silently overwritten', async () => {
  await setFlag(page, 'data-nd-preview-edit-elsewhere');
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Maximum budget', { exact: true }).fill('720000');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await page.getByText('Choose which change to keep').waitFor();
  assert.equal((await stored(page)).priorities.budget.value, '700000', 'not overwritten while choosing');
  await setFlag(page, 'data-nd-preview-edit-elsewhere', false);
  await page.getByRole('radio', { name: /Your edit/ }).check();
  await page.getByRole('button', { name: 'Keep selected value' }).click();
  await page.getByText('Your choice is noted. Save to keep your changes.').waitFor();
  assert.equal((await stored(page)).priorities.budget.value, '700000', 'nothing saved until the explicit save');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await savedNote(page).waitFor();
  assert.equal((await stored(page)).priorities.budget.value, '720000');
});
await page.close();

/* -------------------------------- other states ------------------------------- */

await check('empty ("Save a home first"): neutral name, invitations, no forced Discovery', async () => {
  page = await open('empty');
  assert.equal(await page.locator('h1').innerText(), 'A home that’s taking shape');
  await page.getByText(/Your Home Collection is empty/).waitFor();
  await page.getByText(/Nothing set yet/).waitFor();
  await page.getByRole('button', { name: 'Discover my preferences' }).click();
  assert.equal(await left(page), '/dev/discovery?step=1');
  await page.getByRole('button', { name: /Add feature/ }).click();
  await page.getByRole('checkbox', { name: 'Home office', exact: true }).check();
  await page.getByRole('button', { name: 'Save collection' }).click();
  await savedNote(page).waitFor();
  assert.equal((await stored(page)).priorities.features.tiers['Home office'], 'important');
  await page.close();
});

await check('few features: the neutral wording, never a forced category', async () => {
  page = await open('few');
  assert.equal(await page.locator('h1').innerText(), 'A home that’s taking shape');
  await page.close();
});

await check('unfinished Discovery: kept private and resumable; destinations wait for it', async () => {
  page = await open('draft');
  await page.getByText('You have a Home Discovery in progress.').waitFor();
  await page.getByRole('button', { name: 'Edit location preferences' }).click();
  await page.getByRole('button', { name: 'Remove Work' }).click();
  await page.getByRole('button', { name: 'Save location' }).click();
  await page.getByText(/You have a Home Discovery in progress, and it holds your important destinations too/).waitFor();
  assert.equal((await stored(page)).privateContext.importantDestinations.length, 2, 'nothing replaced');
  await page.locator('.nd-save-blocked').getByRole('button', { name: 'Continue Discovery' }).click();
  assert.equal(await left(page), '/dev/discovery?step=2');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Minimum bedrooms', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Save essentials' }).click();
  await savedNote(page).waitFor();
  await page.close();
});

await check('co-buyer: their own profile; the team shows who they search with', async () => {
  page = await open('cobuyer');
  await page.getByText('Searching with').waitFor();
  await page.getByText('Jordan (sample)').waitFor();
  await page.getByText('Co-buyers have their own Home Profiles and Match results.', { exact: false }).waitFor();
  await page.close();
});

await check('team: co-buyer and Realtor connected; Manage opens the existing people sheet', async () => {
  page = await open('team');
  await page.getByText('Sam (sample)').waitFor();
  await page.getByText(/Alex Rivera \(sample\) · suggests homes; can’t change your preferences/).waitFor();
  await page.getByRole('button', { name: 'Manage' }).first().click();
  await page.getByRole('dialog').waitFor();
  await page.close();
});

await check('pending Realtor invitation (returning)', async () => {
  page = await open('returning');
  await page.getByText('Invitation pending').waitFor();
  await page.close();
});

await check('large (40 features, long names): no horizontal overflow on a phone', async () => {
  page = await open('large', { width: 320, height: 720 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `overflow ${overflow}px`);
  await page.close();
});

/* --------------------------------- on a phone -------------------------------- */

await check('phone: tap-to-move, folded levels, sticky save bar; scroll position kept', async () => {
  page = await open('returning', { width: 375, height: 812 });
  const toggle = region(page, 'Nice to Have').locator('.nd-bucket-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await chip(page, 'Dedicated dining room', 'Nice to Have').scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => window.scrollY);
  await chip(page, 'Dedicated dining room', 'Nice to Have').tap();
  await page.getByRole('group', { name: 'Move or remove Dedicated dining room' }).getByRole('button', { name: 'Move to Must Have' }).tap();
  await chip(page, 'Dedicated dining room', 'Must Have').waitFor();
  assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - y) < 400, 'no jump to the top');
  const bar = page.locator('.nd-profile-sticky');
  await bar.waitFor();
  assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'sticky');
  await page.getByRole('button', { name: 'Save collection' }).tap();
  await savedNote(page).waitFor();
  assert.equal((await stored(page)).priorities.features.tiers['Formal Dining Room'], 'must');
  await page.close();
});

/* ------------- private destinations: two tabs (two devices), failures ------------- */

// Two tabs of one browser profile share the preview's store (?shared=1), so
// they behave as two devices of the same buyer, each with the page it loaded.
async function twoTabs() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tab = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(`shared: ${error.message}`));
    await page.goto(`${base}/dev/profile?state=returning&shared=1`, { waitUntil: 'networkidle' });
    return page;
  };
  const a = await tab();
  const b = await tab();
  return { a, b, close: () => context.close() };
}
const editLocation = (page) => page.getByRole('button', { name: 'Edit location preferences' }).click();
const addDestination = async (page, name, address, minutes) => {
  await page.getByRole('button', { name: /Other/ }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Address').fill(address);
  if (minutes) await page.getByLabel('Maximum drive').selectOption(String(minutes));
  await page.getByRole('button', { name: 'Add place' }).click();
};
const editMinutes = async (page, name, minutes) => {
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  await page.getByLabel('Maximum drive').selectOption(String(minutes));
  await page.getByRole('button', { name: 'Save place' }).click();
};
const saveLocation = (page) => page.getByRole('button', { name: 'Save location' }).click();
const privateLabels = async (page) => ((await stored(page)).privateContext.importantDestinations || []).map((entry) => entry.label);

await check('two tabs add different destinations: both kept', async () => {
  const { a, b, close } = await twoTabs();
  await editLocation(a); await addDestination(a, 'School', '12 Oak Lane', 15);
  await editLocation(b); await addDestination(b, 'Gym', '5 Elm Road');
  await saveLocation(b); await savedNote(b).waitFor();
  await saveLocation(a); await savedNote(a).waitFor();
  assert.deepEqual(await privateLabels(a), ['Work', 'Family', 'Gym', 'School']);
  await a.getByText('Gym within', { exact: false }).count();
  assert.match(await a.locator('.nd-profile-location').innerText(), /Gym[\s\S]*School|School[\s\S]*Gym/, 'the merged list is shown');
  await close();
});

await check('two tabs edit the same destination: an explicit choice; nothing written until the buyer saves', async () => {
  const { a, b, close } = await twoTabs();
  await editLocation(a); await editMinutes(a, 'Work', 45);
  await editLocation(b); await editMinutes(b, 'Work', 60);
  await saveLocation(b); await savedNote(b).waitFor();
  await saveLocation(a);
  await a.getByText('Choose which change to keep').waitFor();
  await a.getByText('Work · 200 Main Street · within 60 minutes').waitFor();
  await a.getByText('Work · 200 Main Street · within 45 minutes').waitFor();
  assert.equal((await stored(a)).privateContext.importantDestinations[0].maxDriveMinutes, 60);
  await a.getByRole('radio', { name: /Your edit/ }).check();
  await a.getByRole('button', { name: 'Keep selected value' }).click();
  await a.getByText('Your choice is noted. Save to keep your changes.').waitFor();
  assert.equal((await stored(a)).privateContext.importantDestinations[0].maxDriveMinutes, 60, 'still nothing written');
  await saveLocation(a); await savedNote(a).waitFor();
  assert.equal((await stored(a)).privateContext.importantDestinations[0].maxDriveMinutes, 45);
  await close();
});

await check('one tab removes a destination while another edits it: a choice, shown as "Removed"', async () => {
  const { a, b, close } = await twoTabs();
  await editLocation(a); await a.getByRole('button', { name: 'Remove Work' }).click();
  await editLocation(b); await editMinutes(b, 'Work', 60);
  await saveLocation(b); await savedNote(b).waitFor();
  await saveLocation(a);
  await a.getByText('Choose which change to keep').waitFor();
  await a.locator('.nd-conflict-value', { hasText: 'Removed' }).waitFor();
  await a.getByRole('radio', { name: /Saved elsewhere/ }).check();
  await a.getByRole('button', { name: 'Keep selected value' }).click();
  // Keeping the other tab's version leaves nothing of this edit to save.
  assert.equal(await a.getByRole('button', { name: 'Save location' }).isDisabled(), true);
  await a.getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual(await privateLabels(a), ['Work', 'Family'], 'the other tab’s edit kept');
  assert.equal((await stored(a)).privateContext.importantDestinations[0].maxDriveMinutes, 60);
  await close();
});

await check('an essentials edit in one tab while another changes destinations: both kept', async () => {
  const { a, b, close } = await twoTabs();
  await a.getByRole('button', { name: 'Edit search essentials' }).click();
  await a.getByLabel('Maximum budget', { exact: true }).fill('705000');
  await editLocation(b); await addDestination(b, 'Gym', '5 Elm Road');
  await saveLocation(b); await savedNote(b).waitFor();
  await a.getByRole('button', { name: 'Save essentials' }).click(); await savedNote(a).waitFor();
  const doc = await stored(a);
  assert.equal(doc.priorities.budget.value, '705000');
  assert.deepEqual(doc.privateContext.importantDestinations.map((entry) => entry.label), ['Work', 'Family', 'Gym']);
  await close();
});

await check('failed destination confirmation, then Cancel: nothing saved, no unfinished Discovery left', async () => {
  page = await open('returning');
  await setFlag(page, 'data-nd-preview-confirm-fails');
  await editLocation(page); await page.getByRole('button', { name: 'Remove Family' }).click();
  await saveLocation(page);
  await page.getByText(/We couldn’t save your changes. Nothing has changed/).waitFor();
  assert.equal((await stored(page)).discovery.status, 'in_progress', 'the edit’s draft, before Cancel');
  assert.equal(await page.getByText('You have a Home Discovery in progress.').count(), 0, 'never shown as a Discovery');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForFunction(() => window.__flhPreviewProfile.discovery === null);
  assert.deepEqual(await privateLabels(page), ['Work', 'Family']);
  assert.equal(await page.getByText('You have a Home Discovery in progress.').count(), 0);
  await page.getByText('Family within 20 minutes').waitFor();
  await page.close();
});

await check('lost draft-save answer: saved once, and says so', async () => {
  page = await open('returning');
  await setFlag(page, 'data-nd-preview-draft-response-lost');
  await editLocation(page); await addDestination(page, 'School', '12 Oak Lane', 15);
  await saveLocation(page); await savedNote(page).waitFor();
  assert.equal(await writes(page), 1, 'one confirmation');
  assert.deepEqual(await privateLabels(page), ['Work', 'Family', 'School']);
  await page.close();
});

await check('lost confirmation answer: recovered, confirmed once', async () => {
  page = await open('returning');
  await setFlag(page, 'data-nd-preview-save-response-lost');
  await editLocation(page); await addDestination(page, 'School', '12 Oak Lane', 15);
  await saveLocation(page);
  await page.getByText('Already saved. Match uses these preferences.').waitFor();
  assert.equal(await writes(page), 1);
  await page.close();
});

await check('lost confirmation answer and no way to check: "may already be saved"; Cancel never claims it was discarded', async () => {
  page = await open('returning');
  await setFlag(page, 'data-nd-preview-save-response-lost');
  await setFlag(page, 'data-nd-preview-status-fails-after-loss');
  await editLocation(page); await addDestination(page, 'School', '12 Oak Lane', 15);
  // After the loss the status check keeps failing, so the outcome stays unknown.
  await saveLocation(page);
  await page.getByText(/We couldn’t hear back, so your changes may already be saved/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText(/We couldn’t check whether your last change to your location preferences was saved/).waitFor();
  const announced = await page.locator('.nd-profile-main > [aria-live]').innerText();
  assert.doesNotMatch(announced, /discarded/);
  await page.close();
});

await check('a genuine unfinished Discovery: destinations wait; Cancel leaves the Discovery exactly as it was', async () => {
  page = await open('draft');
  const before = (await stored(page)).discovery;
  await editLocation(page); await page.getByRole('button', { name: 'Remove Work' }).click();
  await saveLocation(page);
  await page.getByText(/You have a Home Discovery in progress, and it holds your important destinations too/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText('You have a Home Discovery in progress.').waitFor();
  assert.deepEqual((await stored(page)).discovery, before);
  await page.close();
});

await browser.close();
if (errors.length) { results.push(`FAIL console: ${errors.slice(0, 3).join(' | ')}`); process.exitCode = 1; }
console.log(results.join('\n'));
