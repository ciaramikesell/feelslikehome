'use client';

import { Car, Check, Minus, X } from 'lucide-react';
import { destinationState } from '@/lib/personalDestinations';

// Package 6: this buyer's own places, one compact row each: the estimated
// drive, their limit, and whether it is met. Unknown is never a miss. The
// rows come from the same session results Match scores, so the two agree.
// Private to the signed-in participant: only their own page ever has the list.
const STATUS = {
  met: { tone: 'met', text: 'Met', icon: <Check size={13} aria-hidden="true" /> },
  not_met: { tone: 'missed', text: 'Not met', icon: <X size={13} aria-hidden="true" /> },
  unknown: { tone: 'unknown', text: 'Unknown', icon: <Minus size={13} aria-hidden="true" /> },
  pending: { tone: 'unknown', text: 'Unknown', icon: <Minus size={13} aria-hidden="true" /> },
  info: { tone: 'neutral', text: 'For reference', icon: null },
};

// Why a drive time is missing, in the buyer's words (never "No").
export function destinationNote(result) {
  const status = result?.status;
  if (!status || status === 'idle' || status === 'loading') return 'Calculating…';
  if (status === 'home_unestablished') return 'Address not confirmed';
  if (status === 'destination_invalid') return 'Check the address';
  if (status === 'destination_ambiguous') return 'Add a city or ZIP';
  if (status === 'home_invalid' || status === 'home_ambiguous') return 'Home address unclear';
  if (status === 'no_route') return 'No drive route';
  return 'Not available';
}

export function destinationRow(destination, result) {
  const state = destinationState(destination, result);
  return {
    id: destination.id,
    label: destination.label,
    minutes: state.minutes,
    limit: state.limit,
    status: state.status,
    note: state.minutes == null ? destinationNote(result) : null,
  };
}

export default function HomeDestinations({ destinations = [], getState, title = 'Your places' }) {
  if (!destinations.length || !getState) return null;
  const rows = destinations.map((destination) => destinationRow(destination, getState(destination)));
  return <section className="flh-hf-block flh-destinations" aria-labelledby="flh-destinations-title">
    <div className="flh-destinations-head">
      <h3 id="flh-destinations-title" className="flh-hf-block-title"><Car size={15} aria-hidden="true" /> {title}</h3>
      <small>Estimated drive · only you see these</small>
    </div>
    <ul className="flh-destinations-list">
      {rows.map((row) => {
        const status = STATUS[row.status];
        return <li key={row.id} className="flh-destination-row" data-status={row.status}>
          <span className="flh-destination-name">{row.label}</span>
          <span className="flh-destination-time">
            {row.minutes != null ? <strong className="hh-mono">{row.minutes} min</strong> : <span className="flh-destination-note">{row.note}</span>}
            {row.limit != null && <>{' '}<small>limit {row.limit} min</small></>}
          </span>
          <span className={`flh-mc2-state is-${status.tone}`}>{status.icon}{status.text}</span>
        </li>;
      })}
    </ul>
  </section>;
}
