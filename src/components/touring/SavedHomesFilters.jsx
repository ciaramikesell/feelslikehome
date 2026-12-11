'use client';

// Saved Homes filters (The Touring Experience, D1; spec §3.3, frame 1).
// One row of view buttons with personal counts. Membership and counts come
// from touringLifecycle.js and read only the caller's own state.
import { TOURING_VIEWS } from '@/lib/touringLifecycle';
import './touring.css';

export default function SavedHomesFilters({ view, counts, onChange }) {
  return (
    <nav className="tx-filters" aria-label="Filter saved homes">
      <ul role="list">
        {TOURING_VIEWS.map((option) => {
          const on = option.key === view;
          return (
            <li key={option.key}>
              <button
                type="button" className="tx-filter" aria-pressed={on}
                aria-label={`${option.label}, ${counts?.[option.key] ?? 0} ${counts?.[option.key] === 1 ? 'home' : 'homes'}`}
                onClick={() => onChange(option.key)}
              >
                <span>{option.label}</span>
                <span className="tx-filter-count" aria-hidden="true">{counts?.[option.key] ?? 0}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
