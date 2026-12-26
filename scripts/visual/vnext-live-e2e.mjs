// Home Discovery VNext signed in, end to end: the real pages, services, database
// functions and access rules, with four invented people. Nothing real is reached.
//   FLH_TEST_PGHOST=… FLH_TEST_POSTGREST_BIN=… node scripts/visual/vnext-live-e2e.mjs [screenshot directory]
// Starts its own local project (scripts/qa/local-supabase.mjs) and `next dev`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { openSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { PASSWORD, startLocalSupabase } from '../qa/local-supabase.mjs';

const PORT = 3112;
const base = `http://localhost:${PORT}`;
const shots = process.argv[2];
const project = await startLocalSupabase();
const { db } = project;
const ids = Object.fromEntries(['organizer', 'cobuyer', 'realtor', 'outsider'].map((name) => [name, db.createUser({ email: `${name}@flh-preview.test` })]));
const sample = new URL('../../supabase/preview-sample-data.sql', import.meta.url);
db.exec(readFileSync(sample, 'utf8'));
const search = db.admin(`select id from public.searches where user_id = '${ids.organizer}'`)[0].id;

const next = spawn('npx', ['next', 'dev', '-p', String(PORT)], {
  detached: true, stdio: shots ? ['ignore', openSync(`${shots}/next.log`, 'w'), openSync(`${shots}/next.log`, 'a')] : 'ignore',
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: project.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local', FLH_HOME_DISCOVERY_VNEXT: 'on', FLH_ONBOARDING_V3: 'on', FLH_TOURING_EXPERIENCE: 'on' },
});
for (let i = 0; ; i += 1) {
  if (await fetch(`${base}/auth/sign-in`).then((r) => r.ok, () => false)) break;
  if (i > 60) throw new Error('next dev did not start');
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const button = (page, name) => page.getByRole('button', { name });
const heading = (page, name) => page.getByRole('heading', { name }).first().waitFor();
const at = (page, path) => page.waitForURL((url) => url.pathname === path);
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const row = (table, who) => db.admin(`select * from public.${table} where search_id = '${search}' and user_id = '${ids[who]}'`)[0] ?? null;
const people = {};
async function signIn(name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(45000); // next dev compiles each page on its first visit
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(`${base}/auth/sign-in`);
  await page.getByLabel('Email').fill(`${name}@flh-preview.test`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
  people[name] = page;
  return page;
}
// The Match shown on each sample home's card.
async function matches(page) {
  await page.goto(`${base}/homes`);
  await page.locator('.hh-home-card').first().waitFor();
  // A card asks for its drive times once it is near the screen.
  for (const card of await page.locator('.hh-home-card').all()) await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  return page.locator('.hh-home-card').evaluateAll((cards) => Object.fromEntries(cards.map((card) => [card.querySelector('.hh-address').textContent, /(\d+)% ?Match/i.exec(card.innerText.replace(/\s+/g, ' '))?.[1] ?? card.innerText.match(/(\d+)%/)?.[1] ?? null])));
}
const invite = (who, type) => db.runAs(ids.organizer, `insert into public.search_invitations (search_id, invited_by, invited_email, relationship_type) values ('${search}', '${ids.organizer}', '${who}@flh-preview.test', '${type}') returning json_build_array(json_build_object('token', token))`).data[0].token;

const JOURNEYS = {
  async 'Organizer: signs in, lands in Discovery, and finishes Full'() {
    const page = await signIn('organizer');
    await heading(page, 'Let’s start with the basics.');
    assert.equal(new URL(page.url()).pathname, '/discovery');
    assert.equal(await button(page, 'Explore First').count(), 0, 'not for the organizer');
    await page.getByLabel('Home to buy').check();
    await page.getByLabel('Maximum budget').fill('600000');
    for (let i = 0; i < 3; i += 1) await button(page, 'Raise minimum bedrooms').click();
    await page.getByRole('group', { name: /Garage capacity/ }).getByLabel('2', { exact: true }).check();
    await button(page, /Start Full/).click();
    await heading(page, 'What does home make room for?');
    assert.equal(row('home_discovery_drafts', 'organizer').status, 'in_progress');
    assert.equal(row('search_member_priorities', 'organizer')?.priorities?.budget?.value || '', '', 'nothing is confirmed yet');
    for (const name of ['Working from Home', 'Gardening']) await page.getByLabel(name).check();
    await button(page, /Continue/).click();
    await heading(page, 'What feels like home to you?');
    await page.getByLabel(/^Dedicated Home Office/).check();
    await page.getByLabel(/^Fireplace/).check();
    await page.getByRole('region', { name: 'Indoor-Outdoor Living' }).getByLabel(/^Garden Space/).check();
    await button(page, /Continue/).click();
    await heading(page, 'Rank your priorities');
    // Come back later: a new visit opens where they were, with every answer.
    await page.goto(`${base}/`);
    await heading(page, 'Rank your priorities');
    await page.locator('.vn-board [data-level=important]').getByText('Fireplace').waitFor();
    await button(page, /^Fireplace/).click();
    await page.locator('.vn-dialog').getByRole('button', { name: 'Must Have' }).click();
    await button(page, /Confirm preferences/).click();
    await button(page, /Go to My Homes/).waitFor();
    await shot(page, 'live-reveal');
    const own = row('home_discovery_private_context', 'organizer');
    assert.deepEqual([own.discovery_path, own.lifestyle_answers], ['full', ['working-from-home', 'gardening']]);
    assert.ok(own.home_personality.key);
    const confirmed = row('search_member_priorities', 'organizer').priorities;
    assert.deepEqual([confirmed.budget, confirmed.features.tiers.Fireplace], [{ value: '600000', tier: 'important' }, 'must']);
    await button(page, /Go to My Homes/).click();
    await at(page, '/homes');
  },
  async 'My Homes: the sample cards are scored from those preferences'() {
    const page = people.organizer;
    const now = await matches(page);
    console.log('     ', JSON.stringify(now));
    await shot(page, 'live-homes');
    assert.equal(Object.keys(now).length, 6);
    assert.ok(new Set(Object.values(now)).size >= 4, 'homes differ');
    assert.ok(Number(now['12 Sample Lane']) > Number(now['34 Example Court']), 'the home that fits scores higher');
    await page.getByRole('link', { name: 'Home Profile' }).click();
    await heading(page, 'Home Profile');
  },
  async 'Places Important to Me change no Match, even with a limit no home can meet'() {
    const page = people.organizer;
    const before = await matches(page);
    await page.goto(`${base}/profile`);
    await page.getByRole('tab', { name: 'My Priorities' }).click();
    await button(page, 'Edit places').click();
    await button(page, 'Add a place').click();
    await page.getByLabel('Name').fill('Work');
    await page.getByLabel('Address or place').fill('1 Faraway Plaza, Anchorage');
    await page.locator('.vn select').last().selectOption({ index: 1 });
    await button(page, 'Add place').click();
    await button(page, /Save/).click();
    await page.getByText('Saved.').waitFor();
    const [place] = row('home_discovery_private_context', 'organizer').important_destinations;
    assert.equal(place.label, 'Work');
    assert.ok(place.maxDriveMinutes > 0, 'it has a limit');
    // Drive times are only asked for homes with a known location.
    db.exec(`update public.homes set latitude = 39.8, longitude = -89.6, coordinate_status = 'resolved', coordinate_source = 'rentcast', coordinate_address_fingerprint = encode(sha256(convert_to(lower(address), 'UTF8')), 'hex')`);
    // Answer every drive time as far over the limit, as if a provider had.
    let asked = 0;
    await page.route('**/api/commute', async (route) => {
      const results = {};
      for (const group of JSON.parse(route.request().postData()).groups) for (const home of group.homes) for (const to of group.destinations) { asked += 1; (results[home.id] ??= {})[to.id] = { status: 'ok', minutes: 999 }; }
      await route.fulfill({ json: { results } });
    });
    assert.deepEqual(await matches(page), before);
    assert.ok(asked >= 6, `each home was given a drive time (${asked})`);
    await page.getByText(/999 min/).first().waitFor();
    await shot(page, 'live-places');
    await page.unroute('**/api/commute');
    assert.doesNotMatch(JSON.stringify(row('search_member_priorities', 'organizer').priorities), /Faraway|Anchorage/);
  },
  async 'Home Profile: an edit changes Match at once; the personality stays'() {
    const page = people.organizer;
    const before = await matches(page);
    const personality = row('home_discovery_private_context', 'organizer').home_personality;
    await page.goto(`${base}/profile`);
    await page.getByRole('tab', { name: 'My Priorities' }).click();
    await button(page, 'Edit basics').click();
    await page.getByLabel('Maximum budget').fill('450000');
    await button(page, /Save/).click();
    await page.locator('.vn-facts').getByText('$450,000').waitFor();
    await shot(page, 'live-profile');
    assert.notDeepEqual(await matches(page), before);
    assert.deepEqual(row('home_discovery_private_context', 'organizer').home_personality, personality);
  },
  async 'Co-buyer: accepts, explores first with no Match of their own, then finishes Quick'() {
    const token = invite('cobuyer', 'co_buyer');
    const page = await signIn('cobuyer');
    await page.goto(`${base}/invite/${token}`);
    await button(page, /Accept|Join/).click();
    await heading(page, 'Let’s start with the basics.');
    assert.equal(await page.getByText('What are you looking for?').count(), 0, 'they join the organizer’s search');
    await button(page, 'Explore First').click();
    await at(page, '/homes');
    const looking = await matches(page);
    assert.equal(Object.keys(looking).length, 6, 'they see the shared homes');
    assert.deepEqual(new Set(Object.values(looking)), new Set([null]), 'no Match before they have preferences');
    await shot(page, 'live-explore-first');
    await page.getByRole('link', { name: 'Explore My Priorities' }).first().click();
    await heading(page, 'Let’s start with the basics.');
    assert.equal(row('home_discovery_private_context', 'cobuyer').discovery_path, 'explore_first');
    assert.equal(row('search_member_priorities', 'cobuyer'), null);
    await page.goto(`${base}/profile`);
    await heading(page, 'Let’s start with the basics.');
    const theirs = JSON.stringify(row('search_member_priorities', 'organizer'));
    await page.goto(`${base}/homes`);
    await page.getByRole('link', { name: 'Home Discovery' }).click();
    await heading(page, 'Let’s start with the basics.');
    assert.equal(await page.getByLabel('Maximum budget').inputValue(), '', 'nothing of the organizer’s is filled in');
    await page.getByLabel('Maximum budget').fill('750000');
    await button(page, /Start Quick/).click();
    await heading(page, 'What feels like home to you?');
    assert.equal(await page.locator('.vn-suggested').count(), 0);
    await page.getByRole('region', { name: 'Indoor-Outdoor Living' }).getByLabel(/^Swimming Pool/).check();
    await button(page, /Continue/).click();
    await button(page, /Confirm preferences/).click();
    await at(page, '/homes');
    const own = await matches(page);
    console.log('     ', JSON.stringify(own));
    assert.ok(Object.values(own).some((value) => value !== null));
    assert.equal(JSON.stringify(row('search_member_priorities', 'organizer')), theirs, 'the organizer’s are untouched');
    const saved = row('home_discovery_private_context', 'cobuyer');
    assert.deepEqual([saved.discovery_path, saved.home_personality], ['quick', null]);
    assert.equal(await page.getByRole('link', { name: 'Home Discovery' }).count(), 0);
  },
  async 'Realtor: no Discovery or Home Profile in the client’s search, and nothing private'() {
    const token = invite('realtor', 'realtor');
    const page = await signIn('realtor');
    await page.goto(`${base}/invite/${token}`);
    await button(page, /Accept|Join/).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/invite'));
    await page.waitForLoadState('networkidle');
    for (const path of [`/people/${search}`, `/people/${search}/compare`]) {
      await page.goto(`${base}${path}`);
      await page.waitForLoadState('networkidle');
      const html = await page.content();
      assert.match(html, /Sample Lane/, path);
      for (const secret of ['Faraway', 'Anchorage', 'working-from-home', row('home_discovery_private_context', 'organizer').home_personality.key]) assert.ok(!html.includes(secret), `${path}: ${secret}`);
    }
    await page.goto(`${base}/discovery`);
    await page.waitForLoadState('networkidle');
    assert.equal(row('home_discovery_drafts', 'realtor'), null);
    for (const table of ['home_discovery_drafts', 'home_discovery_private_context']) assert.deepEqual(db.runAs(ids.realtor, `select coalesce(json_agg(t), '[]') from public.${table} t where user_id <> '${ids.realtor}'`).data, []);
    assert.equal(row('home_discovery_private_context', 'realtor'), null);
  },
  async 'Outsider: their own Discovery, and nothing of this household'() {
    const page = await signIn('outsider');
    await heading(page, 'Let’s start with the basics.');
    assert.equal(await button(page, 'Explore First').count(), 0);
    await page.getByLabel('Home to buy').check();
    await page.getByLabel('Maximum budget').fill('300000');
    await button(page, /Start Quick/).click();
    await heading(page, 'What feels like home to you?');
    await button(page, /Continue/).click();
    await button(page, /Confirm preferences/).click();
    await at(page, '/homes');
    await page.waitForLoadState('networkidle');
    assert.doesNotMatch(await page.content(), /Sample Lane/);
    const home = db.admin(`select id from public.homes where search_id = '${search}' limit 1`)[0].id;
    await page.goto(`${base}/homes/${home}`);
    await page.waitForLoadState('networkidle');
    assert.doesNotMatch(await page.content(), /Sample Lane|Example Court/);
  },
  async 'Renting leaves for the renter setup and is never sent back'() {
    db.createUser({ email: 'renter@flh-preview.test' });
    const page = await signIn('renter');
    await page.getByLabel('Apartment to rent').check();
    await button(page, /Continue to rental setup/).click();
    await page.waitForURL(/\/onboarding\?from=discovery/);
    await page.waitForLoadState('networkidle');
    assert.equal(new URL(page.url()).pathname, '/onboarding');
  },
};

let failed = 0;
try {
  for (const [name, run] of Object.entries(JOURNEYS)) {
    try { await run(); console.log(`ok   ${name}`); } catch (error) {
      failed += 1;
      console.log(`FAIL ${name}\n     ${String(error.stack).slice(0, 900)}`);
      const page = Object.values(people).at(-1);
      if (shots && page) { await page.screenshot({ path: `${shots}/fail-${failed}.png` }).catch(() => {}); console.log('     at', page.url()); }
    }
  }
  for (const [name, page] of Object.entries(people)) if (page.errors.length) { failed += 1; console.log(`FAIL page errors, ${name}: ${page.errors.join(' | ').slice(0, 600)}`); }
} finally {
  await browser.close();
  try { process.kill(-next.pid); } catch { /* already gone */ }
  await project.stop();
}
process.exit(failed ? 1 : 0);
