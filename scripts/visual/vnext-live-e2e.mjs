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
  // Moving on while drive times load cancels that request; the server's own failures still count.
  page.on('console', (m) => { if (m.type() === 'error' && !/^Commute batch request failed TypeError: Failed to fetch/.test(m.text())) page.errors.push(m.text()); });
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
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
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
    // One app: the same header, navigation and look on My Homes and Home Profile,
    // and no second place for priorities.
    const nav = page.getByRole('navigation', { name: 'Primary navigation' }).first();
    const chrome = async () => ({ look: await page.locator('.hh-root').getAttribute('data-flh-look'), tabs: await nav.innerText(), search: await page.getByRole('link', { name: 'My Search', exact: true }).count(), body: await page.locator('body').evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).fontFamily].join()) });
    const homes = await chrome();
    assert.deepEqual([homes.look, homes.search], ['vnext', 0]);
    await page.getByRole('link', { name: 'Home Profile', exact: true }).click();
    await heading(page, 'Home Profile');
    assert.deepEqual(await chrome(), homes);
    for (const old of ['/search', '/search/priorities', '/search/places']) { await page.goto(`${base}${old}`); await at(page, '/profile'); await heading(page, 'Search essentials'); }
    for (const other of ['/compare', '/map', '/account']) { await page.goto(`${base}${other}`); assert.equal(await page.locator('.hh-root').getAttribute('data-flh-look'), 'vnext', other); }
  },
  async 'Search Team: a co-buyer and a Realtor link are made, listed, copied and revoked in Home Profile'() {
    const page = people.organizer;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${base}/profile?tab=priorities#vn-team`);
    const team = page.locator('.vn-panel', { has: page.locator('#vn-team') });
    await team.getByText('You started this search.').waitFor();
    await page.waitForFunction(() => document.querySelector('#vn-team').getBoundingClientRect().top < window.innerHeight);
    await team.getByRole('button', { name: /Invite a co-buyer/ }).click();
    const sheet = page.getByRole('dialog');
    const copy = await sheet.innerText();
    assert.doesNotMatch(copy, /commute destinations/i);
    assert.match(copy, /Private to you\s+Your personal places and drive times, lifestyle answers, and Home Personality/);
    await shot(page, 'live-invite');
    await page.getByPlaceholder('their@email.com').fill('someone@flh-preview.test');
    await button(page, 'Create invite').click();
    await button(page, 'Done').click();
    await team.getByLabel(/Your Realtor’s email/).fill('agent@flh-preview.test');
    await button(page, /Create private link/).click();
    await team.getByText('agent@flh-preview.test').first().waitFor();
    await page.reload();
    await team.getByText('someone@flh-preview.test').waitFor();
    await shot(page, 'live-team');
    const row = team.locator('.flh-people-invitation', { hasText: 'someone@flh-preview.test' });
    await row.getByRole('button', { name: 'Copy link' }).click();
    const token = db.admin(`select token from public.search_invitations where invited_email = 'someone@flh-preview.test'`)[0].token;
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${base}/invite/${token}`);
    await row.getByRole('button', { name: 'Revoke' }).click();
    await row.waitFor({ state: 'detached' });
    await team.locator('.flh-people-invitation', { hasText: 'agent@' }).getByRole('button', { name: 'Revoke' }).click();
    await team.getByText('Private link · Revoked').waitFor();
    assert.deepEqual(db.admin(`select distinct status from public.search_invitations where invited_email in ('someone@flh-preview.test', 'agent@flh-preview.test')`), [{ status: 'revoked' }]);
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
    await button(page, /Accept|Join/).waitFor();
    const offer = await page.locator('body').innerText();
    assert.doesNotMatch(offer, /commute destinations/i);
    assert.match(offer, /Stays private: each person’s personal places and drive times, lifestyle answers, and Home Personality/);
    await shot(page, 'live-accept');
    await button(page, /Accept|Join/).click();
    await heading(page, 'Let’s start with the basics.');
    assert.ok(await button(page, 'Explore First').evaluate((el) => el.getBoundingClientRect().bottom < document.querySelector('.vn-basics').getBoundingClientRect().top), 'above the questions');
    await shot(page, 'live-cobuyer-basics');
    assert.equal(await page.getByText('What are you looking for?').count(), 0, 'they join the organizer’s search');
    await button(page, 'Explore First').click();
    await at(page, '/homes');
    const looking = await matches(page);
    assert.equal(Object.keys(looking).length, 6, 'they see the shared homes');
    assert.deepEqual(new Set(Object.values(looking)), new Set([null]), 'no Match before they have preferences');
    await shot(page, 'live-explore-first');
    assert.equal(await page.getByRole('link', { name: 'Start my Discovery' }).count(), 1, 'one invitation, not one per home');
    assert.equal(await page.getByRole('heading', { name: 'No personal Match yet' }).count(), 1);
    assert.equal(await page.locator('.hh-home-card').getByText(/priorities|Discovery/i).count(), 0);
    assert.equal(await page.locator('.hh-homes-toolbar .hh-chip').getByText(/Match|Must-Have/).count(), 0, 'nothing to filter or sort by');
    assert.deepEqual(await page.locator('.hh-homes-sort option').evaluateAll((all) => all.filter((o) => /match/i.test(o.textContent)).length), 0);
    assert.doesNotMatch(await page.locator('.hh-match-editorial').innerText(), /places/i);
    await page.getByRole('link', { name: 'Start my Discovery' }).click();
    await heading(page, 'Let’s start with the basics.');
    assert.equal(row('home_discovery_private_context', 'cobuyer').discovery_path, 'explore_first');
    assert.equal(row('search_member_priorities', 'cobuyer'), null);
    // Before any preferences, Home Profile is who they search with, and a way to start.
    await page.goto(`${base}/search`);
    await at(page, '/profile');
    await button(page, /Start my Discovery/).waitFor();
    await button(page, 'Leave this search').waitFor();
    assert.equal(await button(page, /Edit basics/).count(), 0);
    await shot(page, 'live-explore-profile');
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
    await button(page, /Accept|Join/).waitFor();
    assert.match(await page.locator('body').innerText(), /Stays private: each buyer’s personal places and drive times/);
    await button(page, /Accept|Join/).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/invite'));
    await page.waitForLoadState('networkidle');
    for (const path of [`/people/${search}`, `/people/${search}/compare`]) {
      await page.goto(`${base}${path}`);
      await page.waitForLoadState('networkidle');
      const html = await page.content();
      assert.match(html, /Sample Lane/, path);
      assert.equal(await page.locator('.hh-root').getAttribute('data-flh-look'), 'vnext');
      await shot(page, `live-realtor${path.endsWith('compare') ? '-compare' : ''}`);
      for (const secret of ['Faraway', 'Anchorage', 'working-from-home', row('home_discovery_private_context', 'organizer').home_personality.key]) assert.ok(!html.includes(secret), `${path}: ${secret}`);
    }
    await page.goto(`${base}/discovery`);
    await page.waitForLoadState('networkidle');
    assert.equal(row('home_discovery_drafts', 'realtor'), null);
    for (const table of ['home_discovery_drafts', 'home_discovery_private_context']) assert.deepEqual(db.runAs(ids.realtor, `select coalesce(json_agg(t), '[]') from public.${table} t where user_id <> '${ids.realtor}'`).data, []);
    assert.equal(row('home_discovery_private_context', 'realtor'), null);
  },
  async 'Every width: phone, tablet and desktop show each screen whole, in one look'() {
    const id = db.admin(`select id from public.homes where search_id = '${search}' and address like '12 Sample%'`)[0].id;
    const screens = [['organizer', 'homes', '/homes'], ['organizer', 'home', `/homes/${id}`], ['organizer', 'compare', '/compare'], ['organizer', 'profile', '/profile'], ['organizer', 'team', '/profile?tab=priorities#vn-team'],
      ['realtor', 'realtor', `/people/${search}`], ['realtor', 'realtor-home', `/people/${search}/homes/${id}`], ['realtor', 'realtor-compare', `/people/${search}/compare`], ['realtor', 'clients', '/people']];
    await Promise.all(['organizer', 'realtor'].map(async (who) => {
      const page = people[who];
      for (const [, name, path] of screens.filter(([person]) => person === who)) {
        await page.goto(`${base}${path}`);
        await page.waitForLoadState('networkidle');
        for (const [size, width, height] of [['phone', 390, 844], ['tablet', 820, 1180], ['desktop', 1536, 960]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(250);
          const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
          assert.equal(await page.locator('.hh-mobile-nav').isVisible().catch(() => false), who === 'organizer' && size === 'phone', `${name} ${size}`);
          await shot(page, `w-${name}-${size}`);
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    }));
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
