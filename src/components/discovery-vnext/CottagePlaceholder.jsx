// PLACEHOLDER ARTWORK. The founder is exporting the approved cottage from Figma.
// This stand-in keeps the same 260 × 218 viewport and named layers (Garden edges,
// Stepping-stone path, Warm windows), so the exports can replace it without
// touching a screen. Do not release it.
//
// One cottage marks progress; its layers are scenery, never a claim about what
// the person asked for. Decorative, so hidden from assistive technology.

const INK = 'var(--flh-color-forest)';
const LEAF = '#8FB08F';
const STONE = '#E5DCC8';

const Leaves = ({ x, flip = false }) => (
  <g transform={`translate(${x} 158)${flip ? ' scale(-1 1)' : ''}`} fill={LEAF} stroke={INK} strokeWidth="2" strokeLinejoin="round">
    <path d="M12 24V-10" fill="none" />
    <path d="M12 6C2 6-2-2-2-8 8-8 12 0 12 6ZM12-4C22-4 26-12 26-18 16-18 12-10 12-4ZM12 16C22 16 26 8 26 2 16 2 12 10 12 16Z" />
    <path d="M22 24c-2-10 12-14 15-6 10-3 14 6 10 6Z" />
  </g>
);

const Window = ({ x, y, width, height }) => (
  <g stroke={INK} strokeWidth="2.5" strokeLinejoin="round">
    <rect x={x} y={y} width={width} height={height} rx="2" fill="#CFE0E4" />
    <rect className="vn-cottage-light" x={x} y={y} width={width} height={height} rx="2" fill="var(--flh-color-honey)" />
    <path d={`M${x + width / 2} ${y}v${height}M${x} ${y + height / 2}h${width}`} fill="none" strokeWidth="2" />
  </g>
);

// `stage`: 1 the bare cottage … 5 everything, windows lit. `reveal` fades the
// windows from unlit to warm once (vnext.css), unless reduced motion is on.
export default function CottagePlaceholder({ stage = 1, reveal = false, className = '' }) {
  return (
    <svg className={`vn-cottage ${className}`} viewBox="0 0 260 218" aria-hidden="true" focusable="false" data-placeholder="cottage" data-lit={stage >= 5 ? 'true' : undefined} data-reveal={reveal ? 'true' : undefined}>
      {stage >= 3 && <path d="M36 96C30 52 84 34 128 40c50-8 100 8 98 58 8 44-20 72-96 72S28 142 36 96Z" fill="#CFE2EE" />}
      {stage >= 2 && <path d="M18 184c10-22 54-28 112-28s104 8 112 28c-6 20-54 28-112 28S22 204 18 184Z" fill="#DCE6CF" />}
      {stage >= 4 && <circle cx="212" cy="52" r="12" fill="var(--flh-color-honey)" stroke={INK} strokeWidth="2.5" />}
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round">
        <path d="M172 90V34h18v72z" fill="#D9785A" />
        <path d="M74 104 128 52l54 52v76H74Z" fill="#FBF1DC" />
        <path d="M128 40 60 108l10 8 58-56 58 56 10-8Z" fill="#CF6A4C" />
        <path d="M140 180v-44a14 14 0 0 1 28 0v44Z" fill="#E5A64B" />
      </g>
      <circle cx="162" cy="160" r="2" fill={INK} />
      <Window x={118} y={84} width={20} height={22} />
      {stage >= 2 && <Window x={86} y={132} width={38} height={26} />}
      {stage >= 3 && <path d="M82 132l6-14h34l6 14Z" fill="#CF6A4C" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />}
      {stage >= 3 && <g data-layer="garden-edges"><Leaves x={34} /><Leaves x={232} flip /></g>}
      {stage >= 4 && (
        <g data-layer="stepping-stone-path" fill={STONE} stroke={INK} strokeWidth="2">
          <ellipse cx="156" cy="188" rx="14" ry="4" /><ellipse cx="144" cy="197" rx="15" ry="4.5" /><ellipse cx="128" cy="207" rx="17" ry="5" />
        </g>
      )}
    </svg>
  );
}
