// globals.css as every screen without the VNext look renders it: var(--look-x, value)
// is its fallback wherever src/styles/vnext-look.css does not apply.
const LOOK = /var\(--look-[a-z-]+, ((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/;
export function withoutLook(css) {
  let out = css;
  while (LOOK.test(out)) out = out.replace(new RegExp(LOOK.source, 'g'), '$1');
  return out;
}
