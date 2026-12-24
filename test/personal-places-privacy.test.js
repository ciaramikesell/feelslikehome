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
