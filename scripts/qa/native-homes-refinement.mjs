#!/usr/bin/env node
// Native My Homes (final design) — local full-stack browser QA. DEVELOPMENT ONLY.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. This branch on :3311 and main (the baseline) on :3310, both `next build && next start`
//      with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa
//   3. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… [FLH_QA_PHOTO=house.jpg] [PLAYWRIGHT_CHROMIUM_EXECUTABLE=…] \
//        node scripts/qa/native-homes-refinement.mjs standin.json <outDir> [baseUrl]
//
// Runs the real app inside the real Capacitor native bridge script, against
// real Postgres (RLS, grants, triggers), as the owner (searching together) and
// as the co-buyer in their own empty search (searching alone). Adds two QA-only
// homes to the throwaway database. Gallery captures are 2x; the website
// exclusion check compares 1x pixels against main.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { base, context, info, lit, ready, sql } from './saved-experience-support.mjs';

const out = process.argv[3]; mkdirSync(out, { recursive: true });
const baseline = process.env.FLH_BASELINE_URL || 'http://127.0.0.1:3310';
const photo = process.env.FLH_QA_PHOTO || null;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
const results = [];
let current = null; // the page under test, for a failure screenshot
const check = async (name, run) => {
  try { await run(); results.push({ name, ok: true }); console.log(`PASS ${name}`); } catch (error) {
    results.push({ name, ok: false, error: error.message }); console.log(`FAIL ${name}\n  ${error.message.split('\n')[0]}`);
    if (process.env.FLH_QA_FAILURE_DIR && current) await current.screenshot({ path: join(process.env.FLH_QA_FAILURE_DIR, `${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`) }).catch(() => {});
  }
};
const shot = async (p, name) => { await ready(p); await p.waitForTimeout(250); return p.screenshot({ path: join(out, `${name}.png`) }); };
const widths = (process.env.FLH_QA_WIDTHS || '320,375,390,430').split(',').map(Number);
const owner = info.users.owner.id; const coBuyer = info.users.coBuyer.id;
const activeCount = (userId, searchId) => Number(sql(`select count(*) from public.homes h left join public.home_member_state s on s.home_id=h.id and s.user_id=${lit(userId)} where h.search_id=${lit(searchId)} and coalesce(s.status,h.status,'Saved') not in ('Archived','Passed','Not Interested')`));

// Two more QA homes (one with no photo and no price) and a photo for the seeded home.
if (photo) sql(`update public.homes set photo_url='https://qa-photos.example/house.jpg', sqft=coalesce(nullif(sqft,''),'1780') where id=${lit(info.legacyHomeId)}`);
for (const [address, price, beds, baths, sqft] of [['4127 Maple Ridge Dr, Berkley, MI 48072', '412000', '4', '2.5', '2140'], ['77 Oak St, Ferndale, MI 48220', '', '2', '1', '']]) {
  if (sql(`select count(*) from public.homes where address=${lit(address)} and search_id=${lit(info.search)}`) !== '0') continue;
  const id = sql(`insert into public.homes (user_id, search_id, address, price, beds, baths, sqft, created_at) values (${lit(owner)}, ${lit(info.search)}, ${lit(address)}, ${lit(price)}, ${lit(beds)}, ${lit(baths)}, ${lit(sqft)}, now() - interval '10 days') returning id`).split('\n')[0];
  sql(`insert into public.home_member_state (home_id, user_id, status) values (${lit(id)}, ${lit(owner)}, 'Saved')`);
}

// A trigger stamps created_at on insert; date the QA homes before the seeded
// one (throwaway database only) so the photographed home leads "Newest".
sql(`alter table public.homes disable trigger user; update public.homes set created_at = now() - interval '10 days' where search_id=${lit(info.search)} and id <> ${lit(info.legacyHomeId)}; alter table public.homes enable trigger user`);
// Re-runnable: every owner home starts active.
sql(`update public.home_member_state set status='Saved' where user_id=${lit(owner)} and home_id in (select id from public.homes where search_id=${lit(info.search)})`);

async function homes(width, { native = true, who = 'owner', url = base, scale = 2 } = {}) {
  const c = await context(browser, width, { native, who, url, scale });
  if (photo) await c.route('https://qa-photos.example/**', (route) => route.fulfill({ path: photo, contentType: 'image/jpeg' }));
  const p = await c.newPage(); p.errors = []; current = p;
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(`${url}/homes`);
  if (native) { await p.locator('.hh-root.hh-native').waitFor(); if (url !== baseline) await p.locator('.hh-native-homes-toolbar').waitFor({ state: 'visible' }); }
  else await p.locator('.hh-homes-toolbar-row').first().waitFor({ state: 'visible' });
  await ready(p);
  return { c, p };
}
const minTarget = async (locator) => { for (const el of await locator.all()) { const r = await el.boundingBox(); if (r) assert.ok(r.width >= 44 && r.height >= 44, `target ${Math.round(r.width)}×${Math.round(r.height)}`); } };
const focusedName = (p) => p.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.trim());

try {
  /* ----------------------------- populated, searching together ----------------------------- */
  for (const width of widths) {
    const { c, p } = await homes(width);
    const toolbar = p.locator('.hh-native-homes-toolbar');
    const actions = toolbar.locator('.hh-native-homes-actions');
    await check(`${width}: one header row, title + real count, exactly Search · Filter · Add, no duplicate navigation, no overflow`, async () => {
      assert.equal(await p.evaluate(() => document.documentElement.hasAttribute('data-flh-native')), true);
      for (const hidden of ['.hh-tabs', '.hh-homes-toolbar', '.hh-utility-nav', '.hh-brand-tagline', '.hh-match-editorial', '.hh-cobuyer-line']) assert.equal(await p.locator(hidden).first().isVisible().catch(() => false), false, hidden);
      assert.equal(await p.locator('.hh-native-header-actions button').count(), 2);
      await minTarget(p.locator('.hh-native-header-actions button'));
      assert.equal(await toolbar.locator('h2').innerText(), 'My Homes');
      assert.equal(await toolbar.locator('.hh-native-homes-heading p').innerText(), `${activeCount(owner, info.search)} saved homes`);
      assert.equal(await actions.locator('button').count(), 3);
      await minTarget(actions.locator('button'));
      const [s, f, a] = await Promise.all([0, 1, 2].map((i) => actions.locator('button').nth(i).boundingBox()));
      assert.ok(a.width > s.width * 2 && f.x > s.x && a.x > f.x, 'Add takes the remaining width');
      assert.ok(f.x - (s.x + s.width) >= 8 && f.x - (s.x + s.width) <= 12, 'spacing 8–12px');
      assert.equal(await p.locator('.hh-mobile-nav').isVisible(), true);
      assert.equal(await p.locator('.beta-feedback-tab').isVisible(), false, 'no floating Feedback on native phone');
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const firstCard = await p.locator('.hh-home-card').first().boundingBox();
      assert.ok(firstCard.y < 260, `first card starts at ${firstCard.y}`);
      assert.deepEqual(p.errors, []);
    });
    await shot(p, `native-${width}-populated`);

    await check(`${width}: Search reveals a focused field; Clear, Enter, no-results, Cancel restores focus`, async () => {
      await actions.getByRole('button', { name: 'Search your homes' }).click();
      const input = toolbar.locator('input[type=search]');
      assert.equal(await input.evaluate((el) => el === document.activeElement), true);
      await input.fill('maple');
      await p.waitForFunction(() => document.querySelectorAll('.hh-home-card').length === 1);
      if (width === 390 || width === 320) await shot(p, `native-${width}-search-open`);
      await input.press('Enter');
      assert.equal(await input.evaluate((el) => el === document.activeElement), false, 'Enter dismisses the keyboard');
      await input.fill('zzzz no such home');
      await toolbar.getByText('No matching homes', { exact: true }).waitFor();
      assert.equal(await p.getByText('Start with a home you found.').count(), 0, 'not the first-time empty state');
      if (width === 390) await shot(p, `native-${width}-no-results-search`);
      await toolbar.getByRole('button', { name: 'Clear search' }).first().click();
      assert.equal(await input.inputValue(), '');
      await p.waitForFunction((n) => document.querySelectorAll('.hh-home-card').length === n, activeCount(owner, info.search));
      await input.fill('maple');
      await toolbar.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await input.count(), 0);
      assert.equal(await focusedName(p), 'Search your homes');
      await p.waitForFunction((n) => document.querySelectorAll('.hh-home-card').length === n, activeCount(owner, info.search));
    });

    await check(`${width}: Filter & sort sheet: Sort on top, focus trap, Escape restores focus, sort/filter/clear keep existing rules`, async () => {
      const filterButton = actions.getByRole('button', { name: /^Filter and sort/ });
      await filterButton.click();
      const dialog = p.getByRole('dialog', { name: 'Filter & sort' });
      await dialog.waitFor();
      const sortTop = await dialog.getByRole('radiogroup', { name: 'Sort by' }).boundingBox();
      const factsTop = await dialog.getByRole('heading', { name: 'Home facts' }).boundingBox();
      assert.ok(sortTop.y < factsTop.y, 'Sort precedes filters');
      assert.equal(await p.locator('.hh-native-homes-toolbar select').count(), 0, 'no always-visible Sort dropdown');
      await shot(p, `native-${width}-filter-sort`);
      for (let i = 0; i < 12; i += 1) { await p.keyboard.press('Tab'); assert.equal(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), true); }
      await p.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.match(await focusedName(p), /^Filter and sort/);
      // Sort only reorders.
      await filterButton.click();
      await dialog.getByRole('radio', { name: 'Price: high to low' }).click();
      await dialog.getByRole('button', { name: /^Show / }).click();
      await dialog.waitFor({ state: 'detached' });
      // Known prices first, high to low; the home with no price last.
      assert.deepEqual(await p.locator('.hh-native-card-address').allInnerTexts(), ['4127 Maple Ridge Dr', '208 Linden Ave', '77 Oak St']);
      await filterButton.click();
      await dialog.getByRole('radio', { name: 'Price: low to high' }).click();
      await dialog.getByRole('button', { name: /^Show / }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(await p.locator('.hh-native-card-address').allInnerTexts(), ['208 Linden Ave', '4127 Maple Ridge Dr', '77 Oak St']);
      // A filter with no results: the distinct "No matching homes" state and one indicator.
      await filterButton.click();
      // (A price ceiling would still show the home with no price as a possible match.)
      await dialog.getByRole('radiogroup', { name: 'Bedrooms' }).getByRole('radio', { name: '5+' }).click();
      await dialog.getByRole('button', { name: /^Show / }).click();
      await toolbar.getByText('No matching homes', { exact: true }).waitFor();
      assert.match(await toolbar.locator('.hh-native-applied').innerText(), /1 filter on/);
      assert.equal(await toolbar.locator('.hh-native-square-badge').innerText(), '1');
      if (width === 390) await shot(p, `native-${width}-no-results-filter`);
      await toolbar.getByRole('button', { name: 'Clear filters' }).click();
      await p.locator('.hh-home-card').first().waitFor();
      assert.equal(await toolbar.locator('.hh-native-applied').count(), 0, 'indicator only while filters are on');
      // Quick filters (existing rules) now live in the sheet.
      await filterButton.click();
      await dialog.getByRole('button', { name: /Want to Tour \(\d+\)/ }).click();
      await dialog.getByRole('radio', { name: 'Newest' }).click();
      await dialog.getByRole('button', { name: /^Show / }).click();
      await toolbar.getByText('No matching homes', { exact: true }).waitFor();
      await toolbar.locator('.hh-native-applied').getByRole('button', { name: 'Clear' }).click();
      await p.waitForFunction((n) => document.querySelectorAll('.hh-home-card').length === n, activeCount(owner, info.search));
    });

    await check(`${width}: Add a Home: URL field and Find visible without scrolling; closes back to Add`, async () => {
      await actions.getByRole('button', { name: 'Add Home' }).click();
      const modal = p.getByRole('dialog', { name: 'Add a Home' });
      await modal.waitFor();
      const find = await modal.getByRole('button', { name: 'Find home' }).boundingBox();
      assert.ok(find.y + find.height <= p.viewportSize().height, 'Find home visible on open');
      assert.equal(await modal.getByLabel('Listing link or address').isVisible(), true);
      await shot(p, `native-${width}-add-home`);
      await modal.getByRole('button', { name: 'Close add home' }).click();
      await modal.waitFor({ state: 'detached' });
      await p.waitForFunction(() => document.activeElement?.classList.contains('hh-native-homes-add'), null, { timeout: 2000 });
      assert.equal(await focusedName(p), 'Add Home');
    });

    if (width === 390) {
      await check('390: search context (together) opens with switching/people/account/archived/sign out; Escape restores focus', async () => {
        const trigger = p.getByRole('button', { name: 'Searching together. Search and account options' });
        await trigger.click();
        const sheet = p.getByRole('dialog', { name: 'Your search' });
        await sheet.waitFor();
        for (const name of ['People in this search', 'Archived homes', 'Account & Settings', 'Sign out']) assert.equal(await sheet.getByRole(name === 'Sign out' ? 'button' : 'link', { name }).count(), 1, name);
        await shot(p, 'native-390-context-together');
        await p.keyboard.press('Escape');
        await sheet.waitFor({ state: 'detached' });
        assert.equal(await focusedName(p), 'Searching together. Search and account options');
      });
      await check('390: Help opens How it works', async () => {
        await p.getByRole('button', { name: 'How Feels Like Home works' }).click();
        const help = p.getByRole('dialog', { name: 'How Feels Like Home works' });
        await help.waitFor();
        await p.keyboard.press('Escape');
        await help.waitFor({ state: 'detached' });
      });
      await check('390: card actions sheet keeps Want to Tour, listing, edit and archive one tap away', async () => {
        const more = p.getByRole('button', { name: /^Actions for 208 Linden Ave/ });
        await minTarget(more);
        await more.click();
        const sheet = p.getByRole('dialog', { name: '208 Linden Ave' });
        for (const name of ['Want to Tour', 'Original listing', 'Edit', 'Archive']) await sheet.getByText(name, { exact: true }).waitFor();
        await shot(p, 'native-390-card-actions');
        await sheet.getByRole('button', { name: 'Want to Tour' }).click();
        await p.locator('.hh-native-card-tag', { hasText: 'Want to Tour' }).first().waitFor();
        await p.waitForLoadState('networkidle');
        await p.waitForTimeout(500);
        assert.equal(sql(`select status from public.home_member_state where home_id=${lit(info.legacyHomeId)} and user_id=${lit(owner)}`), 'Want to Tour');
        await more.click();
        await p.getByRole('dialog', { name: '208 Linden Ave' }).getByRole('button', { name: 'Remove from Want to Tour' }).click();
        await p.waitForLoadState('networkidle');
        await p.waitForTimeout(500);
        assert.equal(sql(`select status from public.home_member_state where home_id=${lit(info.legacyHomeId)} and user_id=${lit(owner)}`), 'Saved');
      });
      await check('390: card opens Home Details; Close returns to My Homes', async () => {
        // Fresh load: the save above ends in router.refresh(), and a navigation
        // tapped while that refresh is in flight can be superseded. That race is
        // pre-existing on main's website card too; tracked separately in
        // ciaramikesell/feelslikehome#208.
        await p.goto(`${base}/homes`);
        await p.locator('.hh-native-card-link').first().click();
        await p.locator('.flh-overlay').waitFor();
        await p.getByRole('button', { name: 'Close', exact: true }).click();
        await p.waitForURL('**/homes');
        await p.locator('.flh-overlay').waitFor({ state: 'detached' });
      });
      await check('390: archive from the card, Archived link below the list, restore', async () => {
        await p.getByRole('button', { name: /^Actions for 208 Linden Ave/ }).click();
        await p.getByRole('dialog', { name: '208 Linden Ave' }).getByRole('button', { name: 'Archive' }).click();
        await p.getByRole('button', { name: 'Archive home', exact: true }).click();
        await p.locator('.hh-native-homes-heading').getByText('2 saved homes', { exact: true }).waitFor();
        await p.waitForLoadState('networkidle');
        await p.locator('.hh-native-archive-foot a').click();
        await p.waitForURL('**/archive');
        const restore = p.getByRole('button', { name: /Restore/ }).first();
        await restore.click();
        await p.goto(`${base}/homes`);
        await p.locator('.hh-native-homes-heading').getByText('3 saved homes', { exact: true }).waitFor();
      });
      await check('390: larger text (150%) keeps every control reachable, ≥44px and without overflow', async () => {
        await p.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
        await p.waitForTimeout(200);
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await minTarget(actions.locator('button'));
        await minTarget(p.locator('.hh-native-header-actions button'));
        await shot(p, 'native-390-large-text');
        await p.evaluate(() => { document.documentElement.style.fontSize = ''; });
      });
      await check('390: keyboard order is header → Search → Filter → Add → first card', async () => {
        await p.locator('.hh-native-header-actions button').last().focus();
        const order = [];
        for (let i = 0; i < 5; i += 1) { await p.keyboard.press('Tab'); order.push(await focusedName(p)); }
        assert.deepEqual(order.slice(0, 3), ['Search your homes', 'Filter and sort', 'Add Home']);
        assert.match(order[3], /208 Linden Ave|4127 Maple|77 Oak/);
        results.push({ name: '390: accessible names (header + toolbar)', snapshot: await p.locator('.hh-app-header').ariaSnapshot() + '\n' + await toolbar.ariaSnapshot(), ok: true });
      });
      await check('390: account, archived and every bottom destination stay reachable', async () => {
        await p.getByRole('button', { name: /Search and account options/ }).click();
        await p.getByRole('dialog', { name: 'Your search' }).getByRole('link', { name: 'Account & Settings' }).click();
        await p.waitForURL('**/account');
        await p.goto(`${base}/homes`);
        await p.getByRole('button', { name: /Search and account options/ }).click();
        await p.getByRole('dialog', { name: 'Your search' }).getByRole('link', { name: 'Archived homes' }).click();
        await p.waitForURL('**/archive');
        for (const [label, path] of [['Homes', '/homes'], ['Tour', '/tour'], ['Compare', '/compare'], ['Map', '/map'], ['Search', '/search']]) {
          await p.locator(`.hh-mobile-nav a[href="${path}"]`).click();
          await p.waitForURL((u) => u.pathname === path);
          assert.equal(await p.locator('.hh-mobile-nav').isVisible(), true, label);
        }
      });
    }
    await c.close();
  }

  /* ---------------- Feedback: Account & Settings on native phone; tab elsewhere ---------------- */
  {
    const { c, p } = await homes(390);
    await check('390 native: Account & Settings → Send feedback opens the drawer, submits, and returns focus', async () => {
      await p.goto(`${base}/account`);
      const button = p.getByRole('button', { name: 'Send feedback' });
      await button.waitFor();
      await minTarget(button);
      assert.equal(await p.locator('.beta-feedback-tab').isVisible(), false);
      const before = Number(sql(`select count(*) from public.beta_feedback where user_id=${lit(owner)}`));
      await button.click();
      const drawer = p.getByRole('dialog', { name: 'Send feedback' });
      await drawer.waitFor();
      await shot(p, 'native-390-account-feedback');
      await drawer.getByLabel('What did you notice?').fill('QA: native feedback from Account & Settings');
      await drawer.getByRole('button', { name: 'Send feedback' }).click();
      await drawer.getByText('Thanks — got it!').waitFor();
      assert.equal(Number(sql(`select count(*) from public.beta_feedback where user_id=${lit(owner)}`)), before + 1);
      assert.equal(sql(`select route from public.beta_feedback where user_id=${lit(owner)} order by created_at desc limit 1`), '/account');
      await drawer.waitFor({ state: 'detached' });
      await p.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Send feedback', null, { timeout: 3000 });
      await button.click();
      await p.getByRole('dialog', { name: 'Send feedback' }).waitFor();
      await p.getByRole('button', { name: 'Close feedback' }).click();
      await p.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Send feedback', null, { timeout: 3000 });
    });
    await c.close();
  }
  for (const [label, width, native] of [['native tablet 820', 820, true], ['website 390', 390, false], ['website 1440', 1440, false]]) {
    const c = await context(browser, width, { native, url: base, scale: 1 });
    const p = await c.newPage(); current = p;
    await check(`${label}: floating Feedback tab unchanged; no Account feedback row`, async () => {
      await p.goto(`${base}/account`);
      await p.locator('.flh-account').waitFor();
      assert.equal(await p.locator('.beta-feedback-tab').isVisible(), true);
      assert.equal(await p.getByRole('button', { name: 'Send feedback' }).filter({ visible: true }).count(), 0);
    });
    await c.close();
  }

  /* --------------- every active home archived: empty state keeps Archived access --------------- */
  {
    sql(`update public.home_member_state set status='Archived' where user_id=${lit(owner)} and home_id in (select id from public.homes where search_id=${lit(info.search)})`);
    const { c, p } = await homes(390);
    await check('390: all homes archived → first-time empty state with one Add and the Archived link', async () => {
      await p.getByText('Start with a home you found.').waitFor();
      assert.equal(await p.locator('.hh-native-homes-heading p').innerText(), '0 saved homes');
      assert.equal(await p.getByRole('button', { name: /^Add (a )?Home$/ }).filter({ visible: true }).count(), 1);
      assert.match(await p.locator('.hh-native-empty-links a[href="/archive"]').innerText(), /Archived \(3\)/);
      await shot(p, 'native-390-empty-all-archived');
    });
    sql(`update public.home_member_state set status='Saved' where user_id=${lit(owner)} and home_id in (select id from public.homes where search_id=${lit(info.search)})`);
    await c.close();
  }

  /* ------------------------------ website exclusion (pixels vs main) ------------------------------ */
  for (const width of [390, 1440]) {
    const pages = [];
    for (const [version, url] of [['before', baseline], ['after', base]]) {
      const { c, p } = await homes(width, { native: false, url, scale: 1 });
      assert.equal(await p.locator('.hh-native-homes-toolbar').isVisible(), false);
      assert.equal(await p.locator('.hh-native-header-actions').isVisible(), false);
      pages.push({ c, p, buffer: await shot(p, `website-${width}-${version}`) });
    }
    await check(`${width}: ordinary website UI pixels unchanged from main`, async () => {
      const rects = await pages[1].p.locator('[data-home-photo]').evaluateAll((images) => images.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; }));
      const comparison = await pages[1].p.evaluate(async ({ before, after, rects }) => {
        const pixels = async (data) => { const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode(); const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height; const c = canvas.getContext('2d'); c.drawImage(img, 0, 0); return { data: c.getImageData(0, 0, img.width, img.height).data, width: img.width, height: img.height }; };
        const a = await pixels(before); const b = await pixels(after);
        if (a.width !== b.width || a.height !== b.height) return { uiDifferences: -1 };
        let uiDifferences = 0; let photoDifferences = 0;
        for (let i = 0; i < a.data.length; i += 4) {
          const x = (i / 4) % a.width; const y = Math.floor(i / 4 / a.width);
          if (![0, 1, 2].some((k) => a.data[i + k] !== b.data[i + k])) continue;
          if (rects.some((r) => x >= Math.floor(r.x) - 1 && x <= Math.ceil(r.right) + 1 && y >= Math.floor(r.y) - 1 && y <= Math.ceil(r.bottom) + 1)) photoDifferences += 1; else uiDifferences += 1;
        }
        return { uiDifferences, photoDifferences };
      }, { before: pages[0].buffer.toString('base64'), after: pages[1].buffer.toString('base64'), rects });
      results.push({ name: `${width}: website pixel comparison`, ...comparison, ok: comparison.uiDifferences === 0 });
      assert.equal(comparison.uiDifferences, 0);
    });
    for (const { c } of pages) await c.close();
  }

  /* --------------------- co-buyer's own empty search: searching alone --------------------- */
  const own = sql(`select id from public.searches where user_id=${lit(coBuyer)}`);
  sql(`update public.profiles set active_search_id=${lit(own)} where id=${lit(coBuyer)}`);
  for (const width of [320, 375, 390, 430]) {
    const { c, p } = await homes(width, { who: 'coBuyer' });
    await check(`${width}: first-time empty state: one Add, no Search/Filter, no Match essay`, async () => {
      await p.getByText('Start with a home you found.', { exact: true }).waitFor();
      await p.getByText('Paste a listing link to begin.', { exact: true }).waitFor();
      assert.equal(await p.locator('.hh-native-homes-heading p').innerText(), '0 saved homes');
      assert.equal(await p.getByRole('button', { name: /Add (a )?Home/ }).filter({ visible: true }).count(), 1);
      assert.equal(await p.locator('.hh-native-homes-actions').count(), 0);
      assert.equal(await p.getByText('How Match Scores Work').filter({ visible: true }).count(), 0);
      assert.equal(await p.getByRole('button', { name: 'How Match works' }).isVisible(), true);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await shot(p, `native-${width}-empty`);
    });
    if (width === 390) {
      await check('390: How Match works opens a short sheet', async () => {
        await p.getByRole('button', { name: 'How Match works' }).click();
        await p.getByRole('dialog', { name: 'How Match works' }).waitFor();
        await p.keyboard.press('Escape');
      });
      await check('390: search context (alone): invite and switch search', async () => {
        const trigger = p.getByRole('button', { name: 'Searching alone. Search and account options' });
        await trigger.click();
        const sheet = p.getByRole('dialog', { name: 'Your search' });
        await sheet.getByText('Searching alone', { exact: true }).waitFor();
        await sheet.getByRole('heading', { name: 'Switch search' }).waitFor();
        await shot(p, 'native-390-context-alone');
        await sheet.getByRole('button', { name: 'Invite someone to search with you' }).click();
        await p.getByRole('dialog').filter({ hasText: /invite/i }).first().waitFor();
        await shot(p, 'native-390-invite');
        await p.keyboard.press('Escape');
        await trigger.click();
        await p.getByRole('dialog', { name: 'Your search' }).locator('.hh-search-options button').filter({ hasText: 'Ciara' }).click();
        await p.locator('.hh-home-card').first().waitFor();
        assert.match(await p.locator('.hh-native-homes-heading p').innerText(), /\d+ saved homes?/);
        await p.getByRole('button', { name: 'Searching together. Search and account options' }).waitFor();
        sql(`update public.profiles set active_search_id=${lit(own)} where id=${lit(coBuyer)}`);
      });
    }
    await c.close();
  }
} finally {
  sql(`update public.profiles set active_search_id=${lit(info.search)} where id=${lit(coBuyer)}`);
  await browser.close();
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => r.ok === false);
  console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
}
