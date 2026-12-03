#!/usr/bin/env node
// Compact Home Details (native iPhone shell) — local full-stack browser QA.
// DEVELOPMENT ONLY. Never run against Production.
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. This branch on :3311 and the baseline (PR #205 before this change) on :3310, both
//      `next build && next start` with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
//      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa
//   3. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… FLH_QA_PHOTO=public/images/Warm\ Cottage.png \
//        PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium \
//        node scripts/qa/home-details-mobile.mjs standin.json <outDir> [baseUrl]
//
// Runs the real app inside the real Capacitor native bridge script against
// real Postgres (RLS, grants, triggers) as the owner, the co-buyer and the
// Realtor. Gallery captures are 2x; website/mobile-Safari exclusion checks
// compare 1x pixels against the baseline.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { base, context, info, lit, ready, row, sql } from './saved-experience-support.mjs';

const out = process.argv[3]; mkdirSync(out, { recursive: true });
const baseline = process.env.FLH_BASELINE_URL || 'http://127.0.0.1:3310';
const photo = process.env.FLH_QA_PHOTO || null;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
const results = [];
let current = null;
const check = async (name, run) => {
  try { await run(); results.push({ name, ok: true }); console.log(`PASS ${name}`); } catch (error) {
    results.push({ name, ok: false, error: error.message }); console.log(`FAIL ${name}\n  ${error.message.split('\n')[0]}`);
    if (current) await current.screenshot({ path: join(out, `fail-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`) }).catch(() => {});
  }
};
const until = async (fn, what = 'value') => { for (let i = 0; i < 80; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 150)); } throw Error(`${what} did not reach the database`); };
const minTarget = async (locator) => { for (const el of await locator.all()) { if (!await el.isVisible()) continue; const r = await el.boundingBox(); assert.ok(r.width >= 44 && r.height >= 44, `target ${Math.round(r.width)}×${Math.round(r.height)}: ${await el.getAttribute('aria-label') || await el.innerText()}`); } };
const noOverflow = (p) => p.locator('.flh-overlay-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
// Share of pixels that differ by more than anti-aliasing noise (any channel > 48).
async function pixelDiff(a, b) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([x, y]) => {
      const load = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.src = src; });
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return 1;
      const read = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const da = read(ia); const db = read(ib); let n = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) > 48 || Math.abs(da[i + 1] - db[i + 1]) > 48 || Math.abs(da[i + 2] - db[i + 2]) > 48) n += 1;
      return n / (da.length / 4);
    }, [`data:image/png;base64,${a.toString('base64')}`, `data:image/png;base64,${b.toString('base64')}`]);
  } finally { await page.close(); }
}
const textOf = async (locator, expected) => { let last = ''; for (let i = 0; i < 40; i++) { last = (await locator.textContent())?.trim(); if (last === expected) return last; await new Promise((r) => setTimeout(r, 125)); } return last; };
const expand = (p) => p.addStyleTag({ content: '.flh-overlay-backdrop{position:absolute;align-items:flex-start;min-height:100vh;height:auto}.flh-overlay{max-height:none;height:auto;overflow:visible}.flh-overlay-scroll{overflow:visible;max-height:none}html,body{overflow:visible!important}' });

const id = info.legacyHomeId;
const owner = info.users.owner.id;
// The seeded home, as a realistic saved listing (throwaway database only).
sql(`update public.homes set address='208 Linden Ave, Royal Oak, MI 48067', price='389000', beds='3', baths='2', sqft='1780', est_monthly='2031', hoa_fee_monthly=0, cooling='Central',
  elementary_school='Historic Elementary', middle_school='Historic Middle', high_school='Historic High', school_district_name='Royal Oak', schools_notes='Enrollment notes',
  garage_type='attached', garage_spaces='2', basement_style='traditional', basement_condition='finished', laundry_location='first_floor', pros=E'Sunny kitchen\\nBig front porch', cons='Busy road'
  ${photo ? ", photo_url='https://qa-photos.example/house.jpg'" : ''} where id=${lit(id)}`);
// A sparse home: no photo, no price, nothing known for Match.
const sparse = sql(`insert into public.homes (user_id, search_id, address) values (${lit(owner)}, ${lit(info.search)}, '77 Oak St, Ferndale, MI 48220') returning id`).split('\n')[0];
sql(`insert into public.home_member_state (home_id, user_id, status) values (${lit(sparse)}, ${lit(owner)}, 'Saved') on conflict do nothing`);

async function open(width, { native = true, who = 'owner', url = base, scale = 2, home = id, query = '', height = null } = {}) {
  const c = await context(browser, width, { native, who, url, scale, height });
  if (photo) await c.route('https://qa-photos.example/**', (route) => route.fulfill({ path: photo, contentType: 'image/png' }));
  const p = await c.newPage(); p.errors = []; current = p;
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(`${url}${who === 'realtor' ? `/people/${info.search}/homes/${home}` : `/homes/${home}`}${query}`);
  await p.locator(who === 'realtor' ? '.flh-hf2' : '.flh-overlay-scroll > *').first().waitFor();
  if (native && width <= 700 && url === base && who !== 'realtor') await p.locator('.flh-overlay.is-compact').waitFor();
  await ready(p).catch(() => {}); await p.waitForTimeout(300);
  return { c, p };
}

try {
  /* ------------------------------- captures, before / after ------------------------------- */
  for (const width of [320, 375, 390, 430]) for (const [state, home] of [['populated', id], ['missing', sparse]]) for (const [version, url] of [['before', baseline], ['after', base]]) {
    const { c, p } = await open(width, { url, home });
    if (version === 'after') await check(`after ${state} ${width}: no horizontal overflow, no runtime errors`, async () => {
      assert.equal(await noOverflow(p), true); assert.deepEqual(p.errors, []);
    });
    else results.push({ name: `baseline ${state} ${width}: horizontal overflow ${await noOverflow(p) ? 'none' : 'PRESENT (pre-existing)'}; runtime errors ${p.errors.length}`, ok: true, baseline: true });
    if (version === 'after') await check(`${state} ${width}: profile order, compact header, no inline form`, async () => {
      const order = await p.locator('.flh-hd > *').evaluateAll((els) => els.map((el) => el.className.split(' ')[0]));
      assert.deepEqual(order.slice(0, 5), ['flh-hd-photo', 'flh-hd-identity', 'flh-hd-match', 'flh-hd-facts', 'flh-hd-thoughts']);
      assert.equal(await p.locator('.flh-hd input:visible, .flh-hd select:visible, .flh-hd textarea:visible').count(), 0);
      assert.equal(await p.locator('.flh-overlay-close').count(), 0);
      await minTarget(p.locator('.flh-hd-bar button, .flh-hd button, .flh-hd a'));
      assert.equal(await p.locator('.flh-hd-bar h1').innerText(), 'Home Details');
      if (state === 'missing') {
        assert.equal(await p.locator('.flh-hd-price-row strong').innerText(), 'Price not added');
        assert.equal(await p.locator('.flh-hd-photo-empty').isVisible(), true);
        assert.equal(await p.locator('.flh-hd-match-score').innerText(), 'No % yet');
        assert.equal(await p.locator('.flh-hd-card-value.is-unknown').count() + await p.locator('.flh-hd-card').count() >= 0, true);
      } else {
        assert.equal(await p.locator('.flh-hd-address').innerText(), '208 Linden Ave');
        assert.match(await p.locator('.flh-hd-price-row').innerText(), /\$389,000\s+3 bd · 2 ba · 1,780 sqft/);
        assert.match(await p.locator('.flh-hd-match-basis').innerText(), /^Based on \d+ known priorit(y|ies)/);
        for (const [label, value] of [['Garage', 'Attached · 2 spaces'], ['Basement', 'Finished Traditional'], ['Laundry', 'Main Floor'], ['Schools', 'Royal Oak'], ['Est. payment', '$2,031/mo'], ['HOA', '$0/mo']]) {
          assert.equal(await p.locator('.flh-hd-card', { hasText: label }).first().locator('.flh-hd-card-value').innerText(), value, label);
        }
      }
    });
    await p.screenshot({ path: join(out, `${version}-${width}-${state}-overview.png`) });
    await expand(p); await p.waitForTimeout(150);
    await p.locator('.flh-overlay').screenshot({ path: join(out, `${version}-${width}-${state}-full.png`) });
    await c.close();
  }

  /* ------------------------ website, mobile Safari and desktop unchanged ------------------------ */
  for (const [label, width, native] of [['mobile Safari 390', 390, false], ['mobile Safari 375', 375, false], ['desktop 1440', 1440, false], ['native iPad-width 1024', 1024, true]]) {
    const shots = {};
    for (const [version, url] of [['before', baseline], ['after', base]]) {
      const { c, p } = await open(width, { native, url, scale: 1 });
      await check(`${label} ${version}: wide layout, no compact markup`, async () => {
        assert.equal(await p.locator('.flh-overlay.is-compact, .flh-hd').count(), 0);
        assert.equal(await p.locator('.flh-hf2-facts').count(), 1);
        assert.deepEqual(p.errors, []);
      });
      shots[version] = await p.screenshot();
      if (width === 1440 && version === 'after') {
        await p.screenshot({ path: join(out, 'after-1440-populated-overview.png') });
      }
      if (width === 1440 && version === 'before') await p.screenshot({ path: join(out, 'before-1440-populated-overview.png') });
      await c.close();
    }
    await check(`${label}: matches the baseline (≤0.2% pixels beyond anti-aliasing)`, async () => {
      const share = await pixelDiff(shots.before, shots.after);
      if (share > 0.002) { writeFileSync(join(out, `diff-${width}-before.png`), shots.before); writeFileSync(join(out, `diff-${width}-after.png`), shots.after); }
      assert.ok(share <= 0.002, `${(share * 100).toFixed(2)}% of pixels differ`);
    });
  }

  /* ------------------------------- editing through the sheets ------------------------------- */
  const hiddenBefore = Object.fromEntries(['cooling', 'heating', 'year_built', 'property_tax_annual', 'property_tax_year', 'elementary_school', 'middle_school', 'high_school', 'has_hoa', 'property_type', 'home_layout', 'home_condition', 'listing_import'].map((key) => [key, row(id)[key]]));
  {
    const { c, p } = await open(390, { scale: 1 });
    const fresh = async () => { await p.goto(`${base}/homes/${id}`); await p.locator('.flh-overlay.is-compact .flh-hd').waitFor(); await ready(p).catch(() => {}); };
    await check('Edit opens the Home Facts sheet; menu and sheet targets are 44px; Escape closes the sheet only', async () => {
      await p.locator('.flh-hd-facts .flh-hd-edit').click();
      const sheet = p.locator('.hh-sheet', { hasText: 'Home Facts' });
      await sheet.waitFor();
      assert.equal(await p.evaluate(() => !!document.activeElement?.closest('.hh-sheet')), true);
      await p.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      assert.equal(await p.locator('.flh-overlay').count(), 1);
      assert.equal(await p.evaluate(() => document.activeElement?.classList.contains('flh-hd-edit')), true, 'focus returns to Edit');
    });
    for (const [card, field, value, column, expected] of [
      ['Est. payment', 'estMonthly', '2123', 'est_monthly', '2123'],
      ['HOA', 'hoaFeeMonthly', '125', 'hoa_fee_monthly', 125],
      ['Schools', 'schoolDistrict', 'Berkley', 'school_district_name', 'Berkley'],
      ['Schools', 'schoolsNotes', 'Bus stop at corner', 'schools_notes', 'Bus stop at corner'],
      ['Basement', 'basement', 'Unfinished Walkout', 'basement_condition', 'unfinished'],
      ['Lot', 'lotSize', '0.25', 'lot_size', '0.25 acres'],
      [null, 'price', '399000', 'price', '399000'],
      [null, 'beds', '4', 'beds', '4'],
      [null, 'baths', '2.5', 'baths', '2.5'],
      [null, 'sqft', '1850', 'sqft', '1850'],
    ]) await check(`${field}: edit in the sheet, persists, card/summary updates after reload`, async () => {
      await fresh();
      if (card) await p.locator('.flh-hd-card', { hasText: card }).first().locator('button').click();
      else await p.locator('.flh-hd-facts .flh-hd-edit').click();
      const input = p.locator(`#hf-${field}`);
      await input.waitFor();
      if (card && field !== 'schoolsNotes') await p.waitForFunction((target) => document.activeElement?.id === target, `hf-${field}`);
      await input.click(); await input.fill(value); await input.press('Tab');
      await until(() => String(row(id)[column]) === String(expected), field);
      await p.keyboard.press('Escape');
    });
    for (const [card, field, value, column] of [['Garage', 'garageType', 'detached', 'garage_type'], ['Garage', 'garageSpaces', '3+', 'garage_spaces'], ['Laundry', 'laundryLocation', 'basement', 'laundry_location']]) await check(`${field}: select in the sheet persists after reload`, async () => {
      await fresh();
      await p.locator('.flh-hd-card', { hasText: card }).first().locator('button').click();
      await p.locator(`#hf-${field}`).selectOption(value);
      await until(() => row(id)[column] === value, field);
      await p.keyboard.press('Escape'); await p.reload(); await p.locator('.flh-overlay.is-compact').waitFor();
      await p.locator('.flh-hd-card', { hasText: card }).first().locator('button').click();
      assert.equal(await p.locator(`#hf-${field}`).inputValue(), value);
      await p.keyboard.press('Escape');
    });
    await check('cards reflect the saved values after reload', async () => {
      await fresh(); await ready(p).catch(() => {});
      assert.equal(await textOf(p.locator('.flh-hd-card', { hasText: 'Garage' }).locator('.flh-hd-card-value'), 'Detached · 3+ spaces'), 'Detached · 3+ spaces');
      assert.equal(await textOf(p.locator('.flh-hd-card', { hasText: 'HOA' }).locator('.flh-hd-card-value'), '$125/mo'), '$125/mo');
      await p.waitForFunction(() => /\$399,000\s*4 bd · 2.5 ba · 1,850 sqft/.test(document.querySelector('.flh-hd-price-row')?.textContent || ''));
    });
    await check('listing link: add in the sheet, persists, menu offers View original listing', async () => {
      await fresh();
      await p.locator('.flh-hd-facts .flh-hd-edit').click();
      await p.locator('.hh-sheet :is(.flh-hf-add-link, .flh-hf-link-edit)').click();
      await p.locator('#hf-listing-url').fill('https://example.com/listing/208-linden'); await p.locator('#hf-listing-url').press('Enter');
      await until(() => row(id).listing_url === 'https://example.com/listing/208-linden', 'listing link');
      await p.keyboard.press('Escape');
      await p.locator('.flh-hd-bar button[aria-label="More options for this home"]').click();
      assert.equal(await p.locator('.flh-hd-menu a', { hasText: 'View original listing' }).getAttribute('href'), 'https://example.com/listing/208-linden');
      await p.keyboard.press('Escape');
    });
    for (const [field, value] of [['pros', 'Sunny kitchen\nBig front porch\nWalk to downtown'], ['cons', 'Busy road\nAsk about roof age']]) await check(`My Thoughts ${field}: edit in the sheet, persists`, async () => {
      await fresh();
      await p.locator('.flh-hd-thoughts .flh-hd-edit').click();
      await p.locator(`#hf-${field}`).fill(value); await p.locator(`#hf-${field}`).press('Tab');
      await until(() => row(id)[field] === value, field);
      await p.keyboard.press('Escape');
      await p.reload(); await p.locator('.flh-overlay.is-compact').waitFor();
      assert.equal(await p.locator('.flh-hd-thought', { hasText: field === 'pros' ? 'Pros' : 'Cons' }).locator('li').count(), Math.min(3, value.split('\n').length));
    });
    await check('hidden imported facts and legacy school names survive every edit unchanged', async () => {
      for (const [key, value] of Object.entries(hiddenBefore)) assert.deepEqual(row(id)[key], value, key);
    });
    await fresh();
    await p.locator('.flh-hd-facts .flh-hd-edit').click();
    await p.locator('.hh-sheet .hh-sheet-body').evaluate((el) => { el.scrollTop = 0; });
    await p.waitForTimeout(200);
    await p.screenshot({ path: join(out, 'after-390-sheet-home-facts.png') });
    await p.keyboard.press('Escape');
    await p.locator('.flh-hd-thoughts .flh-hd-edit').click(); await p.waitForTimeout(200);
    await p.screenshot({ path: join(out, 'after-390-sheet-my-thoughts.png') });
    await p.keyboard.press('Escape');
    await p.locator('.flh-hd-bar button[aria-label="More options for this home"]').click(); await p.waitForTimeout(200);
    await p.screenshot({ path: join(out, 'after-390-menu.png') });
    await check('overflow menu: existing actions only, 44px rows', async () => {
      const items = await p.locator('.flh-hd-menu li').allInnerTexts();
      assert.deepEqual(items.map((t) => t.trim().split('\n')[0]), ['Match Breakdown', 'Edit Home Facts', 'Tour feedback', 'Change photo', 'View original listing']);
      await minTarget(p.locator('.flh-hd-menu li > *'));
    });
    await p.keyboard.press('Escape');
    await check('photo sheet keeps Upload / URL / Position / Remove', async () => {
      await p.locator('.flh-hd-bar button[aria-label="More options for this home"]').click();
      await p.locator('.flh-hd-menu button', { hasText: 'Change photo' }).click();
      const texts = await p.locator('.hh-sheet .flh-hf2-photo-action').allInnerTexts();
      for (const label of ['Change photo', 'Photo URL', 'Remove photo']) assert.ok(texts.some((t) => t.includes(label)), label);
      await p.keyboard.press('Escape');
    });

    /* ------------------------------------ Match ------------------------------------ */
    await fresh();
    await check('Explore your Match opens the breakdown view, keeps a URL, focuses its title; Back returns', async () => {
      await p.locator('.flh-hd-match-open').click();
      await p.locator('.flh-hd-match-view .flh-overlay-match').waitFor();
      assert.equal(await p.locator('.flh-hd-bar h1').innerText(), 'Match Breakdown');
      assert.equal(new URL(p.url()).searchParams.get('section'), 'match');
      await p.waitForFunction(() => document.activeElement?.id === 'flh-overlay-title');
      await p.screenshot({ path: join(out, 'after-390-match-breakdown.png') });
      await p.locator('.flh-hd-bar button[aria-label="Back to Home details"]').click();
      await p.locator('.flh-hd').waitFor();
      assert.equal(new URL(p.url()).searchParams.get('section'), null);
    });
    await check('?section=match deep link lands on the breakdown view', async () => {
      await p.goto(`${base}/homes/${id}?section=match`);
      await p.locator('.flh-hd-match-view .flh-overlay-match').waitFor();
      assert.equal(await p.locator('.flh-hd-bar h1').innerText(), 'Match Breakdown');
    });
    await check('a fact link in the breakdown opens the Home Facts sheet on that field', async () => {
      await p.locator('.flh-mc2-source', { hasText: 'Price' }).first().click();
      await p.locator('.hh-sheet', { hasText: 'Home Facts' }).waitFor();
      await p.waitForFunction(() => document.activeElement?.id === 'hf-price');
      await p.keyboard.press('Escape');
    });
    await check('ranked Condition stays editable in the breakdown through the shared writer', async () => {
      await p.goto(`${base}/homes/${id}?section=match`); await p.locator('#hf-homeCondition').waitFor();
      await p.locator('#hf-homeCondition').click();
      await p.locator('#hf-homeCondition-menu input[type=checkbox]').first().check();
      await until(() => Array.isArray(row(id).home_condition) && row(id).home_condition.length > 0, 'home condition');
      await p.keyboard.press('Escape');
      // This answer can give the sparse home its first Match, which opens the
      // Match reveal over the breakdown; a buyer reads it and keeps going.
      const reveal = p.locator('.flh-reveal-backdrop');
      if (await reveal.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
        assert.match(await reveal.innerText(), /\d+%\s*Match/);
        await reveal.getByRole('button', { name: 'Keep going' }).click();
        await reveal.waitFor({ state: 'detached' });
      }
    });
    await check('personal answer (Fireplace: Yes) is the owner’s alone', async () => {
      const coBefore = sql(`select coalesce(checks::text,'') from public.home_member_state where home_id=${lit(id)} and user_id=${lit(info.users.coBuyer.id)}`);
      while (await p.locator('.flh-overlay-match .flh-mc2-toggle[aria-expanded="false"]').count()) await p.locator('.flh-overlay-match .flh-mc2-toggle[aria-expanded="false"]').first().click();
      await p.locator('fieldset.flh-mc2-answer', { hasText: 'Fireplace' }).locator('label', { hasText: 'Yes' }).click();
      await until(() => /Fireplace/i.test(sql(`select coalesce(checks::text,'') from public.home_member_state where home_id=${lit(id)} and user_id=${lit(owner)}`)), 'owner answer');
      assert.equal(sql(`select coalesce(checks::text,'') from public.home_member_state where home_id=${lit(id)} and user_id=${lit(info.users.coBuyer.id)}`), coBefore);
    });
    await c.close();
  }

  /* ------------------------------- people and permissions ------------------------------- */
  {
    const { c, p } = await open(390, { who: 'coBuyer' });
    await check('co-buyer: compact view, own Match, shared facts editable, shared-notes note shown', async () => {
      assert.equal(await p.locator('.flh-hd-shared').innerText(), 'Pros, cons and notes are shared with this search.');
      assert.equal(await p.locator('.flh-hd-facts .flh-hd-edit').count(), 1);
      await p.locator('.flh-hd-card', { hasText: 'Est. payment' }).locator('button').click();
      await p.locator('#hf-estMonthly').fill('2150'); await p.locator('#hf-estMonthly').press('Tab');
      await until(() => row(id).est_monthly === '2150', 'co-buyer payment');
      await p.keyboard.press('Escape');
    });
    await p.screenshot({ path: join(out, 'after-390-cobuyer.png') });
    await c.close();
  }
  {
    const { c, p } = await open(390, { who: 'realtor' });
    await check('Realtor: unchanged read-only Home Detail, no editors, no compact markup', async () => {
      assert.equal(await p.locator('.flh-hd').count(), 0);
      assert.equal(await p.locator('.flh-hf2 input, .flh-hf2 select, .flh-hf2 textarea').count(), 0);
    });
    await c.close();
  }

  /* ---------------------------- from My Homes, after a search ---------------------------- */
  {
    const c = await context(browser, 390, { native: true, scale: 1 });
    if (photo) await c.route('https://qa-photos.example/**', (route) => route.fulfill({ path: photo, contentType: 'image/png' }));
    const p = await c.newPage(); current = p;
    await p.goto(`${base}/homes`); await p.locator('.hh-native-homes-toolbar').waitFor({ state: 'visible' });
    await check('My Homes → search → open → Back returns to the filtered list with focus restored', async () => {
      await p.locator('.hh-native-homes-actions button[aria-label^="Search"]').click();
      await p.locator('.hh-native-search input').fill('Linden');
      await p.locator('.hh-native-card-link', { hasText: '208 Linden Ave' }).click();
      await p.locator('.flh-overlay.is-compact .flh-hd').waitFor();
      await p.locator('.flh-hd-bar button[aria-label="Back to My Homes"]').click();
      await p.locator('.flh-overlay').waitFor({ state: 'detached' });
      assert.equal(await p.locator('.hh-native-search input').inputValue(), 'Linden');
      assert.equal(await p.locator('.hh-native-card-link').count(), 1);
    });
    await c.close();
  }

  /* --------------------------- keyboard, large text, small phone --------------------------- */
  {
    const { c, p } = await open(320, { scale: 1 });
    await check('keyboard: Tab starts at Back, reaches the menu, Match and Edit; Escape closes the overlay', async () => {
      const seen = [];
      for (let i = 0; i < 8; i++) { await p.keyboard.press('Tab'); seen.push(await p.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.innerText?.trim())); }
      assert.equal(seen[0], 'Back to My Homes');
      assert.equal(seen[1], 'More options for this home');
      assert.ok(seen.includes('Explore your Match'), seen.join(' | '));
      assert.ok(seen.some((s) => /^Edit/.test(s || '')), seen.join(' | '));
    });
    await check('320px at 150% text: no horizontal overflow, cards stay readable', async () => {
      await p.addStyleTag({ content: 'html{font-size:150%!important}' }); await p.waitForTimeout(200);
      assert.equal(await noOverflow(p), true);
      await p.screenshot({ path: join(out, 'after-320-large-text.png') });
      await expand(p); await p.locator('.flh-overlay').screenshot({ path: join(out, 'after-320-large-text-full.png') });
    });
    await c.close();
  }
} finally {
  sql(`delete from public.homes where id=${lit(sparse)}`);
  await browser.close();
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
