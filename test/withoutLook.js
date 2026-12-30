// globals.css with each var(--look-x, value) reduced to that value: the colour's
// original job, which tests name. What shows is the value in src/styles/look.css.
const LOOK = /var\(--look-[a-z-]+, ((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/;
export function withoutLook(css) {
  let out = css;
  while (LOOK.test(out)) out = out.replace(new RegExp(LOOK.source, 'g'), '$1');
  return out;
}
