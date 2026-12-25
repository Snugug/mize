/**
 * Composite Material Symbols Rounded icons:
 * - Bottom-right corner badges (`book-download`, `book-attach`, `book-clip`) hanging slightly
 *   off the right side of `menu_book` so the top and middle page lines stay untouched.
 * - Flush solid bookmark-ribbon variants (`book-bookmark-left`, `book-bookmark-right`) using
 *   the exact bookmark ribbon subpath from Material Symbols `book.svg` with zero padding.
 */
import attachFileSvg from '@material-symbols/svg-400/rounded/attach_file.svg?raw';
import contentCutSvg from '@material-symbols/svg-400/rounded/content_cut.svg?raw';
import downloadSvg from '@material-symbols/svg-400/rounded/download.svg?raw';
import menuBookSvg from '@material-symbols/svg-400/rounded/menu_book.svg?raw';

export type RecipeIconName =
  | 'book-download'
  | 'book-attach'
  | 'book-clip'
  | 'book-bookmark-left'
  | 'book-bookmark-right';

function extractPathD(rawSvg: string): string {
  const match = /\bd="([^"]+)"/.exec(rawSvg);
  return match ? match[1] : '';
}

const BOOK_D = extractPathD(menuBookSvg);
const DOWNLOAD_D = extractPathD(downloadSvg);
const ATTACH_D = extractPathD(attachFileSvg);
const CUT_D = extractPathD(contentCutSvg);

// Exact bookmark ribbon geometry from Material Symbols Rounded `book.svg`
const BOOK_RIBBON_D =
  'M486-820h194v241q0 8-7.5 12.5t-15.5.5l-60-35q-7.1-4-14.55-4-7.45 0-14.45 4l-60 35q-8 4-15-.5t-7-12.5v-241Z';

interface BottomBadgeSpec {
  d: string;
  badgeTransform: string;
  boldStroke: number;
  cutout: string;
}

function buildBottomBadgeSvg(spec: BottomBadgeSpec): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
    `<defs>` +
    `<mask id="__MASK_ID__">` +
    `<rect x="0" y="-960" width="960" height="960" fill="white"/>` +
    spec.cutout +
    `</mask>` +
    `</defs>` +
    `<g mask="url(#__MASK_ID__)" transform="translate(-24,-52) scale(0.90)">` +
    `<path d="${BOOK_D}"/>` +
    `</g>` +
    `<g transform="${spec.badgeTransform}">` +
    `<path d="${spec.d}" stroke="currentColor" stroke-width="${spec.boldStroke}" stroke-linejoin="round" stroke-linecap="round"/>` +
    `</g>` +
    `</svg>`
  );
}

function buildBookmarkBookSvg(ribbonTransform: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
    `<path d="${BOOK_D}"/>` +
    `<g transform="${ribbonTransform}">` +
    `<path d="${BOOK_RIBBON_D}"/>` +
    `</g>` +
    `</svg>`
  );
}

export const COMPOSITE_BOOK_SVGS: Record<RecipeIconName, string> = {
  'book-download': buildBottomBadgeSvg({
    d: DOWNLOAD_D,
    badgeTransform: 'translate(480,14) scale(0.57)',
    boldStroke: 18,
    cutout:
      '<rect x="542" y="-445" width="418" height="445" rx="64" fill="black"/>',
  }),
  'book-attach': buildBottomBadgeSvg({
    d: ATTACH_D,
    badgeTransform: 'translate(544,-4) scale(0.49)',
    boldStroke: 20,
    cutout:
      '<rect x="608" y="-448" width="352" height="448" rx="64" fill="black"/>',
  }),
  'book-clip': buildBottomBadgeSvg({
    d: CUT_D,
    badgeTransform: 'translate(520,-6) scale(0.49)',
    boldStroke: 18,
    cutout:
      '<rect x="534" y="-448" width="426" height="448" rx="64" fill="black"/>',
  }),
  'book-bookmark-left': buildBookmarkBookSvg('translate(-310,50)'),
  'book-bookmark-right': buildBookmarkBookSvg('translate(115,52)'),
};
