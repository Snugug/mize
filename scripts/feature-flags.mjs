/**
 * Shared build-time target and feature flag resolver used by Vite configs
 * (`apps/web/vite.config.ts`, `apps/extension/vite.extension.config.ts`,
 * `apps/extension/vite.content.config.ts`, and `vitest.config.ts`).
 *
 * Supports `MIZE_TARGET=web|ios|android|extension`, `MIZE_SELF_HOSTED_FONTS=0|1`,
 * auto-detection of licensed font files in `packages/core/fonts/`, and per-flag
 * overrides via `MIZE_FLAG_<UPPER_SNAKE>=0|1` (e.g. `MIZE_FLAG_NATIVE_DRIVE_AUTH=0`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_FONTS_DIR = path.join(REPO_ROOT, 'packages/core/fonts');

export const VALID_TARGETS = ['web', 'ios', 'android', 'extension'];

export const REQUIRED_SELF_HOSTED_FONTS = [
  'grante-800.woff2',
  'krete-700.woff2',
  'abacaxi-latin-variable.woff2',
];

export const FEATURE_FLAG_KEYS = [
  'byokGemini',
  'nativeLlm',
  'nativeDb',
  'nativeDriveAuth',
  'nativeOcrScanner',
  'nativeWakeLock',
  'nativeFileShare',
  'nativeUrlFetch',
  'nativeQrScanner',
  'nativeShareTarget',
  'serviceWorker',
  'selfHostedFonts',
];

const TARGET_DEFAULTS = {
  web: {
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
  },
  ios: {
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
  },
  android: {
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
  },
  extension: {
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
  },
};

export function toUpperSnake(camel) {
  return camel.replace(/([A-Z])/g, '_$1').toUpperCase();
}

export function flagEnvName(flagKey) {
  return `MIZE_FLAG_${toUpperSnake(flagKey)}`;
}

function parseBoolEnv(raw, envName) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  throw new Error(
    `Invalid boolean value for ${envName}: "${raw}". Expected 0 or 1.`,
  );
}

/**
 * Returns true if licensed self-hosted font binaries exist in `fontsDir`.
 * Recognizes the documented `.woff2` set (or any `.woff2`/`.woff`/`.ttf`/`.otf`
 * font asset placed into `packages/core/fonts/`).
 */
export function hasSelfHostedFontFiles(fontsDir = CORE_FONTS_DIR) {
  if (!fs.existsSync(fontsDir)) return false;
  try {
    const entries = fs.readdirSync(fontsDir);
    return entries.some((name) => /\.(?:woff2|woff|ttf|otf)$/i.test(name));
  } catch {
    return false;
  }
}

export function resolveTarget(target, env = process.env) {
  const candidate = (target ?? env.MIZE_TARGET ?? 'web').trim().toLowerCase();
  if (!VALID_TARGETS.includes(candidate)) {
    throw new Error(
      `Invalid MIZE_TARGET "${candidate}". Expected one of: ${VALID_TARGETS.join(', ')}.`,
    );
  }
  return candidate;
}

export function resolveFeatureFlags(target, env = process.env, options = {}) {
  const resolvedTarget = resolveTarget(target, env);
  const fontsDir = options.fontsDir ?? CORE_FONTS_DIR;
  const features = { ...TARGET_DEFAULTS[resolvedTarget] };

  if (resolvedTarget !== 'extension') {
    const envSelfHosted = parseBoolEnv(
      env.MIZE_SELF_HOSTED_FONTS,
      'MIZE_SELF_HOSTED_FONTS',
    );
    if (envSelfHosted !== undefined) {
      features.selfHostedFonts = envSelfHosted;
    } else if (hasSelfHostedFontFiles(fontsDir)) {
      features.selfHostedFonts = true;
    }
  }

  for (const key of FEATURE_FLAG_KEYS) {
    const name = flagEnvName(key);
    const override = parseBoolEnv(env[name], name);
    if (override !== undefined) {
      features[key] = override;
    }
  }

  return features;
}

export function createViteFeatureDefines(
  target,
  env = process.env,
  options = {},
) {
  const resolvedTarget = resolveTarget(target, env);
  const features = resolveFeatureFlags(resolvedTarget, env, options);
  const defines = {
    __MIZE_TARGET__: JSON.stringify(resolvedTarget),
    __MIZE_FEATURES__: JSON.stringify(features),
  };
  for (const [key, value] of Object.entries(features)) {
    defines[`__MIZE_FEATURES__.${key}`] = JSON.stringify(value);
  }
  return defines;
}
