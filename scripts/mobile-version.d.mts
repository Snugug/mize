export interface ResolveMobileVersionOptions {
  baseVersion?: string;
  commitCount?: number;
  buildOffset?: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
}

export interface ResolvedMobileVersion {
  baseVersion: string;
  android: {
    versionCode: number;
    versionName: string;
  };
  ios: {
    buildNumber: string;
    currentProjectVersion: number;
    marketingVersion: string;
  };
}

export const MAX_MOBILE_BUILD_NUMBER: number;
export function assertValidMarketingVersion(version: string): string;
export function assertValidBuildNumber(
  value: number | string,
  label?: string,
): number;
export function resolveMobileVersion(
  options?: ResolveMobileVersionOptions,
): Promise<ResolvedMobileVersion>;
