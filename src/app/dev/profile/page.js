import { notFound } from 'next/navigation';
import ProfilePreview from '@/components/profile/ProfilePreview';

// Sample data (the Touring preview's fixtures): shape of loadProfileVisits.
const PREVIEW_VISITS = [
  { id: '00000000-0000-4000-8000-000000000001', address: '418 Linden Avenue', photoUrl: '/images/Warm Cottage.png', summary: 'Worth a closer look before your visit' },
  { id: '00000000-0000-4000-8000-000000000002', address: '27 Orchard Lane', photoUrl: '/images/onboarding/front-porch.webp', summary: 'Touring today' },
  { id: '00000000-0000-4000-8000-000000000008', address: '15 Quarry Road, Unit 4B', photoUrl: '', summary: 'You already know a lot about this home' },
];

// Development-only Home Profile preview for visual review and screenshots
// (scripts/visual/profile-screens.mjs): the real screen with fixtures and
// in-memory storage. Production builds (including Vercel previews) answer 404,
// as for /dev/discovery (the middleware also refuses /dev/ in production).
//
//   /dev/profile?state=revealed|returning|empty|few|draft|cobuyer|team|large[&shared=1]
//   &touring=1|none  the Touring Experience (D1) "Before your visit" section with
//                    sample Want to Tour homes, or with none (the section is absent)
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default async function ProfilePreviewPage({ searchParams }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  const touringVisits = params.touring === '1' ? PREVIEW_VISITS : params.touring === 'none' ? [] : null;
  return <ProfilePreview key={params.state || 'returning'} state={params.state || 'returning'} shared={params.shared === '1'} touringVisits={touringVisits} />;
}
