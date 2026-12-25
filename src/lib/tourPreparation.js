// The Touring Experience — Before Your Visit (D1)
// (docs/touring-experience/technical-spec-d0.md §7.1).
//
// Pure and deterministic. It reads the caller's own confirmed priorities and
// the shared home, runs the existing computeMatch, and lists what Match still
// does not know (its Unknown set) that a person can reasonably notice on a
// visit. Nothing here changes a score, writes anything, infers a property
// fact, or treats Unknown as a mismatch. It is a reading list: no checkboxes,
// counts, percentages or required answers.
import { computeMatch, criterionLabel, SHARED_BOOLEAN_FACT_FIELDS } from './matching.js';
import {
  CONDITION_DISPLAY_LABELS, getItemlistCategories, isExperientialCriterion, LAYOUT_DISPLAY_LABELS,
} from './constants.js';
import { homeFactConcept } from './homeFactCriteria.js';
import { normalizeSearchIntent } from './searchIntent.js';

export const IMPORTANT_LIMIT = 5;

// Listing or place facts, not visit observations (§7.1 step 3).
const EXCLUDED_KEYS = new Set(['budget', 'sqft', 'lotSize', 'preferredPropertyTypes', 'location:Commute', 'location:No HOA', 'garageSpacesMin']);
// Countable or categorical things a visit shows.
const STRUCTURED_KEYS = new Set(['beds', 'baths', 'homeLayout', 'homeCondition', 'primaryBedroomLocation', 'secondaryBedroomLocation']);
const LISTING_FACT_LABELS = Object.freeze({
  budget: 'price', sqft: 'square footage', lotSize: 'lot size', preferredPropertyTypes: 'property type', garageSpacesMin: 'garage spaces',
});

export const CUSTOM_HINT = 'You added this yourself. See how it looks in person.';
export const GENERIC_HINT = 'See how it looks in person.';

// Static, per canonical key. A hint suggests where to look; it never states or
// implies what this particular home has.
export const VISIT_HINTS = Object.freeze({
  'features:First-Floor Bedroom': 'Check whether there’s a room that could comfortably accommodate overnight guests.',
  'exterior:Fenced yard': 'Look for a fully enclosed yard, including the gates.',
  'exterior:Workshop Space': 'See whether there’s enough usable space for your projects.',
  'exterior:Garage': 'Look at the garage and how you would use it day to day.',
  'exterior:No Garage': 'Look around the property for a garage, attached or detached.',
  'features:No Basement': 'Look for stairs or a door to a lower level.',
  'features:Finished basement': 'Head downstairs and see how finished the lower level feels.',
  'features:Walkout basement': 'See whether the lower level opens directly outside.',
  'features:First-floor laundry': 'Look for the laundry on the main floor.',
  'features:Second-Floor Laundry': 'Look for the laundry upstairs, near the bedrooms.',
  'features:First-Floor Primary': 'See which floor the primary bedroom is on.',
  'features:Central air': 'Look for vents and an outdoor condenser.',
  'features:Kitchen Island': 'Notice how the kitchen works for prep and gathering.',
  'features:Stainless Steel Appliances': 'Take a look at the kitchen appliances.',
  'features:Fireplace': 'Look for a fireplace in the main living spaces.',
  'features:Walk-in Pantry': 'Look around the kitchen for dedicated pantry storage.',
  'features:High Ceilings': 'Notice how open the main rooms feel overhead.',
  'features:Double Vanity': 'Look at the primary bathroom sinks.',
  'features:Soaking Tub': 'Look at the bathtubs.',
  'features:Home office': 'Find a room you could close the door on for work.',
  'features:Formal Dining Room': 'See whether there’s a separate room for dining.',
  'features:Eat-in Kitchen': 'Notice whether the kitchen has room for a table.',
  'features:Primary ensuite': 'See whether the primary bedroom has its own bathroom.',
  'features:Basement Storage': 'Notice how much usable storage the lower level has.',
  'exterior:Patio / deck': 'Step outside and see the outdoor living space.',
  'exterior:Front porch': 'Notice the entry and whether there’s room to sit out front.',
  'exterior:Pool': 'Step into the backyard.',
  'exterior:Room for Entertaining': 'Picture a gathering in the main rooms and outside.',
  'exterior:Fire Pit': 'Look around the yard for a spot to gather outside.',
  'exterior:Garden Space': 'Notice the sun and open ground in the yard.',
  'exterior:Screened-in Porch': 'Look for a covered, screened outdoor room.',
  'exterior:Privacy Fencing': 'Walk the yard and notice what neighbors can see.',
  'exterior:Unfenced Yard': 'Walk the yard and notice its edges.',
  beds: 'See which rooms would work as bedrooms for you.',
  baths: 'Count the full and half bathrooms as you go.',
  homeLayout: 'Notice how the floors and rooms connect.',
  homeCondition: 'Notice what would need work before you moved in.',
  primaryBedroomLocation: 'See which floor the primary bedroom is on.',
  secondaryBedroomLocation: 'Notice where the other bedrooms are.',
});

function catalogKeys(searchType) {
  const keys = new Set();
  for (const def of getItemlistCategories(searchType)) {
    for (const item of [...(def.coreItems || []), ...(def.suggestedItems || []), ...(def.specificItems || [])]) keys.add(`${def.key}:${item.label}`);
  }
  return keys;
}

function categoryOf(key) {
  const i = key.indexOf(':');
  return i > 0 ? key.slice(0, i) : null;
}

// Whether a criterion can reasonably be investigated in person (§7.1 step 3).
export function isVisitObservable(criterion, searchType) {
  const key = criterion?.key;
  if (!key || EXCLUDED_KEYS.has(key) || key.startsWith('destination:')) return false;
  if (STRUCTURED_KEYS.has(key)) return true;
  const category = categoryOf(key);
  if (!category || SHARED_BOOLEAN_FACT_FIELDS[key]) return false;
  const label = key.slice(category.length + 1);
  if (isExperientialCriterion(category, label)) return normalizeSearchIntent(searchType) === 'rental';
  // Yes / No criteria are the ones computeMatch marks objective (checks,
  // Home Fact concepts, the buyer's own typed priorities); catalog ratings are not.
  if (!criterion.objective) return false;
  return ['features', 'exterior', 'location'].includes(category) || Boolean(homeFactConcept(key));
}

const joinValues = (values, labels = {}) => (values || []).filter((v) => v && v !== 'No Preference').map((v) => labels[v] || v).join(' or ');

function visitLabel(criterion, priorities) {
  switch (criterion.key) {
    case 'beds': return `At least ${priorities.bedsMin?.value} bedrooms`;
    case 'baths': return `At least ${priorities.bathsMin?.value} bathrooms`;
    case 'homeLayout': { const v = joinValues(priorities.homeLayout?.values, LAYOUT_DISPLAY_LABELS); return v ? `Layout: ${v}` : 'Home layout'; }
    case 'homeCondition': { const v = joinValues(priorities.homeCondition?.values, CONDITION_DISPLAY_LABELS); return v ? `Condition: ${v}` : 'Home condition'; }
    case 'primaryBedroomLocation': return priorities.primaryBedroomLocation?.value ? `Primary bedroom: ${priorities.primaryBedroomLocation.value}` : 'Primary bedroom location';
    case 'secondaryBedroomLocation': return priorities.secondaryBedroomLocation?.value ? `Secondary bedrooms: ${priorities.secondaryBedroomLocation.value}` : 'Secondary bedroom location';
    default: return criterionLabel(criterion);
  }
}

function visitHint(criterion, catalog) {
  const concept = homeFactConcept(criterion.key);
  if (VISIT_HINTS[criterion.key]) return VISIT_HINTS[criterion.key];
  if (concept) {
    const canonical = Object.keys(VISIT_HINTS).find((key) => homeFactConcept(key) === concept);
    if (canonical) return VISIT_HINTS[canonical];
  }
  if (categoryOf(criterion.key) && !catalog.has(criterion.key)) return CUSTOM_HINT;
  return GENERIC_HINT;
}

// status (the four cases are told apart from Match's own output, never by
// inventing or defaulting preferences):
//   'no_priorities'  nothing selected that Match evaluates: no confirmed
//                    document (the page's defaults) or an empty one.
//                    computeMatch returns null for both.
//   'ready'          unknown Must Have / Important items a visit can show
//   'complete'       every Must Have and Important item is already answered
//                    (unknown nice-to-haves are not listed by design)
//   'listing_only'   Must Have / Important items are still unknown, but none
//                    can be seen on a visit (price, square footage, commute…)
// listingGaps: listing facts that are unknown (price, square footage…); they
// are not visit prompts, only a quiet pointer to Home Facts.
export function buildTourPreparation(home, priorities, commuteEvaluation = null) {
  const match = home && priorities ? computeMatch(home, priorities, commuteEvaluation) : null;
  if (!match) return { status: 'no_priorities', must: [], important: [], moreImportant: 0, listingGaps: [], match: null };
  const catalog = catalogKeys(priorities.searchType);
  const unknown = match.allSelected.filter((criterion) => !criterion.evaluated);
  const observable = unknown.filter((criterion) => isVisitObservable(criterion, priorities.searchType));
  const toItem = (criterion) => ({ key: criterion.key, label: visitLabel(criterion, priorities), hint: visitHint(criterion, catalog) });
  const must = observable.filter((c) => c.tier === 'must').map(toItem);
  const importantAll = observable.filter((c) => c.tier === 'important').map(toItem);
  const listingGaps = unknown.filter((c) => LISTING_FACT_LABELS[c.key] && (c.tier === 'must' || c.tier === 'important')).map((c) => LISTING_FACT_LABELS[c.key]);
  const relevantUnknown = unknown.some((c) => c.tier === 'must' || c.tier === 'important');
  let status = 'complete';
  if (must.length || importantAll.length) status = 'ready';
  else if (relevantUnknown) status = 'listing_only';
  return {
    status,
    must,
    important: importantAll.slice(0, IMPORTANT_LIMIT),
    moreImportant: Math.max(0, importantAll.length - IMPORTANT_LIMIT),
    listingGaps,
    match,
  };
}

// The short "worth a closer look" line on the tour-started screen and the
// Home Profile entry: Must Haves first, then Important, at most `limit` labels.
export function preparationHeadline(preparation, limit = 3) {
  return [...(preparation?.must || []), ...(preparation?.important || [])].slice(0, limit).map((item) => item.label);
}

// No counts or progress (§7.1): a quiet description only.
export function preparationSummary(preparation) {
  if (preparation?.status === 'no_priorities') return 'Tell us what matters to you first';
  if (preparation?.status === 'complete') return 'You already know a lot about this home';
  if (preparation?.status === 'listing_only') return 'Nothing here needs checking in person';
  return 'Worth a closer look before your visit';
}
