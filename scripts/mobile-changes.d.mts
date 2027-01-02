export type MobilePlatform = 'android' | 'ios';

export interface DetectMobileChangesOptions {
  before?: string;
  sha?: string;
  cwd?: string;
}

export interface MobileChangeResult {
  platform: MobilePlatform;
  changed: boolean;
  matchedFiles: string[];
  reason: string;
}

export interface AndroidMetadata extends MobileChangeResult {
  platform: 'android';
  version: string;
  versionName: string;
  versionCode: number;
  artifact: string;
  signed: boolean;
  sha: string;
}

export interface IosMetadata extends MobileChangeResult {
  platform: 'ios';
  version: string;
  marketingVersion: string;
  buildNumber: string;
  artifact: string;
  signed: boolean;
  sha: string;
}

export type MobileMetadata = AndroidMetadata | IosMetadata;

export const VALID_MOBILE_PLATFORMS: readonly MobilePlatform[];
export function assertValidMobilePlatform(platform: string): MobilePlatform;
export function isMobilePath(platform: MobilePlatform, filePath: string): boolean;
export function detectMobileChanges(
  platform: MobilePlatform,
  options?: DetectMobileChangesOptions,
): MobileChangeResult;
export function writeMobileMetadata(
  platform: MobilePlatform,
  options?: DetectMobileChangesOptions & {
    outPath?: string;
    eventName?: string;
    artifact?: string;
    signed?: boolean;
    env?: Record<string, string | undefined>;
  },
): Promise<MobileMetadata>;
