export type AscSubmitMode = 'upload-only' | 'testflight' | 'app-store';

export interface AscConfigInput {
  keyId?: string;
  issuerId?: string;
  privateKey?: string;
  privateKeyPem?: string;
  bundleId?: string;
  submitMode?: string;
  uploadOnly?: boolean;
  dryRun?: boolean;
  ipaPath?: string;
}

export interface ValidatedAscConfig {
  keyId: string;
  issuerId: string;
  privateKeyPem: string;
  bundleId: string;
  submitMode: AscSubmitMode;
  uploadOnly: boolean;
  dryRun: boolean;
  ipaPath: string;
}

export interface PublishToAscOptions extends AscConfigInput {
  buildNumber?: string | number;
  whatsNew?: string;
  betaGroupId?: string;
  tempBaseDir?: string;
  fetchImpl?: typeof fetch;
  execImpl?: (
    file: string,
    args: string[],
    options?: { env?: NodeJS.ProcessEnv },
  ) => Promise<{ stdout: string; stderr: string }>;
}

export interface PublishToAscResult {
  action: 'dry-run' | 'uploaded' | 'published';
  appId: string;
  bundleId: string;
  submitMode: AscSubmitMode;
  ipaPath?: string;
  testflightUpdated?: boolean;
}

export const ASC_API_BASE: string;
export const VALID_ASC_SUBMIT_MODES: readonly AscSubmitMode[];

export function decodeAscPrivateKey(rawKey: string): string;
export function validateAscConfig(config?: AscConfigInput): ValidatedAscConfig;
export function mintAscJwt(options: {
  keyId: string;
  issuerId: string;
  privateKeyPem: string;
  nowSeconds?: number;
  ttlSeconds?: number;
}): string;
export function publishToAppStoreConnect(
  options: PublishToAscOptions,
): Promise<PublishToAscResult>;
