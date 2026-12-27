import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseClient } from '$lib/db/client';
import { resetDatabase } from '$lib/db/idb';
import * as ops from '$lib/db/operations';
import { sha256Hex } from '$lib/media/image';
import type { DriveApiClient } from '$lib/sync/gdrive-api';
import {
  CorruptCatalogError,
  serializeDriveCatalog,
  UpdateRequiredError,
} from '$lib/sync/gdrive-catalog';
import { runDriveSyncCycle } from '$lib/sync/gdrive-sync';
import {
  DRIVE_CATALOG_FILENAME,
  DRIVE_IMAGE_PREFIX,
  DriveApiError,
  type DriveAccountMeta,
  type DriveFileEntry,
} from '$lib/sync/gdrive-types';
import type { ImageRecord, MealRecord, RecipeRecord } from '$lib/types';

const db: DatabaseClient = { ...ops, mergeArchiveRemote: ops.mergeArchive };

const R1 = '11111111-1111-4111-8111-111111111111';
const R2 = '22222222-2222-4222-8222-222222222222';
const R3 = '33333333-3333-4333-8333-333333333333';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeRecipe(id: string, name: string, updatedAt: number, extra: Partial<RecipeRecord> = {}): RecipeRecord {
  return {
    id,
    updatedAt,
    name,
    source: '',
    yield: { min: 2, unit: 'servings' },
    difficulty: 'easy',
    equipment: [],
    rating: 4,
    favorite: false,
    groups: [],
    ...extra,
  };
}

function makeMeal(id: string, name: string, updatedAt: number): MealRecord {
  return {
    id,
    updatedAt,
    name,
    items: [],
    checkedShopKeys: [],
  };
}

async function makeImage(bytes: Uint8Array, mimeType = 'image/webp'): Promise<ImageRecord> {
  const hash = await sha256Hex(bytes.slice().buffer);
  return {
    hash,
    blob: new Blob([bytes.slice()], { type: mimeType }),
    mimeType,
    width: 400,
    height: 300,
    byteLength: bytes.byteLength,
  };
}

interface StoredDriveFile {
  entry: DriveFileEntry;
  bytes: Uint8Array;
}

class FakeDriveServer {
  files = new Map<string, StoredDriveFile>();
  nextId = 1;
  nextRev = 1;
  serverNowMs = Date.parse('2026-12-26T12:00:00.000Z');
  log: string[] = [];
  failDownloadIds = new Set<string>();
  failNextImageUpload = false;
  injectConflictOnce?: () => void;

  seedFile(name: string, mimeType: string, content: string | Uint8Array, modifiedIso?: string): DriveFileEntry {
    const id = `file-${this.nextId++}`;
    const rev = `rev-${this.nextRev++}`;
    const time = modifiedIso ?? new Date(this.serverNowMs).toISOString();
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const entry: DriveFileEntry = {
      id,
      name,
      mimeType,
      createdTime: time,
      modifiedTime: time,
      headRevisionId: rev,
      size: String(bytes.byteLength),
    };
    this.files.set(id, { entry, bytes });
    return entry;
  }

  api(): DriveApiClient {
    const server = this;
    return {
      async fetchAccountIdentity() {
        return { email: 'chef@example.com', permissionId: 'perm-1' };
      },
      async listAppDataFiles() {
        server.log.push('list');
        return [...server.files.values()].map((f) => ({ ...f.entry }));
      },
      async getFileMetadata(_t, fileId) {
        server.log.push(`meta:${fileId}`);
        if (server.injectConflictOnce) {
          const fn = server.injectConflictOnce;
          server.injectConflictOnce = undefined;
          fn();
        }
        const f = server.files.get(fileId);
        if (!f) throw new DriveApiError('not_found', 'Not found', { status: 404 });
        return { ...f.entry };
      },
      async downloadFileBytes(_t, fileId) {
        server.log.push(`dlBytes:${fileId}`);
        if (server.failDownloadIds.has(fileId)) {
          throw new DriveApiError('transient', 'Simulated download error', { status: 503 });
        }
        const f = server.files.get(fileId);
        if (!f) throw new DriveApiError('not_found', 'Not found', { status: 404 });
        return { bytes: f.bytes.slice().buffer, contentType: f.entry.mimeType ?? '' };
      },
      async downloadFileText(_t, fileId) {
        server.log.push(`dlText:${fileId}`);
        const f = server.files.get(fileId);
        if (!f) throw new DriveApiError('not_found', 'Not found', { status: 404 });
        return new TextDecoder().decode(f.bytes);
      },
      async createAppDataFile(_t, input) {
        server.log.push(`create:${input.name}`);
        if (input.name.startsWith(DRIVE_IMAGE_PREFIX) && server.failNextImageUpload) {
          server.failNextImageUpload = false;
          throw new DriveApiError('transient', 'Simulated upload failure', { status: 503 });
        }
        const bytes =
          typeof input.body === 'string'
            ? new TextEncoder().encode(input.body)
            : new Uint8Array(await input.body.arrayBuffer());
        return server.seedFile(input.name, input.mimeType, bytes);
      },
      async updateFileMedia(_t, fileId, input) {
        server.log.push(`update:${fileId}`);
        const f = server.files.get(fileId);
        if (!f) throw new DriveApiError('not_found', 'Not found', { status: 404 });
        const bytes =
          typeof input.body === 'string'
            ? new TextEncoder().encode(input.body)
            : new Uint8Array(await input.body.arrayBuffer());
        f.bytes = bytes;
        f.entry.headRevisionId = `rev-${server.nextRev++}`;
        f.entry.modifiedTime = new Date(server.serverNowMs).toISOString();
        f.entry.size = String(bytes.byteLength);
        return { ...f.entry };
      },
      async deleteFile(_t, fileId) {
        server.log.push(`delete:${fileId}`);
        server.files.delete(fileId);
      },
    };
  }
}

function baseMeta(overrides: Partial<DriveAccountMeta> = {}): DriveAccountMeta {
  return {
    linked: true,
    localDirty: true,
    mutationSeq: 1,
    pendingPhotoSync: false,
    ...overrides,
  };
}

describe('gdrive-sync two-way engine', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('uploads local photos before creating cookbook.json and fast-paths clean no-op syncs', async () => {
    const server = new FakeDriveServer();
    const img = await makeImage(new Uint8Array([1, 2, 3, 4, 5]));
    await ops.putImage(img);
    await ops.putRecipe(makeRecipe(R1, 'Roast Chicken', 1000, { imageHash: img.hash }));
    await ops.putMeal(makeMeal(M1, 'Sunday', 1100));

    const first = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta(),
    });
    expect(first.pushed).toBe(true);
    expect(first.cookbookFileId).toBeTruthy();
    expect(first.lastSyncedRevisionId).toBeTruthy();
    expect(first.pendingPhotoSync).toBe(false);

    // Photos must be created BEFORE cookbook.json
    const photoIdx = server.log.findIndex((x) => x.startsWith(`create:${DRIVE_IMAGE_PREFIX}`));
    const catIdx = server.log.indexOf(`create:${DRIVE_CATALOG_FILENAME}`);
    expect(photoIdx).toBeGreaterThan(-1);
    expect(photoIdx).toBeLessThan(catIdx);

    // Fast-path no-op: only 1 metadata call
    server.log.length = 0;
    const second = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({
        cookbookFileId: first.cookbookFileId,
        lastSyncedRevisionId: first.lastSyncedRevisionId,
        localDirty: false,
      }),
    });
    expect(second.pushed).toBe(false);
    expect(server.log).toEqual([`meta:${first.cookbookFileId}`]);
  });

  it('restores recipes & verified photos to a fresh device and rejects SVG or corrupted hashes', async () => {
    const server = new FakeDriveServer();
    const goodImg = await makeImage(new Uint8Array([9, 8, 7, 6]));
    const badHash = await sha256Hex(new Uint8Array([1, 1, 1]).buffer);
    const svgHash = await sha256Hex(new Uint8Array([2, 2, 2]).buffer);

    server.seedFile(`${DRIVE_IMAGE_PREFIX}${goodImg.hash}`, 'image/webp', new Uint8Array([9, 8, 7, 6]));
    server.seedFile(`${DRIVE_IMAGE_PREFIX}${badHash}`, 'image/webp', new Uint8Array([9, 9, 9])); // hash mismatch
    server.seedFile(`${DRIVE_IMAGE_PREFIX}${svgHash}`, 'image/svg+xml', '<svg/>'); // XSS MIME

    server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({
        recipes: [
          makeRecipe(R1, 'Good Photo', 2000, { imageHash: goodImg.hash }),
          makeRecipe(R2, 'Bad Hash', 2000, { imageHash: badHash }),
          makeRecipe(R3, 'Svg Reject', 2000, { imageHash: svgHash }),
        ],
        meals: [],
      }),
    );

    const res = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: false }),
    });

    expect(res.summary.recipesMerged).toBe(3);
    expect(res.summary.imagesMerged).toBe(1);
    expect(await ops.getImage(goodImg.hash)).toBeDefined();
    expect(await ops.getImage(badHash)).toBeUndefined();
    expect(await ops.getImage(svgHash)).toBeUndefined();
  });

  it('consolidates duplicate cookbook.json files and aborts cleanly on corrupt or v2 duplicates', async () => {
    const server = new FakeDriveServer();
    const c1 = server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({ recipes: [makeRecipe(R1, 'From A', 1000)], meals: [] }),
      '2026-12-26T10:00:00.000Z',
    );
    const c2 = server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({ recipes: [makeRecipe(R2, 'From B', 2000)], meals: [] }),
      '2026-12-26T10:01:00.000Z',
    );

    const res = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: false }),
    });
    expect(res.pushed).toBe(true);
    expect(res.cookbookFileId).toBe(c1.id);
    expect(server.files.has(c2.id)).toBe(false);
    expect((await ops.allRecipes()).map((r) => r.id).sort()).toEqual([R1, R2]);

    // Now seed a corrupt duplicate — must abort WITHOUT deleting anything
    const bad = server.seedFile(DRIVE_CATALOG_FILENAME, 'application/json', '{broken');
    await expect(
      runDriveSyncCycle({ token: 'tok', api: server.api(), db, meta: baseMeta() }),
    ).rejects.toThrow(CorruptCatalogError);
    expect(server.files.has(bad.id)).toBe(true);

    // Replace bad with v2 — must throw UpdateRequiredError
    server.files.get(bad.id)!.bytes = new TextEncoder().encode(
      JSON.stringify({ version: 2, recipes: [], meals: [] }),
    );
    await expect(
      runDriveSyncCycle({ token: 'tok', api: server.api(), db, meta: baseMeta() }),
    ).rejects.toThrow(UpdateRequiredError);
  });

  it('retries on mid-sync headRevisionId conflict and accumulates MergeSummary', async () => {
    const server = new FakeDriveServer();
    const cat = server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({ recipes: [makeRecipe(R1, 'Initial', 1000)], meals: [] }),
    );
    await ops.putRecipe(makeRecipe(R2, 'Local New', 3000));

    // When pre-write getFileMetadata runs, simulate Device B writing R3 concurrently
    server.injectConflictOnce = () => {
      const f = server.files.get(cat.id)!;
      f.bytes = new TextEncoder().encode(
        serializeDriveCatalog({
          recipes: [makeRecipe(R1, 'Initial', 1000), makeRecipe(R3, 'Concurrent B', 4000)],
          meals: [],
        }),
      );
      f.entry.headRevisionId = `rev-${server.nextRev++}`;
    };

    const res = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: true }),
    });

    expect(res.pushed).toBe(true);
    // R1 merged on attempt 1 + R3 merged on attempt 2 = 2
    expect(res.summary.recipesMerged).toBe(2);
    expect((await ops.allRecipes()).map((r) => r.id).sort()).toEqual([R1, R2, R3]);
  });

  it('keeps pendingPhotoSync=true and clears revision token when a photo download or upload fails transiently', async () => {
    const server = new FakeDriveServer();
    const img = await makeImage(new Uint8Array([5, 6, 7, 8]));
    const imgEntry = server.seedFile(`${DRIVE_IMAGE_PREFIX}${img.hash}`, 'image/webp', new Uint8Array([5, 6, 7, 8]));
    server.failDownloadIds.add(imgEntry.id);
    server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({
        recipes: [makeRecipe(R1, 'Photo Retry', 2000, { imageHash: img.hash })],
        meals: [],
      }),
    );

    const failed = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: false }),
    });
    expect(failed.summary.recipesMerged).toBe(1);
    expect(failed.pendingPhotoSync).toBe(true);
    expect(failed.lastSyncedRevisionId).toBe('');

    // Next sync retries photo download and succeeds
    server.failDownloadIds.clear();
    const recovered = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({
        cookbookFileId: failed.cookbookFileId,
        lastSyncedRevisionId: failed.lastSyncedRevisionId,
        localDirty: false,
        pendingPhotoSync: failed.pendingPhotoSync,
      }),
    });
    expect(recovered.pendingPhotoSync).toBe(false);
    expect(recovered.lastSyncedRevisionId).toBeTruthy();
    expect(await ops.getImage(img.hash)).toBeDefined();
  });

  it('prunes orphan Drive photos using server-to-server 24h comparison immune to client clock skew', async () => {
    const server = new FakeDriveServer();
    server.serverNowMs = Date.parse('2026-12-26T12:00:00.000Z');
    const oldOrphan = server.seedFile(
      `${DRIVE_IMAGE_PREFIX}aaaaaaaaaaaaaaaa`,
      'image/webp',
      new Uint8Array([1, 2]),
      '2026-12-24T10:00:00.000Z', // > 24h before serverNowMs
    );
    const freshOrphan = server.seedFile(
      `${DRIVE_IMAGE_PREFIX}bbbbbbbbbbbbbbbb`,
      'image/webp',
      new Uint8Array([3, 4]),
      '2026-12-26T11:30:00.000Z', // only 30m before serverNowMs
    );
    await ops.putRecipe(makeRecipe(R1, 'No Photo', 5000));

    await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: true }),
    });

    expect(server.files.has(oldOrphan.id)).toBe(false);
    expect(server.files.has(freshOrphan.id)).toBe(true);
  });

  it('marks incompleteUpload and pendingPhotoSync when a photo upload fails transiently', async () => {
    const server = new FakeDriveServer();
    const img = await makeImage(new Uint8Array([11, 22, 33, 44]));
    await ops.putImage(img);
    await ops.putRecipe(makeRecipe(R1, 'Upload Retry Dish', 3000, { imageHash: img.hash }));
    server.failNextImageUpload = true;

    const failed = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: true }),
    });
    expect(failed.incompleteUpload).toBe(true);
    expect(failed.pendingPhotoSync).toBe(true);
    expect(failed.lastSyncedRevisionId).toBe('');
  });

  it('throws conflict error on 3 consecutive conflicts instead of blindly overwriting remote', async () => {
    const server = new FakeDriveServer();
    const cat = server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({ recipes: [makeRecipe(R1, 'Remote Original', 1000)], meals: [] }),
    );
    await ops.putRecipe(makeRecipe(R2, 'Local Draft', 5000));

    const api = server.api();
    const origMeta = api.getFileMetadata;
    api.getFileMetadata = async (t, id, sig) => {
      const f = server.files.get(cat.id)!;
      f.entry.headRevisionId = `rev-${server.nextRev++}`;
      return origMeta(t, id, sig);
    };

    await expect(
      runDriveSyncCycle({ token: 'tok', api, db, meta: baseMeta({ localDirty: true }) }),
    ).rejects.toMatchObject({ kind: 'transient' });
    // Remote catalog was NOT blindly overwritten with R2
    expect(new TextDecoder().decode(server.files.get(cat.id)!.bytes)).not.toContain('Local Draft');
  });

  it('resolves equal-updatedAt tombstone over live without ping-pong and skips photos of locally superseded recipes', async () => {
    const server = new FakeDriveServer();
    const staleImg = await makeImage(new Uint8Array([77, 88, 99]));
    const staleImgEntry = server.seedFile(
      `${DRIVE_IMAGE_PREFIX}${staleImg.hash}`,
      'image/webp',
      new Uint8Array([77, 88, 99]),
    );
    // Remote has tombstone for R1 at updatedAt=5000 and older live R2 at updatedAt=1000 with photo
    server.seedFile(
      DRIVE_CATALOG_FILENAME,
      'application/json',
      serializeDriveCatalog({
        recipes: [
          makeRecipe(R1, '', 5000, { deletedAt: 5000 }),
          makeRecipe(R2, 'Old Remote R2', 1000, { imageHash: staleImg.hash }),
        ],
        meals: [],
      }),
    );

    // Local has live R1 at equal updatedAt=5000 and newer deleted R2 at updatedAt=9000
    await ops.putRecipe(makeRecipe(R1, 'Live Equal Tie', 5000));
    await ops.putRecipe(makeRecipe(R2, 'Deleted Locally', 9000, { deletedAt: 9000 }));

    const res = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: true }),
    });
    expect(res.summary.recipesMerged).toBe(1);
    expect((await ops.getRecipe(R1))?.deletedAt).toBe(5000);
    // Stale photo for locally-superseded R2 was NEVER downloaded
    expect(server.log).not.toContain(`dlBytes:${staleImgEntry.id}`);
    expect(await ops.getImage(staleImg.hash)).toBeUndefined();
  });

  it('syncs checked meal prep sessions two-way with Google Drive including unchecks', async () => {
    const server = new FakeDriveServer();
    await ops.putRecipe(makeRecipe(R1, 'Roast Turkey', 1000));
    await ops.putMeal(makeMeal(M1, 'Thanksgiving', 1100));
    const sessionKey = `meal:${M1}:${R1}`;
    await ops.putSession({
      key: sessionKey,
      scale: 1,
      checkedIngredientIds: ['ing-t1'],
      checkedGroupIds: ['g-brine:0', 'g-brine:1'],
      checkedShopKeys: [],
      updatedAt: 2000,
    });

    // Device A pushes meal + checked prep steps to Drive
    const pushRes = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: true }),
    });
    expect(pushRes.pushed).toBe(true);

    // Fresh Device B pulls from Drive and receives checked prep steps
    await resetDatabase();
    const pullRes = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: false }),
    });
    expect(pullRes.summary.sessionsMerged).toBe(1);
    const pulled = await ops.getSession(sessionKey);
    expect(pulled?.checkedGroupIds).toEqual(['g-brine:0', 'g-brine:1']);
    expect(pulled?.checkedIngredientIds).toEqual(['ing-t1']);

    // Device B unchecks all steps with newer timestamp and pushes back to Drive
    await ops.putSession({
      key: sessionKey,
      scale: 1,
      checkedIngredientIds: [],
      checkedGroupIds: [],
      checkedShopKeys: [],
      updatedAt: 3000,
    });
    const uncheckPush = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({
        cookbookFileId: pullRes.cookbookFileId,
        lastSyncedRevisionId: pullRes.lastSyncedRevisionId,
        localDirty: true,
      }),
    });
    expect(uncheckPush.pushed).toBe(true);

    // Device A (still holding older checked session at 2000) syncs and gets cleared steps
    await ops.putSession({
      key: sessionKey,
      scale: 1,
      checkedIngredientIds: ['ing-t1'],
      checkedGroupIds: ['g-brine:0', 'g-brine:1'],
      checkedShopKeys: [],
      updatedAt: 2000,
    });
    const pullUncheck = await runDriveSyncCycle({
      token: 'tok',
      api: server.api(),
      db,
      meta: baseMeta({ localDirty: false }),
    });
    expect(pullUncheck.summary.sessionsMerged).toBe(1);
    expect((await ops.getSession(sessionKey))?.checkedGroupIds).toEqual([]);
  });
});
