'use client';

// The compact touring strip on a Saved Homes card (D1; spec §9, frame 1).
// It sits after Match and the facts, never above the home's identity, and
// carries one quiet line of state plus, where it helps, one link. The card's
// own actions (Want to Tour, Restore, Archive) stay where they are, so the
// strip never duplicates them. Favorite reflection excerpts arrive in D2.
import Link from 'next/link';
import { ArrowRight, Check, Home as HomeIcon } from 'lucide-react';
import { tourStripCopy } from '@/lib/touringLifecycle';
import './touring.css';

export const beforeVisitHref = (homeId) => `/tour/${encodeURIComponent(homeId)}`;

export default function TourStatusStrip({ state, home, record, compact = false }) {
  const copy = tourStripCopy(state, record);
  const linked = state === 'want' || state === 'started';
  const label = (
    <span className="tx-strip-label">
      {state === 'want' && <Check size={14} strokeWidth={2.4} aria-hidden="true" />}
      {state === 'favorite' && <HomeIcon size={14} strokeWidth={2.2} aria-hidden="true" />}
      {copy.label}
    </span>
  );
  if (compact) {
    return <span className="tx-strip is-compact" data-state={state}>{label}</span>;
  }
  return (
    <div className="tx-strip" data-state={state}>
      {label}
      {linked && (
        <Link href={beforeVisitHref(home.id)} className="tx-strip-action">
          {copy.action}<ArrowRight size={15} aria-hidden="true" />
          <span className="tx-sr-only"> for {home.address || 'this home'}</span>
        </Link>
      )}
    </div>
  );
}
