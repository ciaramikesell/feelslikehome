#!/usr/bin/env node
// The Touring Experience D2 — final acceptance checks. DEVELOPMENT ONLY.
//
// Runs against the isolated real-Postgres stand-in (scripts/qa/supabase-standin.mjs)
// and a production build with FLH_TOURING_EXPERIENCE=on FLH_TOUR_REFLECTIONS=on.
// It never touches the stand-in's shared fixture (its owner, co-buyer, Realtor
// and search): it creates its OWN disposable search and accounts, and removes
// what it created at the end.
//
//   1. Mobile conflict resolution: at 320, 375 and 390 px, on a touch
//      viewport, the concurrent-answer conflict choices ("Keep my answer",
//      "Use the saved answer") and Save are reached by ordinary scrolling and
//      tapped at the point a finger would land; the element at that point must
//      be the control itself (not the fixed bottom navigation, the floating
//      Feedback tab or anything else).
//   2. Co-buyer removal through the app (My Search → Remove → Remove, i.e.
//      removeMember → search_members DELETE → revoke_departed_reflection_shares):
//      shared content is gone for the removed person, a delayed earlier answer
//      cannot restore it, a context change disowns a read in flight,
//      re-inviting or replacing the co-buyer restores nothing, and the author's
//      reflection stays intact.
//   3. Intentional Match refinement: after skipping the optional questions,
//      the buyer answers the same criterion in Match Criteria; an ordinary
//      reflection edit never reopens the questions.
//
//   FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/touring-d2-acceptance-e2e.mjs standin.json [baseUrl]
// FLH_ACC_ONLY=mobile|removal|refine runs one section.
// Screenshots go to FLH_QA_SHOTS when set.
import { mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire, register } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, base = 'http://localhost:3200'] = process.argv.slice(2);
if (!infoPath) throw new Error('Usage: touring-d2-acceptance-e2e.mjs <standin.json> [baseUrl]');
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const SHOTS = process.env.FLH_QA_SHOTS || null;
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|places|Failed to load resource|404 \(Not Found\)|net::ERR_FAILED|Failed to fetch|Co-Buyer management/i;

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
const ONLY = process.env.FLH_ACC_ONLY || '';
let section = '';
const check = async (name, fn) => {
  if (ONLY && ONLY !== section) return;
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; }
};
const waitFor = async (fn, message, timeout = 10000) => {
  const until = Date.now() + timeout;
  for (;;) { if (await fn()) return; if (Date.now() > until) throw new Error(message); await new Promise((r) => setTimeout(r, 150)); }
};
const settle = (ms = 1000) => new Promise((r) => setTimeout(r, ms));

/* ------------------------- disposable accounts and search ------------------------- */

const RUN = randomUUID().slice(0, 8);
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sessionFor(user) {
  const now = Math.floor(Date.now() / 1000);
  const token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 7 * 24 * 3600 })}.qa`;
  return {
    access_token: token, refresh_token: `refresh-${user.id}`, token_type: 'bearer', expires_in: 7 * 24 * 3600, expires_at: now + 7 * 24 * 3600,
    user: { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, user_metadata: { first_name: user.firstName, last_name: user.lastName }, app_metadata: { provider: 'email' } },
  };
}
function createUser(key, firstName) {
  const user = { id: randomUUID(), email: `d2-${key}-${RUN}@example.com`, firstName, lastName: 'QA' };
  psql(`insert into auth.users (id, email, raw_user_meta_data) values ('${user.id}', ${lit(user.email)}, ${lit(JSON.stringify({ first_name: firstName, last_name: 'QA' }))}::jsonb)`);
  psql(`update public.profiles set onboarding_complete = true where id = '${user.id}'`);
  user.session = sessionFor(user);
  user.api = createClient(info.url, 'qa', { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${user.session.access_token}` } } });
  return user;
}

register('../../test/support/aliasHooks.mjs', import.meta.url);
const C = await import('../../src/lib/supabase/collaboration.js');
const { normalizePriorities } = await import('../../src/lib/constants.js');
const { applySearchChoice } = await import('../../src/lib/onboarding.js');
const { addCriterion } = await import('../../src/lib/searchProfile.js');

const owner = createUser('owner', 'Olive');
const co = createUser('co', 'Cory');
const replacement = createUser('replacement', 'Remy');
const SEARCH = q(`select id from public.searches where user_id = '${owner.id}'`)[0].id;
let ownerPriorities;
{
  let p = applySearchChoice(normalizePriorities({}), 'home_buy');
  p.budget = { ...p.budget, value: '450000', tier: 'must' };
  p.bedsMin = { ...p.bedsMin, value: '3', tier: 'must' };
  for (const label of ['Kitchen Island', 'Walk-in Pantry', 'Mudroom', 'Home Office', 'Fireplace']) p = addCriterion(p, { categoryKey: 'features', label, kind: 'check' }, 'important');
  ownerPriorities = p;
  await C.savePriorities(owner.api, { id: SEARCH }, owner.id, p);
}
async function invite(member) {
  const invitation = await C.createInvitation(owner.api, SEARCH, owner.id, member.email, 'co_buyer');
  // The stand-in returns only the id from insert…select; the token is read
  // from the database as the invitation email link would carry it.
  const token = invitation.token || q(`select token from public.search_invitations where id = '${invitation.id}'`)[0].token;
  const accepted = await C.acceptInvitation(member.api, token);
  assert(accepted?.success !== false, `invitation not accepted: ${JSON.stringify(accepted)}`);
  await C.setActiveSearch(member.api, member.id, SEARCH);
  // Their own preferences for this search (so the app does not send them to
  // the joining preferences flow).
  await C.savePriorities(member.api, { id: SEARCH }, member.id, ownerPriorities);
}
await invite(co);

const homes = {};
function addHome(key, address) {
  const id = randomUUID();
  psql(`insert into public.homes (id, user_id, search_id, address, price, beds, baths) values ('${id}', '${owner.id}', '${SEARCH}', ${lit(`${address} (D2 acceptance ${RUN})`)}, '395000', '3', '2')`);
  psql(`insert into public.home_member_state (home_id, user_id, status) values ('${id}', '${owner.id}', 'Want to Tour')`);
  homes[key] = id;
}
addHome('m320', '320 Aspen Ct, Ferndale, MI');
addHome('m375', '375 Aspen Ct, Ferndale, MI');
addHome('m390', '390 Aspen Ct, Ferndale, MI');
addHome('shared', '12 Rowan St, Berkley, MI');
addHome('other', '14 Rowan St, Berkley, MI');
addHome('refine', '8 Elm Row, Clawson, MI');

const refl = (home, user = owner.id) => q(`select feeling, notes, revision, share_feeling, share_notes, shared_with_user_id from public.home_tour_reflections where home_id = '${home}' and user_id = '${user}'`)[0] || null;
const checksOf = (home, user = owner.id) => q(`select checks from public.home_member_state where home_id = '${home}' and user_id = '${user}'`)[0]?.checks || {};
const memberRole = (user) => q(`select role from public.search_members where search_id = '${SEARCH}' and user_id = '${user.id}'`)[0]?.role || null;

/* ------------------------------------ browser ------------------------------------ */

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const errors = [];
async function contextFor(user, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(user.session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => { try { localStorage.setItem('flh-mobile-tour-dismissed', '1'); } catch { /* ignore */ } });
  return context;
}
async function open(context, path, label, { waitUntil = 'networkidle' } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(`${label} ${path}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) errors.push(`${label} ${path}: ${message.text().slice(0, 300)}`); });
  await page.goto(`${base}${path}`, { waitUntil });
  return page;
}
const shot = async (page, name, fullPage = false) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); } };
const chooseFeeling = (page, label) => page.locator('.tx-feeling', { hasText: label }).click();

// The part of the viewport not covered by fixed chrome at the bottom (the
// mobile navigation), measured from the page itself.
const clearBottom = (page) => page.evaluate(() => {
  const nav = [...document.querySelectorAll('body *')].find((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.position === 'fixed' && rect.bottom >= window.innerHeight - 1 && rect.width >= window.innerWidth * 0.9 && rect.height > 20 && style.display !== 'none' && style.visibility !== 'hidden';
  });
  return nav ? nav.getBoundingClientRect().top : window.innerHeight;
});

// Ordinary scrolling (wheel steps, as a finger or trackpad would) until the
// control's centre is inside the uncovered part of the viewport; then the
// element a tap at that centre would hit must be the control itself.
async function reachAndHitTest(page, locator, name) {
  const handle = await locator.elementHandle();
  for (let step = 0; step < 60; step += 1) {
    const box = await handle.boundingBox();
    const limit = await clearBottom(page);
    if (box && box.y >= 8 && box.y + box.height <= limit - 4) break;
    const dy = !box ? 200 : box.y < 8 ? -120 : 120;
    await page.mouse.wheel(0, dy);
    await settle(60);
  }
  const box = await handle.boundingBox();
  const limit = await clearBottom(page);
  assert(box && box.y >= 0 && box.y + box.height <= limit, `${name}: not reachable above the bottom navigation (box ${JSON.stringify(box)}, clear to ${limit})`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = await page.evaluate(([px, py, el]) => { const top = document.elementFromPoint(px, py); return Boolean(top && (top === el || el.contains(top))); }, [x, y, handle]);
  assert(hit, `${name}: something else is on top of it at (${Math.round(x)}, ${Math.round(y)})`);
  assert(box.height >= 44, `${name}: ${box.height}px tall`);
  return { x, y };
}

/* ----------------------------- 1. mobile conflict UI ----------------------------- */

section = 'mobile';
for (const [width, key, choice] of [[320, 'm320', 'mine'], [375, 'm375', 'saved'], [390, 'm390', 'mine']]) {
  await check(`${width}px: the answer conflict choices and Save are reachable by scrolling and tappable, clear of the bottom navigation`, async () => {
    const context = await contextFor(owner, { viewport: { width, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const page = await open(context, `/tour/${homes[key]}/reflect`, `owner ${width}`);
    await chooseFeeling(page, 'I’m still thinking about it.');
    await page.getByRole('button', { name: 'Save my reflection' }).tap();
    await page.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
    const items = await page.locator('.tx-answer-label').allInnerTexts();
    assert(items.length >= 3, `questions: ${items.join(', ')}`);
    // Conflict on a criterion in the middle of the list.
    const target = items.includes('Mudroom') ? 'Mudroom' : items[Math.floor(items.length / 2)];
    const keyOf = { 'Kitchen Island': 'features:Kitchen Island', 'Walk-in Pantry': 'features:Walk-in Pantry', Mudroom: 'features:Mudroom', 'Home Office': 'features:Home Office', Fireplace: 'features:Fireplace' };
    await page.locator('.tx-answer', { hasText: target }).locator('.tx-answer-option', { hasText: 'Yes' }).tap();
    await page.locator('.tx-answer', { hasText: items[0] }).locator('.tx-answer-option', { hasText: 'No' }).tap();
    psql(`update public.home_member_state set checks = checks || '${JSON.stringify({ [keyOf[target]]: 'no' })}' where home_id = '${homes[key]}' and user_id = '${owner.id}'`);
    const save = page.getByRole('button', { name: 'Save my answers' });
    await page.mouse.wheel(0, 4000);
    const savePoint = await reachAndHitTest(page, save, 'Save my answers');
    await page.touchscreen.tap(savePoint.x, savePoint.y);
    await page.locator('.tx-answer-conflict').waitFor();
    await page.mouse.wheel(0, -4000);
    await settle(200);
    const keep = page.getByRole('button', { name: 'Keep my answer' });
    const use = page.getByRole('button', { name: 'Use the saved answer' });
    await reachAndHitTest(page, keep, 'Keep my answer');
    const usePoint = await reachAndHitTest(page, use, 'Use the saved answer');
    const keepPoint = await reachAndHitTest(page, keep, 'Keep my answer');
    await shot(page, `acceptance-conflict-${width}`);
    // The end of the page clears the navigation too (its bottom reservation).
    await page.mouse.wheel(0, 4000);
    await settle(200);
    const skip = await page.getByRole('button', { name: 'Skip for now' }).boundingBox();
    assert(skip.y + skip.height <= await clearBottom(page), 'the last control is not hidden at the end of the page');
    await shot(page, `acceptance-conflict-${width}-end`);
    // Tap the chosen resolution where a finger lands.
    const point = choice === 'mine' ? await reachAndHitTest(page, keep, 'Keep my answer') : await reachAndHitTest(page, use, 'Use the saved answer');
    void keepPoint; void usePoint;
    await page.touchscreen.tap(point.x, point.y);
    await waitFor(async () => (await page.locator('.tx-answer-conflict').count()) === 0, 'the choice was not taken');
    await page.mouse.wheel(0, 4000);
    const again = await reachAndHitTest(page, save, 'Save my answers (after choosing)');
    await page.touchscreen.tap(again.x, again.y);
    await page.getByRole('heading', { name: 'Take your time.' }).waitFor();
    const checks = checksOf(homes[key]);
    assert(checks[keyOf[target]] === (choice === 'mine' ? true : 'no'), `${target}: ${JSON.stringify(checks)}`);
    assert(checks[keyOf[items[0]]] === 'no', 'the unrelated answer was saved');
    await context.close();
  });
}

/* --------------------------- 2. co-buyer removal --------------------------- */

section = 'removal';
const ownerDesk = await contextFor(owner);
const coDesk = await contextFor(co);
const SHARED_NOTES = `Porch light at dusk ${RUN}.`;

await check('setup: the owner reflects and shares feeling and notes with the co-buyer; the co-buyer reads them', async () => {
  const page = await open(ownerDesk, `/tour/${homes.shared}/reflect`, 'owner');
  await chooseFeeling(page, 'Yes, I could see myself here.');
  await page.locator('#tx-reflect-notes').fill(SHARED_NOTES);
  await page.getByRole('button', { name: 'Save my reflection' }).click();
  await page.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.goto(`${base}/homes/${homes.shared}?section=tour`, { waitUntil: 'networkidle' });
  await page.getByRole('checkbox', { name: /how I felt/i }).click();
  await waitFor(() => refl(homes.shared)?.share_feeling === true, 'feeling not shared');
  await page.getByRole('checkbox', { name: /notes/i }).click();
  await waitFor(() => refl(homes.shared)?.share_notes === true, 'notes not shared');
  assert(refl(homes.shared).shared_with_user_id === co.id, 'shared with the co-buyer');
  await page.close();
  const reader = await open(coDesk, `/homes/${homes.shared}?section=tour`, 'co');
  await reader.getByText(SHARED_NOTES).waitFor();
  await reader.close();
});

await check('context change: a read in flight for one home is disowned when the view moves to another home', async () => {
  const page = await coDesk.newPage();
  page.on('pageerror', (error) => errors.push(`co context: ${error.message}`));
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let held = 0; let heldBody = '';
  await page.route('**/rest/v1/rpc/resolve_shared_tour_reflections', async (route) => {
    const body = route.request().postDataJSON?.() || {};
    if (!held && (body.p_home_ids || []).includes(homes.shared)) { held += 1; const response = await route.fetch(); heldBody = await response.text(); await gate; return route.fulfill({ response, body: heldBody }); }
    return route.continue();
  });
  await page.goto(`${base}/homes/${homes.shared}?section=tour`, { waitUntil: 'domcontentloaded' });
  await waitFor(async () => held === 1, 'the read for the shared home was not made');
  await page.getByRole('heading', { name: 'Your reflection' }).waitFor();
  // Client-side navigation to another home (same app, no reload).
  await page.evaluate((path) => { window.next.router.push(path); }, `/homes/${homes.other}?section=tour`);
  await page.waitForURL(new RegExp(homes.other));
  await page.locator('.flh-overlay', { hasText: '14 Rowan St' }).waitFor();
  await waitFor(async () => heldBody, 'the held answer');
  assert(heldBody.includes(SHARED_NOTES), 'the held answer carries the shared notes');
  release();
  await settle(1200);
  const text = await page.locator('.flh-overlay').innerText();
  assert(!text.includes(SHARED_NOTES) && !/Shared by/.test(text), 'the other home’s shared notes appeared after the view moved');
  await page.close();
});

let removedPage;
await check('removal: the owner removes the co-buyer in My Search; a delayed earlier answer cannot restore the shared notes', async () => {
  // The co-buyer has the home open; its mount read is answered by the
  // database BEFORE the removal, and that answer is held back until after.
  removedPage = await coDesk.newPage();
  removedPage.on('pageerror', (error) => errors.push(`co removal: ${error.message}`));
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0; let revalidated = false; let earlyBody = '';
  await removedPage.route('**/rest/v1/rpc/resolve_shared_tour_reflections', async (route) => {
    calls += 1;
    if (calls === 1) { const response = await route.fetch(); earlyBody = await response.text(); await gate; return route.fulfill({ response, body: earlyBody }); }
    await route.continue();
    revalidated = true;
    return undefined;
  });
  await removedPage.goto(`${base}/homes/${homes.shared}?section=tour`, { waitUntil: 'domcontentloaded' });
  await waitFor(async () => calls === 1, 'mount read');
  await removedPage.getByRole('heading', { name: 'Your reflection' }).waitFor();

  const search = await open(ownerDesk, '/search', 'owner search');
  // My Search → Your People → Remove {name} from this search → Remove.
  await search.getByRole('button', { name: /^Your People\./ }).click();
  await search.getByRole('button', { name: /^Remove .+ from this search$/ }).click();
  await search.getByRole('dialog', { name: /^Remove .+\?$/ }).getByRole('button', { name: 'Remove', exact: true }).click();
  await waitFor(() => memberRole(co) === null, 'membership not removed');
  await search.close();
  const after = refl(homes.shared);
  assert(!after.share_feeling && !after.share_notes && after.shared_with_user_id === null, `shares cleared by the database: ${JSON.stringify(after)}`);
  assert(after.notes === SHARED_NOTES && after.feeling === 'home', 'the author’s reflection is intact');

  await removedPage.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(async () => revalidated, 'revalidation read');
  await settle(600);
  await waitFor(async () => earlyBody, 'the earlier answer');
  assert(earlyBody.includes(SHARED_NOTES), 'the delayed earlier answer (read before removal) carries the shared notes');
  release();
  await settle(1500);
  const text = await removedPage.locator('body').innerText();
  assert(!text.includes(SHARED_NOTES) && !/Shared by/.test(text), 'the delayed answer restored revoked content');
  await shot(removedPage, 'acceptance-removed-delayed');
});

await check('removal: the removed participant can no longer read the shared reflection (page and API)', async () => {
  const page = await open(coDesk, `/homes/${homes.shared}?section=tour`, 'co removed');
  assert(!(await page.content()).includes(SHARED_NOTES), 'shared notes visible after removal');
  await page.close();
  const { data, error } = await co.api.rpc('resolve_shared_tour_reflections', { p_search_id: SEARCH, p_home_ids: [homes.shared] });
  assert(error || !(data || []).length, `API still returns: ${JSON.stringify(data)}`);
  const direct = await co.api.from('home_tour_reflections').select('notes').eq('home_id', homes.shared);
  assert(!(direct.data || []).some((row) => row.notes), 'raw rows readable');
  await removedPage?.close();
});

await check('re-invite: the same co-buyer comes back and sees nothing shared; sharing is not restored', async () => {
  await invite(co);
  assert(memberRole(co) === 'co_buyer', 'rejoined');
  const r = refl(homes.shared);
  assert(!r.share_feeling && !r.share_notes && r.shared_with_user_id === null, `historical sharing restored: ${JSON.stringify(r)}`);
  const page = await open(coDesk, `/homes/${homes.shared}?section=tour`, 'co rejoined');
  await page.getByRole('heading', { name: 'Your reflection' }).waitFor();
  assert(!(await page.content()).includes(SHARED_NOTES), 'shared notes visible after re-invite');
  await page.close();
  const { data } = await co.api.rpc('resolve_shared_tour_reflections', { p_search_id: SEARCH, p_home_ids: [homes.shared] });
  assert(!(data || []).length, 'API returns shared content after re-invite');
});

await check('replacement: a new co-buyer sees nothing shared; the author sees "Private to you." with the reflection intact', async () => {
  await C.removeMember(owner.api, SEARCH, co.id);
  await invite(replacement);
  const page = await open(await contextFor(replacement), `/homes/${homes.shared}?section=tour`, 'replacement');
  await page.getByRole('heading', { name: 'Your reflection' }).waitFor();
  assert(!(await page.content()).includes(SHARED_NOTES), 'historical notes visible to the replacement');
  await page.close();
  const author = await open(ownerDesk, `/homes/${homes.shared}?section=tour`, 'owner after');
  await author.locator('.tx-reflection-privacy', { hasText: 'Private to you.' }).waitFor();
  const text = await author.locator('.flh-overlay').innerText();
  assert(text.includes(SHARED_NOTES) && /Yes, I could see myself here\./.test(text), 'the author’s reflection is intact');
  assert(/Sharing with Remy/.test(text), 'controls now name the replacement, unchecked');
  assert(await author.getByRole('checkbox', { name: /how I felt/i }).isChecked() === false, 'nothing shared with the replacement');
  await shot(author, 'acceptance-author-after-replacement');
  await author.close();
});

/* ------------------------- 3. intentional Match refinement ------------------------- */

section = 'refine';

await check('skip the questions, then answer the same criterion in Match Criteria; an edit never reopens the questions', async () => {
  const page = await open(ownerDesk, `/tour/${homes.refine}/reflect`, 'owner refine');
  await chooseFeeling(page, 'I’m still thinking about it.');
  await page.locator('#tx-reflect-notes').fill('Big yard.');
  await page.getByRole('button', { name: 'Save my reflection' }).click();
  await page.getByRole('heading', { name: 'Did you find any answers?' }).waitFor();
  assert(await page.locator('.tx-answer', { hasText: 'Kitchen Island' }).count() === 1, 'Kitchen Island offered');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByRole('heading', { name: 'Take your time.' }).waitFor();
  assert(checksOf(homes.refine)['features:Kitchen Island'] === undefined, 'skip writes nothing');

  // The existing Match interface: Home → Match Criteria → Kitchen Island → Yes.
  await page.goto(`${base}/homes/${homes.refine}?section=match`, { waitUntil: 'networkidle' });
  const criteria = page.locator('[aria-label="Match criteria"]');
  await criteria.waitFor();
  const important = criteria.locator('.flh-mc2-tier.is-important');
  const row = important.locator('fieldset.flh-mc2-answer', { has: page.locator('legend', { hasText: 'Kitchen Island' }) });
  // Important is collapsible on small screens ("Show"); open it if needed.
  const toggle = important.locator('.flh-mc2-toggle');
  if (!(await row.isVisible()) && await toggle.isVisible()) await toggle.click();
  await row.locator('label.is-yes').click();
  await waitFor(() => checksOf(homes.refine)['features:Kitchen Island'] === true, 'the Match answer was not saved');
  await shot(page, 'acceptance-match-refine');

  // An ordinary edit: the questions are not reopened.
  await page.goto(`${base}/tour/${homes.refine}/reflect?edit=1`, { waitUntil: 'networkidle' });
  await page.locator('#tx-reflect-notes').fill('Big yard. Small kitchen.');
  await page.getByRole('button', { name: 'Save my reflection' }).click();
  await page.getByRole('heading', { name: 'Your reflection is updated.' }).waitFor();
  assert(!(await page.getByRole('heading', { name: 'Did you find any answers?' }).isVisible().catch(() => false)), 'the questions reopened after an edit');
  assert(checksOf(homes.refine)['features:Kitchen Island'] === true, 'the Match answer is kept');
  // A different feeling is still an ordinary edit.
  await page.goto(`${base}/tour/${homes.refine}/reflect?edit=1`, { waitUntil: 'networkidle' });
  await chooseFeeling(page, 'Yes, I could see myself here.');
  await page.getByRole('button', { name: 'Save my reflection' }).click();
  await page.getByRole('heading', { name: 'A little closer to home.' }).waitFor();
  assert(!(await page.getByRole('heading', { name: 'Did you find any answers?' }).isVisible().catch(() => false)), 'the questions reopened after a feeling change');
  await page.close();
});

/* ----------------------------------- cleanup ----------------------------------- */

await browser.close();
const users = [owner, co, replacement].map((user) => `'${user.id}'`).join(',');
psql(`delete from public.homes where search_id = '${SEARCH}'`);
psql(`delete from public.search_members where search_id = '${SEARCH}'`);
psql(`delete from public.search_invitations where search_id = '${SEARCH}'`);
psql(`delete from public.searches where user_id in (${users})`);
psql(`delete from auth.users where id in (${users})`);
console.log(results.join('\n'));
if (errors.length) console.log(`\nconsole / page errors (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`);
console.log(`\n${results.filter((r) => r.startsWith('ok')).length}/${results.length} passed (acceptance)`);
