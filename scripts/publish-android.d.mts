export type PlayTrack = 'internal' | 'alpha' | 'beta' | 'production';
export type PlayReleaseStatus = 'completed' | 'draft' | 'halted' | 'inProgress';

export interface PlayReleaseNote {
  language: string;
  text: string;
}

export interface PlayConfigInput {
  packageName?: string;
  track?: string;
  releaseStatus?: string;
  uploadOnly?: boolean;
  dryRun?: boolean;
  userFraction?: number | string;
  releaseNotes?: string | PlayReleaseNote[];
  aabPath?: string;
  aabBytes?: Uint8Array;
  accessToken?: string;
  serviceAccount?:
    | string
    | { client_email: string; private_key: string; token_uri?: string };
}

export interface ValidatedPlayConfig {
  packageName: string;
  track: PlayTrack;
  releaseStatus: PlayReleaseStatus;
  uploadOnly: boolean;
  dryRun: boolean;
  userFraction?: number;
  releaseNotes?: PlayReleaseNote[];
  aabPath: string;
  hasAccessToken: boolean;
  hasServiceAccount: boolean;
}

export interface PublishToGooglePlayOptions extends PlayConfigInput {
  releaseName?: string;
  expectedVersionCode?: number;
  force?: boolean;
  changesNotSentForReview?: boolean;
  fetchImpl?: typeof fetch;
}

export interface PublishToGooglePlayResult {
  action: 'dry-run' | 'uploaded' | 'published';
  packageName: string;
  track: PlayTrack;
  releaseStatus: PlayReleaseStatus;
  versionCode: number;
  editId: string;
}

export const PLAY_SCOPE: string;
export const VALID_PLAY_TRACKS: readonly PlayTrack[];
export const VALID_PLAY_RELEASE_STATUSES: readonly PlayReleaseStatus[];

export function normalizeReleaseNotes(
  releaseNotes: string | PlayReleaseNote[] | undefined,
  defaultLanguage?: string,
): PlayReleaseNote[] | undefined;

export function validatePlayConfig(config?: PlayConfigInput): ValidatedPlayConfig;

export function mintPlayAccessToken(
  serviceAccountJson:
    | string
    | { client_email: string; private_key: string; token_uri?: string },
  fetchImpl?: typeof fetch,
): Promise<string>;

export function extractHighestTrackVersionCode(
  trackPayload: { releases?: Array<{ versionCodes?: Array<string | number> }> } | null | undefined,
): number | null;

export function publishToGooglePlay(
  options: PublishToGooglePlayOptions,
): Promise<PublishToGooglePlayResult>;
