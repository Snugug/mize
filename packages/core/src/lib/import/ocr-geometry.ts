/**
 * Scale-invariant horizontal band, vertical column, bounding-box tightening,
 * and tall-portrait splitting geometry for Prompt API Scan OCR (`ocr-tiles.ts`).
 */
import {
  type DocumentBackground,
  estimateDocumentBackground,
  findTrimmedContentRect,
  hasTextInk,
  isInkPixel,
  type PixelRect,
  padRect,
} from './ocr-background';

export {
  type DocumentBackground,
  estimateDocumentBackground,
  findTrimmedContentRect,
  hasTextInk,
  isInkPixel,
  type PixelRect,
  padRect,
};

export function findHorizontalBands(
  data: Uint8ClampedArray,
  width: number,
  pageHeight: number,
  rect: PixelRect,
  inkThreshold: number,
): PixelRect[] {
  const minGapPx = Math.max(12, Math.round(pageHeight * 0.022));
  const minBandH = Math.max(6, Math.round(pageHeight * 0.008));
  const shortLineMaxH = Math.max(18, Math.round(pageHeight * 0.03));
  const doubleSpaceMergeGap = Math.max(24, Math.round(pageHeight * 0.048));
  const rowNoiseMax = Math.max(2, Math.floor(rect.w * 0.0025));

  const rawBands: PixelRect[] = [];
  let inBand = false;
  let bandStart = rect.y;
  let gapLen = 0;

  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, y, inkThreshold)) ink += 1;
    }
    if (ink > rowNoiseMax) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
      }
      gapLen = 0;
    } else if (inBand) {
      gapLen += 1;
      if (gapLen >= minGapPx) {
        rawBands.push({
          x: rect.x,
          y: bandStart,
          w: rect.w,
          h: y - gapLen - bandStart + 1,
        });
        inBand = false;
        gapLen = 0;
      }
    }
  }
  if (inBand) {
    rawBands.push({
      x: rect.x,
      y: bandStart,
      w: rect.w,
      h: rect.y + rect.h - bandStart,
    });
  }

  const textBands = rawBands.filter(
    (b) => b.h >= minBandH && hasTextInk(data, width, pageHeight, b, inkThreshold),
  );

  // Merge consecutive short single-line bands separated by typical double-spacing
  const merged: PixelRect[] = [];
  for (const band of textBands) {
    const prev = merged.at(-1);
    const gap = prev ? band.y - (prev.y + prev.h) : Infinity;
    if (prev && band.h <= shortLineMaxH && gap <= doubleSpaceMergeGap) {
      prev.h = band.y + band.h - prev.y;
    } else {
      merged.push({ ...band });
    }
  }
  return merged;
}

export function findVerticalColumns(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  inkThreshold: number,
): PixelRect[] {
  const minGapPx = Math.max(14, Math.round(rect.w * 0.022));
  const colNoiseMax = Math.max(1, Math.floor(rect.h * 0.004));
  const cols: PixelRect[] = [];
  let inCol = false;
  let colStart = rect.x;
  let gapLen = 0;

  for (let x = rect.x; x < rect.x + rect.w; x++) {
    let ink = 0;
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      if (isInkPixel(data, width, x, y, inkThreshold)) ink += 1;
    }
    if (ink > colNoiseMax) {
      if (!inCol) {
        inCol = true;
        colStart = x;
      }
      gapLen = 0;
    } else if (inCol) {
      gapLen += 1;
      if (gapLen >= minGapPx) {
        cols.push({
          x: colStart,
          y: rect.y,
          w: x - gapLen - colStart + 1,
          h: rect.h,
        });
        inCol = false;
        gapLen = 0;
      }
    }
  }
  if (inCol) {
    cols.push({
      x: colStart,
      y: rect.y,
      w: rect.x + rect.w - colStart,
      h: rect.h,
    });
  }
  return cols.filter((col) => col.w >= Math.max(48, Math.round(rect.w * 0.14)));
}

export function tightenBounds(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  inkThreshold: number,
): PixelRect | null {
  let top = rect.y;
  while (top < rect.y + rect.h) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, top, inkThreshold)) ink += 1;
    }
    if (ink > 1) break;
    top += 1;
  }
  let bot = rect.y + rect.h - 1;
  while (bot > top) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, bot, inkThreshold)) ink += 1;
    }
    if (ink > 1) break;
    bot -= 1;
  }
  let left = rect.x;
  while (left < rect.x + rect.w) {
    let ink = 0;
    for (let y = top; y <= bot; y++) {
      if (isInkPixel(data, width, left, y, inkThreshold)) ink += 1;
    }
    if (ink > 1) break;
    left += 1;
  }
  let right = rect.x + rect.w - 1;
  while (right > left) {
    let ink = 0;
    for (let y = top; y <= bot; y++) {
      if (isInkPixel(data, width, right, y, inkThreshold)) ink += 1;
    }
    if (ink > 1) break;
    right -= 1;
  }
  const height = bot - top + 1;
  const w = right - left + 1;
  return height >= 8 && w >= 16 ? { x: left, y: top, w, h: height } : null;
}

/**
 * Splits a tall single-column portrait page (`h / w > 1.7`) at the cleanest
 * low-ink horizontal row near its vertical midpoint so each tile stays close
 * to square without distorting text or slicing through a line.
 */
export function splitTallSingleColumn(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  inkThreshold: number,
): PixelRect[] {
  if (rect.h / Math.max(1, rect.w) <= 1.7) return [rect];
  const minY = rect.y + Math.round(rect.h * 0.35);
  const maxY = rect.y + Math.round(rect.h * 0.65);
  const midY = rect.y + Math.round(rect.h * 0.5);

  let bestY = -1;
  let bestScore = Infinity;
  for (let y = minY; y <= maxY; y++) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, y, inkThreshold)) ink += 1;
    }
    const score = ink + Math.abs(y - midY) * 0.02;
    if (score < bestScore) {
      bestScore = score;
      bestY = y;
    }
  }
  if (bestY <= rect.y + 20 || bestY >= rect.y + rect.h - 20) return [rect];
  return [
    { x: rect.x, y: rect.y, w: rect.w, h: bestY - rect.y },
    { x: rect.x, y: bestY, w: rect.w, h: rect.y + rect.h - bestY },
  ];
}
