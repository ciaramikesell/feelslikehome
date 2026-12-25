// Home Discovery VNext: the Home Personality rules.
//
// PROVISIONAL: the twelve archetypes and their wording come from specification
// section 9.1, which the founder has not approved yet. VNext stays off until
// they are; an approved change raises PERSONALITY_RULE_VERSION, and a result
// already saved never changes by itself (decision 18).
//
// Deterministic and explainable: the same answers always give the same result.
//   • A signal is something the person chose: a Your Life answer (3 points) or a
//     ranked feature (2 as a Must Have, otherwise 1).
//   • An archetype needs two signals. Family & Future answers never count toward
//     those two, and are never mentioned: no one is described by a life stage.
//     Accessibility Features is not a signal at all.
//   • Most points wins; then most signals; then the order below.
//   • Too little to go on gives a neutral result, never a guess.
// It never affects Match, choices or levels. Private: never log or share it.

import { VNEXT_FEATURES, vnextFeature, vnextLifestyle } from './homeDiscoveryVNextCatalog.js';
import { normalizePriorities } from './constants.js';
import { priorityLevels } from './searchProfile.js';

export const PERSONALITY_RULE_VERSION = 1;
const MIN_SIGNALS = 2;
const MAX_THEMES = 4;
const MAX_MENTIONS = 6;

export const PERSONALITY_THEMES = Object.freeze({
  create: 'Making and creating', gather: 'Bringing people together', outdoors: 'Time outdoors', quiet: 'Peace and quiet',
  ease: 'Everyday ease', neighborhood: 'Neighborhood life', character: 'Light and character', adapt: 'Room to adapt',
});

const THEME_SIGNALS = Object.freeze({
  create: ['working-from-home', 'crafting-making', 'home-improvement', 'dedicated-home-office'],
  gather: ['time-together-at-home', 'holidays-parties', 'weekend-guests', 'outdoor-get-togethers', 'kitchen-island-peninsula', 'dedicated-dining-room', 'eat-in-kitchen', 'guest-bedroom-private-bathroom'],
  outdoors: ['life-with-pets', 'gardening', 'wildlife-nature', 'garden-space', 'patio-or-deck', 'fenced-yard', 'swimming-pool', 'covered-front-porch', 'nearby-lakes-or-rivers', 'kitchen-overlooking-backyard'],
  quiet: ['enjoying-time-alone', 'peaceful-retreat', 'quiet-secluded', 'low-traffic-street', 'generous-distance-between-homes', 'cul-de-sac', 'private-primary-bath', 'separate-tub-shower'],
  ease: ['single-floor-living', 'main-floor-bedroom', 'dedicated-laundry-room', 'walk-in-pantry', 'walk-in-closet', 'ample-kitchen-cabinetry', 'central-air-conditioning', 'energy-efficient-home', 'no-hoa'],
  neighborhood: ['connected-community', 'active-downtown', 'walking-local-businesses', 'walkable-neighborhood'],
  character: ['fireplace', 'high-ceilings', 'large-windows', 'crown-molding-detailed-trim', 'formal-entryway-foyer', 'sunroom'],
  adapt: ['flexible-bonus-room', 'jack-and-jill-bathroom'],
});

// `later`: Family & Future answers that add points once the two signals are there.
const archetype = (key, title, intro, signals, later = [], needsLater = false) => Object.freeze({ key, title, intro, signals: Object.freeze(signals), later: Object.freeze(later), needsLater });
export const PERSONALITY_ARCHETYPES = Object.freeze([
  archetype('rooted-homemaker', 'Rooted Homemaker', 'Home is where you settle in and make everyone feel welcome.', ['time-together-at-home', 'connected-community', 'dedicated-dining-room', 'eat-in-kitchen', 'fireplace', 'formal-entryway-foyer'], ['raising-a-family']),
  archetype('creative-nest', 'Creative Nest', 'Home is a place to make things, think and get good work done.', ['crafting-making', 'working-from-home', 'home-improvement', 'dedicated-home-office', 'flexible-bonus-room']),
  archetype('gathering-place', 'Gathering Place', 'Home is where people come together.', ['holidays-parties', 'weekend-guests', 'time-together-at-home', 'dedicated-dining-room', 'kitchen-island-peninsula', 'guest-bedroom-private-bathroom'], ['multigenerational-living']),
  archetype('nature-seeker', 'Nature Seeker', 'Home feels right when the outdoors is close by.', ['gardening', 'wildlife-nature', 'garden-space', 'nearby-lakes-or-rivers', 'kitchen-overlooking-backyard', 'sunroom']),
  archetype('quiet-retreat', 'Quiet Retreat', 'Home is where the noise stops.', ['enjoying-time-alone', 'quiet-secluded', 'peaceful-retreat', 'low-traffic-street', 'generous-distance-between-homes', 'cul-de-sac']),
  archetype('urban-explorer', 'Urban Explorer', 'Home is a starting point, with plenty just outside the door.', ['active-downtown', 'walking-local-businesses', 'walkable-neighborhood']),
  archetype('visionary', 'Visionary', 'You see what a home could become.', ['home-improvement', 'high-ceilings', 'crown-molding-detailed-trim', 'large-windows', 'formal-entryway-foyer']),
  archetype('simple-living-seeker', 'Simple Living Seeker', 'Home should make everyday life easier.', ['single-floor-living', 'main-floor-bedroom', 'dedicated-laundry-room', 'walk-in-pantry', 'central-air-conditioning', 'energy-efficient-home', 'no-hoa'], ['aging-in-place']),
  archetype('community-connector', 'Community Connector', 'Home is part of a neighborhood, not apart from it.', ['connected-community', 'walking-local-businesses', 'walkable-neighborhood', 'covered-front-porch']),
  archetype('open-air-host', 'Open-Air Host', 'Your best gatherings happen outside.', ['outdoor-get-togethers', 'patio-or-deck', 'swimming-pool', 'covered-front-porch', 'fenced-yard']),
  archetype('everyday-sanctuary', 'Everyday Sanctuary', 'Home is where you recharge.', ['peaceful-retreat', 'enjoying-time-alone', 'private-primary-bath', 'separate-tub-shower', 'walk-in-closet', 'fireplace']),
  archetype('next-chapter', 'Next Chapter', 'Home should be ready for whatever comes next.', ['flexible-bonus-room', 'main-floor-bedroom', 'single-floor-living', 'guest-bedroom-private-bathroom'], ['preparing-for-empty-nest', 'raising-a-family', 'aging-in-place', 'multigenerational-living'], true),
]);
export const NEUTRAL_PERSONALITY = Object.freeze({ key: 'taking-shape', title: 'Your home is taking shape', intro: 'You’re keeping your options open, and that’s a fine place to start.' });

const FEATURE_ID = new Map(VNEXT_FEATURES.map((entry) => [entry.key, entry.id]));

// { key, themes, mentions, ruleVersion }, the shape the database stores.
// `mentions` are only things this person chose.
export function calculateHomePersonality({ lifestyle = [], confirmed = null } = {}) {
  const points = new Map((lifestyle || []).filter((id) => vnextLifestyle(id)).map((id) => [id, 3]));
  priorityLevels(normalizePriorities(confirmed || {})).forEach(({ tier, items }) => items.forEach((item) => {
    const id = FEATURE_ID.get(item.key);
    if (id) points.set(id, tier === 'must' ? 2 : 1);
  }));
  const sum = (ids) => ids.reduce((total, id) => total + (points.get(id) || 0), 0);
  const chosen = (ids) => ids.filter((id) => points.has(id));
  const ranked = PERSONALITY_ARCHETYPES.map((entry, order) => ({ entry, order, signals: chosen(entry.signals), later: chosen(entry.later) }))
    .filter(({ entry, signals, later }) => signals.length >= MIN_SIGNALS && (!entry.needsLater || later.length))
    .map((row) => ({ ...row, points: sum(row.signals) + sum(row.later) }))
    .sort((a, b) => b.points - a.points || b.signals.length - a.signals.length || a.order - b.order);
  const themes = Object.keys(THEME_SIGNALS).map((key, order) => ({ key, order, points: sum(THEME_SIGNALS[key]) })).filter((row) => row.points)
    .sort((a, b) => b.points - a.points || a.order - b.order).slice(0, MAX_THEMES).map((row) => row.key);
  const best = ranked[0];
  const strongest = (ids) => [...ids].sort((a, b) => points.get(b) - points.get(a));
  const mentions = best ? strongest(best.signals) : strongest(chosen(Object.values(THEME_SIGNALS).flat()));
  return { key: best?.entry.key || NEUTRAL_PERSONALITY.key, themes, mentions: mentions.slice(0, MAX_MENTIONS), ruleVersion: PERSONALITY_RULE_VERSION };
}

const listOf = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

// A saved result as words. null for one this version does not know.
export function homePersonalityView(saved) {
  const found = [...PERSONALITY_ARCHETYPES, NEUTRAL_PERSONALITY].find((entry) => entry.key === saved?.key);
  if (!found) return null;
  const mentions = (saved.mentions || []).map((id) => (vnextLifestyle(id) || vnextFeature(id))?.label).filter(Boolean);
  return {
    key: found.key, title: found.title, themes: (saved.themes || []).map((key) => PERSONALITY_THEMES[key]).filter(Boolean),
    narrative: mentions.length ? `${found.intro} You chose ${listOf(mentions)}.` : found.intro,
    calculatedAt: saved.calculatedAt || null,
  };
}
