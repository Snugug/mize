/**
 * Stateless two-way Google Drive sync cycle with fast-path revision check,
 * duplicate catalog LWW consolidation, conflict retries, and safe photo pruning.
 */
import type { DatabaseClient } from '$lib/db/client';
import type { MergeSummary } from '$lib/types';
import { type DriveApiClient, revisionToken } from './gdrive-api';
import {
  hasLocalChangesForRemote,
  mergeRemoteCatalogs,
  parseDriveCatalog,
  selectWinningRemoteRecipes,
  serializeDriveCatalog,
} from './gdrive-catalog';
import { isAbortError } from './gdrive-http';
import {
  downloadMissingPhotos,
  extractImageHashFromName,
  pruneOrphanDrivePhotos,
  uploadMissingPhotos,
} from './gdrive-photos';
import {
  DRIVE_CATALOG_FILENAME,
  DRIVE_CATALOG_VERSION,
  DriveApiError,
  type DriveAccountMeta,
  type DriveCatalogPayload,
  type DriveFileEntry,
  type DriveSyncProgress,
} from './gdrive-types';

const MAX_CONFLICT_RETRIES = 2;

export interface DriveSyncCycleInput {
  token: string;
  api: DriveApiClient;
  db: DatabaseClient;
  meta: DriveAccountMeta;
  force?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: DriveSyncProgress) => void;
}

export interface DriveSyncCycleResult {
  cookbookFileId?: string;
  lastSyncedRevisionId: string;
  pendingPhotoSync: boolean;
  incompleteUpload: boolean;
  summary: MergeSummary;
  pushed: boolean;
}

function compareFiles(a: DriveFileEntry, b: DriveFileEntry): number {
  const timeA = a.createdTime ?? '';
  const timeB = b.createdTime ?? '';
  if (timeA !== timeB) return timeA.localeCompare(timeB);
  return a.id.localeCompare(b.id);
}

function emptySummary(): MergeSummary {
  return {
    recipesMerged: 0,
    mealsMerged: 0,
    imagesMerged: 0,
    groceryMerged: false,
    sessionsMerged: 0,
  };
}

function addSummary(acc: MergeSummary, next: MergeSummary): void {
  acc.recipesMerged += next.recipesMerged;
  acc.mealsMerged += next.mealsMerged;
  acc.imagesMerged += next.imagesMerged;
  acc.groceryMerged = Boolean(acc.groceryMerged || next.groceryMerged);
  acc.sessionsMerged = (acc.sessionsMerged ?? 0) + (next.sessionsMerged ?? 0);
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}

export async function runDriveSyncCycle(
  input: DriveSyncCycleInput,
): Promise<DriveSyncCycleResult> {
  const { token, api, db, meta, force = false, signal, onProgress } = input;
  const totalSummary = emptySummary();

  checkAborted(signal);
  onProgress?.({ phase: 'checking' });

  // Fast-path: single metadata check when local is clean and revision matches
  if (
    meta.cookbookFileId &&
    meta.lastSyncedRevisionId &&
    !meta.localDirty &&
    !meta.pendingPhotoSync &&
    !force
  ) {
    try {
      const remoteMeta = await api.getFileMetadata(
        token,
        meta.cookbookFileId,
        signal,
      );
      const remoteRev = revisionToken(remoteMeta);
      if (remoteRev && remoteRev === meta.lastSyncedRevisionId) {
        return {
          cookbookFileId: meta.cookbookFileId,
          lastSyncedRevisionId: remoteRev,
          pendingPhotoSync: false,
          incompleteUpload: false,
          summary: totalSummary,
          pushed: false,
        };
      }
    } catch (err) {
      if (!(err instanceof DriveApiError && err.kind === 'not_found')) {
        throw err;
      }
      // File disappeared remotely; fall through to full listing
    }
  }

  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
    checkAborted(signal);
    onProgress?.({ phase: 'checking' });

    const allFiles = await api.listAppDataFiles(token, signal);
    const catalogFiles = allFiles
      .filter((f) => f.name === DRIVE_CATALOG_FILENAME)
      .sort(compareFiles);
    const remoteImages = new Map<string, DriveFileEntry[]>();
    for (const file of allFiles) {
      const hash = extractImageHashFromName(file.name);
      if (!hash) continue;
      const list = remoteImages.get(hash) ?? [];
      list.push(file);
      remoteImages.set(hash, list);
    }
    for (const list of remoteImages.values()) {
      list.sort(compareFiles);
    }

    const canonical = catalogFiles[0];
    const duplicateCatalogs = catalogFiles.slice(1);

    // Pull and validate ALL remote catalogs (aborting immediately on corrupt or version > 1)
    let remoteMerged: DriveCatalogPayload = {
      version: DRIVE_CATALOG_VERSION,
      recipes: [],
      meals: [],
    };
    if (catalogFiles.length > 0) {
      const parsedCatalogs: DriveCatalogPayload[] = [];
      for (const file of catalogFiles) {
        checkAborted(signal);
        const text = await api.downloadFileText(token, file.id, signal);
        parsedCatalogs.push(parseDriveCatalog(text));
      }
      remoteMerged = mergeRemoteCatalogs(parsedCatalogs);
    }

    // Download only missing remote photos for remote recipes that win LWW over local
    const [existingLocalRecipes, existingLocalImageHashes] = await Promise.all([
      db.allRecipes(true),
      db.allImageHashes(),
    ]);
    const winningRemoteRecipes = selectWinningRemoteRecipes(
      remoteMerged.recipes,
      existingLocalRecipes,
    );
    const { images: downloadedImages, incomplete: incompleteDownload } =
      await downloadMissingPhotos({
        token,
        api,
        remoteRecipes: winningRemoteRecipes,
        localImageHashes: new Set(existingLocalImageHashes),
        remoteImages,
        signal,
        onProgress,
      });

    // Merge remote catalog & downloaded photos into local IndexedDB without bumping local dirty
    const hasRemoteData =
      remoteMerged.recipes.length > 0 ||
      remoteMerged.meals.length > 0 ||
      downloadedImages.length > 0 ||
      Boolean(remoteMerged.grocery) ||
      (remoteMerged.sessions?.length ?? 0) > 0;
    if (hasRemoteData) {
      checkAborted(signal);
      const merged = await db.mergeArchiveRemote({
        recipes: remoteMerged.recipes,
        meals: remoteMerged.meals,
        images: downloadedImages,
        grocery: remoteMerged.grocery,
        sessions: remoteMerged.sessions,
      });
      addSummary(totalSummary, merged);
    }

    // Read post-merge local snapshot and upload missing local photos BEFORE updating cookbook.json
    checkAborted(signal);
    const [localRecipes, localMeals, postImageHashes, localGrocery, localSessions] =
      await Promise.all([
        db.allRecipes(true),
        db.allMeals(true),
        db.allImageHashes(),
        db.getGroceryList(),
        db.allSessions(),
      ]);

    const { incomplete: incompleteUpload } = await uploadMissingPhotos({
      token,
      api,
      db,
      localRecipes,
      localImageHashes: new Set(postImageHashes),
      remoteImages,
      signal,
      onProgress,
    });

    const needsCatalogPush =
      catalogFiles.length === 0 ||
      duplicateCatalogs.length > 0 ||
      hasLocalChangesForRemote(
        {
          recipes: localRecipes,
          meals: localMeals,
          grocery: localGrocery,
          sessions: localSessions,
        },
        remoteMerged,
      );

    let finalFile = canonical;
    let pushed = false;

    if (needsCatalogPush) {
      // Optimistic concurrency check on every attempt (final conflict throws instead of overwriting)
      if (canonical) {
        const expectedRev = revisionToken(canonical);
        let fresh: DriveFileEntry;
        try {
          fresh = await api.getFileMetadata(token, canonical.id, signal);
        } catch (err) {
          if (err instanceof DriveApiError && err.kind === 'not_found') {
            continue;
          }
          throw err;
        }
        if (expectedRev && revisionToken(fresh) !== expectedRev) {
          continue;
        }
      }

      onProgress?.({ phase: 'saving' });
      const payloadText = serializeDriveCatalog({
        recipes: localRecipes,
        meals: localMeals,
        grocery: localGrocery,
        sessions: localSessions,
      });

      finalFile = canonical
        ? await api.updateFileMedia(
            token,
            canonical.id,
            { mimeType: 'application/json', body: payloadText },
            signal,
          )
        : await api.createAppDataFile(
            token,
            {
              name: DRIVE_CATALOG_FILENAME,
              mimeType: 'application/json',
              body: payloadText,
            },
            signal,
          );
      pushed = true;

      // Best-effort cleanup of duplicate catalogs
      let remainingDuplicates = 0;
      for (const dup of duplicateCatalogs) {
        try {
          await api.deleteFile(token, dup.id, signal);
        } catch (err) {
          if (isAbortError(err)) throw err;
          remainingDuplicates += 1;
        }
      }

      // Safe server-clock 24h orphan photo pruning
      const serverNowMs = finalFile.modifiedTime
        ? Date.parse(finalFile.modifiedTime)
        : NaN;
      if (
        !incompleteUpload &&
        remainingDuplicates === 0 &&
        Number.isFinite(serverNowMs)
      ) {
        await pruneOrphanDrivePhotos({
          token,
          api,
          liveRecipes: localRecipes,
          remoteImages,
          serverNowMs,
          signal,
        });
      }
    }

    // Best-effort cleanup of duplicate img-<hash> entries on both push and pull syncs
    for (const entries of remoteImages.values()) {
      for (const dupImg of entries.slice(1)) {
        try {
          await api.deleteFile(token, dupImg.id, signal);
        } catch (err) {
          if (isAbortError(err)) throw err;
        }
      }
    }

    const pendingPhotoSync = incompleteDownload || incompleteUpload;
    const rev = finalFile ? revisionToken(finalFile) : '';

    return {
      cookbookFileId: finalFile?.id,
      lastSyncedRevisionId: pendingPhotoSync ? '' : rev,
      pendingPhotoSync,
      incompleteUpload,
      summary: totalSummary,
      pushed,
    };
  }

  throw new DriveApiError(
    'transient',
    'Concurrent Google Drive sync conflict; retry shortly',
  );
}
