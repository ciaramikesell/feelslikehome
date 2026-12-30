import { notFound } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { getRealtorSearchContext } from '@/lib/supabase/collaboration';
import { TOUR_RATING_KEY } from '@/lib/constants';
import { buyerMatch, buyerPriorities, buyersOf, homeForBuyer } from '@/lib/realtorPerspectives';
import { vnextHomeToBuy } from '@/lib/vnextExperience';
import CompareBoard from '@/components/CompareBoard';

export default async function RealtorComparePage({ params }) {
  const { searchId } = await params;
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const context = await getRealtorSearchContext(supabase, user.id, searchId);
    if (!context) notFound();
    const [owner, coBuyer] = buyersOf(context);
    const activeSharedHomes = context.homes.filter((home) => {
      const states = context.states.filter((row) => row.home_id === home.id);
      return !(states.length > 0 && states.every((row) => row.status === 'Archived'));
    });
    const homes = activeSharedHomes.map((home) => homeForBuyer(context, home, owner));
    const perspectives = coBuyer ? Object.fromEntries(activeSharedHomes.map((home) => {
      const state = context.states.find((row) => row.home_id === home.id && row.user_id === coBuyer.user_id);
      return [home.id, { ...buyerMatch(context, home, coBuyer), overallFeeling: state?.ratings?.[TOUR_RATING_KEY] || 0, state: state ? { isFavorite: state.is_favorite, status: state.status, reaction: state.reaction } : null }];
    })) : {};
    return <main className="hh-realtor-workspace"><header className="hh-realtor-client-header"><Link href={`/people/${searchId}`}>← Client overview</Link><div><span>Buyer decision</span><h1>Compare contenders</h1><p>{coBuyer ? 'Each buyer’s own Match, side by side, and the known facts. Never a Realtor score, and never combined.' : 'The buyer’s existing Match and known facts—never a Realtor score.'}</p></div></header><CompareBoard homes={homes} priorities={buyerPriorities(context, owner)} coBuyerPerspectives={perspectives} perspectiveNames={{ own: owner?.display_name || 'The buyer', other: coBuyer?.display_name || 'Their co-buyer' }} placesInMatch={!vnextHomeToBuy(buyerPriorities(context, owner).searchType)} readOnly basePath={`/people/${searchId}/homes`} /></main>;
  });
}
