#!/usr/bin/env node
// Home Discovery V9, three steps, full stack. DEVELOPMENT ONLY.
// Drives the real /discovery and /profile routes as signed-in people against
// an isolated Postgres built from the repository's migrations. Setup is the
// same as home-discovery-drafts-conflict-e2e.mjs (steps 1 and 2 there); then:
//   FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/home-discovery-three-steps-e2e.mjs standin.json [baseUrl]
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, base = 'http://localhost:3200'] = process.argv.slice(2);
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const { owner, coBuyer, realtor } = info.users;
const ADDRESS = '100 Main Street, Springfield';
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|Failed to load resource|404 \(Not Found\)/i;

function psql(sql) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-U', 'postgres', '-d', info.database, '-f', '-'];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  const result = spawnSync('psql', args, { input: sql, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const mine = (user) => `search_id = '${info.search}' and user_id = '${user.id}'`;
const confirmedDoc = (user) => JSON.parse(psql(`select priorities::text from public.search_member_priorities where ${mine(user)}`) || 'null');
const privateDoc = (user) => psql(`select coalesce(json_agg(t), '[]') from (select * from public.home_discovery_private_context where ${mine(user)}) t`);
const draft = (user) => JSON.parse(psql(`select draft::text from public.home_discovery_drafts where ${mine(user)}`) || 'null');
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 5).join(' ')}`); process.exitCode = 1; }
};
const waitFor = async (fn, message) => {
  const until = Date.now() + 15000;
  for (;;) { if (await fn()) return; if (Date.now() > until) throw new Error(message); await new Promise((r) => setTimeout(r, 150)); }
};

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const errors = [];
const routed = []; // geocoding, routing or any other server API called while in Discovery
async function signIn(user, name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(user.session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(`${name}: ${message.text().slice(0, 300)}`); });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/discovery/.test(page.url()) && (url.pathname.startsWith('/api/') || /maps\.g|places\.g|routes\.g|rentcast/.test(url.hostname))) routed.push(url.href);
  });
  return page;
}
const go = async (page, button, url) => { await page.getByRole('button', { name: button }).click(); await page.waitForURL(url); };
const box = (page, label) => page.getByRole('checkbox', { name: label, exact: true });

psql(`delete from public.home_discovery_drafts where search_id = '${info.search}'`);
psql(`delete from public.home_discovery_private_context where search_id = '${info.search}'`);
const ownerBefore = confirmedDoc(owner);
const coBuyerBefore = confirmedDoc(coBuyer);
const page = await signIn(owner, 'owner');

await check('Step 1: numbers and a private place are saved to the private draft; confirmed preferences unchanged', async () => {
  await page.goto(`${base}/discovery`, { waitUntil: 'networkidle', timeout: 120000 });
  await go(page, /Discover my preferences/, /step=1/);
  await page.getByLabel('Maximum budget').fill('650000');
  await page.getByLabel('Minimum bathrooms').fill('2.5');
  // Confirmed before: a garage of either type and a finished basement.
  await page.getByText('You also asked for a garage of either type.').waitFor();
  assert.equal(await page.locator('input[name=basement][value=finished]').isChecked(), true);
  await page.locator('.nd-segment:has(input[name=garage-capacity][value="2.5"])').click();
  await page.locator('.nd-segment:has(input[name=yard][value=unfenced])').click();
  await page.locator('.nd-disclosure-toggle', { hasText: 'Places that matter to you' }).click();
  await page.getByRole('button', { name: /Work/ }).click();
  await page.getByLabel('Address').fill(ADDRESS);
  await go(page, /^Continue/, /step=2/);
  await waitFor(() => JSON.stringify(draft(owner) || '').includes(ADDRESS), 'place in the draft');
  assert.deepEqual(confirmedDoc(owner), ownerBefore);
});
await check('Step 2: selections survive a reload; still nothing confirmed', async () => {
  await box(page, 'Laundry room').check();
  await box(page, 'High ceilings').check();
  for (const label of ['No HOA', 'Public transportation access', 'Nearby Parks & Trails']) await box(page, label).check();
  await page.getByText('Saved to your private draft').waitFor();
  await waitFor(() => /High Ceilings/.test(JSON.stringify(draft(owner))) && /location:Parks nearby/.test(JSON.stringify(draft(owner))), 'selection stored');
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await box(page, 'Laundry room').isChecked(), true);
  assert.equal(await box(page, 'High ceilings').isChecked(), true);
  assert.equal(await box(page, 'Public transportation access').isChecked(), true);
  assert.deepEqual(confirmedDoc(owner), ownerBefore, 'Match still reads the confirmed document');
});
await check('Step 3: a dealbreaker, a bonus, Back, then confirm', async () => {
  await go(page, /^Continue/, /step=3/);
  await box(page, 'Laundry room').check();
  await go(page, /^Continue/, /part=bonuses/);
  await box(page, 'High ceilings').check();
  await box(page, 'Nearby Parks & Trails').check();
  await go(page, /^Back/, /step=3(?!.*bonuses)/);
  assert.equal(await box(page, 'Laundry room').isChecked(), true);
  await go(page, /^Continue/, /part=bonuses/);
  await go(page, /^Continue/, /part=review/);
  assert.deepEqual(confirmedDoc(owner), ownerBefore);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.waitForURL(/\/profile/, { timeout: 60000 });
  const after = confirmedDoc(owner);
  assert.equal(after.features.tiers['Laundry Room'], 'must');
  assert.equal(after.features.tiers['High Ceilings'], 'nice');
  assert.deepEqual(['No HOA', 'Public Transportation Access', 'Parks nearby'].map((label) => after.location.tiers[label]), ['important', 'important', 'nice'], 'location features, ranked and stored');
  assert.equal(after.budget.value, '650000');
  assert.equal(after.bathsMin.value, '2.5');
  assert.deepEqual([after.garageSpacesMin, after.exterior.tiers['Unfenced Yard'], after.exterior.garagePreference ?? 'any'], [{ value: '2.5', tier: 'important' }, 'important', 'any']);
  assert.deepEqual(after.homeCondition, ownerBefore.homeCondition, 'a condition saved earlier is kept, though no longer asked');
  // Everything confirmed before keeps its level.
  for (const group of ['features', 'exterior']) {
    for (const [label, tier] of Object.entries(ownerBefore[group]?.tiers || {})) assert.equal(after[group].tiers[label], tier, `${group}:${label}`);
  }
  for (const field of ['budget', 'bathsMin']) if (ownerBefore[field]?.value) assert.equal(after[field].tier, ownerBefore[field].tier, `${field} keeps its level`);
});
await check('private: the place is in the owner’s private context only', async () => {
  assert.ok(privateDoc(owner).includes(ADDRESS));
  assert.ok(!JSON.stringify(confirmedDoc(owner)).includes(ADDRESS));
  assert.ok(!privateDoc(coBuyer).includes(ADDRESS));
});
await check('the Home Profile shows what was confirmed', async () => {
  await page.getByRole('button', { name: /^Laundry room, in Must Have/ }).waitFor();
  await page.getByText(/\$650,000/).first().waitFor();
  for (const label of ['Finished basement', 'Unfenced yard', 'Nearby Parks & Trails']) assert.equal(await page.getByRole('button', { name: new RegExp(`^${label}, in `) }).count(), 1, `${label}, once`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^Nearby Parks & Trails, in Nice to Have/ }).waitFor();
});
await check('co-buyer: their own confirmed preferences are untouched, and they see none of the owner’s places', async () => {
  assert.deepEqual(confirmedDoc(coBuyer), coBuyerBefore);
  const other = await signIn(coBuyer, 'co-buyer');
  await other.goto(`${base}/discovery?step=1`, { waitUntil: 'networkidle', timeout: 120000 });
  await other.getByLabel('Maximum budget').waitFor();
  assert.equal(await other.getByText(ADDRESS).count(), 0);
  assert.ok(!(await other.content()).includes(ADDRESS), 'not in the page data either');
  await other.context().close();
});
await check('Realtor: Discovery is about their own separate search; nothing of the buyers’ is shown or writable', async () => {
  const agent = await signIn(realtor, 'realtor');
  await agent.goto(`${base}/discovery?step=1`, { waitUntil: 'networkidle', timeout: 120000 });
  assert.ok(!(await agent.content()).includes(ADDRESS));
  assert.ok(!(await agent.content()).includes(info.search), 'the buyers’ search is not the one on the page');
  assert.equal(draft(realtor), null, 'no draft on the buyers’ search');
  await agent.context().close();
});
await check('returning buyer: None replaces the garage and basement they had, survives a reload, and shows in the Home Profile once confirmed', async () => {
  const seg = (name, value) => page.locator(`.nd-segment:has(input[name=${name}][value="${value}"])`);
  const before = confirmedDoc(owner);
  await page.goto(`${base}/discovery?step=1`, { waitUntil: 'networkidle' });
  assert.equal(await seg('garage-capacity', '2.5').locator('input').isChecked(), true);
  await seg('garage-capacity', 'none').click();
  await seg('basement', 'none').click();
  await waitFor(() => /No Garage/.test(JSON.stringify(draft(owner))) && /No Basement/.test(JSON.stringify(draft(owner))), 'None in the draft');
  await page.reload({ waitUntil: 'networkidle' });
  assert.deepEqual(await page.locator('input[name=garage-capacity]:checked, input[name=basement]:checked').evaluateAll((nodes) => nodes.map((node) => node.value)), ['none', 'none']);
  assert.deepEqual(confirmedDoc(owner), before, 'nothing confirmed yet');
  await go(page, /^Continue/, /step=2/);
  await go(page, /^Continue/, /step=3/);
  await box(page, 'No garage').check();
  await go(page, /^Continue/, /part=bonuses/);
  await go(page, /^Continue/, /part=review/);
  await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
  await page.waitForURL(/\/profile/, { timeout: 60000 });
  await page.getByRole('button', { name: /^No garage, in Must Have/ }).waitFor();
  await page.getByRole('button', { name: /^No basement, in Important/ }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^(Finished basement|Attached|Detached|Garage)/ }).count(), 0);
  const { exterior, features, garageSpacesMin } = confirmedDoc(owner);
  assert.deepEqual([exterior.tiers['No Garage'], exterior.tiers.Garage ?? 'dontcare', garageSpacesMin.value, features.tiers['No Basement'], features.tiers['Finished basement'] ?? 'dontcare'], ['must', 'dontcare', '', 'important', 'dontcare']);
});
await check('Discovery called no geocoding, routing or other server API', async () => { assert.deepEqual(routed, []); });
await check('no page errors', async () => { assert.deepEqual(errors, []); });

await browser.close();
for (const line of results) console.log(line);
console.log(`${results.filter((r) => r.startsWith('ok')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
