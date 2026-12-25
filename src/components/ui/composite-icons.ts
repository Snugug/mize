/**
 * Composite Material Symbols Rounded icons: `menu_book` with a bottom-right corner badge
 * (`download`, `attach_file`, or `content_cut`) using transparent `<mask>` knockout padding
 * matching `captive_portal` / `travel_explore` negative-space geometry.
 */
import attachFileSvg from '@material-symbols/svg-400/rounded/attach_file.svg?raw';
import contentCutSvg from '@material-symbols/svg-400/rounded/content_cut.svg?raw';
import downloadSvg from '@material-symbols/svg-400/rounded/download.svg?raw';
import menuBookSvg from '@material-symbols/svg-400/rounded/menu_book.svg?raw';

export type RecipeIconName = 'book-download' | 'book-attach' | 'book-clip';

function extractPathD(rawSvg: string): string {
  const match = /\bd="([^"]+)"/.exec(rawSvg);
  return match ? match[1] : '';
}

const BOOK_D = extractPathD(menuBookSvg);
const DOWNLOAD_D = extractPathD(downloadSvg);
const ATTACH_D = extractPathD(attachFileSvg);
const CUT_D = extractPathD(contentCutSvg);

interface BadgeSpec {
  d: string;
  transform: string;
  haloStroke: number;
  innerCutout?: string;
}

function buildCompositeBookSvg(spec: BadgeSpec): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
    `<defs>` +
    `<mask id="__MASK_ID__">` +
    `<rect x="0" y="-960" width="960" height="960" fill="white"/>` +
    `<g transform="${spec.transform}">` +
    (spec.innerCutout ?? '') +
    `<path d="${spec.d}" fill="black" stroke="black" stroke-width="${spec.haloStroke}" stroke-linejoin="round" stroke-linecap="round"/>` +
    `</g>` +
    `</mask>` +
    `</defs>` +
    `<g mask="url(#__MASK_ID__)" transform="translate(-18,-54) scale(0.96)">` +
    `<path d="${BOOK_D}"/>` +
    `</g>` +
    `<g transform="${spec.transform}">` +
    `<path d="${spec.d}"/>` +
    `</g>` +
    `</svg>`
  );
}

export const COMPOSITE_BOOK_SVGS: Record<RecipeIconName, string> = {
  'book-download': buildCompositeBookSvg({
    d: DOWNLOAD_D,
    transform: 'translate(476,-30) scale(0.54)',
    haloStroke: 250,
  }),
  'book-attach': buildCompositeBookSvg({
    d: ATTACH_D,
    transform: 'translate(514,-44) scale(0.47)',
    haloStroke: 260,
    innerCutout:
      '<rect x="280" y="-820" width="400" height="690" rx="200" fill="black"/>',
  }),
  'book-clip': buildCompositeBookSvg({
    d: CUT_D,
    transform: 'translate(502,-46) scale(0.47)',
    haloStroke: 260,
    innerCutout:
      '<circle cx="230" cy="-730" r="145" fill="black"/>' +
      '<circle cx="230" cy="-230" r="145" fill="black"/>',
  }),
};
