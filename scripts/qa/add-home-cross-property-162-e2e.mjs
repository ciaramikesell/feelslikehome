#!/usr/bin/env node
// Browser QA for issue #162: a second lookup in one Add Home session never
// saves the first property's facts, provenance, snapshot or map point.
// DEVELOPMENT ONLY. Same setup as the other Add Home QA:
//
//   1. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/supabase-standin.mjs 54321 > standin.json
//   2. NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=qa RENTCAST_API_KEY=qa \
//        IMPORT_LOOKUP_USER_LIMIT=1000 NODE_OPTIONS="--import ./scripts/qa/rentcast-fixture.mjs" npx next dev -p 3200
//   3. FLH_TEST_PGHOST=… FLH_TEST_PGPORT=… node scripts/qa/add-home-cross-property-162-e2e.mjs standin.json <outDir> [baseUrl]
//
// The fixture's 51613-style houses (5 bd, built 1993, HOA $0, taxes, forced
// air…) play A; 517xx odd numbers are a different 3 bd house silent on year
// built, HOA, taxes and heating, at another map point (B); 5171x answer A's
// facts after 5 s; 51721 fails. On desktop (1440) and iPhone (390):
//   1. A → B → Save: B's row holds B's facts, Unknown where B is silent, B's
//      snapshot and point; reopening B (View home) shows none of A.
//   2. A with a staged photo and pasted listing text → B: the question;
//      Bring them along keeps the photo (named), drops A's pasted facts;
//      Save → B's row has the photo, B's facts, none of A's evidence.
//   3. Slow A, then Enter manually and B's address typed before A answers:
//      A's late answer is dropped; Save → B with nothing of A.
//   4. A → B whose lookup fails → Save by hand: B's address only.
//   5. Slow A, Add Home closed and reopened, B looked up: A's late answer
//      never shows; Save → only B.
//   6. An apartment search (the full editor, where the address stays
//      editable after a lookup; the owner's priorities are switched for the
//      step and restored): address changed after the lookup → Save is held;
//      "Remove details" saves none of the looked-up property; "Keep them and
//      save" saves the values as the buyer's, without its snapshot or point.
//   7. (review) A listing link for slow A, Enter manually, B's address typed:
//      Save is held for the link; "Save without the link" saves B with no link.
//   8. (review) Slow A, A's listing text pasted and its facts added while A
//      loads (the text disagrees with A's record: 4 beds, not 5), then B's
//      address typed; A's late answer is dropped and Save is held for the
//      pasted material. Desktop: Remove → nothing of A. iPhone: Keep → the
//      values as the buyer's, with no snapshot, evidence or map point.
//   9. (review, intended carry-over) A link FLH reads no address from, then
//      the buyer's address: saved with that link, nothing held.
//  10. (review 2) A's listing text with its address and link pasted, the
//      address changed to B: Save is held and names the link. Desktop
//      Remove / iPhone Keep: B is saved without A's link either way.
//  11. (review 2) A's text pasted, the address typed as B, then Find B: the
//      switch question (A → B), never B's lookup merged onto A's material.
//      Desktop Start fresh / iPhone Bring them along: B's row is only B.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright';

const [infoPath, outArg, base = 'http://localhost:3200'] = process.argv.slice(2);
if (!infoPath || !outArg) throw new Error('Usage: add-home-cross-property-162-e2e.mjs <standin.json> <outDir> [baseUrl]');
const info = JSON.parse(readFileSync(infoPath, 'utf8').split('\n')[0]);
const outDir = resolve(outArg);
mkdirSync(outDir, { recursive: true });
const IGNORED_CONSOLE = /Download the React DevTools|favicon|maps\.googleapis|Google Maps|places|Failed to load resource/i;
// [label, device, A, B, A-with-photo, B2, slow A, B3, A4, failing B, slow A5, B5, [apartment A, its new address, A', its new address],
//  [slow link A7, B7, slow pasted A8, B8, step 8's answer, unread-link address 9], [pasted A10, B10, pasted A11, B11],
//  [#224 review: draft A12, other home's text 12 (never saved), pasted A13, the other home its link names 13 (never saved)],
//  [#224 review 2: link-only A14, typed B14, link-only A15, found B15 (another house), partial-text A16]]
const VIEWPORTS = [
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }, 51613, 51701, 51614, 51703, 51711, 51722, 51616, 51721, 51713, 51705, [51630, 51631, 51632, 51633], [51719, 51702, 51726, 51706, 'remove', 51710], [51615, 51718, 51619, 51714], [51623, 51798, 51700, 51799], [51730, 51731, 51732, 51738, 51734]],
  ['iphone-390', devices['iPhone 13'], 51618, 51707, 51620, 51709, 51715, 51724, 51622, 51721, 51717, 51725, [51634, 51635, 51636, 51637], [51723, 51704, 51729, 51708, 'keep', 51712], [51617, 51720, 51621, 51716], [51624, 51797, 51727, 51796], [51735, 51736, 51737, 51739, 51740]],
];
const zillow = (number) => `https://www.zillow.com/homedetails/${number}-Sass-Rd-New-Baltimore-MI-48047/${number}0_zpid/`;
// A's listing text: it says 4 beds where A's record says 5.
const TEXT_A = '4 beds, 2 baths. Walkout basement with a wet bar. Laundry in the basement. HOA $120/month.';
// The same text as a buyer copies it from a listing page: its address and link first.
const linkedText = (number) => `${addr(number)}\n${zillow(number)}\n${TEXT_A}`;
async function pasteFirst(page, text) {
  await page.locator('.hh-manual-fallback summary').click();
  await page.locator('.hh-manual-fallback textarea').fill(text);
  await page.getByRole('button', { name: /Fill in details/ }).click();
  await waitAddressCard(page);
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const addr = (number) => `${number} Sass Rd, New Baltimore, MI 48047`;
// What only A (the 51613-style house) has.
const A_TRACES = ['1993', '4,210', '4210', 'Forced Air', 'Vinyl Siding', 'Asphalt', '335,000', '2,080', '2080', '20261076983'];

function psql(sql) {
  const result = spawnSync('psql', ['-X', '-q', '-A', '-t', '-h', process.env.FLH_TEST_PGHOST, '-p', process.env.FLH_TEST_PGPORT || '5432', '-U', 'postgres', '-d', info.database, '-c', sql], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const q = (sql) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t`));
const lit = (value) => `'${String(value).replace(/'/g, "''")}'`;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const rowsAt = (number) => q(`select id, address, price, beds, baths, sqft, year_built, hoa_fee_monthly, property_tax_annual, heating, roof, exterior, garage_type,
  latitude, longitude, coordinate_status, coordinate_source, listing_url, listing_import, photo_url, notes, basement_style, laundry_location
  from public.homes where search_id = ${lit(info.search)} and address like ${lit(`${number} Sass%`)}`);
const CLEANUP = `delete from public.homes where search_id = ${lit(info.search)} and address ~ '^(516(1[3-9]|2[0-4]|3[0-7])|517[0-4][0-9]) Sass'`;
const OWNER_PRIORITIES = `public.search_member_priorities where search_id = ${lit(info.search)} and user_id = ${lit(info.users.owner.id)}`;
const APARTMENT = `'{"onboardingSearchType":"apartment_rent","searchType":"rent_home","preferredPropertyTypes":{"values":["apartment"],"tier":"important"}}'::jsonb`;

async function signedIn(browser, who, device) {
  const context = await browser.newContext({ ...device });
  await context.addCookies([{ name: 'sb-localhost-auth-token', value: `base64-${Buffer.from(JSON.stringify(info.users[who].session)).toString('base64url')}`, domain: 'localhost', path: '/' }]);
  await context.addInitScript(() => { try { localStorage.setItem('flh-mobile-tour-dismissed', '1'); localStorage.setItem('flh-what-flh-found-dismissed', '1'); localStorage.setItem('flh-install-dismissed', '1'); } catch { /* ignore */ } });
  const page = await context.newPage();
  page.errors = [];
  page.lookups = 0;
  page.on('pageerror', (error) => page.errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !IGNORED_CONSOLE.test(message.text())) page.errors.push(message.text().slice(0, 400)); });
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/import-listing')) page.lookups += 1; });
  return page;
}

const log = [];
// QA_STEPS=3,5 runs only those numbered steps.
const ONLY_STEPS = process.env.QA_STEPS ? process.env.QA_STEPS.split(',') : null;
async function step(name, fn, pages) {
  if (ONLY_STEPS && !ONLY_STEPS.includes(name.match(/\] (\d+)\./)?.[1])) return;
  const started = Date.now();
  try {
    await fn();
    for (const page of pages()) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) throw new Error(`horizontal overflow ${overflow}px`);
    }
    const errors = pages().flatMap((page) => page.errors.splice(0));
    if (errors.length) throw new Error(`console errors: ${errors.join(' | ')}`);
    log.push({ step: name, ok: true, ms: Date.now() - started }); console.log('ok  ', name);
  } catch (error) {
    log.push({ step: name, ok: false, error: error.message }); console.error('FAIL', name, '—', error.message);
    for (const [index, page] of pages().entries()) await page.screenshot({ path: join(outDir, `FAIL-${log.length}-${index}.png`) }).catch(() => {});
  }
}
const shot = (page, name) => page.screenshot({ path: join(outDir, `${name}.png`) });

async function openAdd(page) {
  if (!page.url().endsWith('/homes')) await page.goto(`${base}/homes`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Add a Home/ }).first().click();
  await page.getByLabel('Listing link or address').waitFor();
}
async function closeAdd(page) {
  await page.getByRole('button', { name: 'Close add home' }).click();
  await page.locator('.hh-add-home-modal').waitFor({ state: 'detached' });
}
async function search(page, text) {
  const change = page.getByRole('button', { name: 'Change the listing link or address' });
  if (await change.count()) await change.click();
  await page.getByLabel('Listing link or address').fill(text);
  await page.getByRole('button', { name: /^Find home$/ }).click();
}
const waitFound = (page, number) => page.locator('#found-home-title', { hasText: String(number) }).waitFor({ timeout: 30000 });
const waitAddressCard = (page) => page.locator('.flh-found-address').waitFor({ timeout: 30000 });
async function save(page) {
  await page.getByRole('button', { name: /^Save Home$/ }).click();
  await page.locator('.flh-saved').waitFor({ timeout: 60000 });
}
function noATraces(text, where) {
  const hit = A_TRACES.find((trace) => text.includes(trace));
  assert(!hit, `${where} shows A’s ${hit}`);
}
function rowIsOnlyB(row, label) {
  assert(row, `${label}: no row`);
  assert(row.beds === '3' && row.baths === '1' && row.sqft === '1240' && row.price === '219000', `${label} facts: ${JSON.stringify([row.beds, row.baths, row.sqft, row.price])}`);
  assert(row.year_built === '' && row.hoa_fee_monthly === null && row.property_tax_annual === null && row.heating === null && row.roof === null && row.exterior === null,
    `${label}: Unknown where B is silent, never A’s: ${JSON.stringify([row.year_built, row.hoa_fee_monthly, row.property_tax_annual, row.heating, row.roof, row.exterior])}`);
  assert(Number(row.latitude) === 42.7012 && Number(row.longitude) === -82.7655 && row.coordinate_status === 'resolved', `${label} point: ${row.latitude},${row.longitude} ${row.coordinate_status}`);
  const snapshot = JSON.stringify(row.listing_import);
  assert(row.listing_import?.fields?.beds === '3' && !row.listing_import.fields.yearBuilt && !('hoaFeeMonthly' in row.listing_import.fields), `${label} snapshot fields: ${JSON.stringify(row.listing_import?.fields)}`);
  noATraces(snapshot.replace(/"importedAt":"[^"]*"/, ''), `${label} snapshot`);
}

async function run() {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
  psql(CLEANUP);
  // QA_ONLY=iphone-390 runs one viewport.
  for (const [label, device, A, B, AP, B2, SLOW, B3, A4, FAIL, SLOW5, B5, [APT, APT_B, APT2, APT2_B], [LINK_A, LINK_B, PASTE_A, PASTE_B, ANSWER, UNREAD], [TEXT_A10, TEXT_B10, TEXT_A11, FIND_B11], [DRAFT12, OTHER12, TEXT_A13, LINK13], [LINK_A14, TYPED_B14, LINK_A15, FIND_B15, PARTIAL16]] of VIEWPORTS.filter(([name]) => !process.env.QA_ONLY || name === process.env.QA_ONLY)) {
    const owner = await signedIn(browser, 'owner', device);
    const open = () => [owner];

    await step(`[${label}] 1. A → B → Save: B’s row has only B; reopening B shows none of A`, async () => {
      await openAdd(owner);
      await search(owner, addr(A));
      await waitFound(owner, A);
      assert(/335,000/.test(await owner.locator('.flh-found').innerText()), 'A shows its price');
      await shot(owner, `${label}-1a-found-A`);
      await search(owner, addr(B));
      await waitFound(owner, B);
      const card = await owner.locator('.flh-found').innerText();
      noATraces(card, 'B’s card');
      assert(/219,000/.test(card) && /3 bd/i.test(card), `B’s own facts on its card: ${card.slice(0, 200)}`);
      assert(/Started fresh\. Nothing from .* carries over/.test(await owner.locator('.flh-switch-note').innerText()), 'the fresh note');
      await shot(owner, `${label}-1b-found-B`);
      await save(owner);
      rowIsOnlyB(rowsAt(B)[0], 'B');
      assert(rowsAt(A).length === 0, 'A not saved');
      // Reopen B: its overview, then the Home Facts it shows.
      await owner.getByRole('button', { name: /View home/ }).click();
      await owner.waitForURL(/\/homes\/[0-9a-f-]+/, { timeout: 30000 });
      await owner.waitForLoadState('networkidle');
      const overview = await owner.locator('body').innerText();
      assert(overview.includes(`${B} Sass Rd`), 'B’s overview');
      noATraces(overview, 'B’s overview');
      await shot(owner, `${label}-1c-reopened-B`);
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
    }, open);

    await step(`[${label}] 2. A + photo + pasted text → B: asked; Bring them along keeps the photo (named), drops A’s pasted facts; Save`, async () => {
      await openAdd(owner);
      await search(owner, addr(AP));
      await waitFound(owner, AP);
      await owner.locator('.flh-found-card input[type=file]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
      await owner.locator('.flh-found-card img').waitFor();
      await owner.locator('.flh-found-more summary').click();
      await owner.locator('#flh-listing-paste-text').fill('Walkout basement with a wet bar. Gas fireplace in the den.');
      await owner.getByRole('button', { name: /Fill in details/ }).click();
      const add = owner.getByRole('button', { name: /^Add \d+ facts?$/ });
      await add.waitFor({ timeout: 10000 });
      await add.click();
      await owner.getByRole('button', { name: /^Undo/ }).first().waitFor({ timeout: 10000 });
      const before = owner.lookups;
      await search(owner, addr(B2));
      const confirm = owner.locator('.flh-switch-confirm');
      await confirm.waitFor();
      const copy = await confirm.innerText();
      assert(/Switch to a different home\?/.test(copy), `heading: ${copy}`);
      assert(copy.includes(`Nothing FLH found for ${AP} Sass Rd carries over, and neither do the listing details you pasted. Your photo can come along, or you can start fresh.`), `body: ${copy}`);
      assert(owner.lookups === before, 'no request before the answer');
      assert(await owner.evaluate(() => document.activeElement?.id) === 'flh-switch-title', 'focus on the question');
      await shot(owner, `${label}-2a-switch-question`);
      await owner.getByRole('button', { name: 'Bring them along' }).click();
      await waitFound(owner, B2);
      const kept = owner.locator('.flh-carried-note');
      await kept.waitFor();
      const keptText = await kept.innerText();
      assert(keptText.includes(`Kept from ${AP} Sass Rd`) && /\bPhoto\b/.test(keptText) && /Check them before you save/.test(keptText), `kept notice: ${keptText}`);
      assert(!/Basement|Fireplace/i.test(keptText), 'A’s pasted facts are not listed as kept');
      assert(await owner.locator('.flh-found-card img').count() === 1, 'photo kept on B’s card');
      noATraces(await owner.locator('.flh-found-card').innerText(), 'B2’s card');
      const more = owner.locator('.flh-found-more');
      if ((await more.getAttribute('open')) === null) await more.locator('summary').click();
      assert(await owner.locator('#flh-listing-paste-text').inputValue() === '', 'A’s pasted text gone');
      await shot(owner, `${label}-2b-kept-notice`);
      await save(owner);
      const [row] = rowsAt(B2);
      rowIsOnlyB(row, 'B2');
      assert(row.photo_url && row.photo_url.includes('/storage/'), `photo saved: ${row.photo_url}`);
      assert(row.basement_style === null, 'no basement fact from A’s pasted text');
      assert(!/wet bar|fireplace/i.test(JSON.stringify(row.listing_import)), 'no A evidence');
      assert(rowsAt(AP).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 3. slow A, Enter manually, B typed before A answers: A’s late answer is dropped; Save → only B’s address`, async () => {
      await openAdd(owner);
      await search(owner, addr(SLOW));
      await owner.getByRole('button', { name: /Finding…/ }).waitFor();
      await owner.locator('.hh-manual-fallback summary').click();
      await owner.getByRole('button', { name: 'Enter manually' }).click();
      await waitAddressCard(owner);
      await owner.locator('#found-home-address').fill(addr(B3));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await shot(owner, `${label}-3a-manual-while-A-loads`);
      // A answers ~5 s after it was asked.
      await owner.waitForTimeout(6500);
      assert(await owner.locator('.flh-found-card').count() === 0, 'A’s answer did not turn the card into A');
      assert(await owner.locator('#found-home-address').inputValue() === addr(B3), 'B’s address kept');
      noATraces(await owner.locator('.flh-found').innerText(), 'the card after A’s late answer');
      await shot(owner, `${label}-3b-after-late-answer`);
      await save(owner);
      const [row] = rowsAt(B3);
      assert(row && row.price === '' && row.beds === '' && row.year_built === '' && row.hoa_fee_monthly === null && row.listing_import === null && row.latitude === null,
        `B3 row: ${JSON.stringify({ ...row, listing_import: !!row?.listing_import })}`);
      assert(rowsAt(SLOW).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 4. A → B whose lookup fails → Save by hand: B’s address only`, async () => {
      await openAdd(owner);
      await search(owner, addr(A4));
      await waitFound(owner, A4);
      await search(owner, addr(FAIL));
      await waitAddressCard(owner);
      const card = await owner.locator('.flh-found-address').innerText();
      noATraces(card, 'the failed card');
      assert(await owner.locator('#found-home-address').inputValue() === addr(FAIL), 'B’s address');
      await shot(owner, `${label}-4-failed-B`);
      await save(owner);
      const [row] = rowsAt(FAIL);
      assert(row && row.price === '' && row.beds === '' && row.year_built === '' && row.hoa_fee_monthly === null && row.listing_import === null && row.latitude === null,
        `failed-B row: ${JSON.stringify({ ...row, listing_import: !!row?.listing_import })}`);
      assert(rowsAt(A4).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
      // The other viewport saves this address too. Delete the row only once My
      // Homes is left, then load it afresh: a board still holding the deleted
      // id would ask for it ("Invalid home batch") and break the next step.
      await owner.goto('about:blank');
      psql(`delete from public.homes where search_id = ${lit(info.search)} and address like '${FAIL} Sass%'`);
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
    }, open);

    await step(`[${label}] 5. slow A, Add Home closed and reopened, B looked up: A never shows; Save → only B`, async () => {
      await openAdd(owner);
      await search(owner, addr(SLOW5));
      await owner.getByRole('button', { name: /Finding…/ }).waitFor();
      await closeAdd(owner);
      await openAdd(owner);
      assert(await owner.getByLabel('Listing link or address').inputValue() === '', 'a clean Add Home');
      await search(owner, addr(B5));
      await waitFound(owner, B5);
      await owner.waitForTimeout(6000);
      assert(await owner.locator('#found-home-title').innerText().then((t) => t.includes(String(B5))), 'still B after A would have answered');
      noATraces(await owner.locator('.flh-found').innerText(), 'B5’s card');
      assert(!(await owner.locator('.flh-switch-note, .flh-carried-note, .flh-switch-confirm').count()), 'a new session: nothing about A');
      await shot(owner, `${label}-5-reopened-B`);
      await save(owner);
      rowIsOnlyB(rowsAt(B5)[0], 'B5');
      assert(rowsAt(SLOW5).length === 0, 'A not saved');
    }, open);

    await step(`[${label}] 6. apartment editor: address changed after the lookup → Save held; Remove details / Keep them and save`, async () => {
      const saved = psql(`select priorities::text from ${OWNER_PRIORITIES}`);
      psql(`update ${OWNER_PRIORITIES.replace('public.search_member_priorities where', 'public.search_member_priorities set priorities = priorities || ' + APARTMENT + ' where')}`);
      try {
        for (const [looked, typed, answer] of [[APT, APT_B, 'remove'], [APT2, APT2_B, 'keep']]) {
          await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
          await owner.getByRole('button', { name: /Add a Property/ }).first().click();
          await owner.getByLabel('Listing link or address').fill(addr(looked));
          await owner.getByRole('button', { name: /^Find property$/ }).click();
          await owner.locator('#property-address-heading').waitFor({ timeout: 30000 });
          const address = owner.getByPlaceholder('123 Maple St, Ann Arbor, MI');
          await address.fill(addr(typed));
          await address.press('Escape').catch(() => {});
          // On a phone the editor is two steps: Save is on the second.
          if (await owner.locator('.flh-step-next').isVisible()) await owner.locator('.flh-step-next').click();
          await owner.locator('.flh-step-save').click();
          const notice = owner.locator('.flh-stale-lookup');
          await notice.waitFor({ timeout: 10000 });
          const copy = await notice.innerText();
          assert(/This isn’t the address FLH looked up/.test(copy) && copy.includes(`FLH looked up ${looked} Sass Rd.`) && /details? it found there (is|are) still filled in/.test(copy), `held: ${copy}`);
          assert(rowsAt(typed).length === 0, 'nothing saved while held');
          await shot(owner, `${label}-6-${answer}-held`);
          if (answer === 'remove') {
            await owner.getByRole('button', { name: `Remove details from ${looked} Sass Rd` }).click();
            await notice.waitFor({ state: 'detached' });
            await owner.locator('.flh-step-save').click();
          } else {
            await owner.getByRole('button', { name: 'Keep them and save' }).click();
          }
          for (let i = 0; i < 60 && !rowsAt(typed).length; i += 1) await owner.waitForTimeout(500);
          const [row] = rowsAt(typed);
          assert(row, `${answer}: saved`);
          assert(row.listing_import === null && row.latitude === null && row.longitude === null && row.coordinate_status !== 'resolved',
            `${answer}: no snapshot or map point of ${looked}: ${JSON.stringify([!!row.listing_import, row.latitude, row.coordinate_status])}`);
          if (answer === 'remove') assert(row.year_built === '', `remove: year built Unknown (${row.year_built})`);
          else assert(row.year_built === '1993', `keep: the values kept knowingly (${row.year_built})`);
          assert(rowsAt(looked).length === 0, `${looked} not saved`);
        }
      } finally {
        psql(`update public.search_member_priorities set priorities = ${lit(saved)}::jsonb where search_id = ${lit(info.search)} and user_id = ${lit(info.users.owner.id)}`);
      }
    }, open);

    await step(`[${label}] 7. a link lookup for slow A abandoned, B typed: Save is held for the link; saved without it`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await search(owner, zillow(LINK_A));
      await owner.getByRole('button', { name: /Finding…/ }).waitFor();
      await owner.locator('.hh-manual-fallback summary').click();
      await owner.getByRole('button', { name: 'Enter manually' }).click();
      await waitAddressCard(owner);
      assert(await owner.locator('#found-home-address').inputValue() === addr(LINK_A), 'the link’s address, as before');
      await owner.locator('#found-home-address').fill(addr(LINK_B));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await owner.waitForTimeout(6000);
      assert(await owner.locator('.flh-found-card').count() === 0, 'A’s late answer dropped');
      await owner.getByRole('button', { name: /^Save Home$/ }).click();
      const notice = owner.locator('.flh-stale-lookup');
      await notice.waitFor({ timeout: 10000 });
      const copy = await notice.innerText();
      assert(/This isn’t the address in the listing link/.test(copy) && copy.includes(`The listing link is for ${LINK_A} Sass Rd, so it won’t be saved with this home.`), `held: ${copy}`);
      assert(rowsAt(LINK_B).length === 0, 'nothing saved while held');
      await shot(owner, `${label}-7-link-held`);
      await owner.getByRole('button', { name: 'Save without the link' }).click();
      await owner.locator('.flh-saved').waitFor({ timeout: 60000 });
      const [row] = rowsAt(LINK_B);
      assert(row && !row.listing_url && row.listing_import === null && row.beds === '' && row.latitude === null, `B7 row: ${JSON.stringify({ ...row, listing_import: !!row?.listing_import })}`);
      assert(rowsAt(LINK_A).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 8. slow A, A’s text pasted and facts added while it loads, B typed: A’s answer dropped; Save held; ${ANSWER}`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await search(owner, addr(PASTE_A));
      await owner.getByRole('button', { name: /Finding…/ }).waitFor();
      await owner.locator('.hh-manual-fallback summary').click();
      await owner.locator('.hh-manual-fallback textarea').fill(TEXT_A);
      await owner.getByRole('button', { name: /Fill in details/ }).click();
      await waitAddressCard(owner);
      const add = owner.getByRole('button', { name: /^Add \d+ facts?$/ });
      await add.waitFor({ timeout: 10000 });
      await add.click();
      await owner.getByRole('button', { name: /^Undo/ }).first().waitFor({ timeout: 10000 });
      await owner.locator('#found-home-address').fill(addr(PASTE_B));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await owner.waitForTimeout(6000);
      assert(await owner.locator('.flh-found-card').count() === 0, 'A’s late answer dropped');
      noATraces(await owner.locator('.flh-found').innerText(), 'the card after A’s late answer');
      await owner.getByRole('button', { name: /^Save Home$/ }).click();
      const notice = owner.locator('.flh-stale-lookup');
      await notice.waitFor({ timeout: 10000 });
      const copy = await notice.innerText();
      assert(/This isn’t the address of the listing you pasted/.test(copy) && copy.includes(`The listing details you pasted are for ${PASTE_A} Sass Rd.`) && /details from them are still filled in/.test(copy), `held: ${copy}`);
      assert(rowsAt(PASTE_B).length === 0, 'nothing saved while held');
      await shot(owner, `${label}-8-paste-held`);
      if (ANSWER === 'remove') {
        await owner.getByRole('button', { name: `Remove details from ${PASTE_A} Sass Rd` }).click();
        await notice.waitFor({ state: 'detached' });
        await save(owner);
      } else {
        await owner.getByRole('button', { name: 'Keep them and save' }).click();
        await owner.locator('.flh-saved').waitFor({ timeout: 60000 });
      }
      const [row] = rowsAt(PASTE_B);
      assert(row && row.listing_import === null && row.latitude === null && !row.listing_url, `${ANSWER}: no snapshot, evidence, point or link: ${JSON.stringify([!!row?.listing_import, row?.latitude, row?.listing_url])}`);
      assert(row.year_built === '' && row.price === '', `${ANSWER}: nothing of A’s record (${row.year_built}, ${row.price})`);
      if (ANSWER === 'remove') assert(row.beds === '' && row.basement_style === null && row.hoa_fee_monthly === null, `remove: Unknown (${row.beds}, ${row.basement_style}, ${row.hoa_fee_monthly})`);
      else assert(row.beds === '4' && row.basement_style === 'walkout' && Number(row.hoa_fee_monthly) === 120, `keep: kept knowingly (${row.beds}, ${row.basement_style}, ${row.hoa_fee_monthly})`);
      assert(rowsAt(PASTE_A).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 9. a link FLH reads no address from, then the buyer’s address: saved with that link, nothing held`, async () => {
      const link = `https://example-realty.com/listing/${UNREAD}`;
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await search(owner, link);
      await waitAddressCard(owner);
      await owner.locator('#found-home-address').fill(addr(UNREAD));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await save(owner);
      assert(await owner.locator('.flh-stale-lookup').count() === 0, 'nothing held');
      const [row] = rowsAt(UNREAD);
      assert(row && row.listing_url === link, `the link kept: ${row?.listing_url}`);
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 10. A’s text with its link pasted, address changed to B: held and named; ${ANSWER} saves B without A’s link`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteFirst(owner, linkedText(TEXT_A10));
      assert(await owner.locator('#found-home-address').inputValue() === addr(TEXT_A10), 'the text’s address');
      await owner.locator('#found-home-address').fill(addr(TEXT_B10));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await owner.getByRole('button', { name: /^Save Home$/ }).click();
      const notice = owner.locator('.flh-stale-lookup');
      await notice.waitFor({ timeout: 10000 });
      const copy = await notice.innerText();
      assert(copy.includes(`The listing details you pasted are for ${TEXT_A10} Sass Rd.`) && copy.includes(`The listing link is for ${TEXT_A10} Sass Rd, so it won’t be saved with this home.`), `held: ${copy}`);
      assert(rowsAt(TEXT_B10).length === 0, 'nothing saved while held');
      await shot(owner, `${label}-10-pasted-link-held`);
      if (ANSWER === 'remove') {
        await owner.getByRole('button', { name: `Remove details from ${TEXT_A10} Sass Rd` }).click();
        await notice.waitFor({ state: 'detached' });
        await save(owner);
      } else {
        await owner.getByRole('button', { name: 'Keep them and save' }).click();
        await owner.locator('.flh-saved').waitFor({ timeout: 60000 });
      }
      const [row] = rowsAt(TEXT_B10);
      assert(row && !row.listing_url && row.listing_import === null, `${ANSWER}: no link or snapshot of A: ${JSON.stringify([row?.listing_url, !!row?.listing_import])}`);
      assert(ANSWER === 'remove' ? row.beds === '' : row.beds === '4', `${ANSWER}: beds ${row.beds}`);
      assert(rowsAt(TEXT_A10).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    const switchAnswer = ANSWER === 'remove' ? 'Start fresh' : 'Bring them along';
    await step(`[${label}] 11. A’s text pasted, address typed as B, Find B: asked to switch from A; ${switchAnswer} → B’s row is only B`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteFirst(owner, linkedText(TEXT_A11));
      await owner.locator('#found-home-address').fill(addr(FIND_B11));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      // iPhone: a photo of the buyer's own, so there is something to bring along.
      if (switchAnswer === 'Bring them along') {
        await owner.locator('.flh-found input[type=file]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
        await owner.locator('.flh-found img').first().waitFor();
      }
      const before = owner.lookups;
      await search(owner, addr(FIND_B11));
      const confirm = owner.locator('.flh-switch-confirm');
      await confirm.waitFor({ timeout: 10000 });
      const copy = await confirm.innerText();
      const asked = switchAnswer === 'Bring them along'
        ? /Switch to a different home\?/.test(copy) && copy.includes(`${FIND_B11} Sass Rd is a different home from ${TEXT_A11} Sass Rd. Nothing FLH found for ${TEXT_A11} Sass Rd carries over, and neither do the listing details you pasted. Your photo can come along`)
        : /Start fresh for a different home\?/.test(copy) && copy.includes(`${FIND_B11} Sass Rd is a different home from ${TEXT_A11} Sass Rd. Your pasted listing details for ${TEXT_A11} Sass Rd won’t carry over.`);
      assert(asked, `asked: ${copy}`);
      assert(owner.lookups === before, 'no request before the answer');
      await shot(owner, `${label}-11-switch-from-pasted`);
      await owner.getByRole('button', { name: switchAnswer }).click();
      await waitFound(owner, FIND_B11);
      const card = await owner.locator('.flh-found').innerText();
      assert(/219,000/.test(card) && /3 bd/i.test(card) && !/4 bd/i.test(card), `B’s own facts: ${card.slice(0, 200)}`);
      await save(owner);
      const [row] = rowsAt(FIND_B11);
      rowIsOnlyB(row, 'B11');
      assert(!row.listing_url && row.basement_style === null && row.laundry_location === null, `none of A’s text: ${JSON.stringify([row.listing_url, row.basement_style])}`);
      assert(!/wet bar/i.test(JSON.stringify(row.listing_import)), 'no evidence from A’s text');
      if (switchAnswer === 'Bring them along') assert(row.photo_url && row.photo_url.includes('/storage/'), `the buyer’s photo came along: ${row.photo_url}`);
      assert(rowsAt(TEXT_A11).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 12. A’s text pasted, then another home’s text pasted into A’s draft: refused and named; Save → A’s own facts only`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteFirst(owner, linkedText(DRAFT12));
      assert(await owner.locator('#found-home-address').inputValue() === addr(DRAFT12), 'A’s address');
      const box = owner.locator('#flh-listing-paste-text');
      await box.fill(`${addr(OTHER12)}\n${zillow(OTHER12)}\n3 bd 1 ba 1,240 sqft. In-ground pool. Built in 1993.`);
      await owner.locator('.flh-listing-paste').getByRole('button', { name: /Fill in details/ }).click();
      const status = owner.locator('.flh-listing-paste-status');
      await status.waitFor({ timeout: 10000 });
      const copy = await status.innerText();
      assert(copy.includes(`These listing details are for ${addr(OTHER12)}, not ${addr(DRAFT12)}. Nothing was filled in.`), `refused: ${copy}`);
      assert(await owner.locator('#found-home-address').inputValue() === addr(DRAFT12), 'the draft keeps A’s address');
      assert(await box.inputValue() !== '', 'the text stays for the buyer to fix');
      await shot(owner, `${label}-12-other-home-text-refused`);
      await save(owner);
      const [row] = rowsAt(DRAFT12);
      assert(row && row.beds === '4' && row.baths === '2' && row.sqft === '' && row.year_built === '', `A’s own facts: ${JSON.stringify([row?.beds, row?.baths, row?.sqft, row?.year_built])}`);
      assert(row.listing_url === zillow(DRAFT12), `A’s own link: ${row.listing_url}`);
      const snapshot = JSON.stringify(row.listing_import || {});
      assert(!/pool|1,240|1240|1993/i.test(snapshot) && !snapshot.includes(String(OTHER12)), 'no evidence from the other home’s text');
      assert(rowsAt(OTHER12).length === 0, 'the other home not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 13. text whose address and listing link name two homes: refused, nothing filled; without the link it fills`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await owner.locator('.hh-manual-fallback summary').click();
      const box = owner.locator('.hh-manual-fallback textarea');
      await box.fill(`${addr(TEXT_A13)}\n${zillow(LINK13)}\n${TEXT_A}`);
      await owner.getByRole('button', { name: /Fill in details/ }).click();
      const message = owner.locator('.hh-manual-fallback .hh-edit-context');
      await message.waitFor({ timeout: 10000 });
      const copy = await message.innerText();
      assert(copy.includes('This text names more than one property, so nothing was filled in.'), `refused: ${copy}`);
      assert(await owner.locator('.flh-found-address').count() === 0, 'no draft was made from it');
      await shot(owner, `${label}-13-two-homes-refused`);
      await box.fill(`${addr(TEXT_A13)}\n${TEXT_A}`);
      await owner.getByRole('button', { name: /Fill in details/ }).click();
      await waitAddressCard(owner);
      assert(await owner.locator('#found-home-address').inputValue() === addr(TEXT_A13), 'the text’s own address');
      await save(owner);
      const [row] = rowsAt(TEXT_A13);
      assert(row && row.beds === '4' && !row.listing_url, `A13 without the other home’s link: ${JSON.stringify([row?.beds, row?.listing_url])}`);
      assert(rowsAt(LINK13).length === 0, 'the linked home not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    // #224 review 2: text that names its property only through its listing link.
    const linkOnlyText = (number) => `${zillow(number)}\n${TEXT_A}`;
    async function pasteManually(page, text) {
      await page.locator('.hh-manual-fallback summary').click();
      await page.locator('.hh-manual-fallback textarea').fill(text);
      await page.getByRole('button', { name: /Fill in details/ }).click();
      await waitAddressCard(page);
    }

    await step(`[${label}] 14. text naming its home only by its link, then another address typed: the link’s home is kept as the identity; Save held; Remove → B only`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteManually(owner, linkOnlyText(LINK_A14));
      assert(await owner.locator('#found-home-address').inputValue() === addr(LINK_A14), `the link’s address: ${await owner.locator('#found-home-address').inputValue()}`);
      await owner.locator('#found-home-address').fill(addr(TYPED_B14));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await owner.getByRole('button', { name: /^Save Home$/ }).click();
      const notice = owner.locator('.flh-stale-lookup');
      await notice.waitFor({ timeout: 10000 });
      const copy = await notice.innerText();
      assert(copy.includes(`The listing details you pasted are for ${LINK_A14} Sass Rd.`) && copy.includes(`The listing link is for ${LINK_A14} Sass Rd, so it won’t be saved with this home.`), `held: ${copy}`);
      assert(rowsAt(TYPED_B14).length === 0, 'nothing saved while held');
      await shot(owner, `${label}-14-link-only-held`);
      await owner.getByRole('button', { name: `Remove details from ${LINK_A14} Sass Rd` }).click();
      await notice.waitFor({ state: 'detached' });
      await save(owner);
      const [row] = rowsAt(TYPED_B14);
      assert(row && !row.listing_url && row.listing_import === null && row.beds === '' && row.basement_style === null, `B without A’s link or facts: ${JSON.stringify([row?.listing_url, !!row?.listing_import, row?.beds])}`);
      assert(rowsAt(LINK_A14).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 15. text naming its home only by its link, then Find another home: asked to switch; Start fresh → B’s row is only B`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteManually(owner, linkOnlyText(LINK_A15));
      const before = owner.lookups;
      await search(owner, addr(FIND_B15));
      const confirm = owner.locator('.flh-switch-confirm');
      await confirm.waitFor({ timeout: 10000 });
      const copy = await confirm.innerText();
      assert(copy.includes(`${FIND_B15} Sass Rd is a different home from ${LINK_A15} Sass Rd.`), `asked: ${copy}`);
      assert(owner.lookups === before, 'no request before the answer');
      await shot(owner, `${label}-15-link-only-switch`);
      await owner.getByRole('button', { name: 'Start fresh' }).click();
      await waitFound(owner, FIND_B15);
      await save(owner);
      const [row] = rowsAt(FIND_B15);
      rowIsOnlyB(row, 'B15');
      assert(!row.listing_url && row.basement_style === null && !/wet bar/i.test(JSON.stringify(row.listing_import)), `none of A’s text or link: ${row.listing_url}`);
      assert(rowsAt(LINK_A15).length === 0, 'A not saved');
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await step(`[${label}] 16. a partial address in the text and the full one in its link: the full address is kept and saved; another city is held`, async () => {
      await owner.goto(`${base}/homes`, { waitUntil: 'networkidle' });
      await openAdd(owner);
      await pasteManually(owner, `${PARTIAL16} Sass Rd\n${zillow(PARTIAL16)}\n${TEXT_A}`);
      assert(await owner.locator('#found-home-address').inputValue() === addr(PARTIAL16), `the full address: ${await owner.locator('#found-home-address').inputValue()}`);
      // Another city for the same street number is another home: held.
      await owner.locator('#found-home-address').fill(`${PARTIAL16} Sass Rd, Chesterfield, MI 48051`);
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await owner.getByRole('button', { name: /^Save Home$/ }).click();
      const notice = owner.locator('.flh-stale-lookup');
      await notice.waitFor({ timeout: 10000 });
      assert((await notice.innerText()).includes(`The listing details you pasted are for ${PARTIAL16} Sass Rd.`), 'held for the full identity');
      await shot(owner, `${label}-16-partial-full-held`);
      // Back to the listing's own address: nothing held, saved with its locality.
      await owner.locator('#found-home-address').fill(addr(PARTIAL16));
      await owner.locator('#found-home-address').press('Escape').catch(() => {});
      await notice.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
      await save(owner);
      const [row] = rowsAt(PARTIAL16);
      assert(row && row.address === addr(PARTIAL16) && row.beds === '4' && row.listing_url === zillow(PARTIAL16), `saved with its locality: ${JSON.stringify([row?.address, row?.beds, row?.listing_url])}`);
      await owner.getByRole('button', { name: 'Back to My Homes' }).click();
    }, open);

    await owner.context().close();
  }
  await browser.close();
  writeFileSync(join(outDir, 'add-home-cross-property-162-e2e.json'), JSON.stringify(log, null, 2));
  const failed = log.filter((entry) => !entry.ok);
  console.log(`${log.length - failed.length}/${log.length} steps passed`);
  psql(CLEANUP);
  if (failed.length) process.exit(1);
}
run().catch((error) => { console.error(error); process.exit(1); });
