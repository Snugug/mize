export interface CwsDistributionChannel {
  crxVersion?: string;
}

export interface CwsStatusPayload {
  publishedItemRevisionStatus?: {
    distributionChannels?: CwsDistributionChannel[];
  };
  submittedItemRevisionStatus?: {
    distributionChannels?: CwsDistributionChannel[];
  };
  lastAsyncUploadState?: string;
}

export interface PublishToCwsOptions {
  publisherId: string;
  itemId: string;
  zipBytes: Uint8Array;
  version: string;
  accessToken: string;
  publishType?: 'DEFAULT_PUBLISH' | 'STAGED_PUBLISH';
  uploadOnly?: boolean;
  force?: boolean;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type PublishToCwsResult =
  | {
      action: 'skipped';
      version: string;
      remoteVersion: string;
      reason: string;
    }
  | {
      action: 'uploaded';
      version: string;
      remoteVersion: string | null;
      uploadState: string;
    }
  | {
      action: 'published';
      version: string;
      remoteVersion: string | null;
      state: string;
    };

export function compareExtensionVersions(a: string, b: string): number;
export function extractHighestCwsVersion(
  statusPayload: CwsStatusPayload | null | undefined,
): string | null;
export function mintServiceAccountToken(
  serviceAccountJson:
    | string
    | { client_email: string; private_key: string; token_uri?: string },
  fetchImpl?: typeof fetch,
): Promise<string>;
export function publishToChromeWebStore(
  options: PublishToCwsOptions,
): Promise<PublishToCwsResult>;
