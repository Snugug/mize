/**
 * Pure client-side SVG QR code rendering for deep-link device pairing.
 */
import { encode } from 'uqr';

export function renderQrSvg(text: string): string {
  const { size, data } = encode(text, { ecc: 'M', border: 2 });
  const parts: string[] = [];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y][x]) {
        parts.push(`M${x},${y}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Pairing QR code"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${parts.join('')}" fill="#111111"/></svg>`;
}
