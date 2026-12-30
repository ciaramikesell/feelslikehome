#!/usr/bin/env node
// The cottage's five stages as one picture, and the finished drawing as a layered
// SVG for a design tool, both from the real component.
//
//   npx next dev -p 3111   then   node scripts/visual/vnext-cottage-sheet.mjs [folder]
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = process.argv[2] || 'docs/home-discovery-vnext/cottage';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1720, height: 700 }, deviceScaleFactor: 2 });
await page.goto('http://localhost:3111/dev/discovery-vnext?screen=cottage');
await page.locator('[data-cottage-sheet]').waitFor();
await page.evaluate(() => document.fonts.ready);
await page.locator('[data-cottage-sheet]').screenshot({ path: `${out}/five-stages.png` });
const svg = await page.locator('.vn-cottage[data-stage="5"]').evaluate((node) => node.outerHTML);
writeFileSync(`${out}/cottage.svg`, `${svg.replace(/^<svg[^>]*>/, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 218">').replace(/ class="[^"]*"/g, '').replace(/data-layer=/g, 'id=').replace(/var\(--[a-z-]+, (#[0-9A-F]+)\)/g, '$1')}\n`);
await browser.close();
