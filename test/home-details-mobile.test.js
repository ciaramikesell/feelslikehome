// Compact Home Details (native iPhone shell): presentation boundary and
// preserved editors. Behaviour is exercised end to end by
// scripts/qa/home-details-mobile.mjs against real Postgres.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const overlay = readFileSync(new URL('../src/components/HomeOverlay.jsx', import.meta.url), 'utf8');
const facts = readFileSync(new URL('../src/components/HomeFacts.jsx', import.meta.url), 'utf8');
const hook = readFileSync(new URL('../src/lib/useNativePhone.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');

test('compact layout is native-shell + phone width only, never user agent', () => {
  assert.match(hook, /isNativeApp\(\)/);
  assert.match(hook, /NATIVE_SHELL_ATTRIBUTE/);
  assert.match(hook, /\(max-width: 700px\)/);
  assert.doesNotMatch(hook, /userAgent/);
  assert.match(overlay, /const compact = useNativePhone\(\);/);
});

test('Realtor read-only Home Detail never gets the compact profile', () => {
  const detail = readFileSync(new URL('../src/components/HomeDetail.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(detail, /<HomeFacts[^>]*\bcompact\b/);
  assert.match(facts, /const editable = !isReadOnly && !!onSheet;/);
});

test('sheets reuse the same Home Facts editors and writers', () => {
  // One set of fact groups feeds both the wide layout and the compact sheet.
  assert.equal((facts.match(/\{factGroups\}/g) || []).length, 2);
  assert.equal((facts.match(/\{notesGroup\}/g) || []).length, 2);
  for (const field of ['price', 'address', 'beds', 'baths', 'sqft', 'lotSize']) assert.match(facts, new RegExp(`text\\('${field}'`));
  assert.match(facts, /garagePatch\(home, 'garageType'/);
  assert.match(facts, /basementDescriptionPatch/);
  // Legacy school names stay unedited and unread.
  assert.doesNotMatch(facts, /hf-elementarySchool|hf-middleSchool|hf-highSchool/);
});

test('Match Breakdown is its own compact view, reachable from ?section=match and fact links', () => {
  assert.match(overlay, /if \(compact\) \{ showView\('match'\); return; \}/);
  assert.match(overlay, /if \(section === 'match'\) showView\('match'\);/);
  assert.match(overlay, /if \(compact && !node\) \{ openFactSheet\(fieldId\); return; \}/);
  assert.match(overlay, /next === 'tour' \|\| next === 'match'/);
});

test('compact Your Match reads the existing score and counts, Unknown is never No', () => {
  assert.match(overlay, /match\?\.pct != null \? `\$\{match\.pct\}%` : 'No % yet'/);
  assert.match(overlay, /progress\.known/);
  assert.match(overlay, /unanswered/);
  assert.match(facts, /value=\{fact\.value \|\| 'Unknown'\}/);
});

test('compact CSS is scoped to compact-only markup', () => {
  const start = css.indexOf('/* ── Compact Home Details');
  const block = css.slice(start, css.indexOf('/* ── Onboarding V2 shell (Phase 1)', start));
  for (const rule of block.match(/^[^@/\s}][^{]*\{/gm) || []) {
    assert.match(rule, /flh-hd|\.is-compact|html\[data-flh-native\]/, rule);
  }
});
