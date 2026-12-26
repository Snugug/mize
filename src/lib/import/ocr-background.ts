/**
 * Luminance-histogram background estimation and adaptive ink detection for
 * scale- and lighting-invariant document layout analysis (`ocr-geometry.ts`).
 */

const TILE_PAD_RATIO = 0.01;
const MIN_TILE_PAD = 8;
const MAX_TILE_PAD = 20;

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DocumentBackground {
  isDocument: boolean;
  bgLum: number;
  inkThreshold: number;
}

/**
 * Estimates whether an image is a light/paper document page vs. a natural
 * photo by locating the dominant light background peak in the luminance
 * histogram and deriving an adaptive ink threshold relative to paper brightness.
 */
export function estimateDocumentBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): DocumentBackground {
  const hist = new Int32Array(256);
  const step = Math.max(2, Math.round(Math.min(width, height) / 240));
  let total = 0;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const lum = Math.round(
        0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2],
      );
      hist[lum] += 1;
      total += 1;
    }
  }
  if (total === 0) {
    return { isDocument: false, bgLum: 255, inkThreshold: 205 };
  }

  let bestPeak = 250;
  let bestScore = -1;
  for (let l = 135; l <= 255; l++) {
    let sum = 0;
    for (let d = -4; d <= 4; d++) {
      const b = l + d;
      if (b >= 0 && b <= 255) sum += hist[b];
    }
    if (sum > bestScore) {
      bestScore = sum;
      bestPeak = l;
    }
  }

  const paperFloor = Math.max(110, bestPeak - 42);
  let paperPixels = 0;
  for (let l = paperFloor; l <= 255; l++) paperPixels += hist[l];
  const paperRatio = paperPixels / total;

  const isDocument = bestPeak >= 145 && paperRatio >= 0.58;
  const inkThreshold = Math.max(
    60,
    Math.min(bestPeak - 38, Math.round(bestPeak * 0.8)),
  );
  return { isDocument, bgLum: bestPeak, inkThreshold };
}

export function isInkPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  inkThreshold: number,
): boolean {
  const idx = (y * width + x) * 4;
  const lum =
    0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  return lum < inkThreshold;
}

export function findTrimmedContentRect(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  inkThreshold: number,
): PixelRect | null {
  const rowCounts = new Int32Array(height);
  const colCounts = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    let rc = 0;
    for (let x = 0; x < width; x++) {
      if (isInkPixel(data, width, x, y, inkThreshold)) {
        rc += 1;
        colCounts[x] += 1;
      }
    }
    rowCounts[y] = rc;
  }

  const minRowInk = Math.max(2, Math.floor(width * 0.003));
  const minColInk = Math.max(2, Math.floor(height * 0.003));
  let top = 0;
  while (top < height && rowCounts[top] < minRowInk) top += 1;
  if (top >= height) return null;

  let bottom = height - 1;
  while (bottom > top && rowCounts[bottom] < minRowInk) bottom -= 1;
  let left = 0;
  while (left < width && colCounts[left] < minColInk) left += 1;
  let right = width - 1;
  while (right > left && colCounts[right] < minColInk) right -= 1;

  const pad = Math.min(
    MAX_TILE_PAD,
    Math.max(MIN_TILE_PAD, Math.round(Math.min(width, height) * TILE_PAD_RATIO)),
  );
  const x = Math.max(0, left - pad);
  const y = Math.max(0, top - pad);
  return {
    x,
    y,
    w: Math.min(width, right + pad + 1) - x,
    h: Math.min(height, bottom + pad + 1) - y,
  };
}

export function hasTextInk(
  data: Uint8ClampedArray,
  width: number,
  pageHeight: number,
  rect: PixelRect,
  inkThreshold: number,
): boolean {
  const minRowPx = Math.max(4, Math.round(width * 0.006));
  const minInkRows = Math.max(5, Math.round(pageHeight * 0.0055));
  const minTotalInk = Math.max(100, Math.round(width * pageHeight * 0.00013));
  let inkPixels = 0;
  let inkRows = 0;

  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let rowInk = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, y, inkThreshold)) rowInk += 1;
    }
    if (rowInk >= minRowPx) inkRows += 1;
    inkPixels += rowInk;
  }
  return inkRows >= minInkRows && inkPixels >= minTotalInk;
}

export function padRect(
  rect: PixelRect,
  maxW: number,
  maxH: number,
): PixelRect {
  const pad = Math.min(
    MAX_TILE_PAD,
    Math.max(MIN_TILE_PAD, Math.round(Math.min(maxW, maxH) * TILE_PAD_RATIO)),
  );
  const x = Math.max(0, rect.x - pad);
  const y = Math.max(0, rect.y - pad);
  const right = Math.min(maxW, rect.x + rect.w + pad);
  const bottom = Math.min(maxH, rect.y + rect.h + pad);
  return { x, y, w: right - x, h: bottom - y };
}
