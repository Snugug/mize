/**
 * Pure Node.js PNG icon generator rendering Mize's gingham-and-spine icon at 16, 48, and 128 px
 * (matches apps/web/public/icons/icon.svg geometry and palette with zero external dependencies).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZES = [16, 48, 128];

const COLORS = {
  cream: [0xfa, 0xf4, 0xe8, 0xff],
  gold: [0xea, 0xb0, 0x30, 0xff],
  orange: [0xe4, 0x6a, 0x1a, 0xff],
  accent: [0xa6, 0x38, 0x06, 0xff],
  spine: [0x24, 0x15, 0x0b, 0xff],
  roast: [0x4e, 0x2c, 0x15, 0xff],
  transparent: [0x00, 0x00, 0x00, 0x00],
};

function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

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

function insideRoundedRect(x, y, size, radius) {
  const rx = Math.max(0, radius - x, x - (size - 1 - radius));
  const ry = Math.max(0, radius - y, y - (size - 1 - radius));
  return rx * rx + ry * ry <= radius * radius;
}

function sampleMizeIcon(nx, ny) {
  // Coordinates in public/icons/icon.svg's 512x512 viewBox
  const x = nx * 512;
  const y = ny * 512;

  if (!insideRoundedRect(x, y, 512, 96)) {
    return COLORS.transparent;
  }

  // Spine + brass binder rings
  if (x < 162) {
    const inRing1 = x >= 78 && x < 132 && y >= 154 && y < 176;
    const inRing2 = x >= 78 && x < 132 && y >= 336 && y < 358;
    return inRing1 || inRing2 ? COLORS.gold : COLORS.spine;
  }

  // Spine crease shadow
  if (x < 176) {
    return COLORS.roast;
  }

  // Gingham plaid bands
  const inGoldRow =
    y < 24 || (y >= 116 && y < 208) || (y >= 300 && y < 392) || y >= 484;
  const inOrangeCol = (x >= 254 && x < 346) || x >= 438;

  if (inGoldRow && inOrangeCol) return COLORS.accent;
  if (inOrangeCol) return COLORS.orange;
  if (inGoldRow) return COLORS.gold;
  return COLORS.cream;
}

function encodePng(size) {
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(stride * size);
  const samples = 4; // 4x4 supersampling for crisp edges at 16px

  for (let py = 0; py < size; py++) {
    raw[py * stride] = 0; // filter type: None
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const [sr, sg, sb, sa] = sampleMizeIcon(
            (px + (sx + 0.5) / samples) / size,
            (py + (sy + 0.5) / samples) / size,
          );
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const total = samples * samples;
      const offset = py * stride + 1 + px * 4;
      if (a === 0) {
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
        raw[offset + 3] = 0;
      } else {
        raw[offset] = Math.round(r / a);
        raw[offset + 1] = Math.round(g / a);
        raw[offset + 2] = Math.round(b / a);
        raw[offset + 3] = Math.round(a / total);
      }
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

export async function generateExtensionIcons(outDir) {
  const iconsDir = path.join(outDir, 'icons');
  await fs.mkdir(iconsDir, { recursive: true });
  await Promise.all(
    SIZES.map((size) =>
      fs.writeFile(path.join(iconsDir, `icon-${size}.png`), encodePng(size)),
    ),
  );
}
