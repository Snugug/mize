import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSplashLinkTags,
  getSplashSpecs,
} from '../../scripts/splash-devices.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('iOS PWA startup splash images', () => {
  it('generates every declared portrait and landscape iOS splash PNG at exact physical pixel dimensions', () => {
    const specs = getSplashSpecs();
    expect(specs.length).toBeGreaterThanOrEqual(20);

    const tags = getSplashLinkTags();
    expect(tags).toHaveLength(specs.length);

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const tag = tags[i];

      expect(tag.tag).toBe('link');
      expect(tag.attrs.rel).toBe('apple-touch-startup-image');
      expect(tag.attrs.href).toBe(spec.href);
      expect(tag.attrs.media).toBe(spec.media);
      expect(spec.media).toMatch(
        /^screen and \(device-width: \d+px\) and \(device-height: \d+px\) and \(-webkit-device-pixel-ratio: [23]\) and \(orientation: (?:portrait|landscape)\)$/,
      );

      const filePath = path.join(ROOT, 'apps/web/public', spec.href);
      expect(fs.existsSync(filePath)).toBe(true);
      expect(readPngDimensions(filePath)).toEqual({
        width: spec.widthPx,
        height: spec.heightPx,
      });
    }
  });

  it('keeps index.html free of any in-DOM splash screen while enabling iOS startup images', () => {
    const html = fs.readFileSync(path.join(ROOT, 'apps/web/index.html'), 'utf8');

    expect(html).toContain(
      '<meta name="apple-mobile-web-app-capable" content="yes" />',
    );
    expect(html).toContain(
      '<meta name="mobile-web-app-capable" content="yes" />',
    );
    expect(html).not.toContain('apple-mobile-web-app-status-bar-style');
    expect(html).not.toContain('viewport-fit=cover');
    expect(html).toContain('<div id="app"></div>');
  });

  it('excludes device-specific splash PNGs from Workbox precaching', () => {
    const viteConfig = fs.readFileSync(
      path.join(ROOT, 'apps/web/vite.config.ts'),
      'utf8',
    );
    expect(viteConfig).toContain("'splash/**'");
  });
});
