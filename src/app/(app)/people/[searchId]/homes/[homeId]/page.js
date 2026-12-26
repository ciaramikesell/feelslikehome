import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { getRealtorContributions, getRealtorSearchContext } from '@/lib/supabase/collaboration';
import { TOUR_RATING_KEY } from '@/lib/constants';
import { buyerMatch, buyerPriorities, buyersOf, homeForBuyer } from '@/lib/realtorPerspectives';
import HomeDetail from '@/components/HomeDetail';

export default async function RealtorHomePage({ params, searchParams }) {
  const { searchId, homeId } = await params;
  const initialSection = (await searchParams)?.section;
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const context = await getRealtorSearchContext(supabase, user.id, searchId);
    if (!context) notFound();
    const home = context.homes.find((candidate) => String(candidate.id) === homeId);
    if (!home) notFound();
    const realtorContributions = await getRealtorContributions(supabase, searchId, home.id);
    const [owner, coBuyer] = buyersOf(context);
    const takes = coBuyer ? context.states.find((row) => row.home_id === home.id && row.user_id === coBuyer.user_id)?.ratings : null;
    const coBuyerPerspective = coBuyer ? { ...buyerMatch(context, home, coBuyer), overallFeeling: takes?.[TOUR_RATING_KEY] || 0, differentTakes: [] } : null;
    return <HomeDetail home={homeForBuyer(context, home, owner)} priorities={buyerPriorities(context, owner)} userId={user.id} searchId={searchId} coBuyerPerspective={coBuyerPerspective} readOnly backHref={`/people/${searchId}`} isCollaborative={context.people.length > 1} realtorContributions={realtorContributions} initialSection={initialSection} perspectiveName={owner?.display_name || null} coBuyerName={coBuyer?.display_name || null} />;
  });
}
