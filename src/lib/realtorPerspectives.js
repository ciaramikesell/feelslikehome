// What a Realtor sees of each buyer. Nothing is combined: a Match always belongs
// to one buyer, scored from that buyer's own confirmed priorities and their own
// saved answers, exactly as computeMatch scores it on that buyer's My Homes.
// A buyer's private places are never available here, so a drive-time limit that
// counts in their own Match (outside Home Discovery VNext) is left out.
import { normalizePriorities } from './constants.js';
import { essentialText, priorityLabel } from './homeDiscoveryVNextDraft.js';
import { formatHomePrice } from './homeDisplay.js';
import { computeMatch, garageCriterionSubsumed, parseNum } from './matching.js';
import { PRIORITY_LEVELS, homeTypeLabel, priorityLevels, searchExperienceKey } from './searchProfile.js';
import { groupValueLabel } from './whatMattersGroups.js';

const priorityRow = (context, person) => context.priorities.find((row) => row.user_id === person?.user_id);
const stateRow = (context, home, person) => context.states.find((row) => row.home_id === home.id && row.user_id === person?.user_id) || null;

// Organizer first, then the co-buyer.
export const buyersOf = (context) => [...context.people].sort((a, b) => Number(b.relationship === 'Owner') - Number(a.relationship === 'Owner'));
export const buyerPriorities = (context, person) => normalizePriorities(priorityRow(context, person)?.priorities);

// The shared home with this buyer's own personal state, and no one else's.
export function homeForBuyer(context, home, person) {
  const state = stateRow(context, home, person);
  return {
    ...home, status: state?.status || 'Saved', touredAt: state?.toured_at || null, isFavorite: Boolean(state?.is_favorite), reaction: state?.reaction || null,
    rejectionReason: state?.rejection_reason || '', ratings: state?.ratings || {}, checks: state?.checks || {},
  };
}

// { match, status }: 'scored', 'no_preferences' (nothing confirmed yet) or
// 'not_enough' (priorities, but no known fact to score them with).
export function buyerMatch(context, home, person) {
  const row = priorityRow(context, person);
  const match = row ? computeMatch(homeForBuyer(context, home, person), buyerPriorities(context, person)) : null;
  return { match, status: !match ? 'no_preferences' : match.pct == null ? 'not_enough' : 'scored' };
}
export const MATCH_STATUS_TEXT = Object.freeze({ no_preferences: 'No Match yet', not_enough: 'Not enough known yet' });

/* ------------------------------ priority summary ----------------------------- */

const GROUPS = ['preferredPropertyTypes', 'homeLayout', 'homeCondition'];
const ESSENTIALS = ['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget', 'garageSpacesMin'];
const isLevel = (tier) => PRIORITY_LEVELS.includes(tier);

// This buyer's confirmed priorities in their three levels, worded with units.
// Only what is both set and counted: a level with no value is left out, and a
// plain Garage already covered by a minimum number of spaces is said once, as
// Match counts it.
export function prioritySummary(raw) {
  const priorities = normalizePriorities(raw);
  const experience = searchExperienceKey(priorities);
  const items = [];
  ESSENTIALS.forEach((field) => {
    const { value, tier } = priorities[field] || {};
    const number = parseNum(value);
    if (!isLevel(tier) || !number) return;
    items.push({ key: field, tier, label: field === 'budget' ? `Up to ${formatHomePrice(String(number), priorities.searchType)}` : essentialText(field, number) });
  });
  GROUPS.forEach((field) => {
    const { values = [], tier } = priorities[field] || {};
    const chosen = values.filter((value) => value && value !== 'No Preference');
    if (!isLevel(tier) || !chosen.length) return;
    items.push({ key: field, tier, label: chosen.map((value) => (field === 'preferredPropertyTypes' ? homeTypeLabel(value, experience) : groupValueLabel(field, value, experience))).join(' or ') });
  });
  [['primaryBedroomLocation', 'Primary bedroom'], ['secondaryBedroomLocation', 'Other bedrooms']].forEach(([field, label]) => {
    const { value, tier } = priorities[field] || {};
    if (isLevel(tier) && value && value !== 'No Preference') items.push({ key: field, tier, label: `${label}: ${value}` });
  });
  priorityLevels(priorities).forEach(({ tier, items: chosen }) => {
    chosen.forEach((item) => {
      if (item.legacy) return;
      if (item.key === 'exterior:Garage' && garageCriterionSubsumed(priorities, tier)) return;
      items.push({ key: item.key, tier, label: experience === 'home_buy' ? priorityLabel(item.key, priorities.exterior?.garagePreference) : item.displayLabel });
    });
  });
  return PRIORITY_LEVELS.map((tier) => ({ tier, items: items.filter((item) => item.tier === tier).map(({ key, label }) => ({ key, label })) }));
}
