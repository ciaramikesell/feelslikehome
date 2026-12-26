'use client';

import { homePersonalityView } from '@/lib/homeDiscoveryVNextPersonality';
import CottagePlaceholder from './CottagePlaceholder';

// A saved Home Personality, on the reveal and in My Vision. The words are there
// from the first paint; only the windows' light fades in. null for a result this
// version does not know.
export default function PersonalityCard({ personality, reveal = false, titleRef, as: Title = 'h2', children }) {
  const view = homePersonalityView(personality);
  if (!view) return null;
  return (
    <section className="vn-personality" data-neutral={view.neutral || undefined} data-reveal={reveal || undefined} data-reveal-page={Title === 'h1' || undefined} aria-labelledby="vn-personality">
      <div className="vn-personality-art"><CottagePlaceholder stage={5} reveal={reveal} /></div>
      <div>
        <p className="vn-eyebrow">{view.neutral ? 'Your home vision' : 'Your home personality'}</p>
        <Title id="vn-personality" ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{view.title}</Title>
        <p className="vn-narrative">{view.narrative}</p>
        {view.themes.length > 0 && <ul className="vn-themes" aria-label="Your themes">{view.themes.map((label) => <li key={label}>{label}</li>)}</ul>}
        {children}
      </div>
    </section>
  );
}
