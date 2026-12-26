/**
 * Composite Material Symbols Rounded icon for "Download Recipe":
 * `menu_book` with the solid bookmark ribbon from `book.svg` flush over the top-left page.
 */
import menuBookSvg from '@material-symbols/svg-400/rounded/menu_book.svg?raw';

function extractPathD(rawSvg: string): string {
  const match = /\bd="([^"]+)"/.exec(rawSvg);
  return match ? match[1] : '';
}

const BOOK_D = extractPathD(menuBookSvg);

// Exact bookmark ribbon geometry from Material Symbols Rounded `book.svg`
const BOOK_RIBBON_D =
  'M486-820h194v241q0 8-7.5 12.5t-15.5.5l-60-35q-7.1-4-14.55-4-7.45 0-14.45 4l-60 35q-8 4-15-.5t-7-12.5v-241Z';

export const BOOK_BOOKMARK_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
  `<path d="${BOOK_D}"/>` +
  `<g transform="translate(-310,50)">` +
  `<path d="${BOOK_RIBBON_D}"/>` +
  `</g>` +
  `</svg>`;
