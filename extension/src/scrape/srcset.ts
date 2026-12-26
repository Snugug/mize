/**
 * Spec-faithful HTML `srcset` parser that preserves commas inside CDN transform URLs
 * (e.g. `w_1200,c_limit` or `/cdn-cgi/image/width=800,quality=80/...`).
 */

export interface SrcsetCandidate {
  url: string;
  width: number;
  density: number;
}

export function parseSrcset(srcset: string | null): SrcsetCandidate[] {
  if (!srcset) return [];
  const tokens = srcset.trim().split(/\s+/);
  const out: SrcsetCandidate[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    let url = tokens[i];
    if (!url || url === ',') continue;
    const endedWithComma = url.endsWith(',');
    if (endedWithComma) url = url.slice(0, -1);
    if (!url) continue;

    let width = 0;
    let density = 0;

    if (!endedWithComma && i + 1 < tokens.length) {
      const nextRaw = tokens[i + 1];
      const nextClean = nextRaw.endsWith(',') ? nextRaw.slice(0, -1) : nextRaw;
      const wMatch = /^(\d+)w$/i.exec(nextClean);
      const xMatch = /^(\d+(?:\.\d+)?)x$/i.exec(nextClean);
      if (wMatch) {
        width = Number(wMatch[1]);
        i += 1;
      } else if (xMatch) {
        density = Number(xMatch[1]);
        i += 1;
      }
    }

    out.push({ url, width, density });
  }

  return out;
}

export function pickBestSrcsetUrl(
  srcset: string | null,
): { url: string; width: number } | null {
  const candidates = parseSrcset(srcset);
  if (candidates.length === 0) return null;

  let best = candidates[0];
  for (const curr of candidates) {
    const currScore = curr.width > 0 ? curr.width : curr.density * 1000;
    const bestScore = best.width > 0 ? best.width : best.density * 1000;
    if (currScore >= bestScore) best = curr;
  }
  return { url: best.url, width: best.width };
}
