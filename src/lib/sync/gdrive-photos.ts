/**
 * Bounded-concurrency Google Drive photo download/upload with strict raster MIME
 * validation, SHA-256 verification, and server-clock orphan pruning.
 */
import type { DatabaseClient } from '$lib/db/client';
import { sha256Hex } from '$lib/media/image';
import type { ImageRecord, RecipeRecord } from '$lib/types';
import type { DriveApiClient } from './gdrive-api';
import {
  DRIVE_IMAGE_PREFIX,
  DriveApiError,
  type DriveFileEntry,
  type DriveSyncProgress,
} from './gdrive-types';
import { isAllowedImageMimeType, SAFE_IMAGE_HASH_RE } from './validate';

const MAX_CONCURRENCY = 4;
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function extractImageHashFromName(name: string): string | null {
  if (!name.startsWith(DRIVE_IMAGE_PREFIX)) return null;
  const hash = name.slice(DRIVE_IMAGE_PREFIX.length);
  return SAFE_IMAGE_HASH_RE.test(hash) ? hash : null;
}

export function collectLiveImageHashes(recipes: RecipeRecord[]): Set<string> {
  const live = new Set<string>();
  for (const r of recipes) {
    if (r.deletedAt) continue;
    if (r.imageHash && SAFE_IMAGE_HASH_RE.test(r.imageHash)) {
      live.add(r.imageHash);
    }
    for (const rev of r.history ?? []) {
      const h = rev.snapshot.imageHash;
      if (h && SAFE_IMAGE_HASH_RE.test(h)) {
        live.add(h);
      }
    }
  }
  return live;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const count = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const current = items[cursor];
        cursor += 1;
        await worker(current);
      }
    }),
  );
}

export async function downloadMissingPhotos(input: {
  token: string;
  api: DriveApiClient;
  remoteRecipes: RecipeRecord[];
  localImageHashes: ReadonlySet<string>;
  remoteImages: ReadonlyMap<string, DriveFileEntry[]>;
  signal?: AbortSignal;
  onProgress?: (progress: DriveSyncProgress) => void;
}): Promise<{ images: ImageRecord[]; incomplete: boolean }> {
  const needed = collectLiveImageHashes(input.remoteRecipes);
  const toDownload: Array<{ hash: string; file: DriveFileEntry }> = [];
  let incomplete = false;

  for (const hash of needed) {
    if (input.localImageHashes.has(hash)) continue;
    const remoteEntry = input.remoteImages.get(hash)?.[0];
    if (!remoteEntry) {
      // Another device may still be uploading this photo
      incomplete = true;
      continue;
    }
    toDownload.push({ hash, file: remoteEntry });
  }

  if (toDownload.length === 0) {
    return { images: [], incomplete };
  }

  const images: ImageRecord[] = [];
  let completed = 0;
  input.onProgress?.({
    phase: 'downloading',
    completed: 0,
    total: toDownload.length,
  });

  await runWithConcurrency(toDownload, MAX_CONCURRENCY, async ({ hash, file }) => {
    if (input.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const { bytes, contentType } = await input.api.downloadFileBytes(
        input.token,
        file.id,
        input.signal,
      );
      const rawMime = file.mimeType || contentType;
      if (!isAllowedImageMimeType(rawMime) || bytes.byteLength === 0) {
        return;
      }
      const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
      if (SHA256_HEX_RE.test(hash) && typeof crypto !== 'undefined' && crypto.subtle) {
        const digest = await sha256Hex(bytes);
        if (digest !== hash.toLowerCase()) {
          return;
        }
      }
      images.push({
        hash,
        blob: new Blob([bytes], { type: cleanMime }),
        mimeType: cleanMime,
        width: 0,
        height: 0,
        byteLength: bytes.byteLength,
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      if (err instanceof DriveApiError && err.kind === 'auth_expired') throw err;
      incomplete = true;
    } finally {
      completed += 1;
      input.onProgress?.({
        phase: 'downloading',
        completed,
        total: toDownload.length,
      });
    }
  });

  return { images, incomplete };
}

export async function uploadMissingPhotos(input: {
  token: string;
  api: DriveApiClient;
  db: DatabaseClient;
  localRecipes: RecipeRecord[];
  localImageHashes: ReadonlySet<string>;
  remoteImages: Map<string, DriveFileEntry[]>;
  signal?: AbortSignal;
  onProgress?: (progress: DriveSyncProgress) => void;
}): Promise<{ uploadedHashes: Set<string>; incomplete: boolean }> {
  const needed = collectLiveImageHashes(input.localRecipes);
  const missingHashes: string[] = [];
  for (const hash of needed) {
    if (input.localImageHashes.has(hash) && !input.remoteImages.has(hash)) {
      missingHashes.push(hash);
    }
  }

  if (missingHashes.length === 0) {
    return { uploadedHashes: new Set(), incomplete: false };
  }

  const records = await input.db.getImagesByHashes(missingHashes);
  const validRecords = records.filter(
    (img) =>
      isAllowedImageMimeType(img.mimeType) &&
      img.blob &&
      img.blob.size > 0,
  );
  const uploadedHashes = new Set<string>();
  let incomplete = false;
  let completed = 0;

  input.onProgress?.({
    phase: 'uploading',
    completed: 0,
    total: validRecords.length,
  });

  await runWithConcurrency(validRecords, MAX_CONCURRENCY, async (img) => {
    if (input.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const cleanMime = img.mimeType.split(';')[0].trim().toLowerCase();
      const created = await input.api.createAppDataFile(
        input.token,
        {
          name: `${DRIVE_IMAGE_PREFIX}${img.hash}`,
          mimeType: cleanMime,
          body: img.blob,
        },
        input.signal,
      );
      uploadedHashes.add(img.hash);
      input.remoteImages.set(img.hash, [created]);
    } catch (err) {
      if (isAbortError(err)) throw err;
      if (
        err instanceof DriveApiError &&
        (err.kind === 'auth_expired' || err.kind === 'quota_exceeded')
      ) {
        throw err;
      }
      incomplete = true;
    } finally {
      completed += 1;
      input.onProgress?.({
        phase: 'uploading',
        completed,
        total: validRecords.length,
      });
    }
  });

  return { uploadedHashes, incomplete };
}

export async function pruneOrphanDrivePhotos(input: {
  token: string;
  api: DriveApiClient;
  liveRecipes: RecipeRecord[];
  remoteImages: ReadonlyMap<string, DriveFileEntry[]>;
  serverNowMs: number;
  signal?: AbortSignal;
}): Promise<number> {
  if (!Number.isFinite(input.serverNowMs)) return 0;
  const liveHashes = collectLiveImageHashes(input.liveRecipes);
  const toDelete: string[] = [];

  for (const [hash, entries] of input.remoteImages) {
    if (liveHashes.has(hash)) continue;
    for (const file of entries) {
      const modifiedMs = file.modifiedTime ? Date.parse(file.modifiedTime) : NaN;
      if (
        Number.isFinite(modifiedMs) &&
        input.serverNowMs - modifiedMs > ORPHAN_GRACE_MS
      ) {
        toDelete.push(file.id);
      }
    }
  }

  let deleted = 0;
  await runWithConcurrency(toDelete, MAX_CONCURRENCY, async (fileId) => {
    if (input.signal?.aborted) return;
    try {
      await input.api.deleteFile(input.token, fileId, input.signal);
      deleted += 1;
    } catch (err) {
      if (isAbortError(err)) throw err;
      // Best-effort cleanup
    }
  });
  return deleted;
}
