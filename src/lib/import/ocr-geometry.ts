/**
 * Pure pixel-buffer ink-density projection helpers for multi-column document
 * page layout analysis (`ocr-tiles.ts`). Zero external dependencies.
 */

const LIGHT_PIXEL_LUM = 215;
const INK_PIXEL_LUM = 205;
const TILE_PAD = 10;

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function isInkPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): boolean {
  const idx = (y * width + x) * 4;
  const lum =
    0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  return lum < INK_PIXEL_LUM;
}

export function estimateLightRatio(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  let light = 0;
  let total = 0;
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      const idx = (y * width + x) * 4;
      const lum =
        0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum > LIGHT_PIXEL_LUM) light += 1;
      total += 1;
    }
  }
  return light / Math.max(1, total);
}

export function findTrimmedContentRect(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): PixelRect | null {
  const rowCounts = new Int32Array(height);
  const colCounts = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    let rc = 0;
    for (let x = 0; x < width; x++) {
      if (isInkPixel(data, width, x, y)) {
        rc += 1;
        colCounts[x] += 1;
      }
    }
    rowCounts[y] = rc;
  }

  const minRowInk = Math.max(2, Math.floor(width * 0.002));
  const minColInk = Math.max(2, Math.floor(height * 0.002));
  let top = 0;
  while (top < height && rowCounts[top] < minRowInk) top += 1;
  if (top >= height) return null;

  let bottom = height - 1;
  while (bottom > top && rowCounts[bottom] < minRowInk) bottom -= 1;
  let left = 0;
  while (left < width && colCounts[left] < minColInk) left += 1;
  let right = width - 1;
  while (right > left && colCounts[right] < minColInk) right -= 1;

  const pad = 12;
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
  rect: PixelRect,
): boolean {
  let inkPixels = 0;
  let inkRows = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let rowInk = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, y)) rowInk += 1;
    }
    if (rowInk >= 6) inkRows += 1;
    inkPixels += rowInk;
  }
  // Thin decorative rules (1–4px tall strokes) have <= 4 dense rows
  if (rect.h < 28 && inkRows < 5) return false;
  return inkRows >= 5 && inkPixels >= 120;
}

export function findHorizontalBands(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  minGapPx: number,
): PixelRect[] {
  const rawBands: PixelRect[] = [];
  let inBand = false;
  let bandStart = rect.y;
  let gapLen = 0;

  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, y)) ink += 1;
    }
    if (ink > 2) {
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
    (b) => b.h >= 8 && hasTextInk(data, width, b),
  );

  // Merge consecutive short single-line bands separated by <= 48px (e.g. double-spaced
  // pull quotes or subtitles) so they stay one coherent block instead of many tiny tiles.
  const merged: PixelRect[] = [];
  for (const band of textBands) {
    const prev = merged.at(-1);
    const gap = prev ? band.y - (prev.y + prev.h) : Infinity;
    if (prev && band.h < 28 && gap <= 44) {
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
  minGapPx: number,
): PixelRect[] {
  const cols: PixelRect[] = [];
  let inCol = false;
  let colStart = rect.x;
  let gapLen = 0;

  for (let x = rect.x; x < rect.x + rect.w; x++) {
    let ink = 0;
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      if (isInkPixel(data, width, x, y)) ink += 1;
    }
    if (ink > 1) {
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
  return cols.filter((col) => col.w >= Math.max(60, rect.w * 0.14));
}

export function tightenBounds(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
): PixelRect | null {
  let top = rect.y;
  while (top < rect.y + rect.h) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, top)) ink += 1;
    }
    if (ink > 1) break;
    top += 1;
  }
  let bot = rect.y + rect.h - 1;
  while (bot > top) {
    let ink = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (isInkPixel(data, width, x, bot)) ink += 1;
    }
    if (ink > 1) break;
    bot -= 1;
  }
  let left = rect.x;
  while (left < rect.x + rect.w) {
    let ink = 0;
    for (let y = top; y <= bot; y++) {
      if (isInkPixel(data, width, left, y)) ink += 1;
    }
    if (ink > 1) break;
    left += 1;
  }
  let right = rect.x + rect.w - 1;
  while (right > left) {
    let ink = 0;
    for (let y = top; y <= bot; y++) {
      if (isInkPixel(data, width, right, y)) ink += 1;
    }
    if (ink > 1) break;
    right -= 1;
  }
  const height = bot - top + 1;
  const w = right - left + 1;
  return height >= 10 && w >= 20 ? { x: left, y: top, w, h: height } : null;
}

export function padRect(
  rect: PixelRect,
  maxW: number,
  maxH: number,
): PixelRect {
  const x = Math.max(0, rect.x - TILE_PAD);
  const y = Math.max(0, rect.y - TILE_PAD);
  const right = Math.min(maxW, rect.x + rect.w + TILE_PAD);
  const bottom = Math.min(maxH, rect.y + rect.h + TILE_PAD);
  return { x, y, w: right - x, h: bottom - y };
}
