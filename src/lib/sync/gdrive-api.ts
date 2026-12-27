/**
 * Pure fetch-based Google Drive API v3 REST client for `appDataFolder`.
 * Supports RFC 2387 binary multipart/related uploads, automatic resumable fallback > 4 MB,
 * and explicit field masks.
 */
import { createDriveRequester, uploadResumableMedia } from './gdrive-http';
import type { DriveFileEntry } from './gdrive-types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS =
  'id,name,createdTime,modifiedTime,headRevisionId,version,mimeType,size';
const LIST_FIELDS = `nextPageToken,files(${FILE_FIELDS})`;
const DEFAULT_RESUMABLE_THRESHOLD = 4 * 1024 * 1024;

export interface DriveAccountIdentity {
  email?: string;
  permissionId?: string;
}

export interface DriveDownloadBytesResult {
  bytes: ArrayBuffer;
  contentType: string;
}

export interface DriveApiClient {
  fetchAccountIdentity(
    token: string,
    signal?: AbortSignal,
  ): Promise<DriveAccountIdentity>;
  listAppDataFiles(
    token: string,
    signal?: AbortSignal,
  ): Promise<DriveFileEntry[]>;
  getFileMetadata(
    token: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<DriveFileEntry>;
  downloadFileBytes(
    token: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<DriveDownloadBytesResult>;
  downloadFileText(
    token: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<string>;
  createAppDataFile(
    token: string,
    input: { name: string; mimeType: string; body: Blob | string },
    signal?: AbortSignal,
  ): Promise<DriveFileEntry>;
  updateFileMedia(
    token: string,
    fileId: string,
    input: { mimeType: string; body: Blob | string },
    signal?: AbortSignal,
  ): Promise<DriveFileEntry>;
  deleteFile(
    token: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

export function revisionToken(
  file: Pick<DriveFileEntry, 'headRevisionId' | 'version' | 'modifiedTime'>,
): string {
  return file.headRevisionId || file.version || file.modifiedTime || '';
}

function toBlob(body: Blob | string, mimeType: string): Blob {
  return typeof body === 'string' ? new Blob([body], { type: mimeType }) : body;
}

export function createDriveApiClient(options?: {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  resumableThresholdBytes?: number;
}): DriveApiClient {
  const request = createDriveRequester(options);
  const resumableThreshold =
    options?.resumableThresholdBytes ?? DEFAULT_RESUMABLE_THRESHOLD;

  return {
    async fetchAccountIdentity(token, signal) {
      const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(emailAddress,permissionId)')}`;
      const res = await request(url, { method: 'GET' }, token, signal);
      const data = (await res.json()) as {
        user?: { emailAddress?: string; permissionId?: string };
      };
      return {
        ...(data.user?.emailAddress ? { email: data.user.emailAddress } : {}),
        ...(data.user?.permissionId
          ? { permissionId: data.user.permissionId }
          : {}),
      };
    },

    async listAppDataFiles(token, signal) {
      const files: DriveFileEntry[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          spaces: 'appDataFolder',
          q: 'trashed = false',
          fields: LIST_FIELDS,
          pageSize: '1000',
        });
        if (pageToken) params.set('pageToken', pageToken);
        const res = await request(
          `${DRIVE_API_BASE}/files?${params.toString()}`,
          { method: 'GET' },
          token,
          signal,
        );
        const page = (await res.json()) as {
          files?: DriveFileEntry[];
          nextPageToken?: string;
        };
        if (Array.isArray(page.files)) files.push(...page.files);
        pageToken = page.nextPageToken;
      } while (pageToken);
      return files;
    },

    async getFileMetadata(token, fileId, signal) {
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`;
      const res = await request(url, { method: 'GET' }, token, signal);
      return (await res.json()) as DriveFileEntry;
    },

    async downloadFileBytes(token, fileId, signal) {
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
      const res = await request(url, { method: 'GET' }, token, signal);
      const bytes = await res.arrayBuffer();
      return {
        bytes,
        contentType: res.headers.get('Content-Type') ?? '',
      };
    },

    async downloadFileText(token, fileId, signal) {
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
      const res = await request(url, { method: 'GET' }, token, signal);
      return res.text();
    },

    async createAppDataFile(token, input, signal) {
      const blob = toBlob(input.body, input.mimeType);
      const metadata = {
        name: input.name,
        parents: ['appDataFolder'],
        mimeType: input.mimeType,
      };
      if (blob.size > resumableThreshold) {
        const initUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
        return uploadResumableMedia(request, {
          token,
          method: 'POST',
          initUrl,
          metadata,
          mimeType: input.mimeType,
          blob,
          signal,
        });
      }

      const safeMime = input.mimeType.replace(/[\r\n]/g, '').trim() || 'application/octet-stream';
      const boundary = `mize_${crypto.randomUUID().replace(/-/g, '')}`;
      const prefix =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${safeMime}\r\n\r\n`;
      const multipartBody = new Blob([prefix, blob, `\r\n--${boundary}--\r\n`]);
      const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
      const res = await request(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        },
        token,
        signal,
      );
      return (await res.json()) as DriveFileEntry;
    },

    async updateFileMedia(token, fileId, input, signal) {
      const blob = toBlob(input.body, input.mimeType);
      if (blob.size > resumableThreshold) {
        const initUrl = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
        return uploadResumableMedia(request, {
          token,
          method: 'PATCH',
          initUrl,
          metadata: null,
          mimeType: input.mimeType,
          blob,
          signal,
        });
      }

      const url = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${encodeURIComponent(FILE_FIELDS)}`;
      const res = await request(
        url,
        {
          method: 'PATCH',
          headers: { 'Content-Type': input.mimeType },
          body: blob,
        },
        token,
        signal,
      );
      return (await res.json()) as DriveFileEntry;
    },

    async deleteFile(token, fileId, signal) {
      const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`;
      await request(url, { method: 'DELETE' }, token, signal);
    },
  };
}
