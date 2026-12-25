/**
 * Composite Material Symbols Rounded icons: `menu_book` with a corner badge
 * (`download`, `attach_file` bottom-right/top-right, or `content_cut`) using
 * clean quadrant `<mask>` knockouts matching `captive_portal` / `travel_explore`
 * negative-space geometry and matched optical stroke weights.
 */
import attachFileSvg from '@material-symbols/svg-400/rounded/attach_file.svg?raw';
import contentCutSvg from '@material-symbols/svg-400/rounded/content_cut.svg?raw';
import downloadSvg from '@material-symbols/svg-400/rounded/download.svg?raw';
import menuBookSvg from '@material-symbols/svg-400/rounded/menu_book.svg?raw';

export type RecipeIconName =
  | 'book-download'
  | 'book-attach'
  | 'book-attach-top'
  | 'book-clip';

function extractPathD(rawSvg: string): string {
  const match = /\bd="([^"]+)"/.exec(rawSvg);
  return match ? match[1] : '';
}

const BOOK_D = extractPathD(menuBookSvg);
const DOWNLOAD_D = extractPathD(downloadSvg);
const ATTACH_D = extractPathD(attachFileSvg);
const CUT_D = extractPathD(contentCutSvg);

interface CompositeSpec {
  d: string;
  bookTransform: string;
  badgeTransform: string;
  boldStroke: number;
  cutout: string;
}

function buildCompositeBookSvg(spec: CompositeSpec): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
    `<defs>` +
    `<mask id="__MASK_ID__">` +
    `<rect x="0" y="-960" width="960" height="960" fill="white"/>` +
    spec.cutout +
    `</mask>` +
    `</defs>` +
    `<g mask="url(#__MASK_ID__)" transform="${spec.bookTransform}">` +
    `<path d="${BOOK_D}"/>` +
    `</g>` +
    `<g transform="${spec.badgeTransform}">` +
    `<path d="${spec.d}" stroke="currentColor" stroke-width="${spec.boldStroke}" stroke-linejoin="round" stroke-linecap="round"/>` +
    `</g>` +
    `</svg>`
  );
}

export const COMPOSITE_BOOK_SVGS: Record<RecipeIconName, string> = {
  'book-download': buildCompositeBookSvg({
    d: DOWNLOAD_D,
    bookTransform: 'translate(0,-42)',
    badgeTransform: 'translate(442,-20) scale(0.58)',
    boldStroke: 18,
    cutout:
      '<rect x="502" y="-500" width="458" height="500" rx="72" fill="black"/>',
  }),
  'book-attach': buildCompositeBookSvg({
    d: ATTACH_D,
    bookTransform: 'translate(0,-42)',
    badgeTransform: 'translate(495,-36) scale(0.50)',
    boldStroke: 20,
    cutout:
      '<rect x="558" y="-510" width="402" height="510" rx="72" fill="black"/>',
  }),
  'book-attach-top': buildCompositeBookSvg({
    d: ATTACH_D,
    bookTransform: 'translate(0,42)',
    badgeTransform: 'translate(498,-456) scale(0.50)',
    boldStroke: 20,
    cutout:
      '<rect x="545" y="-960" width="415" height="512" rx="72" fill="black"/>',
  }),
  'book-clip': buildCompositeBookSvg({
    d: CUT_D,
    bookTransform: 'translate(0,-42)',
    badgeTransform: 'translate(466,-36) scale(0.50)',
    boldStroke: 18,
    cutout:
      '<rect x="484" y="-510" width="476" height="510" rx="72" fill="black"/>',
  }),
};
