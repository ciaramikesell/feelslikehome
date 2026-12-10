// Home Discovery V9 screenshots from the development preview (/dev/discovery).
// Usage: start `next dev` (default http://localhost:3000), then
//   node scripts/visual/discovery-screens.mjs [baseUrl] [outDir]
// Captures every screen of the six steps (with the collection expanded, a
// move, removal with undo, the final review, a conflict, a failed save and a
// failed confirmation, a lost confirmation response, and the confirmed screen) at phone, tablet and desktop
// widths, and fails on any horizontal overflow or touch target under 44px.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'docs/home-discovery-v9/screenshots';
mkdirSync(out, { recursive: true });

const WIDTHS = [
  ['320', 320, 720], ['375', 375, 812], ['390', 390, 844], ['430', 430, 932], ['tablet-768', 768, 1024], ['desktop-1280', 1280, 900],
];
// [name, query, action?]: every screen and state of the six steps.
const openCollection = async (page) => {
  const toggle = page.locator('.nd-collection-toggle');
  if (await toggle.count()) { await toggle.click(); await page.waitForTimeout(300); }
};
const SHOTS = [
  ['welcome-new', 'state=new'],
  ['essentials-new', 'state=new&step=1'],
  ['essentials-returning', 'state=returning&step=1', openCollection],
  ['neighborhood-new', 'state=new&step=2', async (page) => {
    await page.locator('.nd-cards[data-layout=settings]').getByLabel('Suburban').check();
    await page.locator('.nd-cards[data-layout=settings]').getByLabel('Lakeside / waterfront').check();
    await page.locator('.nd-toggles input[value=parks_trails]').check();
    await page.locator('.nd-toggles input[value=groceries_errands]').check();
    await page.getByRole('button', { name: /Add an important destination/ }).click();
    await page.getByLabel('Name').fill('Work');
    await page.getByLabel('Address or place').fill('100 Main Street, Springfield');
    await page.getByLabel('Maximum driving time').selectOption('30');
    await page.getByRole('button', { name: 'Add destination' }).click();
    await page.getByRole('button', { name: /Add an important destination/ }).click();
  }],
  ['kitchen-returning', 'state=returning&step=3'],
  ['functionality-returning', 'state=returning&step=4'],
  ['outdoor-architectural-returning', 'state=returning&step=5'],
  ['collection-expanded-returning', 'state=returning&step=3', async (page) => {
    await openCollection(page);
    const closed = page.locator('.nd-bucket-toggle[aria-expanded=false]');
    while (await closed.count()) await closed.first().click();
    await page.locator('.nd-collection').scrollIntoViewIfNeeded();
  }],
  ['collection-move-returning', 'state=returning&step=3', async (page) => {
    await openCollection(page);
    await page.getByRole('button', { name: /^Swimming pool, in Fresh Picks/ }).click();
    await page.locator('.nd-chip-menu').waitFor();
  }],
  ['collection-moved-undo-returning', 'state=returning&step=6', async (page) => {
    await page.getByRole('button', { name: /^Swimming pool, in Fresh Picks/ }).click();
    await page.getByRole('button', { name: 'Move to Must Have' }).click();
    await page.getByRole('button', { name: /^Large windows, in Fresh Picks/ }).click();
    await page.getByRole('button', { name: 'Remove from collection' }).click();
    await page.locator('.nd-undo').waitFor();
  }],
  ['review-returning', 'state=returning&step=6'],
  ['review-conflict', 'state=conflict&step=6', async (page) => {
    await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
    await page.locator('.nd-conflict').waitFor();
  }],
  ['review-confirm-failed', 'state=returning&step=6', async (page) => {
    await page.evaluate(() => document.documentElement.setAttribute('data-nd-preview-confirm-fails', ''));
    await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
    await page.getByText(/We couldn’t confirm your choices/).waitFor();
  }],
  ['review-confirm-unknown', 'state=returning&step=6', async (page) => {
    // Confirmed in the database, but the answer was lost and could not be checked.
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-nd-preview-confirm-response-lost', '');
      document.documentElement.setAttribute('data-nd-preview-status-fails', '');
    });
    await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
    await page.getByText(/couldn’t hear back about your confirmation/).waitFor();
  }],
  ['confirmed-returning', 'state=returning&step=6', async (page) => {
    await page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
    await page.locator('.nd-confirmed').waitFor();
  }],
  ['welcome-cobuyer', 'state=cobuyer'],
  ['essentials-cobuyer', 'state=cobuyer&step=1'],
  ['essentials-savefail', 'state=savefail&step=1', async (page) => {
    // A change that cannot be saved, then Continue: the buyer stays, with a retry.
    await page.fill('#essential-budget', '650000');
    await page.waitForSelector('.nd-save-status[data-state=error]');
    await page.getByRole('button', { name: /^Continue/ }).click();
    await page.waitForSelector('.nd-save-blocked');
  }],
];

// PLAYWRIGHT_CHROMIUM: a local Chromium when the pinned Playwright's own build is not installed.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
for (const [label, width, height] of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  for (const [name, query, action] of SHOTS) {
    await page.goto(`${base}/dev/discovery?${query}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.nd h1');
    await page.waitForFunction(() => !document.querySelector('.nd-skeleton'));
    await page.evaluate(() => document.fonts.ready);
    // Hide the Next.js development indicator.
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    if (action) await action(page);
    await page.waitForTimeout(150);
    const audit = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth;
      const small = [...document.querySelectorAll('.nd button, .nd input, .nd a')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => {
          const box = el.getBoundingClientRect();
          // A positioned ::after hit area (visible pill 32px, target 44px) counts.
          const after = getComputedStyle(el, '::after');
          const extra = after.content !== 'none' && after.position === 'absolute'
            ? Math.max(0, -parseFloat(after.top) || 0) + Math.max(0, -parseFloat(after.bottom) || 0) : 0;
          return { text: (el.textContent || el.getAttribute('aria-label') || el.name || el.id || '').trim().slice(0, 30), h: Math.round(box.height + extra), w: Math.round(box.width) };
        })
        .filter((box) => box.h < 44 || box.w < 24);
      return { overflow, small };
    });
    if (audit.overflow) problems.push(`${label} ${name}: horizontal overflow`);
    for (const target of audit.small) problems.push(`${label} ${name}: small target ${JSON.stringify(target)}`);
    await page.screenshot({ path: `${out}/${name}-${label}.png`, fullPage: true });
  }
  await page.close();
}
await browser.close();
if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`ok: ${WIDTHS.length * SHOTS.length} screenshots in ${out}`);
}
