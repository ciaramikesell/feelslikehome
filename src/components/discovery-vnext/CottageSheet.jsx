// Development-only: every stage of the Discovery cottage on one sheet, for review.
import Cottage from './Cottage';

const STAGES = [
  ['The Basics', 'The cottage', 'var(--flh-color-powder)'],
  ['Your Life', 'Bay window, roof tiles, lawn', 'var(--vn-sage)'],
  ['Selections', 'Garden and sky', 'var(--flh-color-powder)'],
  ['Rank Priorities', 'Path and sun', 'var(--flh-color-powder)'],
  ['Home Personality', 'Windows lit', 'var(--flh-color-honey)'],
];

export default function CottageSheet() {
  return (
    <main className="vn flh-foundation" data-page data-cottage-sheet style={{ padding: 40, width: 1720, background: 'var(--flh-color-cream)' }}>
      <h1 style={{ margin: 0, fontSize: 34 }}>One cottage, five stages</h1>
      <ol style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 20, marginTop: 24 }}>
        {STAGES.map(([name, note, background], index) => (
          <li key={name}>
            <div style={{ padding: 22, borderRadius: 14, background }}><Cottage stage={index + 1} /></div>
            <p style={{ marginTop: 12, fontWeight: 600, fontSize: 18 }}>{index + 1}. {name}</p><p>{note}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
