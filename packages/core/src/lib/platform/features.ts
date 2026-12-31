/**
 * Compile-time target and feature flags injected by Vite `define` (`__MIZE_TARGET__`
 * and `__MIZE_FEATURES__`).
 *
 * Individual `FEATURE_*` exports are primitive `const` booleans bound directly to
 * `__MIZE_FEATURES__.<flag>` so Rollup/esbuild constant-fold them across module
 * boundaries and dead-code-eliminate disabled branches with zero runtime overhead.
 */

export type MizeTarget = 'web' | 'ios' | 'android' | 'extension';

export interface MizeFeatures {
  readonly byokGemini: boolean;
  readonly nativeLlm: boolean;
  readonly nativeDb: boolean;
  readonly nativeDriveAuth: boolean;
  readonly nativeOcrScanner: boolean;
  readonly nativeWakeLock: boolean;
  readonly nativeFileShare: boolean;
  readonly nativeUrlFetch: boolean;
  readonly nativeQrScanner: boolean;
  readonly nativeShareTarget: boolean;
  readonly serviceWorker: boolean;
  readonly selfHostedFonts: boolean;
}

declare const __MIZE_TARGET__: MizeTarget;
declare const __MIZE_FEATURES__: MizeFeatures;

export const MIZE_TARGET: MizeTarget = __MIZE_TARGET__;

export const FEATURE_BYOK_GEMINI: boolean = __MIZE_FEATURES__.byokGemini;
export const FEATURE_NATIVE_LLM: boolean = __MIZE_FEATURES__.nativeLlm;
export const FEATURE_NATIVE_DB: boolean = __MIZE_FEATURES__.nativeDb;
export const FEATURE_NATIVE_DRIVE_AUTH: boolean =
  __MIZE_FEATURES__.nativeDriveAuth;
export const FEATURE_NATIVE_OCR_SCANNER: boolean =
  __MIZE_FEATURES__.nativeOcrScanner;
export const FEATURE_NATIVE_WAKE_LOCK: boolean =
  __MIZE_FEATURES__.nativeWakeLock;
export const FEATURE_NATIVE_FILE_SHARE: boolean =
  __MIZE_FEATURES__.nativeFileShare;
export const FEATURE_NATIVE_URL_FETCH: boolean =
  __MIZE_FEATURES__.nativeUrlFetch;
export const FEATURE_NATIVE_QR_SCANNER: boolean =
  __MIZE_FEATURES__.nativeQrScanner;
export const FEATURE_NATIVE_SHARE_TARGET: boolean =
  __MIZE_FEATURES__.nativeShareTarget;
export const FEATURE_SERVICE_WORKER: boolean = __MIZE_FEATURES__.serviceWorker;
export const FEATURE_SELF_HOSTED_FONTS: boolean =
  __MIZE_FEATURES__.selfHostedFonts;

export const FEATURES: MizeFeatures = {
  byokGemini: FEATURE_BYOK_GEMINI,
  nativeLlm: FEATURE_NATIVE_LLM,
  nativeDb: FEATURE_NATIVE_DB,
  nativeDriveAuth: FEATURE_NATIVE_DRIVE_AUTH,
  nativeOcrScanner: FEATURE_NATIVE_OCR_SCANNER,
  nativeWakeLock: FEATURE_NATIVE_WAKE_LOCK,
  nativeFileShare: FEATURE_NATIVE_FILE_SHARE,
  nativeUrlFetch: FEATURE_NATIVE_URL_FETCH,
  nativeQrScanner: FEATURE_NATIVE_QR_SCANNER,
  nativeShareTarget: FEATURE_NATIVE_SHARE_TARGET,
  serviceWorker: FEATURE_SERVICE_WORKER,
  selfHostedFonts: FEATURE_SELF_HOSTED_FONTS,
};

export const IS_WEB: boolean = MIZE_TARGET === 'web';
export const IS_IOS: boolean = MIZE_TARGET === 'ios';
export const IS_ANDROID: boolean = MIZE_TARGET === 'android';
export const IS_EXTENSION: boolean = MIZE_TARGET === 'extension';
export const IS_NATIVE: boolean = IS_IOS || IS_ANDROID;

let runtimeFlagOverrides: Partial<Record<keyof MizeFeatures, boolean>> = {};

/**
 * Registers runtime feature-flag overrides reported by native `app.getCapabilities()`.
 * Runtime overrides may ONLY disable compile-time-enabled flags; they can never
 * re-enable a flag that was dead-code-eliminated at build time.
 */
export function setRuntimeFlagOverrides(
  overrides?: Partial<Record<keyof MizeFeatures, boolean>> | null,
): void {
  runtimeFlagOverrides = overrides ? { ...overrides } : {};
}

export function getRuntimeFlagOverrides(): Readonly<
  Partial<Record<keyof MizeFeatures, boolean>>
> {
  return runtimeFlagOverrides;
}

export function isFeatureEnabled<K extends keyof MizeFeatures>(
  flag: K,
): boolean {
  if (!FEATURES[flag]) return false;
  return runtimeFlagOverrides[flag] !== false;
}

