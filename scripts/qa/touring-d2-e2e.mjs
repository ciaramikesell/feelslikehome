#!/usr/bin/env node
// The Touring Experience D2 (Post-Tour Reflections), full stack. DEVELOPMENT ONLY.
//
// Drives the real app in Chromium as signed-in participants against the
// isolated real-Postgres stand-in (scripts/qa/supabase-standin.mjs: RLS,
// grants, triggers and the D1 functions), checking the database's ground truth
// after each step. Runs against `next start` (production build) or `next dev`.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. Both flags on:
//        FLH_TOURING_EXPERIENCE=on FLH_TOUR_REFLECTIONS=on NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
//          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa npx next start -p 3200
//        FLH_TEST_PGHOST=… node scripts/qa/touring-d2-e2e.mjs standin.json on [baseUrl]
//   3. Touring on, Reflections off (the released D1): restart with only
//      FLH_TOURING_EXPERIENCE=on, run `d1` (and touring-d1-e2e.mjs `on`).
//   4. Reflections alone: restart with only FLH_TOUR_REFLECTIONS=on, run
//      `reflections-only` (and touring-d1-e2e.mjs `off`).
//   5. Both off: restart with neither, run `off` (and touring-d1-e2e.mjs `off`).
//
// Flags are set only in this local process's environment. Screenshots (phase
// `on`) go to FLH_QA_SHOTS when set.
import { mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, phase, base = 'http://localhost:3200'] = process.argv.slice(2);
const PHASES = ['on', 'd1', 'reflections-only', 'off'];
if (!infoPath || !PHASES.includes(phase)) throw new Error(`Usage: touring-d2-e2e.mjs <standin.json> ${PHASES.join('|')} [baseUrl]`);
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const OWNER = info.users.owner.id;
const CO = info.users.coBuyer.id;
const SEARCH = info.search;
const SHOTS = process.env.FLH_QA_SHOTS || null;
// Optional: a path to axe.min.js (axe-core) for an accessibility scan.
const AXE = process.env.FLH_QA_AXE || null;
const axeReport = [];
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|places|Failed to load resource|404 \(Not Found\)|net::ERR_FAILED|Failed to fetch/i;

function psql(sql) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-U', 'postgres', '-d', info.database, '-c', sql];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  const result = spawnSync('psql', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const q = (sql) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t`));
const lit = (value) => `'${String(value).replace(/'/g, "''")}'`;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; }
};
const waitFor = async (fn, message, timeout = 10000) => {
  const until = Date.now() + timeout;
  for (;;) { if (await fn()) return; if (Date.now() > until) throw new Error(message); await new Promise((r) => setTimeout(r, 150)); }
};
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const contexts = new Map();
async function contextFor(who, { fresh = false, viewport = { width: 1280, height: 900 } } = {}) {
  if (!fresh && contexts.has(who)) return contexts.get(who);
  const context = await browser.newContext({ viewport });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users[who].session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => { try { localStorage.setItem('flh-mobile-tour-dismissed', '1'); } catch { /* ignore */ } });
  if (!fresh) contexts.set(who, context);
  return context;
}
const errors = [];
async function open(who, path, { context = null } = {}) {
  const page = await (context || await contextFor(who)).newPage();
  page.setDefaultTimeout(15000);
  page.rpcCalls = [];
  page.on('request', (request) => { const m = request.url().match(/\/rest\/v1\/rpc\/([a-z_]+)/); if (m) page.rpcCalls.push(m[1]); });
  page.on('pageerror', (error) => errors.push(`${who} ${path}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(`${who} ${path}: ${message.text().slice(0, 300)}`); });
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  return page;
}
async function notFoundShown(page) {
  await page.getByText('This page could not be found.').waitFor();
  assert(!/Did it feel like home\?|tx-feelings/.test(await page.content()), 'no reflection content in the response');
}

/* ----------------------------- deterministic setup ----------------------------- */

const { normalizePriorities } = await import('../../src/lib/constants.js');
const { addCriterion } = await import('../../src/lib/searchProfile.js');
const ownerPrioritiesText = psql(`select priorities::text from public.search_member_priorities where user_id = '${OWNER}'`);
const restorePriorities = () => psql(`update public.search_member_priorities set priorities = ${lit(ownerPrioritiesText)}::jsonb where user_id = '${OWNER}'`);
{
  // Two unknown Important Yes / No items a visit can answer (the answers step).
  let p = normalizePriorities(JSON.parse(ownerPrioritiesText));
  p = addCriterion(p, { categoryKey: 'features', label: 'Kitchen Island', kind: 'check' }, 'important');
  p = addCriterion(p, { categoryKey: 'features', label: 'Walk-in Pantry', kind: 'check' }, 'important');
  psql(`update public.search_member_priorities set priorities = ${lit(JSON.stringify(p))}::jsonb where user_id = '${OWNER}'`);
}
const homes = {};
function addHome(key, address, hms = {}) {
  const id = randomUUID();
  psql(`insert into public.homes (id, user_id, search_id, address, price, beds, baths, garage_spaces) values ('${id}', '${OWNER}', '${SEARCH}', ${lit(address)}, '375000', '3', '2', '2')`);
  psql(`insert into public.home_member_state (home_id, user_id, status, is_favorite, toured_at, reaction) values ('${id}', '${OWNER}', ${lit(hms.status || 'Saved')}, ${hms.is_favorite ? 'true' : 'false'}, ${hms.toured_at ? lit(hms.toured_at) : 'null'}, ${hms.reaction ? lit(hms.reaction) : 'null'})`);
  homes[key] = id;
}
psql(`delete from public.home_tour_reflections`);
psql(`delete from public.homes where address like '%(D2 QA)%'`);
addHome('positive', '14 Maple Ct, Ferndale, MI (D2 QA)', { status: 'Want to Tour' });
addHome('legacyFav', '22 Birch Ln, Berkley, MI (D2 QA)', { is_favorite: true, reaction: 'love' });
addHome('negative', '9 Cedar Rd, Clawson, MI (D2 QA)', { status: 'Want to Tour' });
addHome('archive', '310 Walnut St, Royal Oak, MI (D2 QA)');
addHome('lost', '47 Spruce Way, Madison Heights, MI (D2 QA)');
addHome('answers', '5 Linden Pl, Hazel Park, MI (D2 QA)', { status: 'Want to Tour' });
const hms = (home, user = OWNER) => q(`select status, toured_at, is_favorite, reaction, checks, updated_at from public.home_member_state where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const refl = (home, user = OWNER) => q(`select feeling, notes, reflected_at, reflection_updated_at, revision, share_feeling, share_notes, shared_with_user_id from public.home_tour_reflections where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const chooseFeeling = (page, label) => page.locator('.tx-feeling', { hasText: label }).click();

/* ---------------------------------- phase: on ---------------------------------- */

if (phase === 'on') {
  let page;

  await check('entry from Before Your Visit: “I’ve already toured this home” opens the reflection without a tour start', async () => {
    page = await open('owner', `/tour/${homes.positive}`);
    await page.getByRole('heading', { name: 'Worth a closer look.' }).waitFor();
    await page.getByRole('link', { name: 'I’ve already toured this home' }).click();
    await page.waitForURL(new RegExp(`/tour/${homes.positive}/reflect$`));
    await page.getByRole('heading', { name: 'Did it feel like home?' }).waitFor();
    assert(refl(homes.positive) === null, 'opening the form writes nothing');
    await shot(page, 'flow-feeling-1280');
  });

  await check('validation: no feeling → accessible error, nothing written; notes are capped at 4,000', async () => {
    await page.getByRole('button', { name: 'Save my reflection' }).click();
    await page.getByRole('alert').filter({ hasText: 'Choose how it felt' }).waitFor();
    assert(await page.locator('fieldset.tx-feelings').getAttribute('aria-invalid') === 'true', 'aria-invalid');
    assert(refl(homes.positive) === null, 'nothing saved');
    await page.locator('#tx-reflect-notes').fill('x'.repeat(4100));
    assert((await page.locator('#tx-reflect-notes').inputValue()).length === 4000, 'maxLength 4000');
    await page.getByText('0 characters left').waitFor();
    await page.locator('#tx-reflect-notes').fill('Morning light in the kitchen.\nSmall second bath.');
  });

  await check('positive: Favorite + Toured set atomically; never “Saved” before confirmation; answers step follows', async () => {
    await chooseFeeling(page, 'Yes, I could see myself here.');
    let savedBeforeConfirm = false;
    page.on('response', () => {});
    await page.route('**/rest/v1/rpc/complete_home_reflection', async (route) => {
      savedBeforeConfirm = await page.getByText('Your reflection is saved.').isVisible().catch(() => false);
      await route.continue();
    });
    await page.getByRole('button', { name: 'Save my reflection' }).click();
    await page.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    await page.unroute('**/rest/v1/rpc/complete_home_reflection');
    assert(!savedBeforeConfirm, '“saved” shown before the database answered');
    const r = refl(homes.positive);
    assert(r?.feeling === 'home' && r.notes.startsWith('Morning light') && r.revision === 1, `row ${JSON.stringify(r)}`);
    const s = hms(homes.positive);
    assert(s.is_favorite === true && s.toured_at && s.status === 'Want to Tour', `hms ${JSON.stringify(s)}`);
    assert(s.reaction === null, 'legacy reaction never written');
    const text = await page.locator('.tx-content').innerText();
    assert(/Kitchen Island/.test(text) && /Walk-in Pantry/.test(text), 'the two unknown visit-observable items');
    assert(!/Garage|bedrooms|Budget|Condition/i.test(text), 'no listing facts or categorical items');
    assert(await page.evaluate(() => document.activeElement?.id) === 'tx-answers-title', 'focus moved to the answers heading');
    await shot(page, 'flow-answers-1280');
  });

  await check('answers: failure keeps the reflection, never resends it; Retry saves only Yes / No answers', async () => {
    const rpcBefore = page.rpcCalls.filter((c) => c === 'complete_home_reflection').length;
    await page.locator('.tx-answer', { hasText: 'Kitchen Island' }).locator('.tx-answer-option', { hasText: 'Yes' }).click();
    await page.locator('.tx-answer', { hasText: 'Walk-in Pantry' }).locator('.tx-answer-option', { hasText: 'Unsure' }).click();
    await page.route('**/rest/v1/home_member_state**', (route) => (route.request().method() === 'PATCH' ? route.abort('failed') : route.continue()));
    await page.getByRole('button', { name: 'Save my answers' }).click();
    await page.getByText('Your answers weren’t saved. Your reflection is safe.').waitFor();
    await page.unroute('**/rest/v1/home_member_state**');
    assert(hms(homes.positive).checks?.['features:Kitchen Island'] === undefined, 'nothing written while failing');
    await page.getByRole('button', { name: 'Retry' }).click();
    await page.getByRole('heading', { name: 'A little closer to home.' }).waitFor();
    const checks = hms(homes.positive).checks || {};
    assert(checks['features:Kitchen Island'] === true, `checks ${JSON.stringify(checks)}`);
    assert(!('features:Walk-in Pantry' in checks), 'Unsure stays Unknown');
    assert(page.rpcCalls.filter((c) => c === 'complete_home_reflection').length === rpcBefore, 'the reflection was never resent');
    assert(refl(homes.positive).revision === 1, 'reflection unchanged');
    await shot(page, 'flow-outcome-positive-1280');
  });

  await check('outcome → Favorites: the card shows Favorite · Toured with a notes excerpt (no full notes)', async () => {
    await page.getByRole('link', { name: 'See my Favorites' }).click();
    await page.waitForURL(/view=favorites/);
    const card = page.locator('.hh-home-card', { hasText: '14 Maple Ct' });
    await card.waitFor();
    await waitFor(async () => /Favorite · Toured/.test(await card.innerText()), 'strip label');
    const text = await card.innerText();
    assert(/“Morning light in the kitchen\.”/.test(text), `excerpt: ${text}`);
    assert(!/Small second bath/.test(text), 'only the first line');
    assert(!/I toured this home/.test(await page.content()), 'legacy card action retired');
    await shot(page, 'board-favorites-1280');
  });

  await check('Back / Forward and reload keep the confirmed state', async () => {
    await page.goBack(); await page.waitForURL(/\/reflect$/);
    await page.goForward(); await page.waitForURL(/view=favorites/);
    await page.locator('.hh-home-card', { hasText: '14 Maple Ct' }).waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.hh-home-card', { hasText: '14 Maple Ct' }).locator('.tx-strip-excerpt').waitFor();
  });

  await check('home detail: Your reflection, private by default; Remove from Favorites; no legacy take', async () => {
    await page.goto(`${base}/homes/${homes.positive}?section=tour`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Your reflection' }).waitFor();
    const text = await page.locator('.flh-overlay').innerText();
    assert(/Yes, I could see myself here\./.test(text) && /Small second bath/.test(text), 'full reflection for the author');
    assert(/Private to you\./.test(text), 'private by default');
    assert(!/Record your take|Overall Feeling/i.test(text), 'legacy take retired');
    await shot(page, 'detail-reflection-1280');
    await page.getByRole('button', { name: 'Remove from Favorites' }).click();
    await waitFor(() => hms(homes.positive).is_favorite === false, 'Favorite not removed');
  });

  await check('notes-only edit keeps the original date and does not restore a removed Favorite', async () => {
    const before = refl(homes.positive);
    await page.getByLabel('Your reflection').getByRole('link', { name: 'Edit my reflection' }).click();
    await page.waitForURL(/reflect\?edit=1/);
    await page.locator('#tx-reflect-notes').fill('Morning light in the kitchen. Ask about the roof.');
    await page.getByRole('button', { name: 'Save my reflection' }).click();
    // An ordinary edit never reopens the answers step (product decision).
    await page.getByRole('heading', { name: 'Your reflection is updated.' }).waitFor();
    assert(!(await page.getByRole('heading', { name: 'Did you find any answers?' }).isVisible().catch(() => false)), 'answers step reopened after an edit');
    const after = refl(homes.positive);
    assert(after.reflected_at === before.reflected_at, 'first reflection time kept');
    assert(after.revision === before.revision + 1, 'one write');
    assert(hms(homes.positive).is_favorite === false, 'removed Favorite stays removed');
  });

  await check('undecided on a legacy Favorite: Toured, Favorite removed, stays active', async () => {
    const p = await open('owner', `/tour/${homes.legacyFav}/reflect`);
    await chooseFeeling(p, 'I’m still thinking about it.');
    await p.getByRole('button', { name: 'Save my reflection' }).click();
    await p.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    await p.getByRole('button', { name: 'Skip for now' }).click();
    await p.getByRole('heading', { name: 'Take your time.' }).waitFor();
    await p.getByText('Removed from Favorites.').waitFor();
    const s = hms(homes.legacyFav);
    assert(s.is_favorite === false && s.toured_at && s.status === 'Saved' && s.reaction === 'love', `hms ${JSON.stringify(s)}`);
    await p.close();
  });

  await check('negative: archive offered, never automatic; “Keep” changes nothing', async () => {
    const p = await open('owner', `/tour/${homes.negative}/reflect`);
    await chooseFeeling(p, 'It didn’t feel like home.');
    await p.getByRole('button', { name: 'Save my reflection' }).click();
    await p.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    await p.getByRole('button', { name: 'Skip for now' }).click();
    await p.getByRole('heading', { name: 'Every visit teaches you something.' }).waitFor();
    assert(hms(homes.negative).status === 'Want to Tour', 'not archived automatically');
    await shot(p, 'flow-outcome-negative-1280');
    await p.getByRole('button', { name: 'Keep in my homes for now' }).click();
    await p.getByText('It stays in your homes, under Toured.').waitFor();
    assert(hms(homes.negative).status === 'Want to Tour', 'Keep writes nothing');
    await p.close();
  });

  await check('negative → “Archive this home”: status only; Toured date kept', async () => {
    const p = await open('owner', `/tour/${homes.archive}/reflect`);
    await chooseFeeling(p, 'It didn’t feel like home.');
    await p.getByRole('button', { name: 'Save my reflection' }).click();
    await p.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    await p.getByRole('button', { name: 'Skip for now' }).click();
    const toured = hms(homes.archive).toured_at;
    await p.getByRole('button', { name: 'Archive this home' }).click();
    await p.getByText(/Archived\. It’s in your/).waitFor();
    const s = hms(homes.archive);
    assert(s.status === 'Archived' && s.toured_at === toured && s.is_favorite === false, `hms ${JSON.stringify(s)}`);
    await p.close();
  });

  await check('lost response: “couldn’t confirm”, then Try again resends the SAME op → already_applied, one write', async () => {
    const p = await open('owner', `/tour/${homes.lost}/reflect`);
    await chooseFeeling(p, 'Yes, I could see myself here.');
    let first = true;
    await p.route('**/rest/v1/rpc/complete_home_reflection', async (route) => {
      if (!first) return route.continue();
      first = false;
      await route.fetch(); // the database commits…
      return route.abort('failed'); // …and the answer is lost
    });
    await p.getByRole('button', { name: 'Save my reflection' }).click();
    await p.getByText('We couldn’t confirm your reflection was saved.', { exact: false }).waitFor();
    assert(!(await p.getByText('Your reflection is saved.').isVisible().catch(() => false)), 'never “saved” unconfirmed');
    assert(refl(homes.lost)?.revision === 1, 'it did commit once');
    await p.getByRole('button', { name: 'Try again' }).click();
    await p.getByRole('heading', { name: /Did you find any answers\?|A little closer to home\./ }).waitFor();
    assert(refl(homes.lost).revision === 1, 'the retry wrote nothing (already_applied)');
    await p.close();
  });

  await check('two tabs: an older form never overwrites a newer save; it shows what is saved now', async () => {
    const ctx = await contextFor('owner');
    const a = await open('owner', `/tour/${homes.lost}/reflect?edit=1`, { context: ctx });
    const b = await open('owner', `/tour/${homes.lost}/reflect?edit=1`, { context: ctx });
    await a.locator('#tx-reflect-notes').fill('Tab A thoughts.');
    await chooseFeeling(b, 'I’m still thinking about it.');
    await b.getByRole('button', { name: 'Save my reflection' }).click();
    await b.getByRole('heading', { name: /Did you find any answers\?|Take your time\./ }).waitFor();
    await a.getByText('Your reflection was just updated in another tab.', { exact: false }).waitFor();
    await a.getByRole('button', { name: 'Save my reflection' }).click();
    await a.locator('.tx-saved-version').waitFor();
    const r = refl(homes.lost);
    assert(r.feeling === 'unsure' && r.notes === '', `newer save kept: ${JSON.stringify(r)}`);
    await shot(a, 'flow-conflict-1280');
    await a.close(); await b.close();
  });

  await check('sharing: feeling then notes, recipient-only, revocable; Realtor never sees it', async () => {
    const owner = await open('owner', `/homes/${homes.positive}?section=tour`);
    await owner.getByRole('heading', { name: 'Your reflection' }).waitFor();
    await owner.getByRole('checkbox', { name: /how I felt|feeling/i }).click();
    await waitFor(() => refl(homes.positive).share_feeling === true, 'share_feeling not saved');
    assert(refl(homes.positive).shared_with_user_id === CO && refl(homes.positive).share_notes === false, 'feeling only, to the co-buyer');
    await owner.locator('.tx-reflection-privacy', { hasText: /How you felt is shared with/ }).waitFor();

    const co = await open('coBuyer', `/homes/${homes.positive}?section=tour`);
    await co.getByRole('heading', { name: /’s reflection$/ }).waitFor();
    let text = await co.locator('.flh-overlay').innerText();
    assert(/Yes, I could see myself here\./.test(text) && !/Ask about the roof/.test(text), 'feeling only for the co-buyer');
    assert(await co.getByRole('checkbox').count() === 0 || !(await co.locator('.tx-share').count()), 'no edit rights for the reader');

    await owner.getByRole('checkbox', { name: /notes/i }).click();
    await waitFor(() => refl(homes.positive).share_notes === true, 'share_notes not saved');
    await co.reload({ waitUntil: 'networkidle' });
    await co.getByText('Ask about the roof', { exact: false }).waitFor();
    await shot(co, 'detail-shared-cobuyer-1280');

    const realtorHtml = await (await open('realtor', `/people/${SEARCH}/homes/${homes.positive}`)).content();
    assert(!/Ask about the roof|Morning light/.test(realtorHtml), 'Realtor never sees reflections');

    await owner.getByRole('checkbox', { name: /how I felt|feeling/i }).click();
    await waitFor(() => refl(homes.positive).share_feeling === false, 'feeling not revoked');
    await owner.getByRole('checkbox', { name: /notes/i }).click();
    await waitFor(() => refl(homes.positive).share_notes === false, 'notes not revoked');
    assert(refl(homes.positive).shared_with_user_id === null, 'both off clears the target');
    await co.reload({ waitUntil: 'networkidle' });
    text = await co.locator('.flh-overlay').innerText();
    assert(!/Ask about the roof|Shared by/.test(text), 'revocation is immediate');
    await owner.close(); await co.close();
  });

  await check('co-buyer reflects independently; their Favorites empty state uses the reflections copy', async () => {
    const co = await open('coBuyer', '/homes?view=favorites');
    const text = await co.locator('main').innerText();
    assert(/No favorites yet\./.test(text) && /Homes you loved after a visit appear here\./.test(text), `empty state: ${text.slice(0, 300)}`);
    await co.goto(`${base}/tour/${homes.positive}/reflect`, { waitUntil: 'networkidle' });
    await chooseFeeling(co, 'It didn’t feel like home.');
    await co.getByRole('button', { name: 'Save my reflection' }).click();
    await co.getByRole('heading', { name: /Did you find any answers\?|Every visit teaches you something\./ }).waitFor();
    assert(refl(homes.positive, CO)?.feeling === 'not_home' && refl(homes.positive).feeling === 'home', 'independent reflections');
    assert(hms(homes.positive, CO).is_favorite === false && hms(homes.positive).is_favorite === false, 'personal lifecycle');
    await co.close();
  });

  await check('tutorial copy and legacy retirement on the board', async () => {
    const board = await open('owner', '/homes');
    assert(!/I toured this home/.test(await board.content()), 'no legacy card action');
    await board.locator('.hh-shell-action-help').first().click();
    const dialog = board.getByRole('dialog');
    await dialog.getByText('Visit, then tell us if it felt like home.', { exact: false }).waitFor();
    assert(!/record Overall Feeling|Favorite the standouts/.test(await dialog.innerText()), 'retired tutorial copy');
    await board.close();
  });

  await check('Realtor cannot open a reflection route', async () => {
    await notFoundShown(await open('realtor', `/tour/${homes.positive}/reflect`));
  });

  /* ---------------------------- review corrections ---------------------------- */
  // A same-browser message exactly as another view would post it (tourRecordSync.js).
  const postRecord = (p, homeId, record) => p.evaluate(([userId, home, rec]) => {
    const channel = new BroadcastChannel('flh-tour-records'); channel.postMessage({ userId, homeId: home, record: rec }); channel.close();
  }, [OWNER, homeId, record]);
  const asOwner = (sql) => psql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${OWNER}'; ${sql}; commit;`);

  await check('privacy: the four saved combinations, named recipient; editing shared notes says edits stay shared', async () => {
    const owner = await open('owner', `/homes/${homes.positive}?section=tour`);
    const line = owner.locator('.tx-reflection-privacy');
    await line.filter({ hasText: 'Private to you.' }).waitFor();
    await owner.getByRole('checkbox', { name: /how I felt/i }).click();
    await line.filter({ hasText: /^How you felt is shared with .+\. Your notes are private to you\.$/ }).waitFor();
    await owner.getByRole('checkbox', { name: /notes/i }).click();
    await line.filter({ hasText: /^How you felt and your notes are shared with .+\.$/ }).waitFor();
    await owner.getByRole('checkbox', { name: /how I felt/i }).click();
    await line.filter({ hasText: /^Your notes are shared with .+\. How you felt is private to you\.$/ }).waitFor();
    const name = (await line.innerText()).match(/shared with (.+?)\./)[1];
    await shot(owner, 'detail-shared-notes-1280');
    const before = refl(homes.positive);
    assert(before.share_notes && !before.share_feeling && before.shared_with_user_id === CO, `state ${JSON.stringify(before)}`);
    await owner.getByLabel('Your reflection').getByRole('link', { name: 'Edit my reflection' }).click();
    await owner.waitForURL(/reflect\?edit=1/);
    const hint = owner.locator('#tx-notes-hint');
    await hint.filter({ hasText: `Your notes are shared with ${name}, so changes to your notes will be shared with them too when you save.` }).waitFor();
    assert(!/Private to you\. You can choose/.test(await hint.innerText()), 'never claims private');
    await shot(owner, 'flow-edit-shared-1280');
    await owner.locator('#tx-reflect-notes').fill('Morning light in the kitchen. Roof is 6 years old.');
    await owner.getByRole('button', { name: 'Save my reflection' }).click();
    await owner.getByRole('heading', { name: 'Your reflection is updated.' }).waitFor();
    const after = refl(homes.positive);
    assert(after.share_notes && !after.share_feeling && after.shared_with_user_id === CO, 'saving never changes sharing');
    const co = await open('coBuyer', `/homes/${homes.positive}?section=tour`);
    await co.getByText('Roof is 6 years old.', { exact: false }).waitFor();
    await owner.close(); await co.close();
  });

  await check('shared reflections: an older answer held back past a revocation never resurrects the notes', async () => {
    const co = await (await contextFor('coBuyer')).newPage();
    co.on('pageerror', (error) => errors.push(`coBuyer ordering: ${error.message}`));
    let release; const gate = new Promise((resolve) => { release = resolve; });
    let calls = 0; let second = false;
    await co.route('**/rest/v1/rpc/resolve_shared_tour_reflections', async (route) => {
      calls += 1;
      if (calls === 1) { const response = await route.fetch(); await gate; return route.fulfill({ response }); }
      await route.continue();
      second = true;
      return undefined;
    });
    await co.goto(`${base}/homes/${homes.positive}?section=tour`, { waitUntil: 'domcontentloaded' });
    await waitFor(async () => calls >= 1, 'mount read');
    asOwner(`update public.home_tour_reflections set share_feeling = false, share_notes = false, revision = revision + 1 where home_id = '${homes.positive}' and user_id = '${OWNER}'`);
    await co.getByRole('heading', { name: 'Your reflection' }).waitFor();
    await co.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(async () => calls >= 2 && second, 'revalidation read');
    await settle(800);
    release();
    await settle(1200);
    const text = await co.locator('.flh-overlay').innerText();
    assert(!/Roof is 6 years old|Shared by/.test(text), 'the revoked notes came back');
    await co.close();
  });

  await check('freshness: a newer minimal (D1) record never blanks notes or sharing in Your reflection; it re-reads', async () => {
    const owner = await open('owner', `/homes/${homes.positive}?section=tour`);
    await owner.locator('.tx-reflection-privacy', { hasText: 'Private to you.' }).waitFor();
    asOwner(`update public.home_tour_reflections set share_feeling = true, shared_with_user_id = '${CO}', revision = revision + 1 where home_id = '${homes.positive}' and user_id = '${OWNER}'`);
    const r = refl(homes.positive);
    const reads = [];
    owner.on('request', (request) => { if (/home_tour_reflections/.test(request.url()) && request.method() === 'GET') reads.push(request.url()); });
    await postRecord(owner, homes.positive, { tourStartedAt: null, reflectedAt: r.reflected_at, revision: r.revision });
    await owner.locator('.tx-reflection-privacy', { hasText: /^How you felt is shared with .+\. Your notes are private to you\.$/ }).waitFor();
    assert(reads.length >= 1, 'an authoritative re-read was made');
    const text = await owner.locator('.flh-overlay').innerText();
    assert(/Roof is 6 years old/.test(text) && /Yes, I could see myself here\./.test(text), 'full notes and feeling kept');
    await owner.close();
  });

  await check('freshness: a board excerpt never initialises the editor; a newer one is replaced by the full row', async () => {
    const owner = await open('owner', `/tour/${homes.positive}/reflect?edit=1`);
    await waitFor(async () => /Roof is 6 years old/.test(await owner.locator('#tx-reflect-notes').inputValue()), 'full notes in the editor');
    asOwner(`select public.complete_home_reflection('${homes.positive}', ${refl(homes.positive).revision}, '${randomUUID()}', 'home', 'Changed in another tab.\nSecond line.')`);
    const r = refl(homes.positive);
    await postRecord(owner, homes.positive, { tourStartedAt: null, reflectedAt: r.reflected_at, revision: r.revision, feeling: 'home', excerpt: '“Changed in another tab.”' });
    await waitFor(async () => (await owner.locator('#tx-reflect-notes').inputValue()) === 'Changed in another tab.\nSecond line.', 'the full row, not the excerpt');
    await owner.close();
  });

  await check('freshness: board → Edit my reflection → Back / Forward never shows an excerpt or older notes in the editor (production navigation)', async () => {
    const board = await open('owner', '/homes?view=favorites');
    asOwner(`update public.home_member_state set is_favorite = true where home_id = '${homes.positive}' and user_id = '${OWNER}'`);
    await board.reload({ waitUntil: 'networkidle' });
    const card = board.locator('.hh-home-card', { hasText: '14 Maple Ct' });
    await card.locator('.tx-strip-excerpt', { hasText: 'Changed in another tab.' }).waitFor();
    await card.getByRole('link', { name: 'Edit my reflection' }).first().click();
    await board.waitForURL(/reflect\?edit=1/);
    const notes = board.locator('#tx-reflect-notes');
    await waitFor(async () => (await notes.inputValue()) === 'Changed in another tab.\nSecond line.', 'full notes after a board navigation');
    await board.goBack(); await board.waitForURL(/view=favorites/);
    asOwner(`select public.complete_home_reflection('${homes.positive}', ${refl(homes.positive).revision}, '${randomUUID()}', 'home', 'Newest notes.')`);
    await board.goForward(); await board.waitForURL(/reflect\?edit=1/);
    await waitFor(async () => (await board.locator('#tx-reflect-notes').inputValue()) === 'Newest notes.', 'a replayed editor re-reads the newest full row');
    assert(!/“/.test(await board.locator('#tx-reflect-notes').inputValue()), 'never the excerpt');
    await board.close();
  });

  await check('answers: a same-criterion answer from another tab is kept; explicit choice; unrelated answer saved', async () => {
    const p = await open('owner', `/tour/${homes.answers}/reflect`);
    await chooseFeeling(p, 'I’m still thinking about it.');
    await p.getByRole('button', { name: 'Save my reflection' }).click();
    await p.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    await p.locator('.tx-answer', { hasText: 'Kitchen Island' }).locator('.tx-answer-option', { hasText: 'Yes' }).click();
    await p.locator('.tx-answer', { hasText: 'Walk-in Pantry' }).locator('.tx-answer-option', { hasText: 'Yes' }).click();
    psql(`update public.home_member_state set checks = checks || '{"features:Kitchen Island":"no"}' where home_id = '${homes.answers}' and user_id = '${OWNER}'`);
    await p.getByRole('button', { name: 'Save my answers' }).click();
    await p.locator('.tx-answer-conflict').waitFor();
    let checks = hms(homes.answers).checks;
    assert(checks['features:Kitchen Island'] === 'no' && checks['features:Walk-in Pantry'] === true, `checks ${JSON.stringify(checks)}`);
    assert(await p.locator('.tx-answer', { hasText: 'Kitchen Island' }).locator('.tx-answer-option.is-selected', { hasText: 'Yes' }).count() === 1, 'my answer kept selected');
    assert(await p.getByRole('button', { name: 'Save my answers' }).isDisabled(), 'choose first');
    await shot(p, 'flow-answers-conflict-1280');
    await p.setViewportSize({ width: 375, height: 844 });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 0, `375px conflict overflow ${overflow}`);
    const small = await p.evaluate(() => [...document.querySelectorAll('.tx-answer-conflict button')].map((el) => el.getBoundingClientRect()).filter((r) => r.height < 44).length);
    assert(small === 0, 'conflict buttons are 44px targets');
    await shot(p, 'flow-answers-conflict-375');
    await p.setViewportSize({ width: 1280, height: 900 });
    await p.getByRole('button', { name: 'Keep my answer' }).click();
    await p.getByRole('button', { name: 'Save my answers' }).click();
    await p.getByRole('heading', { name: 'Take your time.' }).waitFor();
    checks = hms(homes.answers).checks;
    assert(checks['features:Kitchen Island'] === true && checks['features:Walk-in Pantry'] === true, `kept: ${JSON.stringify(checks)}`);
    assert(refl(homes.answers).revision === 1, 'the reflection was written once');
    await p.close();
  });

  await check('rental search: no reflection route, entry or Your reflection', async () => {
    const saved = psql(`select priorities::text from public.search_member_priorities where user_id = '${OWNER}'`);
    psql(`update public.search_member_priorities set priorities = jsonb_set(priorities, '{searchType}', '"rent_home"') where user_id = '${OWNER}'`);
    try {
      await notFoundShown(await open('owner', `/tour/${homes.positive}/reflect`));
      const board = await open('owner', '/homes');
      assert(!/Edit my reflection|Share your impressions/.test(await board.content()), 'no D2 entry on a rental board');
      const detail = await open('owner', `/homes/${homes.positive}?section=tour`);
      assert(!/Your reflection<|Remove from Favorites/.test(await detail.content()), 'no Your reflection on a rental search');
      await board.close(); await detail.close();
    } finally {
      psql(`update public.search_member_priorities set priorities = ${lit(saved)}::jsonb where user_id = '${OWNER}'`);
    }
  });

  await check('320–1440: no horizontal overflow, 44px targets on the flow and home detail', async () => {
    for (const width of [320, 375, 390, 430, 768, 1280, 1440]) {
      const ctx = await contextFor('owner', { fresh: true, viewport: { width, height: 844 } });
      for (const path of [`/tour/${homes.lost}/reflect?edit=1`, `/homes/${homes.positive}?section=tour`]) {
        const p = await open('owner', path, { context: ctx });
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(overflow <= 0, `${width}px ${path}: overflow ${overflow}`);
        const small = await p.evaluate(() => [...document.querySelectorAll('.tx-content button, .tx-content a.tx-button, .tx-feeling, .tx-answer-option, .tx-share-option')]
          .filter((el) => el.offsetParent).map((el) => el.getBoundingClientRect()).filter((r) => r.height < 44).length);
        assert(small === 0, `${width}px ${path}: ${small} targets under 44px`);
        await shot(p, `${path.includes('reflect') ? 'flow' : 'detail'}-${width}`);
        if (AXE && (width === 375 || width === 1280)) {
          await p.addScriptTag({ content: readFileSync(AXE, 'utf8') });
          const violations = await p.evaluate(async () => (await window.axe.run(document.querySelector('.tx-content, .flh-overlay') || document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v) => `${v.id}(${v.nodes.length})`));
          axeReport.push(`${width}px ${path.includes('reflect') ? 'flow' : 'detail'}: ${violations.join(', ') || 'none'}`);
        }
        await p.close();
      }
      await ctx.close();
    }
  });
}

/* ------------------------- phases: the other flag states ------------------------- */

if (phase !== 'on') {
  await check(`${phase}: the reflection route is a 404`, async () => {
    await notFoundShown(await open('owner', `/tour/${homes.positive}/reflect`));
  });
  await check(`${phase}: no D2 entry points or copy anywhere`, async () => {
    for (const path of ['/homes', `/homes/${homes.legacyFav}?section=tour`, ...(phase === 'd1' ? [`/tour/${homes.positive}`] : [])]) {
      const p = await open('owner', path);
      const html = await p.content();
      assert(!/Share your impressions|Edit my reflection|already toured this home|Your reflection<|Homes you loved after a visit|Visit, then tell us/.test(html), `${path}: D2 copy`);
      await p.close();
    }
  });
  await check(`${phase}: the legacy take is unchanged (Record your take / I toured this home)`, async () => {
    // The legacy Want to Tour list (/tour) has the card action with Touring
    // off; with Touring on (D1) that route is the board's Want to Tour view,
    // which never showed it (unchanged from main), so only the detail is checked.
    if (phase !== 'd1') {
      const board = await open('owner', '/tour');
      await board.getByRole('button', { name: 'I toured this home' }).first().waitFor();
    }
    const detail = await open('owner', `/homes/${homes.legacyFav}?section=tour`);
    const detailHtml = await detail.content();
    assert(!/Remove from Favorites/.test(detailHtml), 'D2 control absent');
    await detail.getByRole('button', { name: /record my take|Record your take|Edit your take/ }).first().waitFor();
  });
}

restorePriorities();
psql(`delete from public.homes where address like '%(D2 QA)%'`);
await browser.close();
console.log(results.join('\n'));
if (axeReport.length) console.log(`\naxe (WCAG 2.1 AA, scoped to the D2 surface):\n${axeReport.join('\n')}`);
if (errors.length) { console.log(`\nconsole / page errors (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`); }
console.log(`\n${results.filter((r) => r.startsWith('ok')).length}/${results.length} passed (${phase})`);
