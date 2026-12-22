import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import DestinationsPreview from '@/components/DestinationsPreview';

// Development-only preview of Package 6 (personal destination drive times) for
// browser QA (scripts/visual/personal-destinations.mjs). Real components with
// fixture homes and places; /api/commute is answered by the QA script in the
// browser, so no provider is called. The `.dev.js` extension keeps this route
// out of production builds; the NODE_ENV check and /dev/ middleware remain.
//
//   /dev/destinations?view=detail|homes|compare
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function DestinationsPreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  return (
    <Suspense>
      <DestinationsPreview view={params.view} />
    </Suspense>
  );
}
