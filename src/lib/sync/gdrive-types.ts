/**
 * Shared types and typed error classes for serverless Google Drive (`drive.appdata`) sync.
 */
import type {
  CookSessionRecord,
  GroceryListRecord,
  MealRecord,
  MergeSummary,
  RecipeRecord,
} from '$lib/types';

export const DRIVE_APPDATA_SCOPE =
  'https://www.googleapis.com/auth/drive.appdata';
export const DRIVE_CATALOG_FILENAME = 'cookbook.json';
export const DRIVE_IMAGE_PREFIX = 'img-';
export const DRIVE_CATALOG_VERSION = 1;

export type DriveSyncStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'syncing'
  | 'deleting'
  | 'reconnect_needed'
  | 'error';

export interface DriveSyncProgress {
  phase: 'checking' | 'downloading' | 'uploading' | 'saving' | 'deleting';
  completed?: number;
  total?: number;
}

export interface DriveAccountMeta {
  linked: true;
  email?: string;
  permissionId?: string;
  cookbookFileId?: string;
  lastSyncedRevisionId?: string;
  lastSyncedAt?: number;
  localDirty: boolean;
  mutationSeq: number;
  pendingPhotoSync: boolean;
}

export interface DriveFileEntry {
  id: string;
  name: string;
  createdTime?: string;
  modifiedTime?: string;
  headRevisionId?: string;
  version?: string;
  mimeType?: string;
  size?: string;
}

export interface DriveCatalogPayload {
  version: 1;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
}

export type DriveApiErrorKind =
  | 'auth_expired'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'not_found'
  | 'transient';

export class DriveApiError extends Error {
  readonly kind: DriveApiErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    kind: DriveApiErrorKind,
    message: string,
    options?: { status?: number; retryAfterMs?: number },
  ) {
    super(message);
    this.name = 'DriveApiError';
    this.kind = kind;
    this.status = options?.status;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

export type DriveAuthErrorKind =
  | 'cancelled'
  | 'popup_blocked'
  | 'gis_load_failed'
  | 'scope_denied'
  | 'account_mismatch'
  | 'identity_unavailable'
  | 'unconfigured'
  | 'unknown';

export class DriveAuthError extends Error {
  readonly kind: DriveAuthErrorKind;
  readonly actualEmail?: string;
  readonly expectedEmail?: string;

  constructor(
    kind: DriveAuthErrorKind,
    message: string,
    options?: { actualEmail?: string; expectedEmail?: string },
  ) {
    super(message);
    this.name = 'DriveAuthError';
    this.kind = kind;
    this.actualEmail = options?.actualEmail;
    this.expectedEmail = options?.expectedEmail;
  }
}

export type DriveBroadcastMessage =
  | { type: 'dirty'; mutationSeq: number }
  | { type: 'synced'; merged: boolean; lastSyncedAt: number }
  | { type: 'token_updated' }
  | { type: 'disconnected' };

export interface DriveState {
  configured: boolean;
  linked: boolean;
  status: DriveSyncStatus;
  gisReady: boolean;
  gisError: string;
  email: string;
  lastSyncedAt: number | null;
  hasPendingChanges: boolean;
  offline: boolean;
  error: string;
  notice: string;
  progress: DriveSyncProgress | null;
  lastSummary: MergeSummary | null;
  lastSyncWasManual: boolean;
}
