// The app half of personal-places privacy (the database half is
// personal-places-privacy-db.test.js, against real Postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { withoutPersonalPlaces } from '../src/lib/personalPlacesPrivacy.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { getClientSearchPriorities, resolveCollaboratorSearchContext } = await import('../src/lib/supabase/collaboration.js');
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PLACE = { name: 'ZZ-LABEL', address: 'ZZ-ADDRESS', maxDriveMinutes: 20 };
const saved = () => ({ bedsMin: { value: '3', tier: 'must' }, location: { tiers: { 'No HOA': 'must' }, commuteDestinations: [PLACE] } });

test('withoutPersonalPlaces removes only the places, and never edits its input', () => {
  const input = saved();
  assert.deepEqual(withoutPersonalPlaces(input), { bedsMin: input.bedsMin, location: { tiers: { 'No HOA': 'must' } } });
  assert.deepEqual(input, saved());
  assert.deepEqual(withoutPersonalPlaces({ a: 1, location: [PLACE] }), { a: 1 }, 'an unreadable location is dropped');
  for (const nothing of [null, undefined, 'x', [PLACE]]) assert.deepEqual(withoutPersonalPlaces(nothing), {});
});

test('co-buyer context: an old database answer is stripped before any page sees it', async () => {
  const supabase = { rpc: async () => ({ data: [{ priorities: saved(), commute_destinations: [PLACE], home_states: [], display_name: 'Andrew' }], error: null }) };
  const context = await resolveCollaboratorSearchContext(supabase, { id: 's' });
  assert.doesNotMatch(JSON.stringify(context), /ZZ-|commuteDestinations/);
  assert.equal(context.displayName, 'Andrew');
});

test('Realtor priorities: falls back only when the function is missing, and strips either answer', async () => {
  const row = { search_id: 's', user_id: 'u', priorities: saved() };
  const client = (rpc) => {
    const reads = [];
    return { reads, rpc: async () => rpc, from: (table) => { reads.push(table); return { select: () => ({ in: async () => ({ data: [row], error: null }) }) }; } };
  };
  const present = client({ data: [row], error: null });
  assert.doesNotMatch(JSON.stringify(await getClientSearchPriorities(present, ['s'])), /ZZ-/);
  assert.deepEqual(present.reads, [], 'no direct read once the function exists');
  const missing = client({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
  assert.doesNotMatch(JSON.stringify(await getClientSearchPriorities(missing, ['s'])), /ZZ-/);
  assert.deepEqual(missing.reads, ['search_member_priorities']);
  const denied = client({ data: null, error: { code: '42501', message: 'denied' } });
  await assert.rejects(getClientSearchPriorities(denied, ['s']), (error) => error.code === '42501');
  assert.deepEqual(denied.reads, [], 'any other error is not a reason to read around it');
});

test('the map and My Search have no input for anyone else\'s places', () => {
  const page = source('src/app/(app)/map/page.js');
  assert.doesNotMatch(page, /resolveCollaboratorSearchContext|collaborator/i);
  assert.match(page, /getPersonalDestinations\(supabase, search\.id, user\.id/);
  assert.doesNotMatch(source('src/components/SavedHomesMap.jsx'), /collaborator/i);
  const panel = source('src/components/MySearchPanel.jsx');
  assert.doesNotMatch(panel.slice(panel.indexOf('function CollaboratorSummary'), panel.indexOf('function HomeProfileEntry')), /commuteDestinations|places/i);
});

test('the release check names the exact function bodies in the repository', async () => {
  const { functionCatalog } = await import('./support/functionCatalog.mjs');
  const catalog = functionCatalog();
  const check = source('supabase/personal-places-privacy-check.sql');
  const latest = (name) => catalog.filter((row) => row.name === name).at(-1).md5;
  const listed = [...check.matchAll(/^ {2}\('([a-z_]+)', '([0-9a-f]{32})'\)/gm)].map(([, name, md5]) => [name, md5]);
  assert.equal(listed.length, 12);
  // The Compare scorer may be this migration's or either later one's (2026-12-25, 2026-12-31), so
  // the check still reads "applied and verified" after it; every other is one body.
  const SCORER = 'resolve_cobuyer_compare_perspectives';
  assert.deepEqual(listed.filter(([name]) => name === SCORER).map(([, md5]) => md5), catalog.filter((row) => row.name === SCORER).slice(-3).map((row) => row.md5));
  for (const [name, md5] of listed.filter(([name]) => name !== SCORER)) assert.equal(md5, latest(name), name);
  const before = catalog.filter((row) => row.name === 'resolve_collaborator_search_context' && /2026-09-19/.test(row.file)).at(-1).md5;
  for (const md5 of [before, latest('resolve_collaborator_search_context'), latest('resolve_realtor_buyer_priorities'), latest('priorities_without_personal_places')]) assert.ok(check.includes(`'${md5}'`), md5);
});
