import { notFound } from 'next/navigation';
import TouringPreview from '@/components/touring/TouringPreview';

// Development-only Touring Experience D1 preview for browser tests and
// screenshots (scripts/visual/touring-e2e.mjs, touring-screens.mjs): the real
// screens with fixtures and an in-memory tour store. Production builds
// (including Vercel previews) answer 404, as for /dev/profile.
//
//   /dev/touring?screen=board[&view=tour|toured|favorites|archived][&flag=off]
//   /dev/touring?screen=visit&home=1..9|empty|complete
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function TouringPreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  return <TouringPreview screen={params.screen === 'visit' ? 'visit' : 'board'} homeId={params.home || '1'} flagOff={params.flag === 'off'} />;
}
