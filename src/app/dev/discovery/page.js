import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import DiscoveryPreview from '@/components/discovery/DiscoveryPreview';

// Development-only Home Discovery V9 preview for visual review and
// screenshots (scripts/visual/discovery-screens.mjs): the real screens with
// fixtures and an in-memory draft. Production builds (including Vercel
// previews, which run NODE_ENV=production) always answer 404, as for
// /dev/onboarding (the middleware also refuses /dev/ in production).
//
//   /dev/discovery?state=new|returning|conflict|cobuyer|error|savefail[&step=1..3][&part=bonuses|review]
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function DiscoveryPreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  return (
    <Suspense>
      <DiscoveryPreview key={params.state || 'new'} state={params.state || 'new'} />
    </Suspense>
  );
}
