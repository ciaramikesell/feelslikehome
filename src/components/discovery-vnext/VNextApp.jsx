'use client';

// The signed-in VNext screens on real storage. Rendered only by /discovery and
// /profile, which check FLH_HOME_DISCOVERY_VNEXT and who is asking. The screens
// themselves never touch Supabase: everything goes through these services, for
// this person's own rows on this one search.

import { useMemo } from 'react';
import { finishDiscoveryOnboarding } from '@/components/discovery/discoveryServices';
import { createProfileServices } from '@/components/profile/profileServices';
import { setImportantDestinations } from '@/lib/homeDiscoveryDraft';
import { PROFILE_SAVE_OUTCOMES, runProfileSave, startProfileEdit } from '@/lib/homeProfile';
import { createClient } from '@/lib/supabase/client';
import {
  createVNextServices, keepHomePersonality, loadVNextProfile, previewHomePersonality, saveLifestyleAnswers, saveVNextPreferences, startExploreFirst,
} from '@/lib/supabase/homeDiscoveryVNext';
import { HOME_VISION_CONFLICT } from '@/lib/supabase/homeVision';
import VNextDiscovery from './VNextDiscovery';
import VNextHomeProfile from './VNextHomeProfile';
import SearchTeam from './SearchTeam';

const HOMES = '/homes';
// A full load, so the next page reads what was just saved.
const go = (href) => window.location.assign(href);

export function discoveryServices(supabase, { searchId, userId, isCoBuyer, organizerHomeToBuy, onboardingProgress }) {
  const services = createVNextServices(supabase, { searchId, userId, organizerHomeToBuy });
  let unfinished = onboardingProgress;
  let setupPath = 'personalize';
  const finish = async () => { await finishDiscoveryOnboarding(supabase, userId, unfinished, setupPath); unfinished = null; };
  return {
    ...services,
    // Preferences are already safe when this fails: leaving tries again.
    async confirm(args) { const result = await services.confirm(args); await finish().catch(() => {}); return result; },
    exploreFirst: isCoBuyer && organizerHomeToBuy === true ? async () => {
      if (!await startExploreFirst(supabase, searchId, userId, { role: 'co_buyer', organizerHomeToBuy })) throw new Error('Explore First is not available');
      setupPath = 'as_i_go';
    } : undefined,
    async leave(href) { if (href === HOMES) await finish(); go(href); },
  };
}

const PLACES_MESSAGES = {
  [PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS]: 'You have a Home Discovery in progress. Change your places there, under The Basics, or finish it first.',
  [PROFILE_SAVE_OUTCOMES.DESTINATION_LIMIT]: 'That’s more places than we can keep. Remove one and try again.',
};

export function profileServices(supabase, { searchId, userId }, placesStore) {
  return {
    load: () => loadVNextProfile(supabase, searchId, userId),
    savePreferences: (edit) => saveVNextPreferences(supabase, searchId, userId, edit),
    async saveLifestyle(answers, before) {
      try { await saveLifestyleAnswers(supabase, searchId, userId, answers, before); return { saved: true }; } catch (error) {
        if (error?.code === HOME_VISION_CONFLICT) return { saved: false };
        throw error;
      }
    },
    // The Home Profile's existing save: one transaction, merged with other devices.
    async savePlaces(places, before) {
      const { confirmed } = await placesStore.load();
      const { outcome } = await runProfileSave({
        services: placesStore, editDraft: setImportantDestinations(startProfileEdit(confirmed), places), attempt: {}, basePrivate: { importantDestinations: before },
      });
      if (outcome === PROFILE_SAVE_OUTCOMES.SAVED) return { saved: true };
      if (outcome === PROFILE_SAVE_OUTCOMES.CONFLICTS || PLACES_MESSAGES[outcome]) return { saved: false, message: PLACES_MESSAGES[outcome] };
      throw new Error('places not saved');
    },
    previewPersonality: () => previewHomePersonality(supabase, searchId, userId),
    keepPersonality: (personality, revision) => keepHomePersonality(supabase, searchId, personality, revision),
    leave: go,
  };
}

export function VNextDiscoveryApp({ searchId, userId, isCoBuyer, organizerHomeToBuy, onboardingProgress }) {
  // Once per visit: what the page read on the server does not change underneath.
  const services = useMemo(() => discoveryServices(createClient(), { searchId, userId, isCoBuyer, organizerHomeToBuy, onboardingProgress }), [searchId, userId]); // eslint-disable-line react-hooks/exhaustive-deps
  return <VNextDiscovery services={services} isCoBuyer={isCoBuyer} />;
}

export function VNextProfileApp({ searchId, userId, team, exploring = false, initialTab }) {
  const services = useMemo(() => profileServices(createClient(), { searchId, userId }, createProfileServices({ searchId, userId })), [searchId, userId]);
  return <VNextHomeProfile services={services} exploring={exploring} initialTab={initialTab} team={<SearchTeam team={team} />} />;
}
