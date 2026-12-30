// Home Discovery VNext is for buying a home: rentals and investment searches
// keep their own experience whatever the flag says. The one place that asks both.
import { homeDiscoveryVNextEnabled } from './featureFlags.js';
import { normalizeSearchIntent } from './searchIntent.js';

export const vnextHomeToBuy = (searchType) => homeDiscoveryVNextEnabled() && normalizeSearchIntent(searchType) === 'purchase';

// Which signed-in pages take the approved VNext look (src/styles/vnext-look.css).
// `applies` is false for a rental or investment search, which keeps its own.
export const vnextLook = (applies) => (homeDiscoveryVNextEnabled() && applies ? 'vnext' : null);
