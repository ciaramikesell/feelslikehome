// The Touring Experience D1 — screenshots at the review widths, from the
// development preview. Usage, with `next dev` running:
//   node scripts/visual/touring-screens.mjs [baseUrl] [outDir]
// Writes <screen>-<width>.png; reports horizontal overflow per shot.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'touring-screens';
mkdirSync(out, { recursive: true });
const WIDTHS = [320, 375, 390, 430, 768, 1280, 1440];
const SCREENS = [
  ['board', '/dev/touring?screen=board'],
  ['board-tour', '/dev/touring?screen=board&view=tour'],
  ['visit', '/dev/touring?screen=visit&home=1'],
  ['visit-started', '/dev/touring?screen=visit&home=2', async (page) => {
    await page.getByRole('button', { name: 'I’m starting my tour' }).click();
    await page.getByRole('heading', { name: 'Enjoy your visit.' }).waitFor();
  }],
  ['visit-complete', '/dev/touring?screen=visit&home=complete'],
  ['visit-no-priorities', '/dev/touring?screen=visit&home=empty'],
  ['visit-listing-only', '/dev/touring?screen=visit&home=listing'],
  ['visit-archived', '/dev/touring?screen=visit&home=7'],
  ['profile', '/dev/profile?touring=1'],
];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const report = [];
for (const width of WIDTHS) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, hasTouch: width < 768 });
  for (const [name, path, act] of SCREENS) {
    const page = await context.newPage();
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => window.localStorage.removeItem('flh-dev-touring-store'));
    await page.reload({ waitUntil: 'networkidle' });
    if (act) await act(page);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    report.push(`${name}-${width}: ${scrollWidth > width ? `overflow ${scrollWidth}px` : 'fits'}`);
    await page.screenshot({ path: `${out}/${name}-${width}.png`, fullPage: true });
    await page.close();
  }
  await context.close();
}
await browser.close();
console.log(report.join('\n'));
