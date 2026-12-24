// next/font/google without the network (NEXT_FONT_GOOGLE_MOCKED_RESPONSES, Next's own test hook): any Google Fonts CSS
// URL gets one placeholder @font-face; the "font file" is then the URL's own bytes (no fetch). The page renders in
// the fallback font — enough for a harness that never looks at the screen.
'use strict';
const css = (url) => {
  const family = decodeURIComponent((/family=([^:&]+)/.exec(url) ?? [, 'Mock'])[1]).replace(/\+/g, ' ');
  return `@font-face {\n  font-family: '${family}';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(https://fonts.gstatic.invalid/mock.woff2) format('woff2');\n}\n`;
};
module.exports = new Proxy({}, { get: (_t, url) => (typeof url === 'string' && /^https:\/\/fonts\.googleapis\.com\//.test(url) ? css(url) : undefined) });
