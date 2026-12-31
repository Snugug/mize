/**
 * Account-identity verification and token persistence helper for Google Drive
 * connect and reconnect flows (dynamically imported by gdrive-session).
 */
import type { DriveApiClient } from './gdrive-api';
import type { CachedDriveToken } from './gdrive-auth';
import {
  DriveAuthError,
  type DriveAccountMeta,
} from './gdrive-types';

export interface VerifiedConnectResult {
  token: CachedDriveToken;
  meta: DriveAccountMeta;
  persisted: boolean;
}

export async function verifyAndPersistDriveAuth(input: {
  token: CachedDriveToken;
  mode: 'connect' | 'reconnect';
  priorMeta: DriveAccountMeta | null;
  api: DriveApiClient;
  saveToken: (token: CachedDriveToken) => Promise<boolean>;
}): Promise<VerifiedConnectResult> {
  let identity: { email?: string; permissionId?: string } = {};
  let identityFailed = false;
  try {
    identity = await input.api.fetchAccountIdentity(input.token.accessToken);
  } catch {
    identityFailed = true;
  }

  const hadIdentity = Boolean(
    input.priorMeta?.permissionId || input.priorMeta?.email,
  );
  if (input.mode === 'reconnect' && hadIdentity) {
    if (identityFailed) {
      throw new DriveAuthError(
        'identity_unavailable',
        'Could not verify Google account',
      );
    }
    const permMismatch =
      input.priorMeta?.permissionId &&
      identity.permissionId &&
      input.priorMeta.permissionId !== identity.permissionId;
    const emailMismatch =
      input.priorMeta?.email &&
      identity.email &&
      input.priorMeta.email.toLowerCase() !== identity.email.toLowerCase();
    const permMatch = Boolean(
      input.priorMeta?.permissionId &&
        identity.permissionId &&
        input.priorMeta.permissionId === identity.permissionId,
    );
    const emailMatch = Boolean(
      input.priorMeta?.email &&
        identity.email &&
        input.priorMeta.email.toLowerCase() === identity.email.toLowerCase(),
    );
    if (permMismatch || emailMismatch) {
      throw new DriveAuthError('account_mismatch', 'Wrong Google account', {
        actualEmail: identity.email,
        expectedEmail: input.priorMeta?.email,
      });
    }
    if (!permMatch && !emailMatch) {
      throw new DriveAuthError(
        'identity_unavailable',
        'Could not verify Google account',
      );
    }
  }

  const persisted = await input.saveToken(input.token);
  const meta: DriveAccountMeta = {
    linked: true,
    email:
      identity.email || input.token.email || input.priorMeta?.email || undefined,
    permissionId:
      identity.permissionId || input.priorMeta?.permissionId || undefined,
    cookbookFileId: input.priorMeta?.cookbookFileId,
    lastSyncedRevisionId: input.priorMeta?.lastSyncedRevisionId,
    lastSyncedAt: input.priorMeta?.lastSyncedAt,
    localDirty:
      input.mode === 'connect' ? true : (input.priorMeta?.localDirty ?? true),
    mutationSeq: input.priorMeta?.mutationSeq ?? 0,
    pendingPhotoSync: input.priorMeta?.pendingPhotoSync ?? false,
  };

  return { token: input.token, meta, persisted };
}

export async function runConnectFlow(input: {
  tokenPromise: Promise<CachedDriveToken>;
  mode: 'connect' | 'reconnect';
  priorMeta: DriveAccountMeta | null;
  startEpoch: number;
  getEpoch: () => number;
  api: DriveApiClient;
  saveToken: (token: CachedDriveToken) => Promise<boolean>;
  formatError: (err: unknown) => { kind: string; message: string };
  onVerified: (res: VerifiedConnectResult) => Promise<void>;
  onStatus: (patch: {
    status?: 'connecting' | 'reconnect_needed' | 'disconnected';
    error?: string;
    notice?: string;
  }) => void;
}): Promise<void> {
  input.onStatus({ error: '', notice: '', status: 'connecting' });
  try {
    const token = await input.tokenPromise;
    if (input.getEpoch() !== input.startEpoch) return;
    const verified = await verifyAndPersistDriveAuth({
      token,
      mode: input.mode,
      priorMeta: input.priorMeta,
      api: input.api,
      saveToken: input.saveToken,
    });
    if (input.getEpoch() !== input.startEpoch) return;
    await input.onVerified(verified);
  } catch (err) {
    if (input.getEpoch() !== input.startEpoch) return;
    const formatted = input.formatError(err);
    const status = input.mode === 'reconnect' ? 'reconnect_needed' : 'disconnected';
    if (formatted.kind === 'cancelled') {
      input.onStatus({ status, notice: formatted.message });
    } else {
      input.onStatus({ status, error: formatted.message });
    }
  }
}
