// Which Match Criteria a buyer answers on the home workspace, and their current
// answer. Pure: shared by the MatchCriteria component and tests.
import { foldLegacyCheckAliases, getItemlistCategories, isExperientialCriterion, isYesNoCriterion, TOUR_RESPONSE } from './constants.js';
import { SHARED_BOOLEAN_FACT_FIELDS, sharedFactAnswer, sharedFactValue, visibleOrderedItems } from './matching.js';
import { HOME_FACT_LINKS, homeFactConcept, resolveCriterionAnswer } from './homeFactCriteria.js';

// The criteria a buyer can answer here: Yes / No priorities (isYesNoCriterion:
// check-kind, or the buyer's own typed priority) whose Match state comes from
// an answer. Garage is answered too: Home Facts' garage spaces
// answers it unless the buyer overrides it (homeFactCriteria.js). Commute comes
// from saved places, so it stays read-only here.
export function answerableCriteriaKeys(priorities) {
  const keys = new Set();
  getItemlistCategories(priorities.searchType).forEach((category) => {
    visibleOrderedItems(category, priorities).forEach((item) => {
      if (!isYesNoCriterion(category.key, item)) return;
      const key = `${category.key}:${item.label}`;
      if (key === 'location:Commute') return;
      keys.add(key);
    });
  });
  return keys;
}

// true (Yes), 'no' (No) or undefined (Unknown). A historical boolean `false`
// is Unknown, exactly as computeMatch scores it.
export function criterionAnswer(home, key, searchType) {
  if (SHARED_BOOLEAN_FACT_FIELDS[key]) return sharedFactAnswer(home, key);
  const value = foldLegacyCheckAliases(home.checks, searchType)[key];
  return value === true || value === 'no' ? value : undefined;
}

// The answer Match uses and where it came from: the buyer's own answer, an
// exact Home Fact, or nothing (Unknown). `link` is the Home Facts field behind
// a criterion a fact can answer, as [field id, short label]. `context` is
// homeFactContext(priorities) for the buyer whose answer this is (their Garage
// qualifier); without it Garage reads as Any.
export function criterionResolution(home, key, searchType, context = {}) {
  if (SHARED_BOOLEAN_FACT_FIELDS[key]) {
    const value = sharedFactAnswer(home, key);
    return { value, source: value === undefined ? null : 'answer', fact: undefined, link: null };
  }
  const resolved = resolveCriterionAnswer(home, key, foldLegacyCheckAliases(home?.checks, searchType), context);
  const concept = homeFactConcept(key, context);
  return { ...resolved, link: concept ? HOME_FACT_LINKS[concept] : null };
}

// What an answer writes, and through which path:
//  - { shared: { field } }    the shared Pets / Utilities / In-Unit Laundry field
//  - { personal: { checks } } only this buyer's own checks
// Choosing Unknown removes the answer. If an older alias of the same priority
// (e.g. 'features:Home Office' for 'features:Home office') still holds a
// value, the canonical key is set to `false`, which Match reads as Unknown, so
// the old answer can't resurface through alias folding. Nothing is deleted.
export function criterionAnswerPatch(home, key, value, searchType) {
  const sharedField = SHARED_BOOLEAN_FACT_FIELDS[key];
  if (sharedField) return { shared: { [sharedField]: sharedFactValue(value) } };
  const checks = { ...(home.checks || {}) };
  if (value === undefined) {
    delete checks[key];
    if (foldLegacyCheckAliases(checks, searchType)[key] !== undefined) checks[key] = false;
  } else checks[key] = value;
  // A Yes or No replaces a 1–5 rating stored under the same key from before the
  // priority could be answered Yes / No (both scorers read that rating first).
  // Only that one key; Unknown keeps it.
  if (value !== undefined && typeof home.ratings?.[key] === 'number') {
    const ratings = { ...home.ratings };
    delete ratings[key];
    return { personal: { checks, ratings } };
  }
  return { personal: { checks } };
}

// The 1–5 rating behind a Match row computeMatch scored from a rating the
// buyer gave before the priority could be answered Yes / No (source
// 'earlier_rating'), or null. It counts until the buyer answers Yes or No.
export function legacyCriterionRating(home, key) {
  const value = home?.ratings?.[key];
  return typeof value === 'number' && value > 0 ? value : null;
}

// In-person Match criteria ("Things to check in person" in Tour Feedback): the
// selected priorities that can only be judged by being there (Natural Light,
// Layout / Flow, Noise Level …). They are rows of the same computeMatch result
// and their answer is this buyer's own existing tour response in
// home_member_state.ratings[key], which both scorers already read: 'positive'
// scores 1, 'negative' 0, 'neutral' is answered but unscored, absent is Unknown.
// Nothing here scores, and answering never marks a home toured.
const IN_PERSON_ANSWERS = new Set([TOUR_RESPONSE.POSITIVE, TOUR_RESPONSE.NEUTRAL, TOUR_RESPONSE.NEGATIVE]);

export function inPersonCriteria(match) {
  return (match?.allSelected || []).filter((item) => {
    const separator = item.key.indexOf(':');
    return separator > 0 && isExperientialCriterion(item.key.slice(0, separator), item.label);
  });
}

// 'positive' / 'neutral' / 'negative', or undefined (Unknown). An older 1–5
// rating is not one of these; it still counts in Match until it is replaced.
export function inPersonAnswer(home, key) {
  const value = home?.ratings?.[key];
  return IN_PERSON_ANSWERS.has(value) ? value : undefined;
}

// Only this one key of this buyer's ratings changes; the post-tour survey
// (tour-v2:*), overall feeling and every other answer are carried as they are.
export function inPersonAnswerPatch(home, key, value) {
  const ratings = { ...(home?.ratings || {}) };
  if (value === undefined) delete ratings[key];
  else ratings[key] = value;
  return { ratings };
}
