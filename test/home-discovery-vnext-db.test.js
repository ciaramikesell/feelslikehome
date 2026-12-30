// Home Discovery VNext engine against a real Postgres: saving, resuming,
// confirming and later edits, one private draft per person
// (docs/home-discovery-vnext/engine.md).
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, resolveCoBuyerComparePerspectives, saveHomePersonalState, sharedSearchSetupState } = await import('../src/lib/supabase/collaboration.js');
const E = await import('../src/lib/homeDiscoveryVNextDraft.js');
const S = await import('../src/lib/supabase/homeDiscoveryVNext.js');
const V9 = await import('../src/lib/homeDiscoveryDraft.js');
const V9S = await import('../src/lib/supabase/homeDiscoveryDrafts.js');
const { runDiscoveryConfirmation } = await import('../src/lib/homeDiscoveryConfirmation.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { VNEXT_MORE_OPTIONS } = await import('../src/lib/homeDiscoveryVNextCatalog.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { getPersonalDestinations } = await import('../src/lib/supabase/personalDestinations.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

const BUY = { searchType: 'purchase', onboardingSearchType: 'home_buy' };
const FIREPLACE = 'features:Fireplace';
const withFeature = (raw, label, tier) => addCriterion(normalizePriorities(raw), { categoryKey: 'features', label, kind: 'check' }, tier);
const setPriorities = (p, user, priorities) => db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${p.search}', '${user}', '${JSON.stringify(priorities).replaceAll("'", "''")}')
  on conflict (search_id, user_id) do update set priorities = excluded.priorities, updated_at = clock_timestamp()`);
const confirmedOf = (p, user) => db.admin(`select priorities from public.search_member_priorities where search_id = '${p.search}' and user_id = '${user}'`)[0]?.priorities ?? null;
const privateOf = (p, user) => db.admin(`select * from public.home_discovery_private_context where search_id = '${p.search}' and user_id = '${user}'`)[0] ?? null;
const draftOf = (p, user) => db.admin(`select * from public.home_discovery_drafts where search_id = '${p.search}' and user_id = '${user}'`)[0] ?? null;
const everything = (p) => ['search_member_priorities', 'home_discovery_private_context', 'home_discovery_drafts'].map((t) => db.admin(`select * from public.${t} where search_id = '${p.search}' order by user_id`));

let seq = 0;
async function household(organizer = null) {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.${seq}@engine.example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = db.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [id, name, role] of [[p.coBuyer, 'cobuyer', 'co_buyer'], [p.realtor, 'realtor', 'realtor']]) {
    const invitation = await createInvitation(db.clientFor(p.owner), p.search, p.owner, `${name}.${seq}@engine.example.com`, role);
    assert.equal((await acceptInvitation(db.clientFor(id), invitation.token)).success, true);
  }
  if (organizer) setPriorities(p, p.owner, organizer);
  return p;
}
const services = (p, user) => S.createVNextServices(db.clientFor(user), { searchId: p.search, userId: user });
const discover = async (p, user, path, ...ops) => {
  const s = services(p, user);
  await s.open();
  await s.update((d) => ops.reduce((x, op) => op(x), E.choosePath(d, path)));
  return s;
};
const confirm = (s, attempt = {}) => runDiscoveryConfirmation({ services: s, flush: async () => true, attempt, makeId: randomUUID });
const pick = (id, on = true) => (d) => E.setFeature(d, id, on);
const codeOf = (promise) => promise.then(() => 'ok', (error) => error.code || error.message);

dbTest('Quick Discovery: opening writes nothing, drafts stay private, confirming saves preferences and no personality', async () => {
  const p = await household();
  const before = everything(p);
  const s = services(p, p.owner);
  assert.equal((await s.open()).resumed, false);
  assert.deepEqual(everything(p), before);
  await s.update((d) => pick('fireplace')(E.choosePath(d, 'quick')));
  await s.update((d) => E.moveChip(E.setEssential(d, 'budget', '650000'), FIREPLACE, 'must'));
  assert.equal(confirmedOf(p, p.owner), null, 'nothing is confirmed, so Match has nothing new');
  assert.equal((await services(p, p.owner).open()).resumed, true);
  assert.equal((await db.clientFor(p.coBuyer).from('home_discovery_drafts').select('*').eq('search_id', p.search)).data.length, 0);
  assert.deepEqual(await confirm(s).then((r) => r.outcome), 'confirmed');
  const saved = confirmedOf(p, p.owner);
  assert.deepEqual([saved.features.tiers.Fireplace, saved.budget, saved.onboardingSearchType], ['must', { value: '650000', tier: 'important' }, 'home_buy']);
  assert.deepEqual([privateOf(p, p.owner).discovery_path, privateOf(p, p.owner).home_personality, privateOf(p, p.owner).lifestyle_answers], ['quick', null, null]);
  assert.equal(draftOf(p, p.owner).status, 'confirmed');
  assert.equal(confirmedOf(p, p.coBuyer), null, 'the co-buyer’s preferences are their own');
});

dbTest('Full Discovery: answers and personality are private, and never enter the shared document', async () => {
  const p = await household();
  const s = await discover(p, p.owner, 'full', (d) => E.setLifestyleAnswer(d, 'gardening', true), (d) => E.setLifestyleAnswer(d, 'wildlife-nature', true), (d) => E.setPlaces(d, [{ label: 'Work', address: '1 Secret Way' }]), pick('garden-space'));
  assert.equal((await confirm(s)).outcome, 'confirmed');
  const own = privateOf(p, p.owner);
  assert.deepEqual([own.discovery_path, own.lifestyle_answers, own.home_personality.key, own.important_destinations[0].label], ['full', ['gardening', 'wildlife-nature'], 'nature-seeker', 'Work']);
  assert.doesNotMatch(JSON.stringify(confirmedOf(p, p.owner)), /gardening|wildlife|Secret|nature-seeker/i);
  for (const other of [p.coBuyer, p.realtor, p.outsider]) {
    assert.deepEqual((await db.clientFor(other).from('home_discovery_private_context').select('*').eq('search_id', p.search)).data, []);
  }
});

dbTest('two buyers discover independently, and people outside the buying household cannot', async () => {
  const p = await household();
  const mine = await discover(p, p.owner, 'full', pick('fireplace'));
  assert.equal((await confirm(mine)).outcome, 'confirmed');
  const ownerBefore = [confirmedOf(p, p.owner), privateOf(p, p.owner), draftOf(p, p.owner)];
  const theirs = await discover(p, p.coBuyer, 'quick', pick('sunroom'));
  assert.equal((await confirm(theirs)).outcome, 'confirmed');
  assert.deepEqual([confirmedOf(p, p.owner), privateOf(p, p.owner), draftOf(p, p.owner)], ownerBefore);
  assert.deepEqual([confirmedOf(p, p.coBuyer).features.tiers.Sunroom, confirmedOf(p, p.coBuyer).features.tiers.Fireplace], ['important', undefined]);
  for (const other of [p.realtor, p.outsider]) assert.notEqual(await codeOf(discover(p, other, 'quick')), 'ok');
  assert.equal(draftOf(p, p.realtor), null);
});

dbTest('two devices: changes merge, a finished Discovery is never restarted, and a repeated confirmation does nothing', async () => {
  const p = await household(BUY);
  const [phone, laptop] = [services(p, p.owner), services(p, p.owner)];
  await phone.open(); await laptop.open();
  await phone.update((d) => pick('fireplace')(E.choosePath(d, 'quick')));
  await Promise.all([phone.update(pick('sunroom')), laptop.update(pick('garden-space'))]);
  assert.equal(E.boardView(draftOf(p, p.owner).draft).total, 3);
  const { reviewedRevision } = await phone.review();
  await laptop.update(pick('swimming-pool'));
  assert.equal(await codeOf(phone.confirm({ reviewedRevision, confirmationId: randomUUID() })), V9S.DRAFT_CONFLICT, 'only what was reviewed is confirmed');
  const id = randomUUID();
  const args = { reviewedRevision: (await phone.review()).reviewedRevision, confirmationId: id };
  assert.equal((await phone.confirm(args)).outcome, 'confirmed');
  const after = everything(p);
  assert.equal(await phone.confirmationStatus(id), 'confirmed');
  await phone.confirm(args);
  assert.equal(await codeOf(laptop.update(pick('fireplace', false))), V9S.DRAFT_CONFLICT);
  assert.deepEqual(everything(p), after);
  await laptop.open();
  await laptop.update(pick('fireplace', false));
  assert.equal(draftOf(p, p.owner).status, 'in_progress', 'opened again on purpose, a new one can begin');
  assert.deepEqual(confirmedOf(p, p.owner), after[0].find((row) => row.user_id === p.owner).priorities);
});

dbTest('a competing edit stops the confirmation with nothing saved; the person decides', async () => {
  for (const [choice, tier] of [['keep_current', 'nice'], ['use_discovery', 'must']]) {
    const start = withFeature(BUY, 'Fireplace', 'important');
    const p = await household(start);
    const s = await discover(p, p.owner, 'full', (d) => E.moveChip(d, FIREPLACE, 'must'), (d) => E.setLifestyleAnswer(d, 'gardening', true));
    setPriorities(p, p.owner, withFeature(withFeature(start, 'Fireplace', 'nice'), 'Sunroom', 'must'));
    const before = everything(p);
    const result = await confirm(s);
    assert.deepEqual([result.outcome, result.conflicts.length], ['conflicts', 1]);
    assert.deepEqual(everything(p), before);
    await s.resolve(result.conflicts[0].id, choice);
    assert.equal((await confirm(s)).outcome, 'confirmed');
    assert.deepEqual([confirmedOf(p, p.owner).features.tiers.Fireplace, confirmedOf(p, p.owner).features.tiers.Sunroom], [tier, 'must']);
  }
});

dbTest('confirmation is atomic: a refused part saves nothing', async () => {
  const p = await household(BUY);
  await discover(p, p.owner, 'full', pick('fireplace'), (d) => E.setLifestyleAnswer(d, 'gardening', true));
  const before = everything(p);
  const real = db.clientFor(p.owner);
  const broken = new Proxy(real, { get: (target, key) => (key === 'rpc' ? (name, args) => target.rpc(name, { ...args, p_vision: { ...args.p_vision, lifestyle: ['not-an-answer'] } }) : typeof target[key] === 'function' ? target[key].bind(target) : target[key]) });
  const { reviewedRevision } = await S.reviewVNextConfirmation(real, p.search, p.owner);
  assert.notEqual(await codeOf(S.confirmVNextDraft(broken, p.search, p.owner, { reviewedRevision, confirmationId: randomUUID() })), 'ok');
  assert.deepEqual(everything(p), before);
});

dbTest('an unfinished V9 Discovery continues in VNext; V9 cannot then write over it; newer and version 3 drafts are left alone', async () => {
  const p = await household(BUY);
  const client = db.clientFor(p.owner);
  await V9S.openHomeDiscoveryDraft(client, p.search, p.owner);
  await V9S.updateHomeDiscoveryDraft(client, p.search, p.owner, (d) => V9.selectPreset(d, 'lifestyle.walk-in-closet'));
  const before = draftOf(p, p.owner);
  const s = services(p, p.owner);
  const opened = await s.open();
  assert.deepEqual([opened.resumed, draftOf(p, p.owner)], [true, before], 'opening leaves the V9 draft as it is');
  assert.ok(E.isChosen(opened.draft, 'features:Walk-in Closets'));
  await s.update((d) => E.choosePath(d, 'quick'));
  assert.equal(draftOf(p, p.owner).draft.version, 4);
  assert.equal(await codeOf(V9S.updateHomeDiscoveryDraft(client, p.search, p.owner, (d) => d)), V9S.NEWER_DRAFT);
  assert.equal((await confirm(s)).outcome, 'confirmed');
  for (const version of [3, 5]) {
    const q = await household(BUY);
    db.exec(`insert into public.home_discovery_drafts (search_id, user_id, status, revision, draft) values ('${q.search}', '${q.owner}', 'in_progress', 1, '{"version": ${version}}')`);
    const row = draftOf(q, q.owner);
    assert.equal(await codeOf(services(q, q.owner).open()), version === 3 ? 'unsupported_draft' : V9S.NEWER_DRAFT);
    assert.equal(await codeOf(discover(q, q.owner, 'quick')), version === 3 ? 'unsupported_draft' : V9S.NEWER_DRAFT);
    assert.deepEqual(draftOf(q, q.owner), row);
  }
});

dbTest('rental and investment searches are refused with nothing written', async () => {
  for (const other of [{ searchType: 'rental', onboardingSearchType: 'home_rent' }, { searchType: 'investment', onboardingSearchType: 'investment' }]) {
    const p = await household(other);
    const before = everything(p);
    // The co-buyer has stated no type of their own: the organizer's decides.
    for (const user of [p.owner, p.coBuyer]) {
      const options = { organizerHomeToBuy: E.homeToBuyDocument(other), startFrom: 0 };
      assert.equal(await codeOf(S.openVNextDraft(db.clientFor(user), p.search, user, options)), 'not_home_buy');
      assert.equal(await codeOf(S.updateVNextDraft(db.clientFor(user), p.search, user, (d) => E.choosePath(d, 'quick'), options)), 'not_home_buy');
    }
    const explore = await S.startExploreFirst(db.clientFor(p.coBuyer), p.search, p.coBuyer, { role: 'co_buyer', organizerHomeToBuy: E.homeToBuyDocument(other) });
    assert.deepEqual([explore, everything(p)], [false, before]);
  }
});

dbTest('switching the search type leaves an unfinished buying draft as it was, and it resumes on switching back', async () => {
  const p = await household(BUY);
  const s = await discover(p, p.owner, 'full', pick('fireplace'), (d) => E.setLifestyleAnswer(d, 'gardening', true));
  const draft = draftOf(p, p.owner);
  const rental = { searchType: 'rental', onboardingSearchType: 'home_rent', budget: { value: '2400', tier: 'must' } };
  setPriorities(p, p.owner, rental);
  for (const attempt of [s.open(), s.update(pick('sunroom')), s.review(), s.confirm({ reviewedRevision: draft.revision, confirmationId: randomUUID() })]) assert.equal(await codeOf(attempt), 'not_home_buy');
  assert.deepEqual([draftOf(p, p.owner), confirmedOf(p, p.owner)], [draft, rental]);
  setPriorities(p, p.owner, BUY);
  const again = await s.open();
  assert.deepEqual([again.resumed, again.draft.path, again.draft.lifestyle, E.isChosen(again.draft, FIREPLACE)], [true, 'full', ['gardening'], true]);
});

dbTest('Explore First: an eligible invited co-buyer only, no preferences saved, and Discovery still available later', async () => {
  const p = await household(BUY);
  const explore = (id, role) => S.startExploreFirst(db.clientFor(id), p.search, id, { role, organizerHomeToBuy: true });
  assert.equal(await explore(p.owner, 'owner'), false);
  assert.equal(await explore(p.realtor, 'realtor'), false);
  assert.notEqual(await codeOf(explore(p.realtor, 'co_buyer')), 'ok', 'the database checks the role, not the claim');
  assert.equal(privateOf(p, p.realtor), null);
  assert.equal(await explore(p.coBuyer, 'co_buyer'), true);
  assert.deepEqual([privateOf(p, p.coBuyer).discovery_path, confirmedOf(p, p.coBuyer), draftOf(p, p.coBuyer)], ['explore_first', null, null]);
  const s = await discover(p, p.coBuyer, 'quick', pick('sunroom'));
  assert.equal((await confirm(s)).outcome, 'confirmed');
  assert.equal(privateOf(p, p.coBuyer).discovery_path, 'quick');
  assert.equal(await explore(p.coBuyer, 'co_buyer'), false);
});

dbTest('More options count the same in Match and in the co-buyer comparison, and stay Unknown until answered', async () => {
  const p = await household();
  const chosen = VNEXT_MORE_OPTIONS.filter((o) => o.id !== 'privacy-fence');
  await confirm(await discover(p, p.owner, 'quick', ...chosen.map((o) => pick(o.id))));
  const priorities = confirmedOf(p, p.owner);
  const home = (checks) => {
    const id = randomUUID();
    db.exec(`insert into public.homes (id, search_id, user_id, address) values ('${id}', '${p.search}', '${p.owner}', '${id} Test St')`);
    return { id, checks };
  };
  const homes = [home({}), ...chosen.flatMap((o) => [home({ [o.key]: true }), home({ [o.key]: 'no' })])];
  for (const { id, checks } of homes) if (Object.keys(checks).length) await saveHomePersonalState(db.clientFor(p.owner), { id, checks }, p.owner, p.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(p.coBuyer), { id: p.search }, homes.map((h) => h.id));
  homes.forEach(({ id, checks }) => {
    const own = computeMatch({ checks }, priorities);
    const other = projected.get(id).match;
    assert.equal(own.selectedCount, chosen.length);
    assert.deepEqual([other?.pct ?? null, other?.evaluatedCount ?? 0], [own.pct, own.evaluatedCount], JSON.stringify(checks));
  });
});

dbTest('confirmed preferences and answers can be edited without another Discovery', async () => {
  const p = await household();
  const client = db.clientFor(p.owner);
  const s = await discover(p, p.owner, 'full', pick('fireplace'), pick('garden-space'), (d) => E.setLifestyleAnswer(d, 'gardening', true));
  await confirm(s);
  const [draft, own] = [draftOf(p, p.owner), privateOf(p, p.owner)];
  const edit = E.moveChip(E.addOwnFeature(E.createVNextDraft(confirmedOf(p, p.owner)), 'Koi pond', 'indoor-outdoor'), FIREPLACE, 'must');
  setPriorities(p, p.owner, withFeature(confirmedOf(p, p.owner), 'Sunroom', 'nice'));
  assert.equal((await S.saveVNextPreferences(client, p.search, p.owner, edit)).saved, true);
  const now = confirmedOf(p, p.owner);
  assert.deepEqual([now.features.tiers.Fireplace, now.features.tiers.Sunroom, now.exterior.tiers['Koi pond']], ['must', 'nice', 'important']);
  setPriorities(p, p.owner, withFeature(now, 'Fireplace', 'nice'));
  const clash = await S.saveVNextPreferences(client, p.search, p.owner, E.removeChip(E.createVNextDraft(now), FIREPLACE));
  assert.deepEqual([clash.saved, clash.conflicts.length, confirmedOf(p, p.owner).features.tiers.Fireplace], [false, 1, 'nice']);
  assert.deepEqual([draftOf(p, p.owner), privateOf(p, p.owner)], [draft, own]);

  const preferences = confirmedOf(p, p.owner);
  await S.saveLifestyleAnswers(client, p.search, p.owner, ['life-with-pets', 'gardening'], ['gardening']);
  assert.equal(await codeOf(S.saveLifestyleAnswers(client, p.search, p.owner, [], ['gardening'])), 'home_vision_conflict');
  assert.deepEqual([privateOf(p, p.owner).lifestyle_answers, privateOf(p, p.owner).home_personality, confirmedOf(p, p.owner)], [['life-with-pets', 'gardening'], own.home_personality, preferences]);
  await S.saveLifestyleAnswers(client, p.search, p.owner, null, ['life-with-pets', 'gardening']);
  assert.equal(privateOf(p, p.owner).lifestyle_answers, null, 'answers can be deleted');
  const preview = await S.previewHomePersonality(client, p.search, p.owner);
  assert.deepEqual(privateOf(p, p.owner).home_personality, own.home_personality, 'a refreshed result replaces nothing until it is kept');
  await S.keepHomePersonality(client, p.search, preview.next, preview.revision);
  assert.deepEqual(privateOf(p, p.owner).home_personality.mentions, preview.next.mentions);
});

dbTest('a second Discovery leaves a saved personality alone, and Quick leaves earlier answers alone', async () => {
  const p = await household();
  await confirm(await discover(p, p.owner, 'full', (d) => E.setLifestyleAnswer(d, 'gardening', true), pick('garden-space')));
  const first = privateOf(p, p.owner);
  await confirm(await discover(p, p.owner, 'full', (d) => E.setLifestyleAnswer(d, 'crafting-making', true), pick('dedicated-home-office')));
  assert.deepEqual(privateOf(p, p.owner).home_personality, first.home_personality);
  await confirm(await discover(p, p.owner, 'quick', pick('sunroom')));
  assert.deepEqual([...privateOf(p, p.owner).lifestyle_answers].sort(), ['crafting-making', 'gardening']);
});

dbTest('Explore First opens the shared homes only with VNext on, only for that co-buyer, and only until they have preferences', async () => {
  const p = await household(BUY);
  const state = (id, isOwner = false) => sharedSearchSetupState(db.clientFor(id), id, { id: p.search }, isOwner);
  const was = process.env.FLH_HOME_DISCOVERY_VNEXT;
  try {
    process.env.FLH_HOME_DISCOVERY_VNEXT = 'on';
    assert.equal(await state(p.coBuyer), 'needed');
    assert.equal(await S.startExploreFirst(db.clientFor(p.coBuyer), p.search, p.coBuyer, { role: 'co_buyer', organizerHomeToBuy: true }), true);
    assert.deepEqual([await state(p.coBuyer), await state(p.owner, true), await state(p.realtor), await state(p.outsider)], ['exploring', 'none', 'none', 'none']);
    delete process.env.FLH_HOME_DISCOVERY_VNEXT;
    assert.equal(await state(p.coBuyer), 'needed', 'without VNext the setup is asked for as before');
    process.env.FLH_HOME_DISCOVERY_VNEXT = 'on';
    assert.equal(await confirm(await discover(p, p.coBuyer, 'quick', pick('fireplace'))).then((r) => r.outcome), 'confirmed');
    assert.equal(await state(p.coBuyer), 'none');
  } finally {
    if (was === undefined) delete process.env.FLH_HOME_DISCOVERY_VNEXT; else process.env.FLH_HOME_DISCOVERY_VNEXT = was;
  }
});

dbTest('Places Important to Me: loaded for their own person, scored for nobody, in the app or the shared Compare', async () => {
  const p = await household();
  const place = { label: 'Work', address: '1 Faraway Plaza, Anchorage', maxDriveMinutes: 5 };
  const home = randomUUID();
  db.exec(`insert into public.homes (id, search_id, user_id, address, price) values ('${home}', '${p.search}', '${p.owner}', '9 Oak St', 500000)`);
  assert.equal(await confirm(await discover(p, p.owner, 'quick', pick('fireplace'), (d) => E.setEssential(d, 'budget', '600000'))).then((r) => r.outcome), 'confirmed');
  const confirmed = confirmedOf(p, p.owner);
  const load = (id, vnext) => getPersonalDestinations(db.clientFor(id), p.search, id, confirmed, { includePrivate: false, vnext });
  const compare = () => resolveCoBuyerComparePerspectives(db.clientFor(p.coBuyer), { id: p.search }, [home]);
  const before = await compare();
  assert.match(JSON.stringify(before instanceof Map ? [...before] : before), /"pct":100/, 'the budget is met');
  db.exec(`update public.home_discovery_private_context set important_destinations = '${JSON.stringify([place])}' where search_id = '${p.search}' and user_id = '${p.owner}'`);
  assert.deepEqual(await compare(), before);
  assert.deepEqual((await load(p.owner, true)).map((d) => [d.label, d.maxDriveMinutes, d.criterion]), [['Work', 5, null]]);
  for (const id of [p.coBuyer, p.realtor, p.outsider]) assert.deepEqual(await load(id, true), []);
  assert.deepEqual(await load(p.owner, false), []);
});
