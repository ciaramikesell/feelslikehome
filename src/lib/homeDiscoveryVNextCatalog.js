// Home Discovery VNext: the founder-approved catalog (Home to Buy).
//
// Pure data. NO screen imports this file yet, and nothing here writes a
// priority, changes Match or changes the live Discovery (V9). The screens come
// in later packages, behind FLH_HOME_DISCOVERY_VNEXT
// (docs/home-discovery-vnext/foundations.md).
//
//   VNEXT_FEATURES    exactly 36 featured property criteria, six per category.
//   VNEXT_MORE_OPTIONS  the approved text-only extras under each category's
//                     "More options". Audit: docs/home-discovery-vnext/more-options.md.
//   VNEXT_LIFESTYLE   exactly 20 Your Life options, four per group. Private
//                     answers: they may suggest a feature, and never select,
//                     rank or score one.
//   VNEXT_ABSENCES    "None" for garage and basement, and what each rules out.
//   VNEXT_PATHS       the stages of Quick, Full and Explore First.
//
// `key` is the stored criterion identity (`category:label`). An existing one is
// reused exactly as stored and never renamed; `label` is VNext's own wording,
// so the live app, My Search and rental wording do not change. A `new` identity
// is a Yes / No the buyer answers per home, like any other priority they add.
//
// Evidence: every feature is Yes / No / Unknown, answered by the buyer, and
// Unknown is never No. `homeFact` and `listingText` name what else reads it
// today (homeFactCriteria.js answers; listingTextAnswers.js only suggests, and
// the buyer confirms). Absent means the buyer alone.
//
// `visitHint` is the tour prompt for a criterion tourPreparation.js has none
// for; `theme` is its theme in today's Home Profile, or null where a feature
// says nothing about the home itself. Home Personality has its own themes.

const NEW = 'new';

export const VNEXT_FEATURE_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'functionality', title: 'Functionality & Floor Plan' }),
  Object.freeze({ id: 'bedrooms-bathrooms', title: 'Bedrooms & Bathrooms' }),
  Object.freeze({ id: 'kitchen-dining', title: 'Kitchen & Dining' }),
  Object.freeze({ id: 'indoor-outdoor', title: 'Indoor-Outdoor Living' }),
  Object.freeze({ id: 'comfort-character', title: 'Comfort & Character' }),
  Object.freeze({ id: 'neighborhood', title: 'Neighborhood & Community' }),
]);

const feature = (category, id, label, key, description, theme, extra = {}) => Object.freeze({
  id, category, label, key, description, theme, identity: extra.identity || 'existing',
  homeFact: extra.homeFact || null, listingText: extra.listingText || null, visitHint: extra.visitHint || null,
});

export const VNEXT_FEATURES = Object.freeze([
  feature('functionality', 'single-floor-living', 'Single-Floor Living', 'features:Single-Floor Living', 'Everything you use every day on one level.', 'ease',
    { visitHint: 'See whether you could live day to day without using stairs.' }),
  feature('functionality', 'accessibility-features', 'Accessibility Features', 'features:ADA Accessibility', 'Features that make a home easier to move through, such as step-free entry or wider doorways.', 'ease',
    { visitHint: 'Look for step-free entries, wider doorways and grab bars.' }),
  feature('functionality', 'dedicated-home-office', 'Dedicated Home Office', 'features:Home office', 'A separate room you can close the door on for work.', 'work', { listingText: 'homeOffice' }),
  feature('functionality', 'flexible-bonus-room', 'Flexible Bonus Room', 'features:Flexible Bonus Room', 'An extra room you can use your own way.', 'space',
    { identity: NEW, visitHint: 'Look for a room beyond the bedrooms and main living spaces.' }),
  feature('functionality', 'formal-entryway-foyer', 'Formal Entryway or Foyer', 'features:Formal Entryway or Foyer', 'A defined space to come in, before the main rooms.', 'character',
    { identity: NEW, visitHint: 'Notice whether the front door opens into its own space.' }),
  // Its own identity since the VNext audit; nothing on main stored it before.
  // Never features:First-floor laundry, which says where the laundry is.
  feature('functionality', 'dedicated-laundry-room', 'Dedicated Laundry Room', 'features:Laundry Room', 'A separate room for laundry, on any floor.', 'ease',
    { identity: NEW, visitHint: 'See whether the laundry has a room of its own.' }),

  feature('bedrooms-bathrooms', 'private-primary-bath', 'Private Primary Bath', 'features:Primary ensuite', 'A primary bedroom with its own attached bathroom.', 'retreat', { listingText: 'primaryEnsuite' }),
  feature('bedrooms-bathrooms', 'walk-in-closet', 'Walk-in Closet', 'features:Walk-in Closets', 'A closet you can step into.', 'retreat', { visitHint: 'Open the bedroom closets and see whether you can step inside.' }),
  feature('bedrooms-bathrooms', 'separate-tub-shower', 'Separate Tub & Shower', 'features:Separate Shower / Tub', 'A shower and a bathtub, each on its own.', 'retreat', { visitHint: 'See whether the shower and the tub are separate.' }),
  feature('bedrooms-bathrooms', 'guest-bedroom-private-bathroom', 'Guest Bedroom with Private Bathroom', 'features:Guest Bedroom with Private Bathroom', 'A guest bedroom with a bathroom of its own.', 'gather',
    { identity: NEW, visitHint: 'Look for a second bedroom with its own bathroom.' }),
  feature('bedrooms-bathrooms', 'main-floor-bedroom', 'Main-floor Bedroom', 'features:First-Floor Bedroom', 'A bedroom on the main level, so stairs are optional.', 'ease', { listingText: 'firstFloorBedroom' }),
  feature('bedrooms-bathrooms', 'jack-and-jill-bathroom', 'Jack-and-Jill Bathroom', 'features:Jack-and-Jill Bathroom', 'One bathroom that opens to two bedrooms.', 'ease',
    { identity: NEW, visitHint: 'Look for a bathroom with a door to each of two bedrooms.' }),

  feature('kitchen-dining', 'kitchen-island-peninsula', 'Kitchen Island or Peninsula', 'features:Kitchen Island', 'An extra counter for prep, storage and gathering.', 'gather'),
  feature('kitchen-dining', 'walk-in-pantry', 'Walk-in Pantry', 'features:Walk-in Pantry', 'A pantry you can step into, with room for bulk and small appliances.', 'ease', { listingText: 'walkInPantry' }),
  feature('kitchen-dining', 'dedicated-dining-room', 'Dedicated Dining Room', 'features:Formal Dining Room', 'A separate room set aside for sit-down meals.', 'gather'),
  feature('kitchen-dining', 'eat-in-kitchen', 'Eat-in Kitchen', 'features:Eat-in Kitchen', 'Space for a table right in the kitchen.', 'gather'),
  feature('kitchen-dining', 'kitchen-overlooking-backyard', 'Kitchen Overlooking the Backyard', 'features:Kitchen Overlooking the Backyard', 'A kitchen window or door that looks onto the backyard.', 'outdoors',
    { identity: NEW, visitHint: 'Stand in the kitchen and see whether you can see the backyard.' }),
  feature('kitchen-dining', 'ample-kitchen-cabinetry', 'Ample Kitchen Cabinetry', 'features:Ample Kitchen Cabinetry', 'Enough cabinets for the way you cook and store.', 'ease',
    { identity: NEW, visitHint: 'Open the kitchen cabinets and picture your own things in them.' }),

  feature('indoor-outdoor', 'sunroom', 'Sunroom', 'features:Sunroom', 'A bright room with windows on most sides.', 'outdoors',
    { identity: NEW, visitHint: 'Look for a room that is mostly windows.' }),
  feature('indoor-outdoor', 'fenced-yard', 'Fenced Yard', 'exterior:Fenced yard', 'A yard enclosed by a fence of any kind.', 'outdoors', { listingText: 'fencedYard' }),
  feature('indoor-outdoor', 'garden-space', 'Garden Space', 'exterior:Garden Space', 'A sunny patch of ground ready for planting.', 'outdoors'),
  feature('indoor-outdoor', 'patio-or-deck', 'Patio or Deck', 'exterior:Patio / deck', 'An outdoor patio or deck for meals and lounging.', 'outdoors', { listingText: 'patioDeck' }),
  // Not exterior:Front porch, whose earlier answers may describe an open porch.
  feature('indoor-outdoor', 'covered-front-porch', 'Covered Front Porch', 'exterior:Covered Front Porch', 'A front porch with a roof over it.', 'outdoors',
    { identity: NEW, visitHint: 'See whether the front porch has a roof over it.' }),
  feature('indoor-outdoor', 'swimming-pool', 'Swimming Pool', 'exterior:Pool', 'A swimming pool on the property.', 'retreat', { listingText: 'pool' }),

  feature('comfort-character', 'fireplace', 'Fireplace', 'features:Fireplace', 'A fireplace to gather around.', 'retreat', { listingText: 'fireplace' }),
  feature('comfort-character', 'high-ceilings', 'High Ceilings', 'features:High Ceilings', 'Ceilings taller than standard, for an open, airy feel.', 'character'),
  feature('comfort-character', 'large-windows', 'Large Windows', 'features:Large Windows', 'Big windows that bring in plenty of daylight.', 'character', { visitHint: 'Notice the size of the windows and the daylight in the main rooms.' }),
  feature('comfort-character', 'central-air-conditioning', 'Central Air Conditioning', 'features:Central air', 'Air conditioning throughout, not window units.', 'ease', { homeFact: 'centralAir', listingText: 'centralAir' }),
  // Buyer-answered only until the evidence package defines what documents count.
  feature('comfort-character', 'energy-efficient-home', 'Energy-Efficient Home', 'features:Energy-Efficient Home', 'A home with documented efficiency, or one you have confirmed yourself.', 'ease',
    { identity: NEW, visitHint: 'Ask for an energy rating or certificate, or details of the insulation, windows and heating.' }),
  feature('comfort-character', 'crown-molding-detailed-trim', 'Crown Molding & Detailed Trim', 'features:Crown Molding & Detailed Trim', 'Decorative molding and woodwork.', 'character',
    { identity: NEW, visitHint: 'Look where the walls meet the ceiling, and around the doors and windows.' }),

  feature('neighborhood', 'walkable-neighborhood', 'Walkable Neighborhood', 'location:Walkable Neighborhood', 'Shops and everyday errands within walking distance.', null, { visitHint: 'Take a short walk and see what you can reach.' }),
  feature('neighborhood', 'low-traffic-street', 'Low-Traffic Street', 'location:Low-Traffic Street', 'A quiet street without much through traffic.', null, { visitHint: 'Stand outside for a few minutes and notice the traffic.' }),
  feature('neighborhood', 'generous-distance-between-homes', 'Generous Distance Between Homes', 'location:Generous Distance Between Homes', 'Plenty of space between you and the neighbors.', null,
    { identity: NEW, visitHint: 'Notice how close the neighboring homes are.' }),
  feature('neighborhood', 'no-hoa', 'No HOA', 'location:No HOA', 'No homeowners association rules or monthly HOA fees.', null, { homeFact: 'noHoa', visitHint: 'Ask whether the home belongs to a homeowners association.' }),
  feature('neighborhood', 'cul-de-sac', 'Cul-de-sac', 'location:Cul-de-Sac', 'A dead-end circle with little traffic.', null, { visitHint: 'See whether the street ends in a circle.' }),
  // Near, not on, the water: location:Waterfront is separate.
  feature('neighborhood', 'nearby-lakes-or-rivers', 'Nearby Lakes or Rivers', 'location:Near waterfront', 'A lake or river close by, not necessarily on the property.', null, { visitHint: 'See how close the nearest lake or river is.' }),
]);

// "More options": text only, never a photo card, never chosen for anyone.
// `aliases` are other names for the SAME thing, so typing one finds it.
// `subjective`: only the buyer can say; listing text never suggests an answer.
const option = (category, id, label, key, description, extra = {}) => Object.freeze({
  id, category, label, key, description, identity: extra.identity || 'existing', listingText: extra.listingText || null,
  visitHint: extra.visitHint || null, aliases: Object.freeze(extra.aliases || []), subjective: Boolean(extra.subjective),
});

export const VNEXT_MORE_OPTIONS = Object.freeze([
  option('functionality', 'open-concept-living', 'Open-Concept Living', 'features:Open-Concept Living', 'Kitchen, dining and living areas that flow together.',
    { identity: NEW, visitHint: 'Stand in the kitchen and see how much of the living space is open to it.', aliases: ['Open concept', 'Open floor plan', 'Open layout'] }),
  option('functionality', 'defined-living-spaces', 'Defined Living Spaces', 'features:Defined Living Spaces', 'Rooms set apart, each with its own purpose.',
    { identity: NEW, visitHint: 'Notice which rooms are set apart by walls or doors.', aliases: ['Separate living spaces', 'Closed floor plan'] }),
  option('functionality', 'mudroom', 'Mudroom', 'features:Mudroom', 'A place for coats, shoes and bags by the door.',
    { listingText: 'mudroom', visitHint: 'Look for a spot near an entrance for coats and shoes.', aliases: ['Mud room'] }),
  option('functionality', 'library', 'Library', 'features:Library', 'A room for books and reading.', { identity: NEW, visitHint: 'Look for a room set up for books and reading.', aliases: ['Home library'] }),
  option('functionality', 'workshop', 'Workshop', 'exterior:Workshop Space', 'Space for tools and projects.', { aliases: ['Workshop space'] }),
  option('functionality', 'playroom', 'Playroom', 'features:Playroom', 'A room set aside for play.', { visitHint: 'Look for a room that could be given over to play.', aliases: ['Play room'] }),
  // Not features:Storage, which Match ignores, or features:Basement Storage, which says where.
  option('functionality', 'dedicated-storage', 'Dedicated Storage', 'features:Dedicated Storage', 'A room or closet just for storage, anywhere in the home.',
    { identity: NEW, visitHint: 'Look for a room or large closet meant for storage.', aliases: ['Storage room'] }),

  // Any guest bedroom. The featured card asks for one with its own bathroom.
  option('bedrooms-bathrooms', 'guest-bedroom', 'Guest Bedroom', 'features:Guest Bedroom', 'A bedroom to spare for guests, with or without its own bathroom.',
    { listingText: 'guestBedroom', visitHint: 'Look for a bedroom you could keep free for guests.', aliases: ['Guest room', 'Spare bedroom'] }),
  option('bedrooms-bathrooms', 'double-vanity', 'Double Vanity', 'features:Double Vanity', 'Two sinks side by side.', { aliases: ['Dual vanity', 'Double sinks'] }),
  option('bedrooms-bathrooms', 'soaking-tub', 'Soaking Tub', 'features:Soaking Tub', 'A deep tub made for a long soak.', { aliases: ['Soaker tub'] }),
  // Not the featured Separate Tub & Shower, which asks for both.
  option('bedrooms-bathrooms', 'walk-in-shower', 'Walk-in Shower', 'features:Walk-in Shower', 'A shower you step straight into, with no tub to climb over.',
    { identity: NEW, visitHint: 'See whether you can step straight into a shower.' }),
  option('bedrooms-bathrooms', 'linen-storage', 'Linen Storage', 'features:Linen Closet', 'A closet for towels and sheets near the bathrooms.', { visitHint: 'Look for a linen closet near the bathrooms.', aliases: ['Linen closet'] }),

  // Breakfast nook is not here: features:Eat-in Kitchen already means "eat-in
  // kitchen or nook" in the live app, so it is an alias of that featured card.
  option('kitchen-dining', 'butlers-pantry', 'Butler’s Pantry', 'features:Butler\'s Pantry', 'A prep and serving space between the kitchen and dining room.',
    { identity: NEW, visitHint: 'Look for a small pass-through room with counters beside the kitchen.', aliases: ['Butlers pantry'] }),
  option('kitchen-dining', 'gas-cooking', 'Gas Cooking', 'features:Gas Cooking', 'A gas cooktop or range.', { identity: NEW, visitHint: 'Check whether the cooktop is gas.', aliases: ['Gas stove', 'Gas range', 'Gas cooktop'] }),
  option('kitchen-dining', 'double-ovens', 'Double Ovens', 'features:Double Ovens', 'Two ovens, for cooking more than one thing at a time.', { identity: NEW, visitHint: 'Look for a second oven.', aliases: ['Double oven'] }),
  option('kitchen-dining', 'countertop-seating', 'Countertop Seating', 'features:Countertop Seating', 'Stools at the counter for quick meals and company.', { visitHint: 'Look for a counter with room for stools.', aliases: ['Kitchen countertop seating', 'Counter seating'] }),
  option('kitchen-dining', 'abundant-counter-space', 'Abundant Counter Space', 'features:Abundant Counter Space', 'Room to spread out while you cook.',
    { identity: NEW, subjective: true, visitHint: 'Picture making your usual meal on these counters.', aliases: ['Counter space', 'Ample counter space'] }),

  option('indoor-outdoor', 'unfenced-yard', 'Unfenced Yard', 'exterior:Unfenced Yard', 'An open yard with no fence.', { listingText: 'fencedYard', aliases: ['No fence'] }),
  option('indoor-outdoor', 'privacy-fence', 'Privacy Fence', 'exterior:Privacy Fencing', 'A tall, solid fence that screens the yard from view.', { listingText: 'privacyFence', aliases: ['Privacy fencing'] }),
  option('indoor-outdoor', 'mature-trees', 'Mature Trees', 'location:Mature Trees', 'Established trees for shade and character.', { visitHint: 'Look for large, established trees.' }),
  option('indoor-outdoor', 'wooded-lot', 'Wooded Lot', 'location:Wooded Setting', 'Woods on or around the property.', { visitHint: 'Look for woods on or right beside the lot.', aliases: ['Wooded setting'] }),
  option('indoor-outdoor', 'screened-porch', 'Screened Porch', 'exterior:Screened-in Porch', 'A porch enclosed with screens.', { aliases: ['Screened-in porch'] }),
  option('indoor-outdoor', 'covered-patio', 'Covered Patio', 'exterior:Covered Patio', 'A patio with a roof over it.', { identity: NEW, visitHint: 'See whether the patio has a roof over it.' }),
  option('indoor-outdoor', 'garden-shed', 'Garden Shed', 'exterior:Garden Shed', 'A small shed for tools and garden things.', { identity: NEW, visitHint: 'Look for a shed in the yard.', aliases: ['Shed', 'Storage shed'] }),
  option('indoor-outdoor', 'outbuilding', 'Outbuilding', 'exterior:Outbuilding', 'A separate building, such as a barn or studio, larger than a shed.', { identity: NEW, visitHint: 'Look for a separate building besides a garage or shed.', aliases: ['Detached outbuilding'] }),

  option('comfort-character', 'original-architectural-details', 'Original Architectural Details', 'features:Original Architectural Details', 'Features kept from when the home was built.', { visitHint: 'Look for original doors, windows, trim or built-ins.' }),
  option('comfort-character', 'hardwood-floors', 'Hardwood Floors', 'features:Hardwood Flooring', 'Real wood floors in the main rooms.', { visitHint: 'Check whether the main rooms have real wood floors.', aliases: ['Hardwood flooring', 'Wood floors'] }),
  option('comfort-character', 'built-in-shelving', 'Built-in Shelving', 'features:Built-in Shelving', 'Shelves built into the walls for books and display.', { visitHint: 'Look for shelves built into the walls.', aliases: ['Built-in shelves', 'Built-in bookshelves'] }),
  option('comfort-character', 'arched-doorways', 'Arched Doorways', 'features:Arched Doorways', 'Curved openings between rooms.', { identity: NEW, visitHint: 'Look at the openings between the main rooms.' }),
  // New identities: Match ignores features:Updated Kitchen and homeFeel:Natural Light.
  option('comfort-character', 'updated-kitchen', 'Updated Kitchen', 'features:Kitchen Already Updated', 'A kitchen that already feels up to date to you.',
    { identity: NEW, subjective: true, visitHint: 'Decide whether you would leave the kitchen as it is.', aliases: ['Renovated kitchen', 'Remodeled kitchen'] }),
  option('comfort-character', 'natural-light', 'Natural Light', 'features:Plenty of Natural Light', 'Daylight that fills the rooms you use most.',
    { identity: NEW, subjective: true, visitHint: 'Turn the lights off in the main rooms and see how bright they are.', aliases: ['Lots of natural light'] }),
  option('comfort-character', 'renovation-potential', 'Renovation Potential', 'features:Renovation Potential', 'A home you could change and make your own.', { subjective: true, visitHint: 'Picture what you would change, and whether the home would allow it.' }),

  option('neighborhood', 'nearby-parks-trails', 'Nearby Parks and Trails', 'location:Parks nearby', 'A park or trail a short walk or drive away.', { visitHint: 'See how close the nearest park or trail is.', aliases: ['Parks nearby', 'Nearby parks', 'Nearby trails'] }),
  // New identity: Match ignores location:Dog Parks Nearby.
  option('neighborhood', 'nearby-dog-parks', 'Nearby Dog Parks', 'location:Nearby Dog Parks', 'A dog park a short walk or drive away.', { identity: NEW, visitHint: 'See how close the nearest dog park is.', aliases: ['Dog parks nearby', 'Dog park'] }),
  option('neighborhood', 'public-transportation', 'Public Transportation Access', 'location:Public Transportation Access', 'A bus, train or other transit stop you could use.', { identity: NEW, visitHint: 'Find the nearest stop and see how far it is.', aliases: ['Public transportation', 'Public transit'] }),
  option('neighborhood', 'sidewalks', 'Sidewalks', 'location:Sidewalks', 'Sidewalks along the street.', { visitHint: 'See whether the street has sidewalks.' }),
  option('neighborhood', 'bike-paths', 'Bike Paths', 'location:Bike Paths', 'Bike lanes or paths close by.', { identity: NEW, visitHint: 'Look for bike lanes or paths near the home.', aliases: ['Bike lanes', 'Bike trails'] }),
  // Close by, by any means. Walkable Neighborhood says you can go on foot.
  option('neighborhood', 'nearby-local-businesses', 'Nearby Local Businesses', 'location:Nearby Local Businesses', 'Cafés, shops and restaurants close by, whether or not you can walk.', { identity: NEW, visitHint: 'See which shops and cafés are close.', aliases: ['Local businesses', 'Shops nearby', 'Restaurants nearby'] }),
]);

// Other names for a featured card.
export const VNEXT_FEATURE_ALIASES = Object.freeze({
  'eat-in-kitchen': Object.freeze(['Breakfast nook', 'Eat-in kitchen or nook']),
  'kitchen-island-peninsula': Object.freeze(['Kitchen island', 'Kitchen peninsula']),
  'covered-front-porch': Object.freeze(['Covered porch']),
});

// Pairs one home can't satisfy together. The buyer is asked which to keep.
// Open-Concept Living and Defined Living Spaces are not one: a home can have an
// open kitchen and living area and a separate dining room or den.
export const VNEXT_OPPOSITES = Object.freeze([
  Object.freeze(['exterior:Unfenced Yard', 'exterior:Fenced yard']), Object.freeze(['exterior:Unfenced Yard', 'exterior:Privacy Fencing']),
]);

export const VNEXT_LIFESTYLE_GROUPS = Object.freeze([
  Object.freeze({ id: 'everyday-living', title: 'Everyday Living' }),
  Object.freeze({ id: 'interests-hobbies', title: 'Interests & Hobbies' }),
  Object.freeze({ id: 'family-future', title: 'Family & Future' }),
  Object.freeze({ id: 'social-entertaining', title: 'Social Life & Entertaining' }),
  Object.freeze({ id: 'community-connection', title: 'Community & Connection' }),
]);

// `suggests`: featured cards and More options this answer may highlight, never
// add. `ideas`: specification §6 connections with no approved criterion; they
// show nothing.
const lifestyle = (group, id, label, suggests = [], ideas = []) => Object.freeze({ id, group, label, suggests: Object.freeze(suggests), ideas: Object.freeze(ideas) });

export const VNEXT_LIFESTYLE = Object.freeze([
  lifestyle('everyday-living', 'working-from-home', 'Working from Home', ['dedicated-home-office']),
  lifestyle('everyday-living', 'life-with-pets', 'Life with Pets', ['fenced-yard', 'nearby-dog-parks']),
  lifestyle('everyday-living', 'time-together-at-home', 'Spending time together at home', ['open-concept-living']),
  lifestyle('everyday-living', 'enjoying-time-alone', 'Enjoying time alone', ['defined-living-spaces']),

  lifestyle('interests-hobbies', 'home-improvement', 'Home Improvement', ['renovation-potential']),
  lifestyle('interests-hobbies', 'crafting-making', 'Crafting & Making Things', ['flexible-bonus-room']),
  lifestyle('interests-hobbies', 'gardening', 'Gardening', ['garden-space']),
  lifestyle('interests-hobbies', 'wildlife-nature', 'Enjoying wildlife & nature', ['nearby-parks-trails']),

  lifestyle('family-future', 'raising-a-family', 'Raising a family', ['playroom', 'mudroom']),
  lifestyle('family-future', 'multigenerational-living', 'Multigenerational living', ['main-floor-bedroom', 'accessibility-features']),
  lifestyle('family-future', 'aging-in-place', 'Aging in place', ['accessibility-features', 'main-floor-bedroom']),
  // Approved decision 9. Copy stays neutral and never mentions downsizing.
  lifestyle('family-future', 'preparing-for-empty-nest', 'Preparing for an empty nest', ['single-floor-living', 'flexible-bonus-room']),

  lifestyle('social-entertaining', 'outdoor-get-togethers', 'Hosting Outdoor Get-Togethers', ['patio-or-deck'], ['Outdoor entertaining space', 'Private backyard', 'Large usable lawn']),
  lifestyle('social-entertaining', 'weekend-guests', 'Having guests stay for the weekend', ['flexible-bonus-room', 'guest-bedroom']),
  lifestyle('social-entertaining', 'holidays-parties', 'Hosting Holidays & Parties', ['dedicated-dining-room'], ['Open entertaining space']),
  lifestyle('social-entertaining', 'peaceful-retreat', 'A peaceful personal retreat', ['wooded-lot'], ['Private backyard']),

  lifestyle('community-connection', 'connected-community', 'A connected community', [], ['Small-town setting']),
  lifestyle('community-connection', 'quiet-secluded', 'Living somewhere quiet & secluded', ['low-traffic-street', 'mature-trees'], ['Rural acreage']),
  lifestyle('community-connection', 'active-downtown', 'An active downtown lifestyle', ['public-transportation'], ['Urban neighborhood']),
  lifestyle('community-connection', 'walking-local-businesses', 'Walking to local businesses', ['walkable-neighborhood'], ['Walkable downtown']),
]);

// "None" in The Basics (docs/no-garage-no-basement-match.md). Not featured
// cards. `excludes` can't be chosen beside it; the screens ask which to keep
// and never drop one silently.
export const VNEXT_ABSENCES = Object.freeze([
  Object.freeze({ id: 'no-garage', label: 'No garage', key: 'exterior:No Garage', homeFact: 'noGarage', excludes: Object.freeze(['exterior:Garage', 'garageSpacesMin']) }),
  Object.freeze({ id: 'no-basement', label: 'No basement', key: 'features:No Basement', homeFact: 'noBasement', excludes: Object.freeze(['features:Full Basement', 'features:Finished basement', 'features:Walkout basement', 'features:Basement Storage']) }),
]);

const STAGE = Object.freeze({
  basics: Object.freeze({ id: 'basics', label: 'The Basics' }),
  lifestyle: Object.freeze({ id: 'lifestyle', label: 'Your Life' }),
  selections: Object.freeze({ id: 'selections', label: 'Selections' }),
  rank: Object.freeze({ id: 'rank', label: 'Rank Priorities' }),
  personality: Object.freeze({ id: 'personality', label: 'Personality' }),
});

// Progress always shows every stage of the person's own path: five for Full.
// `invitedOnly`: co-buyers who were invited, never the person who owns the search.
export const VNEXT_PATHS = Object.freeze({
  quick: Object.freeze({ stages: Object.freeze([STAGE.basics, STAGE.selections, STAGE.rank]), invitedOnly: false }),
  full: Object.freeze({ stages: Object.freeze([STAGE.basics, STAGE.lifestyle, STAGE.selections, STAGE.rank, STAGE.personality]), invitedOnly: false }),
  explore_first: Object.freeze({ stages: Object.freeze([]), invitedOnly: true }),
});
export const VNEXT_PATH_KEYS = Object.freeze(Object.keys(VNEXT_PATHS));

const FEATURE_BY_ID = new Map(VNEXT_FEATURES.map((entry) => [entry.id, entry]));
const OPTION_BY_ID = new Map(VNEXT_MORE_OPTIONS.map((entry) => [entry.id, entry]));
const LIFESTYLE_BY_ID = new Map(VNEXT_LIFESTYLE.map((entry) => [entry.id, entry]));
export const vnextFeature = (id) => FEATURE_BY_ID.get(id) || null;
export const vnextOption = (id) => OPTION_BY_ID.get(id) || null;
export const vnextLifestyle = (id) => LIFESTYLE_BY_ID.get(id) || null;

// What to highlight for these answers, each once, in catalog order (featured
// cards, then More options), with the answers behind it. Suggestions only: nothing is selected.
export function vnextSuggestions(lifestyleIds = []) {
  const chosen = VNEXT_LIFESTYLE.filter((entry) => lifestyleIds.includes(entry.id));
  return [...VNEXT_FEATURES, ...VNEXT_MORE_OPTIONS]
    .map((entry) => ({ id: entry.id, because: chosen.filter((answer) => answer.suggests.includes(entry.id)).map((answer) => answer.id) }))
    .filter((entry) => entry.because.length);
}
