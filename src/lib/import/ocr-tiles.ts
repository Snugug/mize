/**
 * Pure-Canvas (`OffscreenCanvas`) document layout segmentation and lossless
 * cross-tile text stitching for Chrome on-device Prompt API (`LanguageModel`)
 * Scan OCR. Handles multi-column spreads, tall portrait screenshots, warm-paper
 * camera photos, and dish photos with scale-invariant geometry (`ocr-geometry.ts`).
 */
import {
  estimateDocumentBackground,
  findHorizontalBands,
  findTrimmedContentRect,
  findVerticalColumns,
  hasTextInk,
  type PixelRect,
  padRect,
  splitTallSingleColumn,
  tightenBounds,
} from './ocr-geometry';
import { isIngredientLine } from './prompt-api-blocks';

const MAX_TILES_PER_PAGE = 8;
const MAX_TILE_EDGE = 1280;
const MAX_TILE_ASPECT = 1.6;

/**
 * Renders a cropped tile onto a lossless PNG canvas padded to at most 1.6:1
 * aspect ratio so Chrome's square-resizing vision encoder never stretches
 * wide headings or tall narrow columns into illegible distortion.
 */
async function renderTileBlob(bmp: ImageBitmap, rect: PixelRect): Promise<Blob> {
  const paddedW = Math.max(rect.w, Math.ceil(rect.h / MAX_TILE_ASPECT));
  const paddedH = Math.max(rect.h, Math.ceil(rect.w / MAX_TILE_ASPECT));
  const scale = Math.min(1, MAX_TILE_EDGE / Math.max(paddedW, paddedH));
  const outW = Math.max(1, Math.round(paddedW * scale));
  const outH = Math.max(1, Math.round(paddedH * scale));
  const drawW = Math.max(1, Math.round(rect.w * scale));
  const drawH = Math.max(1, Math.round(rect.h * scale));
  const offsetX = Math.floor((outW - drawW) / 2);
  const offsetY = Math.floor((outH - drawH) / 2);

  const canvas = new OffscreenCanvas(outW, outH);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(
      bmp,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      offsetX,
      offsetY,
      drawW,
      drawH,
    );
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function renderStackedTileBlob(
  bmp: ImageBitmap,
  topRect: PixelRect,
  bottomRect: PixelRect,
): Promise<Blob> {
  const gap = Math.max(12, Math.round(Math.min(topRect.w, bottomRect.h) * 0.08));
  const contentW = Math.max(topRect.w, bottomRect.w);
  const contentH = topRect.h + gap + bottomRect.h;
  const paddedW = Math.max(contentW, Math.ceil(contentH / MAX_TILE_ASPECT));
  const paddedH = Math.max(contentH, Math.ceil(contentW / MAX_TILE_ASPECT));
  const scale = Math.min(1, MAX_TILE_EDGE / Math.max(paddedW, paddedH));
  const outW = Math.max(1, Math.round(paddedW * scale));
  const outH = Math.max(1, Math.round(paddedH * scale));

  const topDrawW = Math.max(1, Math.round(topRect.w * scale));
  const topDrawH = Math.max(1, Math.round(topRect.h * scale));
  const botDrawW = Math.max(1, Math.round(bottomRect.w * scale));
  const botDrawH = Math.max(1, Math.round(bottomRect.h * scale));
  const scaledGap = Math.max(4, Math.round(gap * scale));
  const totalDrawH = topDrawH + scaledGap + botDrawH;
  const startY = Math.floor((outH - totalDrawH) / 2);

  const canvas = new OffscreenCanvas(outW, outH);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(
      bmp,
      topRect.x,
      topRect.y,
      topRect.w,
      topRect.h,
      Math.floor((outW - topDrawW) / 2),
      startY,
      topDrawW,
      topDrawH,
    );
    ctx.drawImage(
      bmp,
      bottomRect.x,
      bottomRect.y,
      bottomRect.w,
      bottomRect.h,
      Math.floor((outW - botDrawW) / 2),
      startY + topDrawH + scaledGap,
      botDrawW,
      botDrawH,
    );
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Segments a single recipe scan Blob into reading-order lossless PNG tiles when
 * multi-column layout or a tall portrait document page is detected, or returns
 * the original Blob for dish photos or environments without OffscreenCanvas.
 */
export async function segmentPageToOcrTiles(blob: Blob): Promise<Blob[]> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas !== 'function'
  ) {
    return [blob];
  }

  let bmp: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    bmp = await createImageBitmap(blob);
    const width = bmp.width;
    const height = bmp.height;
    if (width < 320 || height < 240) return [blob];

    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [blob];
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);

    const bg = estimateDocumentBackground(data, width, height);
    if (!bg.isDocument) return [blob];

    const contentRect = findTrimmedContentRect(
      data,
      width,
      height,
      bg.inkThreshold,
    );
    if (!contentRect) return [blob];

    const hBands = findHorizontalBands(
      data,
      width,
      height,
      contentRect,
      bg.inkThreshold,
    );
    const tileRects: PixelRect[] = [];
    let hasMultiColumnBand = false;
    const minMultiColH = Math.max(48, Math.round(contentRect.h * 0.09));
    const minMultiColW = Math.max(320, Math.round(contentRect.w * 0.55));

    for (const band of hBands) {
      if (band.h >= minMultiColH && band.w >= minMultiColW) {
        const cols = findVerticalColumns(data, width, band, bg.inkThreshold);
        if (cols.length >= 2 && cols.length <= 4) {
          hasMultiColumnBand = true;
          for (const col of cols) {
            const tight = tightenBounds(data, width, col, bg.inkThreshold);
            if (tight && hasTextInk(data, width, height, tight, bg.inkThreshold)) {
              tileRects.push(padRect(tight, width, height));
            }
          }
          continue;
        }
      }
      const tightBand = tightenBounds(data, width, band, bg.inkThreshold);
      if (
        tightBand &&
        hasTextInk(data, width, height, tightBand, bg.inkThreshold)
      ) {
        tileRects.push(padRect(tightBand, width, height));
      }
    }

    const finalRects =
      hasMultiColumnBand &&
      tileRects.length >= 2 &&
      tileRects.length <= MAX_TILES_PER_PAGE
        ? tileRects
        : splitTallSingleColumn(data, width, contentRect, bg.inkThreshold).map(
            (r) => padRect(r, width, height),
          );

    const tiles: Blob[] = [];
    const shortHeaderMaxH = Math.round(contentRect.h * 0.1);
    let startIdx = 0;
    if (finalRects.length >= 2 && finalRects[0].h <= shortHeaderMaxH) {
      tiles.push(await renderStackedTileBlob(bmp, finalRects[0], finalRects[1]));
      startIdx = 2;
    }
    for (let i = startIdx; i < finalRects.length; i++) {
      tiles.push(await renderTileBlob(bmp, finalRects[i]));
    }
    return tiles.length > 0 ? tiles : [blob];
  } catch {
    return [blob];
  } finally {
    bmp?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Stitches consecutive OCR tile/page transcriptions while preserving separate
 * ingredient lines across column breaks, rejoining split prose sentences, and
 * deferring (never silently discarding) intervening sidebars/callouts so split
 * sentences remain unbroken.
 */
export function stitchOcrSegments(segments: readonly string[]): string {
  const clean = segments.map((s) => s.trim()).filter(Boolean);
  const deferredNotes: string[] = [];
  let combined = '';

  for (let i = 0; i < clean.length; i++) {
    const seg = clean[i];
    if (!combined) {
      combined = seg;
      continue;
    }

    const prevLastLine = combined.split('\n').at(-1)?.trim() ?? '';
    const nextFirstLine = seg.split('\n')[0]?.trim() ?? '';
    const prevEndsMidSentence =
      !isIngredientLine(prevLastLine) &&
      prevLastLine.length > 35 &&
      !/[.!?:)"”’\]]$/.test(prevLastLine);

    // If previous segment ended mid-sentence, this segment looks like a standalone
    // capitalized sidebar/callout, and a following segment continues lowercase,
    // defer this note to the end so the broken sentence rejoins intact.
    const nextLowercaseSoon =
      (i + 1 < clean.length && /^[a-z]/.test(clean[i + 1])) ||
      (i + 2 < clean.length && /^[a-z]/.test(clean[i + 2]));
    if (prevEndsMidSentence && /^[A-Z]/.test(nextFirstLine) && nextLowercaseSoon) {
      deferredNotes.push(seg);
      continue;
    }

    const isAdjacentIngredients =
      isIngredientLine(prevLastLine) &&
      (isIngredientLine(nextFirstLine) ||
        (/^[A-Z][A-Z\s()&-]{2,40}$/.test(nextFirstLine) &&
          nextFirstLine.length < 45));

    const isSplitSentence =
      !isAdjacentIngredients &&
      !isIngredientLine(prevLastLine) &&
      !isIngredientLine(nextFirstLine) &&
      prevLastLine.length > 35 &&
      (prevEndsMidSentence || /^[a-z]/.test(nextFirstLine));

    if (isAdjacentIngredients) {
      combined = `${combined}\n${seg}`;
    } else if (isSplitSentence) {
      combined = `${combined} ${seg}`;
    } else {
      combined = `${combined}\n\n${seg}`;
    }
  }

  if (deferredNotes.length > 0) {
    // Place deferred sidebars/callouts near the top (headnote position) so
    // metadata/notes remain visible to the parser without slicing a mid-page
    // sentence or getting appended onto the final cooking step.
    combined = `${deferredNotes.join('\n\n')}\n\n${combined}`;
  }
  return combined;
}
