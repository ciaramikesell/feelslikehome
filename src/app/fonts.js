import localFont from 'next/font/local';

// Self-hosted Bricolage Grotesque, Figtree and Fraunces (SIL Open Font License 1.1; the
// licence texts sit beside the files in src/fonts). Latin subset, variable.
// The weight ranges match what V9 and Touring requested from Google Fonts
// (Bricolage 500–700 with optical sizing, Figtree 400–700), so their screens
// render the same. preload is off: a file downloads only on screens whose styles
// use it. No request leaves FLH's own domain for fonts.
//
// The export names become the @font-face family names, and CSS family names
// match without case, so they must never be a real family name ('Figtree').
export const foundationDisplayFace = localFont({
  src: '../fonts/BricolageGrotesque-latin-opsz-wght.woff2',
  weight: '500 700',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--flh-font-bricolage',
});

export const foundationBodyFace = localFont({
  src: '../fonts/Figtree-latin-wght.woff2',
  weight: '400 700',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--flh-font-figtree',
});

// The wordmark only, never headings or text.
export const wordmarkFace = localFont({
  src: '../fonts/Fraunces-latin-opsz-wght.woff2',
  weight: '500 700',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--flh-font-fraunces',
});
