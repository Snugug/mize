/**
 * Pure Node.js generator for Mize iOS PWA startup splash images (`apps/web/public/splash/`).
 * Renders the Mize gingham-and-spine icon centered at 128 CSS px on the app's
 * light tan background (`#efe0c6`, `--bg`) with zero external dependencies.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { getSplashSpecs, SPLASH_ICON_CSS_SIZE } from './splash-devices.mjs';

const COLORS = {
  bg: [0xef, 0xe0, 0xc6],
  cream: [0xfa, 0xf4, 0xe8],
  gold: [0xea, 0xb0, 0x30],
  orange: [0xe4, 0x6a, 0x1a],
  accent: [0xa6, 0x38, 0x06],
  spine: [0x24, 0x15, 0x0b],
  roast: [0x4e, 0x2c, 0x15],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function signedRoundedRectDist(x, y, size, radius) {
  const half = size / 2;
  const cx = Math.abs(x - half) - (half - radius);
  const cy = Math.abs(y - half) - (half - radius);
  const outside = Math.hypot(Math.max(cx, 0), Math.max(cy, 0));
  const inside = Math.min(Math.max(cx, cy), 0);
  return outside + inside - radius;
}

function sampleMizeIcon(nx, ny) {
  const x = nx * 512;
  const y = ny * 512;
  const dist = signedRoundedRectDist(x, y, 512, 96);

  if (dist > 0) return COLORS.bg;

  if (x < 162) {
    const inRing1 = x >= 78 && x < 132 && y >= 154 && y < 176;
    const inRing2 = x >= 78 && x < 132 && y >= 336 && y < 358;
    return inRing1 || inRing2 ? COLORS.gold : COLORS.spine;
  }

  if (x < 176) return COLORS.roast;

  const inGoldRow =
    y < 24 || (y >= 116 && y < 208) || (y >= 300 && y < 392) || y >= 484;
  const inOrangeCol = (x >= 254 && x < 346) || x >= 438;

  if (inGoldRow && inOrangeCol) return COLORS.accent;
  if (inOrangeCol) return COLORS.orange;
  if (inGoldRow) return COLORS.gold;
  return COLORS.cream;
}

function renderIconBitmap(iconSize) {
  const buf = Buffer.alloc(iconSize * iconSize * 3);
  const samples = 3;
  const total = samples * samples;

  for (let py = 0; py < iconSize; py++) {
    for (let px = 0; px < iconSize; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const [sr, sg, sb] = sampleMizeIcon(
            (px + (sx + 0.5) / samples) / iconSize,
            (py + (sy + 0.5) / samples) / iconSize,
          );
          r += sr;
          g += sg;
          b += sb;
        }
      }
      const offset = (py * iconSize + px) * 3;
      buf[offset] = Math.round(r / total);
      buf[offset + 1] = Math.round(g / total);
      buf[offset + 2] = Math.round(b / total);
    }
  }
  return buf;
}

function encodeSplashPng(width, height, iconSize, iconBitmap) {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);

  const bgRow = Buffer.alloc(stride);
  bgRow[0] = 0;
  const [br, bg, bb] = COLORS.bg;
  for (let x = 0; x < width; x++) {
    const o = 1 + x * 3;
    bgRow[o] = br;
    bgRow[o + 1] = bg;
    bgRow[o + 2] = bb;
  }
  for (let y = 0; y < height; y++) {
    bgRow.copy(raw, y * stride);
  }

  const startX = Math.round((width - iconSize) / 2);
  const startY = Math.round((height - iconSize) / 2);
  const iconRowBytes = iconSize * 3;
  for (let iy = 0; iy < iconSize; iy++) {
    const dstOffset = (startY + iy) * stride + 1 + startX * 3;
    iconBitmap.copy(raw, dstOffset, iy * iconRowBytes, (iy + 1) * iconRowBytes);
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function generateSplashScreens(outDir) {
  await fs.mkdir(outDir, { recursive: true });
  const specs = getSplashSpecs();

  const iconCache = new Map();
  for (const spec of specs) {
    const iconSize = SPLASH_ICON_CSS_SIZE * spec.dpr;
    if (!iconCache.has(iconSize)) {
      iconCache.set(iconSize, renderIconBitmap(iconSize));
    }
  }

  const expectedFiles = new Set(specs.map((s) => s.filename));
  const existing = await fs.readdir(outDir).catch(() => []);
  await Promise.all(
    existing
      .filter((name) => name.endsWith('.png') && !expectedFiles.has(name))
      .map((name) => fs.unlink(path.join(outDir, name))),
  );

  await Promise.all(
    specs.map(async (spec) => {
      const iconSize = SPLASH_ICON_CSS_SIZE * spec.dpr;
      const png = encodeSplashPng(
        spec.widthPx,
        spec.heightPx,
        iconSize,
        iconCache.get(iconSize),
      );
      await fs.writeFile(path.join(outDir, spec.filename), png);
    }),
  );

  return specs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = path.resolve('apps/web/public/splash');
  const specs = await generateSplashScreens(outDir);
  console.log(`Generated ${specs.length} iOS splash screens in ${outDir}`);
}
