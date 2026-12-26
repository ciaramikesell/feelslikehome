'use client';

import { useState } from 'react';
import Sheet from '@/components/Sheet';
import { createClient } from '@/lib/supabase/client';
import { leaveSearch, removeMember } from '@/lib/supabase/collaboration';

// Phase 7 — Leave Search / Remove Co-Buyer. Deliberately small: this is an
// access-management action, not a daily home-shopping one, so it lives
// tucked into My Search rather than anywhere prominent. Renders nothing at
// all for a non-collaborative search (the common case for most users).
export default function CoBuyerManagement({ userId, search, isOwner, participantCount, memberUserId, collaboratorName = null }) {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const isCollaborative = participantCount > 1;
  if (!isCollaborative) return null;

  const act = async () => {
    setWorking(true);
    setError('');
    try {
      const supabase = createClient();
      if (isOwner) {
        await removeMember(supabase, search.id, memberUserId);
      } else {
        await leaveSearch(supabase, userId, search.id);
      }
      window.location.href = '/homes';
    } catch (err) {
      console.error('Co-Buyer management action failed', err);
      setError("Something went wrong. Please try again.");
      setWorking(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="hh-btn hh-btn-ghost"
        style={{ fontSize: 12, color: 'var(--look-negative, var(--brick))', borderColor: 'rgba(var(--look-rgb-negative, 193,89,47),0.35)' }}
        onClick={() => setConfirming(true)}
      >
        {isOwner ? `Remove ${collaboratorName || 'collaborator'} from this search` : 'Leave this search'}
      </button>
      <Sheet
        open={confirming}
        onClose={() => !working && setConfirming(false)}
        size="compact"
        title={isOwner ? `Remove ${collaboratorName || 'collaborator'}?` : 'Leave this search?'}
      >
        <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', margin: '0 0 16px', lineHeight: 1.5 }}>
          {isOwner
            ? "They'll lose access to this shared search and its homes. Your search and home data will not be deleted."
            : "You'll lose access to the shared homes and search. This won't delete the search for the other person."}
        </p>
        {error && <p style={{ fontSize: 12, color: 'var(--look-negative, var(--brick))', margin: '0 0 10px' }}>{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setConfirming(false)} disabled={working}>
            Cancel
          </button>
          <button
            type="button"
            className="hh-btn"
            style={{ background: 'var(--look-negative, var(--brick))', borderColor: 'var(--look-negative, var(--brick))' }}
            onClick={act}
            disabled={working}
          >
            {working ? 'Working…' : (isOwner ? 'Remove' : 'Leave search')}
          </button>
        </div>
      </Sheet>
    </>
  );
}
