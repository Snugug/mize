import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FEATURES,
  IS_ANDROID,
  IS_EXTENSION,
  IS_IOS,
  IS_NATIVE,
  IS_WEB,
  isFeatureEnabled,
  MIZE_TARGET,
} from '$lib/platform/features';
import {
  createViteFeatureDefines,
  flagEnvName,
  hasSelfHostedFontFiles,
  resolveFeatureFlags,
  resolveTarget,
} from '../../../scripts/feature-flags.mjs';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mize-fonts-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('build-time feature flags (scripts/feature-flags.mjs)', () => {
  it('resolves expected target defaults for web, ios, android, and extension', async () => {
    const emptyFontsDir = await makeTempDir();

    expect(resolveFeatureFlags('web', {}, { fontsDir: emptyFontsDir })).toEqual({
      byokGemini: true,
      nativeLlm: false,
      nativeDb: false,
      nativeDriveAuth: false,
      nativeOcrScanner: false,
      nativeWakeLock: false,
      nativeFileShare: false,
      nativeUrlFetch: false,
      nativeQrScanner: false,
      nativeShareTarget: false,
      serviceWorker: true,
      selfHostedFonts: false,
    });

    for (const nativeTarget of ['ios', 'android'] as const) {
      expect(
        resolveFeatureFlags(nativeTarget, {}, { fontsDir: emptyFontsDir }),
      ).toEqual({
        byokGemini: false,
        nativeLlm: true,
        nativeDb: true,
        nativeDriveAuth: true,
        nativeOcrScanner: true,
        nativeWakeLock: true,
        nativeFileShare: true,
        nativeUrlFetch: true,
        nativeQrScanner: true,
        nativeShareTarget: true,
        serviceWorker: false,
        selfHostedFonts: false,
      });
    }

    expect(
      resolveFeatureFlags('extension', {}, { fontsDir: emptyFontsDir }),
    ).toEqual({
      byokGemini: false,
      nativeLlm: false,
      nativeDb: false,
      nativeDriveAuth: false,
      nativeOcrScanner: false,
      nativeWakeLock: false,
      nativeFileShare: false,
      nativeUrlFetch: false,
      nativeQrScanner: false,
      nativeShareTarget: false,
      serviceWorker: false,
      selfHostedFonts: false,
    });
  });

  it('supports MIZE_FLAG_<UPPER_SNAKE>=0|1 overrides for any flag', async () => {
    const emptyFontsDir = await makeTempDir();

    expect(flagEnvName('nativeDriveAuth')).toBe('MIZE_FLAG_NATIVE_DRIVE_AUTH');
    expect(flagEnvName('nativeQrScanner')).toBe('MIZE_FLAG_NATIVE_QR_SCANNER');

    const flags = resolveFeatureFlags(
      'ios',
      {
        MIZE_FLAG_NATIVE_DRIVE_AUTH: '0',
        MIZE_FLAG_NATIVE_QR_SCANNER: '0',
        MIZE_FLAG_SELF_HOSTED_FONTS: '1',
      },
      { fontsDir: emptyFontsDir },
    );

    expect(flags.nativeDriveAuth).toBe(false);
    expect(flags.nativeQrScanner).toBe(false);
    expect(flags.nativeDb).toBe(true);
    expect(flags.selfHostedFonts).toBe(true);
  });

  it('auto-enables selfHostedFonts when font binaries exist and respects explicit overrides', async () => {
    const fontsDir = await makeTempDir();
    expect(hasSelfHostedFontFiles(fontsDir)).toBe(false);

    await fs.writeFile(path.join(fontsDir, 'README.md'), 'docs');
    expect(hasSelfHostedFontFiles(fontsDir)).toBe(false);

    await fs.writeFile(path.join(fontsDir, 'grante-800.woff2'), 'dummy');
    expect(hasSelfHostedFontFiles(fontsDir)).toBe(true);

    expect(resolveFeatureFlags('web', {}, { fontsDir }).selfHostedFonts).toBe(
      true,
    );
    expect(resolveFeatureFlags('ios', {}, { fontsDir }).selfHostedFonts).toBe(
      true,
    );
    expect(
      resolveFeatureFlags('extension', {}, { fontsDir }).selfHostedFonts,
    ).toBe(false);
    expect(
      resolveFeatureFlags('web', { MIZE_SELF_HOSTED_FONTS: '0' }, { fontsDir })
        .selfHostedFonts,
    ).toBe(false);
    expect(
      resolveFeatureFlags(
        'ios',
        { MIZE_SELF_HOSTED_FONTS: '0', MIZE_FLAG_SELF_HOSTED_FONTS: '1' },
        { fontsDir },
      ).selfHostedFonts,
    ).toBe(true);
  });

  it('rejects unknown targets and invalid boolean env values', () => {
    expect(() => resolveTarget('desktop', {})).toThrow(/Invalid MIZE_TARGET/);
    expect(() =>
      resolveFeatureFlags('web', { MIZE_FLAG_BYOK_GEMINI: 'maybe' }),
    ).toThrow(/Invalid boolean value/);
  });

  it('generates JSON-serialized Vite define entries', async () => {
    const emptyFontsDir = await makeTempDir();
    const defines = createViteFeatureDefines(
      'android',
      { MIZE_FLAG_NATIVE_WAKE_LOCK: '0' },
      { fontsDir: emptyFontsDir },
    );

    expect(JSON.parse(defines.__MIZE_TARGET__)).toBe('android');
    expect(JSON.parse(defines.__MIZE_FEATURES__)).toMatchObject({
      byokGemini: false,
      serviceWorker: false,
      nativeDb: true,
      nativeWakeLock: false,
    });
  });
});

describe('runtime platform feature exports ($lib/platform/features)', () => {
  it('exposes injected web defaults in Vitest environment', () => {
    expect(MIZE_TARGET).toBe('web');
    expect(IS_WEB).toBe(true);
    expect(IS_IOS).toBe(false);
    expect(IS_ANDROID).toBe(false);
    expect(IS_EXTENSION).toBe(false);
    expect(IS_NATIVE).toBe(false);
    expect(FEATURES.byokGemini).toBe(true);
    expect(FEATURES.serviceWorker).toBe(true);
    expect(FEATURES.nativeDb).toBe(false);
    expect(isFeatureEnabled('byokGemini')).toBe(true);
    expect(isFeatureEnabled('nativeLlm')).toBe(false);
  });
});
