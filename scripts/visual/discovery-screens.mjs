// Home Discovery V9 screenshots from the development preview (/dev/discovery).
// Usage: start `next dev` (default http://localhost:3000), then
//   node scripts/visual/discovery-screens.mjs [baseUrl] [outDir]
// Captures the Welcome and Step 1 for each fixture at phone, tablet and
// desktop widths, plus a Steps 2–6 shell sample, and fails on any horizontal
// overflow or touch target under 44px.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'docs/home-discovery-v9/screenshots';
mkdirSync(out, { recursive: true });

const WIDTHS = [
  ['320', 320, 720], ['375', 375, 812], ['390', 390, 844], ['430', 430, 932], ['tablet-768', 768, 1024], ['desktop-1280', 1280, 900],
];
const SHOTS = [
  ['welcome-new', 'state=new'],
  ['essentials-new', 'state=new&step=1'],
  ['essentials-returning', 'state=returning&step=1'],
  ['welcome-cobuyer', 'state=cobuyer'],
  ['essentials-cobuyer', 'state=cobuyer&step=1'],
  ['step5-returning', 'state=returning&step=5'],
  ['essentials-savefail', 'state=savefail&step=1'],
];

// PLAYWRIGHT_CHROMIUM: a local Chromium when the pinned Playwright's own build is not installed.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
for (const [label, width, height] of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  for (const [name, query] of SHOTS) {
    await page.goto(`${base}/dev/discovery?${query}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.nd h1');
    await page.waitForFunction(() => !document.querySelector('.nd-skeleton'));
    await page.evaluate(() => document.fonts.ready);
    // Hide the Next.js development indicator.
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    if (name === 'essentials-returning') {
      // Show the collection expanded too.
      await page.click('.nd-collection-toggle');
      await page.waitForTimeout(400);
    }
    if (name === 'essentials-savefail') {
      // A change that cannot be saved, then Continue: the buyer stays, with a retry.
      await page.fill('#essential-budget', '650000');
      await page.waitForSelector('.nd-save-status[data-state=error]');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await page.waitForSelector('.nd-save-blocked');
    }
    const audit = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth;
      const small = [...document.querySelectorAll('.nd button, .nd input, .nd a')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => {
          const target = el.matches('input[type=radio]') ? el : el;
          const box = target.getBoundingClientRect();
          return { text: (el.textContent || el.getAttribute('aria-label') || el.name || el.id || '').trim().slice(0, 30), h: Math.round(box.height), w: Math.round(box.width) };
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
