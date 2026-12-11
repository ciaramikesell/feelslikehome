import { notFound } from 'next/navigation';
import ProfilePreview from '@/components/profile/ProfilePreview';

// Development-only Home Profile preview for visual review and screenshots
// (scripts/visual/profile-screens.mjs): the real screen with fixtures and
// in-memory storage. Production builds (including Vercel previews) answer 404,
// as for /dev/discovery (the middleware also refuses /dev/ in production).
//
//   /dev/profile?state=revealed|returning|empty|few|draft|cobuyer|team|large[&shared=1]
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function ProfilePreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  return <ProfilePreview key={params.state || 'returning'} state={params.state || 'returning'} shared={params.shared === '1'} />;
}
