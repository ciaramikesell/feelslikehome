// Where a buyer's priorities, places and people live, and what to call it: Home
// Profile for a Home Discovery VNext buyer, My Search for everyone else.
export const HOME_PROFILE_PRIORITIES = '/profile?tab=priorities';
export const HOME_PROFILE_PLACES = '/profile?tab=priorities#vn-places';
export const HOME_PROFILE_TEAM = '/profile?tab=priorities#vn-team';

const MY_SEARCH = Object.freeze({ isHomeProfile: false, name: 'My Search', href: '/search', placesHref: '/search/places', peopleHref: '/search', driveTimes: 'Commute' });
const HOME_PROFILE = Object.freeze({ isHomeProfile: true, name: 'Home Profile', href: HOME_PROFILE_PRIORITIES, placesHref: HOME_PROFILE_PLACES, peopleHref: HOME_PROFILE_TEAM, driveTimes: 'Drive Times' });

export const searchHub = (homeProfile) => (homeProfile ? HOME_PROFILE : MY_SEARCH);
