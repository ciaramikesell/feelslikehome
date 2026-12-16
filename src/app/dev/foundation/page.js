import { notFound } from 'next/navigation';
import FoundationGallery from '@/components/foundation/FoundationGallery';

// Development-only Design Foundation gallery: every foundation component in
// every state, for review and screenshots (scripts/visual/foundation-gallery.mjs).
// Production builds (including Vercel previews) answer 404, as for
// /dev/discovery (the middleware also refuses /dev/ in production).
export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default function FoundationGalleryPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <FoundationGallery />;
}
