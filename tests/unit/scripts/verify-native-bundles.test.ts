import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  verifyNativeBundle,
  verifyNativeTargets,
} from '../../../scripts/verify-native-bundles.mjs';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-dce-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('scripts/verify-native-bundles.mjs', () => {
  it('passes on a clean native web bundle without BYOK Gemini, GIS, or Service Worker artifacts', async () => {
    const dir = await makeTempDir();
    await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'index.html'),
      '<!doctype html><html><body><script src="/assets/main.js"></script></body></html>',
    );
    await fs.writeFile(
      path.join(dir, 'assets/main.js'),
      'console.log("mize native bundle");',
    );

    const res = await verifyNativeBundle(dir, 'test-ios');
    expect(res.ok).toBe(true);
    expect(res.scannedFiles).toBe(2);
    expect(res.violations).toEqual([]);
  });

  it('fails loudly on BYOK Gemini, GIS, optional-chained SW, sourcemaps, symlinks, and forbidden web-only files', async () => {
    const dir = await makeTempDir();
    await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(dir, 'index.html'), '<html></html>');
    await fs.writeFile(path.join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    await fs.writeFile(path.join(dir, 'workbox-1234.js'), '// wb');
    await fs.writeFile(path.join(dir, 'assets/main.js.map'), '{}');
    await fs.symlink(path.join(dir, 'index.html'), path.join(dir, 'assets/link.js'));
    await fs.writeFile(
      path.join(dir, 'assets/leaky.js'),
      [
        'const a = "https://generativelanguage.googleapis.com/v1beta/models";',
        'const h = { "x-goog-api-key": "k" };',
        'const b = "https://accounts.google.com/gsi";',
        'const g = window.google.accounts.oauth2;',
        'navigator.serviceWorker?.register("/sw.js");',
      ].join('\n'),
    );

    const res = await verifyNativeBundle(dir, 'leaky-android');
    expect(res.ok).toBe(false);
    expect(res.violations.some((v) => v.includes('BYOK Gemini endpoint'))).toBe(true);
    expect(res.violations.some((v) => v.includes('BYOK Gemini API key header'))).toBe(true);
    expect(res.violations.some((v) => v.includes('Google Identity Services (GIS) script URL'))).toBe(true);
    expect(res.violations.some((v) => v.includes('Google Identity Services (GIS) OAuth2 client'))).toBe(true);
    expect(res.violations.some((v) => v.includes('Service Worker PWA registration'))).toBe(true);
    expect(res.violations.some((v) => v.includes('sw.js'))).toBe(true);
    expect(res.violations.some((v) => v.includes('workbox-1234.js'))).toBe(true);
    expect(res.violations.some((v) => v.includes('forbidden sourcemap'))).toBe(true);
    expect(res.violations.some((v) => v.includes('forbidden symlink'))).toBe(true);
  });

  it('scans share-extractor.js with forbidden patterns too', async () => {
    const repo = await makeTempDir();
    const coreDist = path.join(repo, 'packages/core/dist');
    const iosBundle = path.join(repo, 'apps/ios/Mize/WebBundle');
    const iosExt = path.join(repo, 'apps/ios/MizeShareExtension/Resources');
    await fs.mkdir(coreDist, { recursive: true });
    await fs.mkdir(iosBundle, { recursive: true });
    await fs.mkdir(iosExt, { recursive: true });

    await fs.writeFile(path.join(iosBundle, 'index.html'), '<html></html>');
    const leakyExtractor =
      'globalThis.ExtensionPreprocessingJS={};globalThis.__mizeExtractRecipe=()=>"x-goog-api-key";';
    await fs.writeFile(path.join(coreDist, 'share-extractor.js'), leakyExtractor);
    await fs.writeFile(path.join(iosExt, 'share-extractor.js'), leakyExtractor);

    const res = await verifyNativeTargets({ repoRoot: repo, targets: ['ios'] });
    expect(res.ok).toBe(false);
    expect(
      res.violations.some((v) =>
        v.includes('share-extractor.js contains forbidden BYOK Gemini API key header'),
      ),
    ).toBe(true);
  });
});
