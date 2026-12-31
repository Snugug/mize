export type MizeTarget = 'web' | 'ios' | 'android' | 'extension';

export interface MizeFeatures {
  byokGemini: boolean;
  nativeLlm: boolean;
  nativeDb: boolean;
  nativeDriveAuth: boolean;
  nativeOcrScanner: boolean;
  nativeWakeLock: boolean;
  nativeFileShare: boolean;
  nativeUrlFetch: boolean;
  nativeQrScanner: boolean;
  nativeShareTarget: boolean;
  serviceWorker: boolean;
  selfHostedFonts: boolean;
}

export interface ResolveFeatureOptions {
  fontsDir?: string;
}

export declare const CORE_FONTS_DIR: string;
export declare const VALID_TARGETS: readonly MizeTarget[];
export declare const REQUIRED_SELF_HOSTED_FONTS: readonly string[];
export declare const FEATURE_FLAG_KEYS: readonly (keyof MizeFeatures)[];

export declare function toUpperSnake(camel: string): string;
export declare function flagEnvName(flagKey: keyof MizeFeatures): string;
export declare function hasSelfHostedFontFiles(fontsDir?: string): boolean;
export declare function resolveTarget(
  target?: string,
  env?: Record<string, string | undefined>,
): MizeTarget;
export declare function resolveFeatureFlags(
  target?: string,
  env?: Record<string, string | undefined>,
  options?: ResolveFeatureOptions,
): MizeFeatures;
export declare function createViteFeatureDefines(
  target?: string,
  env?: Record<string, string | undefined>,
  options?: ResolveFeatureOptions,
): Record<string, string>;
