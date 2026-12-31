/**
 * Cross-tab Web Locks serialization (with in-tab mutex fallback) and
 * user-facing error classification for Google Drive sync.
 */
import { getNativeErrorCode } from '$lib/platform/native-rpc';
import { CorruptCatalogError, UpdateRequiredError } from './gdrive-catalog';
import { DriveApiError, DriveAuthError } from './gdrive-types';

const LOCK_NAME = 'mize-gdrive-sync';

let inTabTail: Promise<void> = Promise.resolve();
let inTabPending = 0;

export async function withDriveSyncLock<T>(
  ifAvailable: boolean,
  fn: () => Promise<T>,
): Promise<{ ran: true; value: T } | { ran: false }> {
  const locks =
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;

  if (locks) {
    let result: { ran: true; value: T } | { ran: false } = { ran: false };
    await locks.request(
      LOCK_NAME,
      ifAvailable ? { ifAvailable: true } : {},
      async (lock) => {
        if (!lock) return;
        const value = await fn();
        result = { ran: true, value };
      },
    );
    return result;
  }

  if (ifAvailable && inTabPending > 0) {
    return { ran: false };
  }

  inTabPending += 1;
  const previous = inTabTail;
  let release!: () => void;
  inTabTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  try {
    await previous;
    const value = await fn();
    return { ran: true, value };
  } finally {
    inTabPending -= 1;
    release();
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export interface FormattedDriveError {
  kind: 'cancelled' | 'auth_expired' | 'quota_exceeded' | 'error';
  message: string;
}

export function formatDriveError(err: unknown): FormattedDriveError {
  if (err instanceof UpdateRequiredError) {
    return { kind: 'error', message: 'Update Mize to sync.' };
  }
  if (err instanceof CorruptCatalogError) {
    return { kind: 'error', message: 'Remote backup could not be read.' };
  }
  if (err instanceof DriveAuthError) {
    const nativeCode = getNativeErrorCode(err);
    if (
      nativeCode === 'AUTH_REVOKED' ||
      nativeCode === 'AUTH_INTERACTION_REQUIRED'
    ) {
      return { kind: 'auth_expired', message: '' };
    }
    switch (err.kind) {
      case 'cancelled':
        return { kind: 'cancelled', message: 'Sign-in cancelled.' };
      case 'popup_blocked':
        return {
          kind: 'error',
          message: 'Pop-up blocked. Allow pop-ups and try again.',
        };
      case 'gis_load_failed':
        return { kind: 'error', message: 'Could not load Google sign-in.' };
      case 'scope_denied':
        return {
          kind: 'error',
          message: 'Google Drive permission is required.',
        };
      case 'account_mismatch': {
        const actual = err.actualEmail || 'another account';
        const expected = err.expectedEmail || 'the linked account';
        return {
          kind: 'error',
          message: `Signed in as ${actual} instead of ${expected}. Reconnect with ${expected}, or Disconnect first.`,
        };
      }
      case 'identity_unavailable':
        return {
          kind: 'error',
          message: 'Could not verify Google account. Try again.',
        };
      default:
        return { kind: 'error', message: 'Google sign-in failed. Try again.' };
    }
  }
  if (err instanceof DriveApiError) {
    switch (err.kind) {
      case 'auth_expired':
        return { kind: 'auth_expired', message: '' };
      case 'quota_exceeded':
        return {
          kind: 'quota_exceeded',
          message: 'Google Drive storage is full.',
        };
      case 'rate_limited':
        return {
          kind: 'error',
          message: 'Google Drive is busy. Try again shortly.',
        };
      default:
        return { kind: 'error', message: 'Sync failed. Try again.' };
    }
  }
  return { kind: 'error', message: 'Sync failed. Try again.' };
}
