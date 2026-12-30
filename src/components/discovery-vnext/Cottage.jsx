// The Home Discovery cottage: original vector artwork drawn for the app from the
// approved Figma frames (the file itself was never exported). One house on one
// 260 × 218 viewport; each stage only adds layers, so nothing shifts between
// screens. Plain shapes, no image, font or filter to load.
//
// The layers are scenery and mark progress, never a claim about what the person
// asked for. Decorative, so hidden from assistive technology.

const INK = 'var(--flh-color-forest, #183F33)';
const SUN = 'var(--flh-color-honey, #F0C681)';
const GLOW = '#FFD985'; // brighter than honey, which is behind the reveal
const GLASS = '#CFE3EA';
const WALL = '#F7ECD8';
const TRIM = '#FFFDF8';
const TILE = '#CD6E50';
const TILE_LIGHT = '#E3906F';
const SEAM = '#9C4630';
const STONE = '#EBDCC6';
const LEAF = '#8DAE8C';
const BUSH = '#A3BD98';

// Daytime glass, and the evening light that fades in over it (vnext.css).
const Pane = ({ d }) => (<><path d={d} fill={GLASS} /><path className="vn-cottage-light" d={d} fill={GLOW} /></>);

const Leaf = ({ x, y, turn, size = 1 }) => <path transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`} d="M0 0C-7-4-7.5-13 0-19 7.5-13 7-4 0 0Z" fill={LEAF} />;

const Sprig = () => (
  <g>
    <path d="M0 0C0-14-3-26-9-38M-1-9C5-12 9-18 11-24M-3-20C0-24 2-29 3-33" fill="none" />
    <Leaf x={-9} y={-37} turn={-27} /><Leaf x={3} y={-29} turn={12} /><Leaf x={10} y={-21} turn={24} size={0.95} />
    <Leaf x={-5} y={-25} turn={-60} size={0.9} /><Leaf x={-1} y={-9} turn={-64} size={0.9} />
  </g>
);

function Sky() {
  return <path data-layer="sky" d="M68 172C22 160 5 122 12 86 18 56 42 58 60 34 78 9 104 6 132 11c24 4 45-5 66 2 26 10 27 36 42 54 20 24 16 62-2 82-20 22-60 28-100 28-26 0-50 1-70-5Z" fill={GLASS} />;
}

function Ground() {
  return <path data-layer="ground" d="M6 177c4-13 30-16 62-16h110c36 0 70 1 76 14 5 11-24 13-46 17-17 3-17 15-46 17-24 1-32-8-60-10-44-3-101-4-96-22Z" fill="#DCE5CC" />;
}

function House({ detailed }) {
  return (
    <g data-layer="house">
      <path d="M160 40V22h15.500v19Z" fill={TILE_LIGHT} />
      <path d="M156.5 15.500h22v7h-22Z" fill={TILE_LIGHT} />
      <path d="M49.7 88 90.4 40 134 92h70.800v75.500H49.700Z" fill={WALL} />
      <path d="M134.3 96h70v5h-68Z" fill={INK} stroke="none" opacity=".12" />
      <path d="M95 32.5 174.5 37 213 90.500H139Z" fill={TILE} />
      <path d="M139 90.500h74l-2.5 6H134.300Z" fill={TILE_LIGHT} />
      {detailed && <path d="M114 47.5 176 49.500M132 62.5 190 64.500M139 77.5 199 79.500M129 48l6 9M156 63.500l5 8M158 39l4 9" fill="none" stroke={SEAM} strokeWidth="1.6" opacity=".75" />}
      <path d="M89.7 28.4 39 90.200l6 5.600L90.5 41.6 134.3 96l4.7-5.500Z" fill={TILE_LIGHT} />
      <g strokeWidth="2">
        <path d="M75.8 94V75a14.7 14.7 0 0 1 29.4 0v19Z" fill={TRIM} />
        <Pane d="M80.2 90.500V75a10.3 10.3 0 0 1 20.6 0v15.500Z" />
        <path d="M80.2 90.500V75a10.3 10.3 0 0 1 20.6 0v15.500ZM90.5 64.700v25.800M80.2 77.500h20.6" fill="none" />
        <path d="M73.2 93.800h35v5.200h-35Z" fill={TRIM} />
      </g>
      <g strokeWidth="2">
        <path d="M148 167.500V125a17.8 17.8 0 0 1 35.6 0v42.500Z" fill={STONE} />
        <path d="M153 167.500V125a12.8 12.8 0 0 1 25.6 0v42.500Z" fill="#E7AE52" />
        <Pane d="M157.3 128v-3a8.5 8.5 0 0 1 17 0v3Z" />
        <path d="M157.3 128v-3a8.5 8.5 0 0 1 17 0v3Z" fill="none" />
        <path d="M158.5 139.500h14.500v20.500h-14.500Z" fill="none" stroke="#B37A2C" strokeWidth="1.6" />
        <circle cx="174" cy="134.6" r="1.8" fill={INK} stroke="none" />
        <path d="M148.4 167.500h34.800l4.6 5.700h-44Z" fill={STONE} />
      </g>
    </g>
  );
}

// Where the bay window will be, the first cottage has a plain one.
function PlainWindow() {
  const glass = 'M66 129h36v23H66Z';
  return (
    <g data-layer="plain-window" strokeWidth="2">
      <path d="M61.5 124.500h45v31h-45Z" fill={TRIM} /><Pane d={glass} /><path d={`${glass}M84 129v23M66 140h36`} fill="none" />
      <path d="M59 155.500h50v5H59Z" fill={TRIM} />
    </g>
  );
}

function BayWindow() {
  const glass = 'M64 131h38v21H64ZM51 127l7.5 3v20l-7.5-3.500ZM115 127l-7.5 3v20l7.5-3.500Z';
  return (
    <g data-layer="bay-window" strokeWidth="2">
      <path d="M46.2 121v35l10.8 8h51l10.8-8v-35Z" fill={STONE} />
      <Pane d={glass} />
      <path d={`${glass}M83 131v21M64 141.500h38M58.5 156v8M107.5 156v8`} fill="none" />
      <path d="M54.5 111.400h57l11.5 10.8-15.5 6.400h-49L42 122.200Z" fill={TILE_LIGHT} />
      <path d="M67.5 111.4 61 128.600M98.5 111.400l6.5 17.2" fill="none" stroke={SEAM} strokeWidth="1.6" />
    </g>
  );
}

function Garden() {
  return (
    <g data-layer="garden-edges" strokeWidth="2">
      <g transform="translate(34 176)"><Sprig /></g>
      <path d="M46 173.500c-2-7 2-12 8-12 0-8 10-10 14-4 5-6 14-2 13 5 7-1 11 6 6 10-10 3-30 3-41 1Z" fill={BUSH} />
      <g transform="translate(215 174) scale(-1 1)"><Sprig /></g>
      <path d="M192 173c-2-7 1-12 5-14 4 3 5 7 5 10 3-4 6-5 9-4 0 4-2 8-5 9-5 1-10 0-14-1ZM221 174c0-7 3-11 7-13 2 3 3 6 2 9 4-3 9-4 12-2-2 5-8 8-21 6Z" fill={BUSH} />
    </g>
  );
}

function Path() {
  return (
    <g data-layer="stepping-stone-path" fill={STONE} strokeWidth="2">
      <ellipse cx="162" cy="181" rx="15" ry="4" /><ellipse cx="149" cy="191.5" rx="16" ry="4.6" /><ellipse cx="129" cy="204" rx="18.5" ry="5.5" />
    </g>
  );
}

// `stage`: 1 the cottage, 2 a bay window, roof tiles and lawn, 3 the garden,
// 4 the path and sun, 5 the windows lit. `reveal` fades the light in once,
// unless reduced motion is on.
export default function Cottage({ stage = 1, reveal = false, className = '' }) {
  return (
    <svg className={`vn-cottage ${className}`} viewBox="0 0 260 218" aria-hidden="true" focusable="false" data-stage={stage} data-lit={stage >= 5 ? 'true' : undefined} data-reveal={reveal ? 'true' : undefined}>
      {stage >= 3 && <Sky />}
      {stage >= 2 && <Ground />}
      <g stroke={INK} strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round">
        {stage >= 4 && <circle data-layer="sun" cx="206" cy="30" r="11.5" fill={SUN} strokeWidth="2" />}
        <House detailed={stage >= 2} />
        {stage >= 2 ? <BayWindow /> : <PlainWindow />}
        {stage >= 3 && <Garden />}
        {stage >= 4 && <Path />}
      </g>
    </svg>
  );
}
