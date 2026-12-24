#!/usr/bin/env node
// Home Discovery V9: where each kind of account lands. DEVELOPMENT ONLY.
// The real routes, signed in, against the stand-in (home-discovery-three-steps-e2e.mjs):
//   node scripts/qa/home-discovery-routing-e2e.mjs standin.json on|off baseUrl
// `on` / `off` is what FLH_HOME_DISCOVERY_V9 is set to on that server.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const [infoPath, flag, base] = process.argv.slice(2);
const on = flag === 'on';
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const { owner, newBuyer, newRenter } = info.users;
function psql(sql) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-U', 'postgres', '-d', info.database, '-f', '-'];
  if (process.env.FLH_TEST_PGPORT) args.push('-p', process.env.FLH_TEST_PGPORT);
  const result = spawnSync('psql', args, { input: sql, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${String(error.message).split('\n').slice(0, 6).join(' ')}`); process.exitCode = 1; }
};
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
async function session(user) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (user) await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(user.session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  return page;
}
// Opens a path and says where it ends up, and whether that is a page or a
// 404. Pages stream, so a redirect or a 404 arrives after a first 200.
async function lands(page, path) {
  const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
  let before;
  do { before = page.url(); await page.waitForTimeout(500); } while (page.url() !== before);
  const missing = response.status() === 404 || await page.getByText(/page could not be found|page not found/i).count() > 0;
  return [new URL(page.url()).pathname, missing ? 404 : 200];
}
const all = async (page, expected) => { for (const [path, want] of Object.entries(expected)) assert.deepEqual(await lands(page, path), want, path); };

await check(`signed out: /discovery and /profile ${on ? 'ask to sign in' : 'are 404'}`, async () => {
  const page = await session(null);
  await all(page, on ? { '/discovery': ['/auth/sign-in', 200], '/profile': ['/auth/sign-in', 200] } : { '/discovery': ['/discovery', 404], '/profile': ['/profile', 404] });
  await page.context().close();
});
await check(`new account, from the home page and from My Homes: ${on ? 'Home Discovery' : 'the existing onboarding'}`, async () => {
  assert.equal(psql(`select onboarding_complete from public.profiles where id = '${newBuyer.id}'`), 'f', 'unfinished, as signup leaves it');
  const page = await session(newBuyer);
  const start = on ? ['/discovery', 200] : ['/onboarding', 200];
  await all(page, { '/': start, '/homes': start, '/onboarding': start, '/discovery': on ? start : ['/discovery', 404] });
  if (on) {
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Home looks a little different to everyone.' }).waitFor();
    assert.equal(await page.locator('input[name=welcome-search]:checked').count(), 0);
    // Not only the introduction: the new Step 1, saved, and resumed from the home page.
    await page.getByLabel('Buy a home').check();
    await page.getByRole('button', { name: /Discover my preferences/ }).click();
    await page.waitForURL(/step=1/);
    await page.locator('.nd-segment:has(input[name=garage-capacity][value="1.5"])').click();
    await page.getByRole('button', { name: /^Continue/ }).click();
    await page.waitForURL(/step=2/);
    assert.equal(await page.locator('.nd-gallery .nd-card').count(), 24);
    await page.getByText('Saved to your private draft').waitFor();
    // Buy or rent is asked again (nothing is confirmed yet); the answers and the step are kept.
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Buy a home').check();
    await page.getByRole('button', { name: /Discover my preferences/ }).click();
    await page.waitForURL(/step=2/);
  }
  await page.context().close();
});
await check('new account that chose to rent: the existing rental onboarding, never Home Discovery', async () => {
  psql(`delete from public.search_member_priorities where user_id = '${newRenter.id}'`);
  const page = await session(newRenter);
  if (on) {
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.getByLabel('Rent a home').check();
    await page.getByRole('button', { name: /^Continue/ }).click();
    await page.waitForURL(/\/onboarding/);
  }
  // Then as someone whose search is already set to renting.
  psql(`insert into public.search_member_priorities (search_id, user_id, priorities) select id, user_id, '{"searchType":"rental","onboardingSearchType":"home_rent"}' from public.searches where user_id = '${newRenter.id}'
    on conflict (search_id, user_id) do update set priorities = excluded.priorities`);
  assert.equal(psql(`select priorities->>'searchType' from public.search_member_priorities where user_id = '${newRenter.id}'`), 'rental');
  await all(page, { '/': ['/onboarding', 200], '/onboarding': ['/onboarding', 200], '/discovery': on ? ['/onboarding', 200] : ['/discovery', 404] });
  await page.context().close();
});
await check('returning buyer who finished onboarding: My Homes, never sent back into onboarding', async () => {
  const page = await session(owner);
  await all(page, { '/': ['/homes', 200], '/onboarding': ['/homes', 200], '/discovery': on ? ['/discovery', 200] : ['/discovery', 404], '/profile': on ? ['/profile', 200] : ['/profile', 404] });
  await page.context().close();
});
await check(`returning buyer with unfinished onboarding: ${on ? 'Home Discovery, with their confirmed numbers' : 'the existing onboarding'}`, async () => {
  psql(`update public.profiles set onboarding_complete = false where id = '${owner.id}'`);
  try {
    const page = await session(owner);
    assert.deepEqual(await lands(page, '/'), on ? ['/discovery', 200] : ['/onboarding', 200]);
    if (on) {
      await page.goto(`${base}/discovery?step=1`, { waitUntil: 'networkidle' });
      assert.notEqual(await page.getByLabel('Maximum budget').inputValue(), '');
      assert.equal(await page.locator('input[name=basement][value=finished]').isChecked(), true);
    }
    await page.context().close();
  } finally { psql(`update public.profiles set onboarding_complete = true where id = '${owner.id}'`); }
});
await check('the preview pages are never served by a production build', async () => {
  const page = await session(null);
  if (process.env.EXPECT_DEV !== '1') for (const path of ['/dev/discovery', '/dev/profile']) assert.equal((await lands(page, path))[1], 404, path);
  await page.context().close();
});
await browser.close();
for (const line of results) console.log(line);
console.log(`${results.filter((r) => r.startsWith('ok')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
