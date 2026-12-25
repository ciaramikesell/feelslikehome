// Home Discovery VNext: the Home Personality rules (Full Discovery).
//
// The twelve names, the result's contents and the neutral result are approved.
// A result is one archetype, up to four themes and a short narrative, all worked
// out from what the person chose. Private and informational: it never changes
// Match, a choice or a level. Never log or share it.
//
// The rules (docs/home-discovery-vnext/personality.md):
//   • Strength: a Your Life answer counts 3. A feature counts 3 as a Must Have, 2
//     as Important, 1 as Nice to Have.
//   • Relevance: each archetype lists what is at its CORE (counts double) and what
//     SUPPORTS it.
//   • Points come from an archetype's four strongest signals only, so choosing
//     many things never beats choosing the telling ones.
//   • It needs two signals, one of them core, and MIN_POINTS. Otherwise the
//     result is neutral: "A vision in the making".
//   • Ties go to the stronger evidence, in the order of `compare` below.
//   • Family & Future answers can only add to Next Chapter, never make it. They
//     are never mentioned, so no result describes a life stage. Accessibility
//     Features is never used at all.
//   • The narrative names only things the person chose. A mixed result makes room
//     for the runner-up's interests too.
// A saved result never changes by itself (decision 18). Change a rule, an id or a
// meaning after release and PERSONALITY_RULE_VERSION goes up.

import { VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_MORE_OPTIONS } from './homeDiscoveryVNextCatalog.js';
import { normalizePriorities } from './constants.js';
import { priorityLevels } from './searchProfile.js';

export const PERSONALITY_RULE_VERSION = 1;
const STRENGTH = Object.freeze({ must: 3, important: 2, nice: 1 });
const ANSWER_STRENGTH = 3;
const CORE = 2;
const COUNTED_SIGNALS = 4;
const MIN_SIGNALS = 2;
const MIN_POINTS = 7;
const MAX_THEMES = 4;
const MAX_ROOMS = 3;    // Your Life answers in the narrative
const MAX_DETAILS = 3;  // features in the narrative

/* ------------------------------- the archetypes ------------------------------ */

// `lead` opens the narrative. `leadWith` does too, when there are Your Life
// answers to name ({rooms}). `close` ends the sentence that names the features.
const archetype = (key, title, core, support, words, later = []) => Object.freeze({ key, title, core: Object.freeze(core), support: Object.freeze(support), later: Object.freeze(later), ...words });

export const PERSONALITY_ARCHETYPES = Object.freeze([
  // Everyday life together, and a home with roots. Not hosting (Gathering Place).
  archetype('rooted-home', 'The Rooted Home', ['time-together-at-home', 'eat-in-kitchen', 'original-architectural-details', 'fireplace'], ['dedicated-dining-room', 'formal-entryway-foyer', 'hardwood-floors', 'mature-trees', 'crown-molding-detailed-trim', 'connected-community'], {
    lead: 'You’re drawn to a home that feels settled from the first evening.',
    leadWith: 'You’re drawn to a home that feels settled, with room for {rooms}.',
    close: 'would give your everyday rituals a place to take root.',
  }),
  // Making and focused work. Not changing the house itself (The Visionary).
  archetype('creative-nest', 'Creative Nest', ['crafting-making', 'dedicated-home-office', 'workshop', 'library'], ['working-from-home', 'flexible-bonus-room', 'built-in-shelving', 'gardening', 'natural-light'], {
    lead: 'You’re looking for a home that gives your ideas somewhere to land.',
    leadWith: 'You’re looking for a home with room for {rooms}.',
    close: 'would make everyday life feel more like yours.',
  }),
  // Guests, meals and celebrations indoors. Outdoors is Open-Air Host.
  archetype('gathering-place', 'Gathering Place', ['holidays-parties', 'weekend-guests', 'dedicated-dining-room', 'open-concept-living'], ['kitchen-island-peninsula', 'guest-bedroom-private-bathroom', 'guest-bedroom', 'countertop-seating', 'double-ovens', 'butlers-pantry', 'time-together-at-home', 'abundant-counter-space'], {
    lead: 'You picture a home where the door is open and no one hurries off.',
    leadWith: 'You picture a home where the door is open, with room for {rooms}.',
    close: 'would make it easy to say “stay a little longer.”',
  }),
  archetype('nature-seeker', 'Nature Seeker', ['wildlife-nature', 'gardening', 'garden-space', 'nearby-parks-trails', 'nearby-lakes-or-rivers'], ['wooded-lot', 'mature-trees', 'kitchen-overlooking-backyard', 'sunroom', 'garden-shed', 'large-windows', 'bike-paths', 'screened-porch'], {
    lead: 'You feel most at home when the outdoors is part of the day.',
    leadWith: 'You feel most at home when the outdoors is part of the day, with room for {rooms}.',
    close: 'would keep the changing seasons close.',
  }),
  // Tranquility OUTSIDE the home: the street, the trees, the distance.
  archetype('quiet-retreat', 'Quiet Retreat', ['quiet-secluded', 'low-traffic-street', 'generous-distance-between-homes', 'wooded-lot'], ['cul-de-sac', 'mature-trees', 'privacy-fence', 'peaceful-retreat'], {
    lead: 'You’re looking for somewhere the world gets quieter as you turn for home.',
    leadWith: 'You’re looking for somewhere the world gets quieter, with room for {rooms}.',
    close: 'would let you arrive and exhale.',
  }),
  // The city at the door. Knowing the people nearby is Community Connector.
  archetype('urban-explorer', 'Urban Explorer', ['active-downtown', 'public-transportation', 'walking-local-businesses'], ['walkable-neighborhood', 'nearby-local-businesses', 'bike-paths'], {
    lead: 'You want a home base with plenty waiting outside the door.',
    leadWith: 'You want a home base with plenty waiting outside, and room for {rooms}.',
    close: 'would turn an ordinary errand into part of the fun.',
  }),
  // Seeing what the house could become.
  archetype('visionary', 'The Visionary', ['home-improvement', 'renovation-potential'], ['original-architectural-details', 'high-ceilings', 'workshop', 'arched-doorways', 'crown-molding-detailed-trim', 'outbuilding'], {
    lead: 'You see a home for what it could become.',
    leadWith: 'You see a home for what it could become, with room for {rooms}.',
    close: 'would give you something wonderful to build on.',
  }),
  archetype('everyday-ease', 'Everyday Ease', ['single-floor-living', 'dedicated-laundry-room', 'mudroom', 'dedicated-storage', 'walk-in-pantry'], ['main-floor-bedroom', 'ample-kitchen-cabinetry', 'central-air-conditioning', 'energy-efficient-home', 'updated-kitchen', 'linen-storage', 'no-hoa', 'abundant-counter-space', 'double-vanity'], {
    lead: 'You want a home that quietly takes care of the day-to-day.',
    leadWith: 'You want a home that takes care of the day-to-day and leaves room for {rooms}.',
    close: 'would make the busy days feel lighter.',
  }),
  // People nearby and shared places. Not city convenience (Urban Explorer).
  archetype('community-connector', 'Community Connector', ['connected-community', 'covered-front-porch', 'sidewalks'], ['walkable-neighborhood', 'nearby-parks-trails', 'nearby-dog-parks', 'nearby-local-businesses', 'walking-local-businesses'], {
    lead: 'You want a home that belongs to its neighborhood.',
    leadWith: 'You want a home that belongs to its neighborhood, with room for {rooms}.',
    close: 'would make it easy to stop, wave and stay for a chat.',
  }),
  archetype('open-air-host', 'Open-Air Host', ['outdoor-get-togethers', 'patio-or-deck', 'covered-patio', 'swimming-pool'], ['screened-porch', 'fenced-yard', 'covered-front-porch', 'garden-space', 'holidays-parties'], {
    lead: 'Your best evenings happen outside, and your home should be ready for them.',
    leadWith: 'Your best evenings happen outside, and you’d love room for {rooms}.',
    close: 'would keep everyone out there long after sunset.',
  }),
  // Comfort INSIDE the home: rest, warmth, a bath, a closed door.
  archetype('everyday-sanctuary', 'Everyday Sanctuary', ['peaceful-retreat', 'enjoying-time-alone', 'private-primary-bath', 'soaking-tub'], ['separate-tub-shower', 'walk-in-shower', 'walk-in-closet', 'fireplace', 'natural-light', 'defined-living-spaces', 'library', 'sunroom'], {
    lead: 'You want a home that helps you slow down.',
    leadWith: 'You want a home that helps you slow down, with room for {rooms}.',
    close: 'would make coming home the best part of the day.',
  }),
  // A home that can change. Neutral wording: never why someone's needs change.
  archetype('next-chapter', 'Next Chapter', ['flexible-bonus-room', 'main-floor-bedroom'], ['single-floor-living', 'guest-bedroom-private-bathroom', 'guest-bedroom', 'playroom', 'jack-and-jill-bathroom'], {
    lead: 'You’re looking for a home that can change along with you.',
    leadWith: 'You’re looking for a home that can change along with you, with room for {rooms}.',
    close: 'would leave you ready for whatever you choose next.',
  }, ['preparing-for-empty-nest', 'raising-a-family', 'aging-in-place', 'multigenerational-living']),
]);

export const NEUTRAL_PERSONALITY = Object.freeze({
  key: 'vision-in-the-making', title: 'A vision in the making',
  narrative: 'You can keep your vision open for now. Your confirmed priorities are ready to use in My Homes.',
});

/* --------------------------------- the themes -------------------------------- */

const theme = (key, label, signals) => Object.freeze({ key, label, signals: Object.freeze(signals) });
export const PERSONALITY_THEMES = Object.freeze([
  theme('focus', 'Focus & recharge', ['working-from-home', 'dedicated-home-office', 'enjoying-time-alone', 'library', 'defined-living-spaces']),
  theme('make', 'Space to make', ['crafting-making', 'home-improvement', 'workshop', 'renovation-potential', 'outbuilding', 'flexible-bonus-room']),
  theme('grow', 'Room to grow', ['gardening', 'garden-space', 'flexible-bonus-room', 'playroom', 'garden-shed']),
  theme('gather', 'Good company', ['time-together-at-home', 'holidays-parties', 'weekend-guests', 'dedicated-dining-room', 'eat-in-kitchen', 'kitchen-island-peninsula', 'open-concept-living', 'countertop-seating', 'guest-bedroom', 'guest-bedroom-private-bathroom', 'butlers-pantry', 'double-ovens']),
  theme('open-air', 'Open-air living', ['outdoor-get-togethers', 'patio-or-deck', 'covered-patio', 'swimming-pool', 'screened-porch', 'covered-front-porch', 'fenced-yard', 'life-with-pets', 'nearby-dog-parks']),
  theme('nature', 'Close to nature', ['wildlife-nature', 'nearby-parks-trails', 'nearby-lakes-or-rivers', 'mature-trees', 'wooded-lot', 'sunroom', 'kitchen-overlooking-backyard']),
  theme('quiet', 'Peace & quiet', ['quiet-secluded', 'low-traffic-street', 'generous-distance-between-homes', 'cul-de-sac', 'privacy-fence']),
  theme('comfort', 'Everyday comfort', ['peaceful-retreat', 'private-primary-bath', 'soaking-tub', 'separate-tub-shower', 'walk-in-shower', 'walk-in-closet', 'fireplace', 'double-vanity']),
  theme('ease', 'Simpler days', ['single-floor-living', 'main-floor-bedroom', 'dedicated-laundry-room', 'mudroom', 'dedicated-storage', 'walk-in-pantry', 'ample-kitchen-cabinetry', 'linen-storage', 'central-air-conditioning', 'energy-efficient-home', 'updated-kitchen', 'abundant-counter-space', 'no-hoa', 'jack-and-jill-bathroom']),
  theme('character', 'Light & character', ['original-architectural-details', 'high-ceilings', 'large-windows', 'natural-light', 'crown-molding-detailed-trim', 'arched-doorways', 'hardwood-floors', 'built-in-shelving', 'formal-entryway-foyer']),
  theme('neighbors', 'Neighborhood ties', ['connected-community', 'sidewalks']),
  theme('out-and-about', 'Out and about', ['active-downtown', 'walking-local-businesses', 'walkable-neighborhood', 'nearby-local-businesses', 'public-transportation', 'bike-paths']),
]);

/* ------------------------------ narrative phrases ----------------------------- */

// Completes "room for …".
const ROOMS = Object.freeze({
  'working-from-home': 'focused work', 'life-with-pets': 'life with your pets', 'time-together-at-home': 'unhurried time together', 'enjoying-time-alone': 'time to yourself',
  'home-improvement': 'projects of your own', 'crafting-making': 'making things', gardening: 'time in the garden', 'wildlife-nature': 'time in nature',
  'outdoor-get-togethers': 'long meals outside', 'weekend-guests': 'weekend guests', 'holidays-parties': 'celebrations', 'peaceful-retreat': 'quiet moments',
  'connected-community': 'getting to know your neighbors', 'quiet-secluded': 'a slower pace', 'active-downtown': 'the energy of downtown', 'walking-local-businesses': 'strolls to local shops',
});
// Begins "… would make everyday life feel more like yours".
const DETAILS = Object.freeze({
  'single-floor-living': 'everything on one level', 'dedicated-home-office': 'a dedicated office', 'flexible-bonus-room': 'a flexible bonus room', 'formal-entryway-foyer': 'a proper entryway', 'dedicated-laundry-room': 'a laundry room of its own',
  'private-primary-bath': 'a private bath off the bedroom', 'walk-in-closet': 'a walk-in closet', 'separate-tub-shower': 'a separate tub and shower', 'guest-bedroom-private-bathroom': 'a guest room with its own bath', 'main-floor-bedroom': 'a bedroom on the main floor', 'jack-and-jill-bathroom': 'a bathroom two bedrooms can share',
  'kitchen-island-peninsula': 'a kitchen island', 'walk-in-pantry': 'a walk-in pantry', 'dedicated-dining-room': 'a real dining room', 'eat-in-kitchen': 'a table in the kitchen', 'kitchen-overlooking-backyard': 'a kitchen that looks out on the yard', 'ample-kitchen-cabinetry': 'plenty of cabinets',
  sunroom: 'a sunroom', 'fenced-yard': 'a fenced yard', 'garden-space': 'space to garden', 'patio-or-deck': 'a patio or deck', 'covered-front-porch': 'a covered front porch', 'swimming-pool': 'a pool',
  fireplace: 'a fireplace', 'high-ceilings': 'high ceilings', 'large-windows': 'large windows', 'central-air-conditioning': 'central air', 'energy-efficient-home': 'an energy-efficient home', 'crown-molding-detailed-trim': 'detailed trim',
  'walkable-neighborhood': 'a walkable neighborhood', 'low-traffic-street': 'a low-traffic street', 'generous-distance-between-homes': 'some distance from the next house', 'no-hoa': 'no HOA', 'cul-de-sac': 'a cul-de-sac', 'nearby-lakes-or-rivers': 'water close by',
  'open-concept-living': 'open living space', 'defined-living-spaces': 'rooms with their own purpose', mudroom: 'a mudroom', library: 'a library', workshop: 'a workshop', playroom: 'a playroom', 'dedicated-storage': 'a place to put things away',
  'guest-bedroom': 'a guest bedroom', 'double-vanity': 'a double vanity', 'soaking-tub': 'a soaking tub', 'walk-in-shower': 'a walk-in shower', 'linen-storage': 'a linen closet',
  'butlers-pantry': 'a butler’s pantry', 'double-ovens': 'double ovens', 'countertop-seating': 'seats at the counter', 'abundant-counter-space': 'plenty of counter space',
  'privacy-fence': 'a privacy fence', 'mature-trees': 'mature trees', 'wooded-lot': 'a wooded lot', 'screened-porch': 'a screened porch', 'covered-patio': 'a covered patio', 'garden-shed': 'a garden shed', outbuilding: 'an outbuilding',
  'original-architectural-details': 'original details', 'hardwood-floors': 'hardwood floors', 'built-in-shelving': 'built-in shelves', 'arched-doorways': 'arched doorways', 'updated-kitchen': 'an updated kitchen', 'natural-light': 'natural light', 'renovation-potential': 'a home with potential',
  'nearby-parks-trails': 'parks and trails nearby', 'nearby-dog-parks': 'a dog park nearby', 'public-transportation': 'transit within reach', sidewalks: 'sidewalks', 'bike-paths': 'bike paths', 'nearby-local-businesses': 'local businesses nearby',
});

/* --------------------------------- calculating ------------------------------- */

const ID_BY_KEY = new Map([...VNEXT_FEATURES, ...VNEXT_MORE_OPTIONS].map((entry) => [entry.key, entry.id]));
const ANSWER_IDS = new Set(VNEXT_LIFESTYLE.map((entry) => entry.id));

// How many archetypes a signal belongs to: one that points to a single archetype
// says more than one that points to three.
const SHARED_BY = new Map();
PERSONALITY_ARCHETYPES.forEach((entry) => [...entry.core, ...entry.support].forEach((id) => SHARED_BY.set(id, (SHARED_BY.get(id) || 0) + 1)));

const total = (list, of) => list.reduce((sum, item) => sum + of(item), 0);

function evidenceFor(entry, strength, order) {
  const signals = [...entry.core.map((id) => ({ id, core: true })), ...entry.support.map((id) => ({ id, core: false }))]
    .filter(({ id }) => strength.has(id))
    .map((signal) => ({ ...signal, strength: strength.get(signal.id), points: strength.get(signal.id) * (signal.core ? CORE : 1) }))
    .sort((a, b) => b.points - a.points || b.strength - a.strength);
  const later = entry.later.some((id) => strength.has(id)) ? ANSWER_STRENGTH : 0;
  return {
    entry, order, signals,
    points: total(signals.slice(0, COUNTED_SIGNALS), (signal) => signal.points) + later,
    core: total(signals.filter((signal) => signal.core), (signal) => signal.strength),
    distinct: total(signals.filter((signal) => SHARED_BY.get(signal.id) === 1), (signal) => signal.points),
    all: total(signals, (signal) => signal.points),
  };
}
const qualifies = ({ signals, points }) => signals.length >= MIN_SIGNALS && signals[0].core && points >= MIN_POINTS;
// Points; then more at the core; then evidence that points nowhere else; then
// everything chosen, beyond the four. The listed order settles only a perfect tie.
const compare = (a, b) => b.points - a.points || b.core - a.core || b.distinct - a.distinct || b.all - a.all || a.order - b.order;

// { key, themes, mentions, ruleVersion }, the shape the database stores.
// `mentions` are what the narrative names: only things this person chose.
export function calculateHomePersonality({ lifestyle = [], confirmed = null } = {}) {
  const strength = new Map((lifestyle || []).filter((id) => ANSWER_IDS.has(id)).map((id) => [id, ANSWER_STRENGTH]));
  priorityLevels(normalizePriorities(confirmed || {})).forEach(({ tier, items }) => items.forEach((item) => {
    const id = ID_BY_KEY.get(item.key);
    if (id && STRENGTH[tier]) strength.set(id, STRENGTH[tier]);
  }));
  const ranked = PERSONALITY_ARCHETYPES.map((entry, order) => evidenceFor(entry, strength, order)).filter(qualifies).sort(compare);
  if (!ranked.length) return { key: NEUTRAL_PERSONALITY.key, themes: [], mentions: [], ruleVersion: PERSONALITY_RULE_VERSION };

  // The result's own signals first, then the next closest archetypes', so a
  // mixed answer hears both sides of itself.
  const heard = [...new Set(ranked.flatMap((row) => row.signals.map((signal) => signal.id)))];
  const mentions = [...heard.filter((id) => ROOMS[id]).slice(0, MAX_ROOMS), ...heard.filter((id) => DETAILS[id]).slice(0, MAX_DETAILS)];

  const own = new Set(ranked[0].signals.map((signal) => signal.id));
  const themes = PERSONALITY_THEMES.map((row, order) => {
    const chosen = row.signals.filter((id) => strength.has(id));
    // What made the result counts double toward its themes.
    return { key: row.key, order, points: total(chosen, (id) => strength.get(id) * (own.has(id) ? 2 : 1)) };
  }).filter((row) => row.points).sort((a, b) => b.points - a.points || a.order - b.order);
  // A theme far behind the strongest one isn't defining.
  const defining = themes.filter((row) => row.points * 3 >= themes[0].points).slice(0, MAX_THEMES).map((row) => row.key);
  return { key: ranked[0].entry.key, themes: defining, mentions, ruleVersion: PERSONALITY_RULE_VERSION };
}

/* ----------------------------------- words ----------------------------------- */

const listOf = (words) => (words.length < 3 ? words.join(' and ') : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`);
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// A saved result as words. null for one this version does not know.
export function homePersonalityView(saved) {
  const calculatedAt = saved?.calculatedAt || null;
  if (saved?.key === NEUTRAL_PERSONALITY.key) return { ...NEUTRAL_PERSONALITY, neutral: true, themes: [], calculatedAt };
  const found = PERSONALITY_ARCHETYPES.find((entry) => entry.key === saved?.key);
  if (!found) return null;
  const mentions = saved.mentions || [];
  const rooms = mentions.map((id) => ROOMS[id]).filter(Boolean);
  // Only this result's own signals take its closing words. What comes from the
  // person's other interests is added in its own sentence.
  const own = new Set([...found.core, ...found.support]);
  const details = (mine) => mentions.filter((id) => DETAILS[id] && own.has(id) === mine).map((id) => DETAILS[id]);
  const says = (list, ending) => (list.length ? [`${sentence(listOf(list))} ${ending}`] : []);
  return {
    key: found.key, title: found.title, neutral: false, calculatedAt,
    themes: (saved.themes || []).map((key) => PERSONALITY_THEMES.find((entry) => entry.key === key)?.label).filter(Boolean),
    narrative: [rooms.length ? found.leadWith.replace('{rooms}', listOf(rooms)) : found.lead, ...says(details(true), found.close), ...says(details(false), 'would round out the picture.')].join(' '),
  };
}
