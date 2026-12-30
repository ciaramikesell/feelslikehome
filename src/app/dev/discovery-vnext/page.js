import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import VNextPreview from '@/components/discovery-vnext/VNextPreview';

// Development-only preview of the Home Discovery VNext screens, with sample
// answers in memory. Production builds (Vercel previews too) always answer 404,
// as for /dev/discovery; the middleware also refuses /dev/ there.
//
//   /dev/discovery-vnext?state=new|cobuyer|quick|full|sparse|conflict
//   /dev/discovery-vnext?screen=profile&state=profile|quick-profile
//   /dev/discovery-vnext?screen=cottage   every stage of the artwork
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function VNextPreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { state = 'new', screen = null } = await searchParams;
  return <Suspense><VNextPreview key={`${screen}-${state}`} state={state} screen={screen} /></Suspense>;
}
