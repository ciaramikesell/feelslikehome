// Design Foundation gallery checks (DF-1, DF-4, DF-5) and screenshots.
//
//   node scripts/visual/foundation-gallery.mjs <baseUrl> <outDir>
//
// Against a dev server (the gallery is development only). Exits non-zero on
// any failed check. Set PW_CHROMIUM to a Chromium binary if Playwright's own
// browser is not installed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [baseUrl, outDir] = process.argv.slice(2);
if (!baseUrl || !outDir) { console.error('usage: foundation-gallery.mjs <baseUrl> <outDir>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`); };

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
for (const width of [320, 390, 768, 1280]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const fontRequests = [];
  page.on('request', (r) => { if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) fontRequests.push(/family=([^:&]+)/.exec(r.url())?.[1] || r.url()); });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.goto(`${baseUrl}/dev/foundation`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.screenshot({ path: path.join(outDir, `gallery-${width}.png`), fullPage: true });

  if (width === 390) {
    // DF-1: the foundation families are never requested from Google.
    check(!fontRequests.some((f) => /Bricolage|Figtree/i.test(f)), `no Google request for Bricolage/Figtree (legacy globals.css still requests: ${[...new Set(fontRequests)].join(', ') || 'nothing'})`);
    const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
    check(loaded.some((f) => /foundationDisplayFace/i.test(f)) && loaded.some((f) => /foundationBodyFace/i.test(f)), `self-hosted faces loaded (${[...new Set(loaded)].join(', ')})`);
    const headingFont = await page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily);
    check(/foundationDisplayFace/.test(headingFont), `headings use the display face (${headingFont.slice(0, 50)}…)`);

    // DF-5: nothing preselected.
    check(await page.locator('.fdn-confirm input:checked, .fdn-conflict input:checked').count() === 0, 'no ConfirmCard or ConflictChoice answer is preselected');
    check(await page.getByRole('button', { name: 'Keep selected value' }).isDisabled(), 'Keep is disabled until a value is chosen');

    // DF-4: names, targets.
    const problems = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('.fdn-gallery button, .fdn-gallery input')) {
        const rect = (el.type === 'radio' ? el.parentElement : el).getBoundingClientRect();
        const name = el.getAttribute('aria-label') || (el.labels?.[0]?.textContent) || el.textContent;
        if (!name || !name.trim()) out.push(`no name: ${el.outerHTML.slice(0, 60)}`);
        if (rect.height < 44 || rect.width < 44) out.push(`small target ${Math.round(rect.width)}x${Math.round(rect.height)}: ${(name || '').trim().slice(0, 30)}`);
      }
      return out;
    });
    check(problems.length === 0, `every control has a name and a 44 px target${problems.length ? `: ${problems.join('; ')}` : ''}`);

    // Keyboard: radios by arrow keys, Keep enables.
    await page.locator('.fdn-conflict input').first().focus();
    await page.keyboard.press('Space');
    check(await page.getByRole('button', { name: 'Keep selected value' }).isEnabled(), 'choosing a value by keyboard enables Keep');
    await page.keyboard.press('ArrowDown');
    check(await page.locator('.fdn-conflict input').nth(1).isChecked(), 'arrow keys move between choices');
    const focusRing = await page.evaluate(() => getComputedStyle(document.activeElement.nextElementSibling).outlineStyle);
    check(focusRing === 'solid', `keyboard focus is visible (${focusRing})`);

    // Sheet: focus in, trapped, Escape closes, focus returns.
    const opener = page.getByRole('button', { name: 'Open sheet' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Add more from the listing' });
    check(await dialog.isVisible(), 'the sheet opens as a named dialog');
    check(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), 'focus moves into the sheet');
    let trapped = true;
    for (let i = 0; i < 8; i += 1) { await page.keyboard.press('Tab'); trapped = trapped && await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')); }
    for (let i = 0; i < 4; i += 1) { await page.keyboard.press('Shift+Tab'); trapped = trapped && await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')); }
    check(trapped, 'Tab and Shift+Tab stay inside the sheet');
    await page.keyboard.press('Escape');
    check(!(await dialog.isVisible().catch(() => false)), 'Escape closes the sheet');
    check(await page.evaluate(() => document.activeElement?.textContent === 'Open sheet'), 'focus returns to the opener');

    // ConfirmCard: Not sure is an answer and nothing else changes.
    await page.getByRole('group', { name: 'Does it have a finished basement?' }).getByRole('radio', { name: 'Not sure' }).check();
    check(await page.getByRole('status').filter({ hasText: 'Finished basement: unsure' }).count() === 1, '"Not sure" is reported as unsure (stays Unknown)');
  }
  await context.close();
}

// Reduced motion: the busy spinner stops.
const rm = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' });
const rmPage = await rm.newPage();
await rm.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await rmPage.goto(`${baseUrl}/dev/foundation`, { waitUntil: 'networkidle' });
check(await rmPage.evaluate(() => getComputedStyle(document.querySelector('.fdn-spinner')).animationName) === 'none', 'reduced motion stops the busy spinner');
await rm.close();
await browser.close();
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nall gallery checks passed');
