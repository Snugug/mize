# Google Drive Backup & Sync + Dedicated Sync Page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add serverless, zero-backend Google Drive backup and automatic two-way sync using `drive.appdata`, and upgrade Mize's Sync & Backup modal into a dedicated `/sync` (and `/sync/:code`) page.

**Architecture:** Split Drive storage (`cookbook.json` catalog + immutable content-addressed raw `img-<hash>` blobs in `appDataFolder`) using pure `fetch` Drive v3 calls and lazy-loaded Google Identity Services (GIS) OAuth tokens cached encrypted in IndexedDB `secrets`. Durable `localStorage` dirty tracking, Web Locks serialization, and `BroadcastChannel` multi-tab coordination power debounced auto-sync while a lazy-loaded `SyncView` hosts Google Drive, on-demand P2P Device Sync, and File Backup cards.

**Tech Stack:** TypeScript 5.8, Svelte 5 runes, Vite 6 + VitePWA, native IndexedDB Worker RPC, WebCrypto AES-GCM, Web Locks API, BroadcastChannel, Google Identity Services Token Client, Google Drive API v3 REST, Vitest + `fake-indexeddb`, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-26-google-drive-sync-design.md](../specs/2026-12-26-google-drive-sync-design.md)
**Status:** Hardened after independent Dev + UX Plan Review

## Global Constraints

- **Zero server backend:** All OAuth and Drive API traffic goes browser-to-Google only; no Mize backend or refresh-token server.
- **Single narrow scope:** `https://www.googleapis.com/auth/drive.appdata` ONLY; never call `google.accounts.oauth2.revoke` on single-device Disconnect.
- **Hard `<= 350` LOC cap** on every non-test source file (excluding `*.md` and lockfiles). Never game line counts by stripping comments or formatting.
- **WCAG 2.2 AA & Zero Layout Shift (0px CLS):** Native semantic HTML, `:focus-visible`, >= 44px coarse targets, >= 3:1 non-text contrast (`--spine-orange` `#e46a1a`, never `--favorite` on dark spine), non-color `aria-current="page"` indicator, fixed reserved slots on all cards, permanently mounted `role="alert"` / polite live regions outside ticking `<time>` and `<progress>`, `forced-color-adjust: none` for High Contrast indicators.
- **Show, Don't Tell:** No explanatory prose paragraphs on the Sync page; concise labels and predictable affordances only.
- **No unsolicited popups:** Never invoke `requestAccessToken` outside a direct synchronous user click handler (`preloadGis()` runs when `SyncView` is online so clicks invoke `requestAccessToken` synchronously with zero `await`).
- **Zero bundle/network tax for non-Drive users:** Never load `accounts.google.com/gsi/client` on `/`; keep `gdrive-session.svelte.ts` free of static imports from `gdrive-auth`/`gdrive-api`/`gdrive-catalog`/`gdrive-sync`; lazy-load `SyncView` with a reserved pending shell; never connect to Metered WebRTC signaling on `/sync` until **Pair Device**, **Connect**, or `/sync/:code` deep link.

---

## Task 1: Core DB Client Hook, Monotonic `saveRecipe`, `loadCookbook` Race Guard, Env Types & Sanitizer Hardening

**Files:**
- Create: `src/vite-env.d.ts`
- Modify: `src/lib/db/client.ts`
- Modify: `src/lib/state/cookbook.svelte.ts`
- Modify: `src/lib/sync/validate.ts`
- Modify: `src/lib/sync/validate-recipe.ts`
- Modify: `tests/unit/sync/archive.test.ts`
- Modify: `tests/unit/sync/validate.test.ts`
- Modify: `tests/integration/cookbook.test.ts`
- Modify: `tests/integration/grocery.test.ts`

**Interfaces:**
- Produces in `src/lib/db/client.ts`:
  - `export type DatabaseClient = WorkerAPI & { mergeArchiveRemote: WorkerAPI['mergeArchive'] };`
  - `export const database: DatabaseClient;`
  - `export function onCookbookMutated(listener: () => void): () => void;`
- Produces in `src/lib/sync/validate.ts`:
  - `export const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<string>;`
  - `export function isAllowedImageMimeType(mimeType: unknown): mimeType is string;`
  - `export const SAFE_IMAGE_HASH_RE: RegExp;`

- [ ] **Step 1: Write failing unit & integration tests**

1. In `tests/unit/sync/validate.test.ts`: test `isAllowedImageMimeType` + `isValidSerializedImage` rejecting `image/svg+xml` and invalid hashes, `sanitizeMeal` stripping malformed `deletedAt`, and `sanitizeRecipe` stripping invalid `imageHash`.
2. In `tests/unit/sync/archive.test.ts`: update `'hash1'` fixture (5 chars) to `'a1b2c3d4e5f60718'` (16 chars) so it conforms to `SAFE_IMAGE_HASH_RE`.
3. In `tests/integration/cookbook.test.ts`:
   - Test `saveRecipe` enforces strictly monotonic `updatedAt` even when `existing.updatedAt` is 60s ahead of `Date.now()`.
   - Test `loadCookbook()` race against optimistic `updateRecipeMeta` / `saveMeal` / `saveGrocery`: an in-flight `loadCookbook()` started before `updateRecipeMeta` must NEVER overwrite the newer optimistic state when it resolves.
4. Add `tests/unit/db/client-mutation.test.ts`: test `onCookbookMutated` fires on `putRecipe`, `deleteRecipe`, `putMeal`, `deleteMeal`, `putGroceryList`, and non-empty `mergeArchive`, and does **NOT** fire on `putImage`, `putDraft`, `putSession`, `putSecret`, `mergeArchiveRemote`, or a 0-merged `mergeArchive`.

- [ ] **Step 2: Run tests to verify failures**

Run: `pnpm test tests/unit/sync/ tests/unit/db/ tests/integration/cookbook.test.ts tests/integration/grocery.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement changes**

1. Create `src/vite-env.d.ts`:
   ```ts
   /// <reference types="vite/client" />

   interface ImportMetaEnv {
     readonly VITE_GOOGLE_CLIENT_ID?: string;
   }

   interface ImportMeta {
     readonly env: ImportMetaEnv;
   }
   ```
2. In `src/lib/sync/validate.ts`: export `SAFE_IMAGE_HASH_RE = /^[a-z0-9_-]{8,128}$/i`, `ALLOWED_IMAGE_MIME_TYPES`, `isAllowedImageMimeType`; validate `deletedAt` in `sanitizeMeal` (finite number else delete); enforce `SAFE_IMAGE_HASH_RE` and `isAllowedImageMimeType` in `isValidSerializedImage`.
3. In `src/lib/sync/validate-recipe.ts`: validate `imageHash` against `SAFE_IMAGE_HASH_RE` (delete invalid `imageHash`).
4. In `src/lib/db/client.ts`:
   - Export `DatabaseClient = WorkerAPI & { mergeArchiveRemote: WorkerAPI['mergeArchive'] }` and `onCookbookMutated`.
   - Extend `bind(method, isWrite = false, notifyMutation = false)`: when `notifyMutation` is true and write succeeds, skip notification ONLY if `method === 'mergeArchive'` returned all-zero counts (`recipesMerged === 0 && mealsMerged === 0 && imagesMerged === 0 && !groceryMerged`); otherwise notify all listeners safely.
   - Set `notifyMutation = true` on `putRecipe`, `deleteRecipe`, `putMeal`, `deleteMeal`, `putGroceryList`, `mergeArchive`.
   - Expose `mergeArchiveRemote: bind('mergeArchive', true, false)` (preserves persistent storage, quota recovery, and storage estimates without firing `onCookbookMutated`).
5. In `src/lib/state/cookbook.svelte.ts`:
   - Guard BOTH `try` assignment AND `catch` in `loadCookbook()` with `if (loadSeq !== seq) return;`.
   - Add `bumpLoadEpoch()` that increments `loadSeq` (and returns `Boolean(inFlightLoad)`) inside `updateRecipeMeta`, `saveMeal`, and `saveGrocery`; if an `inFlightLoad` was active when an optimistic write ran, schedule a follow-up `void loadCookbook()` after the DB write completes so neither the local edit nor freshly merged remote records are dropped.
   - Make `saveRecipe` strictly monotonic: `const existing = cookbook.recipes.find((r) => r.id === plain.id); const floor = Math.max(existing?.updatedAt ?? 0, plain.updatedAt || 0); plain.updatedAt = Math.max(Date.now(), floor + 1);`.
6. Update `$lib/db/client` mocks in `tests/integration/cookbook.test.ts` and `tests/integration/grocery.test.ts` to expose `mergeArchiveRemote` and `onCookbookMutated`.

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm test tests/unit/sync/ tests/unit/db/ tests/integration/cookbook.test.ts tests/integration/grocery.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/vite-env.d.ts src/lib/db/client.ts src/lib/state/cookbook.svelte.ts src/lib/sync/validate.ts src/lib/sync/validate-recipe.ts tests/
git commit -m "feat(sync): harden sanitizers, monotonic saveRecipe, loadCookbook guard, and DB mutation hook"
```

---

## Task 2: Drive Types, Client ID Config, Durable Metadata Store & Broadcast Channel

**Files:**
- Create: `src/lib/sync/gdrive-types.ts`
- Create: `src/lib/sync/gdrive-meta.ts`
- Test: `tests/unit/sync/gdrive-meta.test.ts`

**Interfaces:**
- Produces in `src/lib/sync/gdrive-types.ts`:
  - `DRIVE_APPDATA_SCOPE`, `DRIVE_CATALOG_FILENAME`, `DRIVE_IMAGE_PREFIX`, `DRIVE_CATALOG_VERSION`
  - `DriveAccountMeta`, `DriveSyncStatus`, `DriveSyncProgress`, `DriveFileEntry`, `DriveCatalogPayload`, `DriveApiErrorKind`, `DriveApiError`, `DriveAuthErrorKind`, `DriveAuthError`, `DriveBroadcastMessage`
- Produces in `src/lib/sync/gdrive-meta.ts`:
  - `getGoogleClientId(): string`
  - `isDriveConfigured(): boolean`
  - `readDriveMeta(): DriveAccountMeta | null`
  - `writeDriveMeta(meta: DriveAccountMeta): void`
  - `clearDriveMeta(): void`
  - `markDriveMetaDirty(): DriveAccountMeta | null`
  - `createDriveBroadcastChannel(onMessage: (msg: DriveBroadcastMessage) => void): { post: (msg: DriveBroadcastMessage) => void; close: () => void }`

*(Keeping `getGoogleClientId()` and `isDriveConfigured()` in `gdrive-meta.ts` keeps `gdrive-session.svelte.ts` 100% free of static imports from `gdrive-auth.ts`, preserving Vite dynamic code-splitting!)*

- [ ] **Step 1: Write failing unit tests in `tests/unit/sync/gdrive-meta.test.ts` (with `// @vitest-environment happy-dom`)**

Test: `readDriveMeta` returns `null` when missing/corrupt; `writeDriveMeta` + `markDriveMetaDirty` durably persists `localDirty: true` and increments `mutationSeq`; `clearDriveMeta` removes key; `isDriveConfigured()` reflects `vi.stubEnv('VITE_GOOGLE_CLIENT_ID', ...)`; `createDriveBroadcastChannel` posts & closes cleanly and degrades gracefully when `BroadcastChannel` is undefined.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-meta.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-types.ts` and `src/lib/sync/gdrive-meta.ts`**

Keep both files concise (`<= 140` LOC each).

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-meta.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-types.ts src/lib/sync/gdrive-meta.ts tests/unit/sync/gdrive-meta.test.ts
git commit -m "feat(sync): add Google Drive types, config, durable metadata store, and broadcast channel"
```

---

## Task 3: Drive Catalog Serialization, Tombstone Compaction & LWW Reconciliation

**Files:**
- Create: `src/lib/sync/gdrive-catalog.ts`
- Test: `tests/unit/sync/gdrive-catalog.test.ts`

**Interfaces:**
- Consumes: `sanitizeRecipe` (`./validate-recipe`), `sanitizeMeal`, `sanitizeGroceryList`, `isRecord` (`./validate`), `DriveCatalogPayload`, `DRIVE_CATALOG_VERSION` (`./gdrive-types`).
- Produces in `src/lib/sync/gdrive-catalog.ts`:
  - `export class UpdateRequiredError extends Error {}`
  - `export class CorruptCatalogError extends Error {}`
  - `export function serializeDriveCatalog(input: { recipes: RecipeRecord[]; meals: MealRecord[]; grocery?: GroceryListRecord }): string`
  - `export function parseDriveCatalog(text: string): DriveCatalogPayload`
  - `export function mergeRemoteCatalogs(catalogs: DriveCatalogPayload[]): DriveCatalogPayload`
  - `export function hasLocalChangesForRemote(local: { recipes: RecipeRecord[]; meals: MealRecord[]; grocery?: GroceryListRecord }, remote: DriveCatalogPayload): boolean`

- [ ] **Step 1: Write failing unit tests in `tests/unit/sync/gdrive-catalog.test.ts`**

Test:
1. Round-trip of live recipes (with variants), meals (with plans), and global grocery list.
2. Tombstone compaction: deleted recipes strip `groups`, `variants`, `equipment`, `imageHash`, `source`, `name` while passing `sanitizeRecipe`; deleted meals strip `items`, `checkedShopKeys`, `plan`, `name` while passing `sanitizeMeal`.
3. `version: 2` throws `UpdateRequiredError`; malformed JSON or missing `version`/`recipes`/`meals` throws `CorruptCatalogError`.
4. `mergeRemoteCatalogs`: LWW by `updatedAt`; on equal `updatedAt`, tombstone wins over live record, else canonical earlier catalog wins deterministically.
5. `hasLocalChangesForRemote`: false when timestamps match, true when local has newer or remote-missing recipe/tombstone/meal/grocery.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-catalog.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-catalog.ts` (`<= 180` LOC)**

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-catalog.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-catalog.ts tests/unit/sync/gdrive-catalog.test.ts
git commit -m "feat(sync): add Drive catalog serializer, tombstone compaction, and LWW reconciliation"
```

---

## Task 4: Google Drive v3 REST API Client

**Files:**
- Create: `src/lib/sync/gdrive-api.ts`
- Test: `tests/unit/sync/gdrive-api.test.ts`

**Interfaces:**
- Consumes: `DriveFileEntry`, `DriveApiError`, `DriveApiErrorKind` (`./gdrive-types`).
- Produces in `src/lib/sync/gdrive-api.ts`:
  - `export interface DriveAccountIdentity { email?: string; permissionId?: string; }`
  - `export interface DriveApiClient { fetchAccountIdentity(...); listAppDataFiles(...); getFileMetadata(...); downloadFileBytes(...); downloadFileText(...); createAppDataFile(...); updateFileMedia(...); deleteFile(...); }`
  - `export function createDriveApiClient(options?: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; resumableThresholdBytes?: number }): DriveApiClient`
  - `export function revisionToken(file: Pick<DriveFileEntry, 'headRevisionId' | 'version' | 'modifiedTime'>): string`

- [ ] **Step 1: Write failing unit tests in `tests/unit/sync/gdrive-api.test.ts`**

Test with mocked `fetchImpl` and zero-delay `sleep`:
1. `fetchAccountIdentity`: requests `about?fields=user(emailAddress,permissionId)`.
2. `listAppDataFiles`: passes `spaces=appDataFolder`, `q=trashed = false`, explicit `fields`, and paginates `nextPageToken`.
3. `createAppDataFile`: constructs RFC 2387 `multipart/related` with random per-request boundary, `parents: ['appDataFolder']`, explicit `?fields=...`, and exact raw binary `Uint8Array([0, 255, 13, 10, 42])` round-tripping byte-for-byte.
4. Resumable upload fallback: converts string/Blob to `Blob` first so multi-byte UTF-8 size is exact (`blob.size > resumableThresholdBytes`), sends `X-Upload-Content-Type` and `X-Upload-Content-Length`, reads `Location`, and `PUT`s raw bytes for both `createAppDataFile` and `updateFileMedia`.
5. Error classification & backoff:
   - `401` → `DriveApiError('auth_expired')` (no retry).
   - `403` `storageQuotaExceeded` → `DriveApiError('quota_exceeded')` (no retry).
   - `403` `rateLimitExceeded` / `userRateLimitExceeded` → retries with backoff (up to 3×).
   - `429` with `Retry-After` → retries with backoff, throws `DriveApiError('rate_limited')` if exhausted.
   - `404` → `DriveApiError('not_found')`.
   - `503` → `DriveApiError('transient')`.
   - `AbortError` (`signal.aborted`) → passes straight through immediately without retrying or wrapping as `'transient'`.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-api.ts` (`<= 310` LOC)**

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-api.ts tests/unit/sync/gdrive-api.test.ts
git commit -m "feat(sync): implement Google Drive v3 REST client with resumable uploads and backoff"
```

---

## Task 5: Google Identity Services Auth & Encrypted Token Cache

**Files:**
- Create: `src/lib/sync/gdrive-auth.ts`
- Test: `tests/unit/sync/gdrive-auth.test.ts`

**Interfaces:**
- Consumes: `database` (`$lib/db/client`), `getGoogleClientId` (`./gdrive-meta`), `DRIVE_APPDATA_SCOPE`, `DriveAuthError` (`./gdrive-types`).
- Produces in `src/lib/sync/gdrive-auth.ts`:
  - `export const TOKEN_SKEW_MS = 120_000;`
  - `export interface CachedDriveToken { accessToken: string; expiresAt: number; }`
  - `export function preloadGis(options?: { timeoutMs?: number }): Promise<void>`
  - `export function isGisReady(): boolean`
  - `export function requestDriveToken(options: { prompt: '' | 'select_account'; loginHint?: string }): Promise<CachedDriveToken>`
  - `export function readCachedToken(): Promise<CachedDriveToken | null>`
  - `export function saveCachedToken(token: CachedDriveToken): Promise<boolean>`
  - `export function clearCachedToken(): Promise<void>`
  - `export function isTokenFresh(token: CachedDriveToken | null, now?: number): token is CachedDriveToken`

- [ ] **Step 1: Write failing unit tests in `tests/unit/sync/gdrive-auth.test.ts` (with `// @vitest-environment happy-dom`)**

Test:
1. `preloadGis()` injects at most one `<script src="https://accounts.google.com/gsi/client">`, initializes `TokenClient` with both `callback` and `error_callback`, and resets loader promise on error/timeout so retry works.
2. `requestDriveToken()` calls `tokenClient.requestAccessToken` **synchronously** before any microtask (assert called synchronously during the function call!) passing `login_hint` (never deprecated `hint`).
3. `error_callback({ type: 'popup_closed' })` → rejects `DriveAuthError('cancelled')`; `popup_failed_to_open` → `DriveAuthError('popup_blocked')`; `callback({ error: 'access_denied' })` → `DriveAuthError('cancelled')`.
4. Missing `drive.appdata` scope in response → rejects `DriveAuthError('scope_denied')`.
5. `saveCachedToken` / `readCachedToken` / `clearCachedToken` uses `secrets` `'gdrive-token'`, checks `TOKEN_SKEW_MS`, and returns `false` without throwing when `database.putSecret` resolves `{ ok: false, reason: 'crypto_unavailable' }`.
6. Never calls `google.accounts.oauth2.revoke`.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-auth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-auth.ts` (`<= 240` LOC)**

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-auth.ts tests/unit/sync/gdrive-auth.test.ts
git commit -m "feat(sync): add GIS OAuth token client and encrypted Drive token cache"
```

---

## Task 6: Two-Way Drive Sync Engine & Photo Transfer Module

**Files:**
- Create: `src/lib/sync/gdrive-photos.ts`
- Create: `src/lib/sync/gdrive-sync.ts`
- Test: `tests/unit/sync/gdrive-sync.test.ts`

**Interfaces:**
- Produces in `src/lib/sync/gdrive-photos.ts`:
  - `export function extractImageHashFromName(name: string): string | null`
  - `export function downloadMissingPhotos(...): Promise<{ images: ImageRecord[]; incomplete: boolean }>`
  - `export function uploadMissingPhotos(...): Promise<{ uploadedHashes: Set<string>; incomplete: boolean }>`
  - `export function pruneOrphanDrivePhotos(...): Promise<number>`
- Produces in `src/lib/sync/gdrive-sync.ts`:
  - `export interface DriveSyncCycleInput { token: string; api: DriveApiClient; db: DatabaseClient; meta: DriveAccountMeta; force?: boolean; signal?: AbortSignal; onProgress?: (progress: DriveSyncProgress) => void; }`
  - `export interface DriveSyncCycleResult { cookbookFileId?: string; lastSyncedRevisionId: string; pendingPhotoSync: boolean; incompleteUpload: boolean; summary: MergeSummary; pushed: boolean; }`
  - `export function runDriveSyncCycle(input: DriveSyncCycleInput): Promise<DriveSyncCycleResult>`

- [ ] **Step 1: Write failing integration tests in `tests/unit/sync/gdrive-sync.test.ts`**

Implement in-memory `FakeDriveServer` + real `fake-indexeddb` testing:
1. First backup to empty Drive (photos uploaded before `cookbook.json`; skips `mergeArchiveRemote` when remote is empty).
2. Fresh device restore (catalog + photos pulled with SHA-256 verification + `MergeSummary`).
3. Fast-path no-op (only `getFileMetadata` called when clean & revision matches; `undefined === undefined` NEVER triggers fast-path).
4. Concurrent two-device edits + deletions converging without data loss.
5. Duplicate `cookbook.json` & duplicate `img-<hash>` consolidation; aborting without deletion if any duplicate catalog is corrupt or `version: 2`.
6. Mid-sync `headRevisionId` conflict retry loop **accumulating** `MergeSummary` across iterations without losing either device's edits.
7. Incomplete photo download/upload leaves `pendingPhotoSync: true` and `lastSyncedRevisionId: ''` so next sync bypasses fast-path and retries.
8. Security: remote `image/svg+xml` MIME or bad SHA-256 digest dropped cleanly without aborting recipe merge.
9. Server-clock 24h orphan pruning: deletes >24h unreferenced photo relative to `writtenFile.modifiedTime`; preserves <24h photo even if client `Date.now()` is 10 days ahead.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-sync.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-photos.ts` (`<= 190` LOC) and `src/lib/sync/gdrive-sync.ts` (`<= 240` LOC)**

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-photos.ts src/lib/sync/gdrive-sync.ts tests/unit/sync/gdrive-sync.test.ts
git commit -m "feat(sync): implement two-way Google Drive sync engine and photo transfer"
```

---

## Task 7: Reactive Drive Session Store, Lock/Error Helpers & Auto-Sync Scheduler

**Files:**
- Create: `src/lib/sync/gdrive-lock.ts`
- Create: `src/lib/sync/gdrive-session.svelte.ts`
- Test: `tests/unit/sync/gdrive-session.test.ts`

**Interfaces:**
- Produces in `src/lib/sync/gdrive-lock.ts`:
  - `export function withDriveSyncLock<T>(ifAvailable: boolean, fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>`
  - `export function formatDriveError(err: unknown): { kind: 'cancelled' | 'auth_expired' | 'quota_exceeded' | 'error'; message: string }`
- Produces in `src/lib/sync/gdrive-session.svelte.ts`:
  - `export const driveState` (reactive Svelte 5 state object)
  - `export function initDriveSync(): () => void`
  - `export function prepareGoogleSignIn(): Promise<void>`
  - `export function connectGoogleDrive(): Promise<void>`
  - `export function reconnectGoogleDrive(): Promise<void>`
  - `export function syncGoogleDriveNow(options?: { background?: boolean; force?: boolean }): Promise<void>`
  - `export function disconnectGoogleDrive(): Promise<void>`

**Zero static imports of `gdrive-auth`, `gdrive-api`, `gdrive-catalog`, `gdrive-sync` inside `gdrive-session.svelte.ts`!** Cache `let loadedAuth: typeof import('./gdrive-auth') | null = null;` inside `prepareGoogleSignIn()` so `connectGoogleDrive()` / `reconnectGoogleDrive()` call `loadedAuth.requestDriveToken(...)` synchronously on line 1.

- [ ] **Step 1: Write failing tests in `tests/unit/sync/gdrive-session.test.ts` (with `// @vitest-environment happy-dom`)**

Test with in-memory `FakeBroadcastChannel` + both stubbed `navigator.locks` and `navigator.locks === undefined`:
1. Unlinked boot (`initDriveSync()`): stays `disconnected`, re-evaluates `driveState.configured`, makes zero network/GIS calls.
2. Local mutation while linked persists `localDirty: true`, sets `hasPendingChanges = true`, and runs debounced sync after 4s (`vi.useFakeTimers()`).
3. Account-switch protection on `reconnectGoogleDrive()`: rejects mismatched account, discards token, stays `reconnect_needed`; ALSO **fails closed** if `fetchAccountIdentity` throws when `meta.permissionId || meta.email` is already stored; backfills identity if previously empty.
4. HTTP `401` clears token, preserves `localDirty`, transitions to `reconnect_needed`.
5. `quota_exceeded` pauses auto-sync until manual `syncGoogleDriveNow`.
6. Disconnect-vs-in-flight-sync race: aborts `AbortController`, swallows `AbortError`, bumps `sessionEpoch`, prevents finishing sync from resurrecting `mize.gdrive.meta.v1` or `driveState.linked`.
7. Mid-sync `mutationSeq` bump: finalize re-reads `readDriveMeta()`, keeps `localDirty: true` + latest `mutationSeq`, and schedules one follow-up debounced sync.
8. `visibilitychange` (`visible`) detects expired token → `reconnect_needed` without popup; `online` resumes dirty sync (60s throttle when clean).
9. Multi-tab `BroadcastChannel`: `disconnected` aborts & resets, `synced` with `merged: true` calls `loadCookbook()`, `dirty` marks pending, `token_updated` recovers a sibling tab from `reconnect_needed` (and `token_updated` is NOT broadcast when `saveCachedToken` returns `false`).
10. `navigator.locks` contention (`ifAvailable: true` skips background run while manual waits) + in-tab mutex fallback.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/gdrive-session.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/sync/gdrive-lock.ts` (`<= 120` LOC) and `src/lib/sync/gdrive-session.svelte.ts` (`<= 310` LOC)**

- [ ] **Step 4: Run test to verify pass**

Run: `pnpm test tests/unit/sync/gdrive-session.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync/gdrive-lock.ts src/lib/sync/gdrive-session.svelte.ts tests/unit/sync/gdrive-session.test.ts
git commit -m "feat(sync): add reactive Google Drive session store, lock helper, and auto-sync scheduler"
```

---

## Task 8: Sync Page Components, Shared Card Styles, P2P `idle` Phase & `aria-disabled` Button Styling

*(Ordered BEFORE deleting `SyncDialog.svelte` so the repo compiles cleanly at the end of Task 8!)*

**Files:**
- Modify: `src/styles/controls.css`
- Modify: `src/styles/progress.css`
- Modify: `src/lib/sync/session.svelte.ts`
- Modify: `src/lib/sync/qr.ts`
- Create: `src/lib/sync/format-summary.ts`
- Create: `src/components/sync/sync-cards.css`
- Create: `src/components/sync/GoogleDriveSection.svelte`
- Create: `src/components/sync/DeviceSyncSection.svelte`
- Modify: `src/components/sync/FileBackupSection.svelte` (keep `onImported?: () => void` optional during Task 8 so `SyncDialog` stays green)
- Create: `src/views/SyncView.svelte`
- Test: `tests/unit/sync/format-summary.test.ts`

**Interfaces:**
- Produces in `src/lib/sync/session.svelte.ts`: `SyncPhase` includes `'idle'` (default `'idle'`); `stop()` resets `syncState.phase = 'idle'`, `code = ''`, `error = ''`, `summary = null`.
- Produces in `src/views/SyncView.svelte`: `interface Props { initialCode?: string }`.

- [ ] **Step 1: Write failing unit tests in `tests/unit/sync/format-summary.test.ts`**

Test `formatMergeSummary(summary)` and `formatRelativeSyncTime(timestamp, now)` (`just now`, `4m ago`, `2h ago`, `3d ago`).

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/unit/sync/format-summary.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement shared styles, helpers, and Sync page components**

1. **`src/styles/controls.css`**: Replace `:disabled` guards with `:is(:disabled, [aria-disabled='true'])` on `.btn:disabled`, `.btn:hover`, `.btn-primary:hover`, `.btn-accent-soft:hover`, `.btn-danger:hover`, `.btn-ghost:hover`, and `label.btn:has(:disabled)`.
2. **`src/styles/progress.css`**: Add subtle `border: 1px solid var(--border);` on `progress.progress-bar` so the track boundary is crisp against `--surface`.
3. **`src/lib/sync/session.svelte.ts`**: Add `'idle'` to `SyncPhase` (initial `'idle'`), and reset `syncState.phase = 'idle'`, `code = ''`, `error = ''`, `summary = null` inside `stop()` (`fail()` already sets `'failed'` after `stop()`).
4. **`src/lib/sync/qr.ts`**: Update SVG `aria-label` to `"Pairing QR code"`.
5. **`src/lib/sync/format-summary.ts` (`<= 60` LOC)** & **`src/components/sync/sync-cards.css` (`<= 140` LOC)**: shared `.sync-card` surface (`background: var(--surface); border: 1.5px solid var(--border-strong); border-radius: var(--radius-md);`), Krete `h2`, reserved feedback overlay (`grid-area: 1 / 1; min-block-size: 1.5rem;`), `.status-err`, `.status-note`.
6. **`src/components/sync/GoogleDriveSection.svelte` (`<= 270` LOC)**:
   - 9px left tri-stripe matching `UpdatePrompt.svelte` (`grid-template-columns: 9px minmax(0, 1fr); overflow: clip;` + `repeat(3, 3px)` stripe with `border-inline-end: 1px solid var(--border-strong)`).
   - `container-type: inline-size;` card header: single-row above `22rem`, stacks truncated account email cleanly below `22rem` with reserved `min-block-size: 1.35rem` when linked.
   - **Single persistent primary `<button bind:this={primaryBtnEl} class="btn btn-primary">`** (locked `min-inline-size: 8.5rem` when linked; morphs into `Retry` on `gisError` rather than adding a second wrapping button; uses `aria-disabled="true"` + click guard when offline/syncing/loading GIS so focus never drops!).
   - Demoted `Disconnect` (`.btn-ghost`, `margin-inline-start: auto`) opens native `<Dialog title="Disconnect Google Drive?">` (`Cancel` + `.btn-danger` `Disconnect`, showing `Unsynced changes stay on this device.` ONLY when `hasPendingChanges`). Uses `focusPrimaryAfterDialogClose` checked inside `<Dialog onClose>` → `await tick()` → focus `primaryBtnEl` + `suppressPointerFocusIfNeeded(primaryBtnEl)`.
   - Reserved status/progress stage (`min-block-size: 2.75rem`, `flex-wrap: nowrap`): determinate/indeterminate `<progress class="progress-bar">` while syncing, 60s-timer `<time datetime={iso}>` when synced, `Changes pending` / `Offline` / `Session expired` as appropriate, blank when disconnected & online, plus inline `<a href={href('/')} class="btn btn-sm">View Recipes</a>` when remote records merged.
   - Permanently mounted overlaid `role="alert"` and `aria-live="polite" aria-atomic="true"` feedback slot (zero double-gap, zero CLS).
7. **`src/components/sync/DeviceSyncSection.svelte` (`<= 250` LOC)**:
   - `<section class="sync-card" aria-labelledby="device-sync-heading">` (NO `aria-live` on `<section>`).
   - `<h2 id="device-sync-heading" bind:this={headingEl} tabindex="-1">Device Sync</h2>` + exported `focusHeading()`.
   - Uses `syncState.phase === 'idle'`; zero Metered requests until **Pair Device**, **Connect**, or `/sync/:code` deep link. Pre-fills `peerCode` from `initialCode` even when offline!
   - Tracks `lastMode: 'host' | 'connect'` + `lastCode` so **Retry** (`aria-label="Retry device sync"`) retries the actual failed mode and keeps `#sync-code-input` editable on `connect` failure.
   - Adds **Cancel** button during `waiting`/`finding`/`connecting`/`syncing` (`stop()` + `navigate('/sync', { replace: true })` if deep-linked), `<progress class="progress-bar">` during connecting/syncing, no nested `role="img"` around `.qr`, `<a href={href('/')} class="btn btn-sm btn-primary">View Recipes</a>` on `done`, and `await tick()` focus restoration + `suppressPointerFocusIfNeeded()`.
8. **`src/components/sync/FileBackupSection.svelte` (`<= 140` LOC)**:
   - Card wrapper with `container-type: inline-size` and unnamed `@container (inline-size < 14rem)`.
   - `aria-label="Export .recipebook backup"` on Export (using `aria-disabled` while busy); `aria-label="Import .recipebook or .mizerecipe"` on `<input type="file">` (NOT `<label>`!) with focus restoration if dropped after import.
   - Reserved feedback slot **below** buttons (`role="alert"`, `aria-live="polite"` summary, and `<a href={href('/')} class="btn btn-sm">View Recipes</a>` **outside** the live region).
9. **`src/views/SyncView.svelte` (`<= 140` LOC)**:
   - `import '$styles/progress.css';`
   - Full `74rem` `<header class="head"><h1 bind:this={pageHeadingEl} tabindex="-1">Sync & Backup</h1></header>`, and `.sync-grid` below with `max-inline-size: 56rem` and `.sync-grid.has-featured > :global(:first-child) { grid-column: 1 / -1; }`.
   - Snapshot `const startedFromDeepLink = untrack(() => Boolean(initialCode));` once on mount so `navigate('/sync', { replace: true })` NEVER unmounts `DeviceSyncSection` or jumps layout!
   - `$effect` triggers `void prepareGoogleSignIn()` whenever `driveState.configured && !driveState.offline && !driveState.gisReady && !driveState.gisError` (handles offline → online recovery!).
   - Deterministic post-`NavDrawer` focus on mount: if `#mobile-nav-drawer` is currently `open`, wait for its `'close'` event (`{ once: true }`, cleaned up on destroy) before focusing `<h1>` (or `DeviceSyncSection`'s `<h2>` on deep link) + `suppressPointerFocusIfNeeded()`.

- [ ] **Step 4: Run checks & tests**

Run: `pnpm check && pnpm test`
Expected: 0 errors, all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/styles/controls.css src/styles/progress.css src/lib/sync/session.svelte.ts src/lib/sync/qr.ts src/lib/sync/format-summary.ts src/components/sync/ src/views/SyncView.svelte tests/unit/sync/format-summary.test.ts
git commit -m "feat(sync): add dedicated SyncView and Google Drive, Device Sync, and File Backup cards"
```

---

## Task 9: Routing, Navigation, Accessible Status Indicators, Lazy `SyncView` Shell & Remove `SyncDialog`

**Files:**
- Modify: `src/lib/state/routes.ts`
- Modify: `src/components/ui/Icon.svelte`
- Modify: `src/components/ui/AppNav.svelte`
- Modify: `src/components/ui/app-nav.css`
- Modify: `src/components/ui/NavDrawer.svelte`
- Modify: `src/components/ui/nav-drawer.css`
- Modify: `src/views/LibraryView.svelte`
- Modify: `src/App.svelte`
- Modify: `src/components/sync/FileBackupSection.svelte` (drop temporary optional `onImported` prop)
- Delete: `src/components/sync/SyncDialog.svelte`
- Test: `tests/unit/router.test.ts`

- [ ] **Step 1: Write failing router test in `tests/unit/router.test.ts`**

Assert `parseLocation('/sync')` → `{ name: 'sync' }`, `parseLocation('/sync/')` → `{ name: 'sync' }`, `parseLocation('/sync/AB12CD34')` → `{ name: 'sync', code: 'AB12CD34' }`.

- [ ] **Step 2: Run router test to verify failure**

Run: `pnpm test tests/unit/router.test.ts`
Expected: FAIL.

- [ ] **Step 3: Wire routing, icons, nav, and `App.svelte`**

1. **`src/lib/state/routes.ts`**: Update `Route` to `{ name: 'sync'; code?: string }` and match both `/sync` and `/sync/:code`.
2. **`src/components/ui/Icon.svelte`**: Add ONLY the icons actually used (`'cloud'` and `'devices'` from `@material-symbols/svg-400/rounded/` — zero unused SVG bloat).
3. **`src/components/ui/AppNav.svelte` & `app-nav.css`**:
   - Remove `onOpenSync`. Derive `isSync`, `driveBadge` (`'attention' | 'syncing' | null`), `syncLabel`, and `menuLabel` (binding both `aria-label={menuLabel}` and `title={menuLabel}` on `.menu-trigger`).
   - Replace Sync `<button>` with `<a href={href('/sync')} class="spine-btn sync-link" aria-current={isSync ? 'page' : undefined} aria-label={syncLabel} title={syncLabel}>`, mirrored in `.fit-probe`.
   - Render `.status-dot` at `inset-block-start: 0.25rem; inset-inline-end: 0.25rem;` on Sync link AND mirrored on `.menu-trigger` when `isCompact && !drawerExpanded`.
   - `.status-dot-attention`: solid `--spine-orange` (`#e46a1a`), `1.5px solid var(--spine-bg)` (switching to `--spine-surface` on hover/active).
   - `.status-dot-syncing`: opaque interior `background: var(--spine-bg)` (switching to `--spine-surface` on hover/active), `2px solid var(--spine-gold-bright)` hollow ring.
   - `@media (forced-colors: active)` with `forced-color-adjust: none;` on both dot classes (`Highlight` / `Canvas`).
   - Guard `.spine-rail .spine-btn:hover:not([aria-current='page'])` and give `.spine-rail .spine-btn[aria-current='page']` `background: var(--spine-surface); border-color: var(--spine-gold-bright); color: var(--spine-gold-bright); text-decoration: none;`.
4. **`src/components/ui/NavDrawer.svelte` & `nav-drawer.css`**:
   - Remove `onOpenSync`; accept `isSync`, `driveBadge`, `syncLabel`.
   - Add **Sync & Backup** inside `<nav class="drawer-nav" aria-label="Primary">` as `<a href={href('/sync')} class="drawer-link" aria-current={isSync ? 'page' : undefined} aria-label={syncLabel} onclick={handleNavClick}>` with inline `.drawer-status-dot` (`margin-inline-start: auto; flex-shrink: 0;`).
   - Render `.drawer-footer` conditionally `{#if wakeLock.supported}`.
5. **`src/views/LibraryView.svelte`**: Replace empty-state `onOpenSync` button with `<a href={href('/sync')} class="btn">`.
6. **`src/App.svelte`**:
   - Remove `SyncDialog`, `syncOpen`, `deepLinkCode`, `openSync`, `closeSync`.
   - Call `cleanupDrive = initDriveSync()` in `onMount`, clean up in `onDestroy`.
   - Memoize `let syncViewPromise: Promise<typeof import('$views/SyncView.svelte')> | undefined;` and load lazily inside `{#if router.route.name === 'sync'}` with a reserved pending shell (`min-block-size: 28rem` + `<h1>Sync & Backup</h1>`) and `{:catch}` fallback so `.site-footer` never jumps and offline chunk errors degrade cleanly.
   - Guard `<UpdatePrompt open={swState.needRefresh && router.route.name !== 'sync' && driveState.status !== 'syncing' && syncState.phase !== 'syncing'} ... />`.
   - Sync `document.title` (`Sync & Backup — Mize` on `/sync`, `Mize` elsewhere).
7. Delete `src/components/sync/SyncDialog.svelte` and remove optional `onImported` from `FileBackupSection.svelte`.

- [ ] **Step 4: Run full typecheck, tests, and build (verify `SyncView` and Drive modules code-split cleanly!)**

Run: `pnpm check && pnpm check:ext && pnpm test && pnpm build`
Expected: 0 errors, all tests PASS, clean Vite chunk split.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(sync): route /sync to lazy SyncView, promote nav link, and remove SyncDialog"
```

---

## Task 10: Privacy Policy, About Page, Hosting Headers & CI Wiring

**Files:**
- Modify: `privacy.html`
- Modify: `about.html`
- Modify: `firebase.json`
- Modify: `.github/workflows/ci.yml`

- [ ] **Step 1: Update `privacy.html` and `about.html`**

- In `privacy.html`:
  - Bump revision date to `December 26, 2026`.
  - Update lede to clarify Mize has no Mize user accounts, analytics, tracking cookies, or Mize-hosted cloud cookbook database (while offering optional backup to your own Google Drive).
  - Add `<section aria-labelledby="sec-gdrive">` (**Google Drive Sync**) detailing `drive.appdata` hidden app sandbox, direct browser-to-Google transfer, local encrypted short-lived token cache, and the verbatim Google verification sentence: *"Mize's use and transfer of information received from Google APIs to any other app will adhere to [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements."*
  - Update **Retention, deletion, and updates** with disconnecting on `/sync`, removing Mize's hidden app data in Google Drive (**Settings → Manage Apps**), and revoking access at `https://myaccount.google.com/permissions`.
- In `about.html`: mention optional direct Google Drive backup (`drive.appdata`) alongside peer-to-peer sync and `.recipebook` export.

- [ ] **Step 2: Update `firebase.json` and `.github/workflows/ci.yml`**

- In `firebase.json`: add `Cross-Origin-Opener-Policy: same-origin-allow-popups` for `"source": "!(assets|icons|splash)/**"` (covers pre-rewrite SPA routes `/`, `/sync`, `/sync/*`, `/privacy`, `/about` without applying to immutable assets).
- In `.github/workflows/ci.yml` `build_web`: pass `VITE_GOOGLE_CLIENT_ID: ${{ github.event_name != 'pull_request' && vars.VITE_GOOGLE_CLIENT_ID || '' }}` into `pnpm build` (preventing `origin_mismatch` on PR preview channels).

- [ ] **Step 3: Verify build**

Run: `pnpm build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add privacy.html about.html firebase.json .github/workflows/ci.yml
git commit -m "docs(sync): update privacy policy, COOP header, and CI Google Client ID wiring"
```

---

## Task 11: Real-Browser E2E Suite, Dual Preview Setup, Existing E2E Updates & Live Browser Audit

**Files:**
- Modify: `vite.config.ts` (`outDir: process.env.MIZE_OUT_DIR || 'dist'`)
- Modify: `.gitignore` (add `dist-e2e`)
- Modify: `playwright.config.ts` (dual projects/webServers: port `4173` serving unconfigured `dist/`, port `4174` serving `dist-e2e` built with `VITE_GOOGLE_CLIENT_ID=test-client-id.apps.googleusercontent.com`)
- Modify: `tests/e2e/app.spec.ts`
- Modify: `tests/e2e/modal-focus.spec.ts`
- Modify: `tests/e2e/ui-refinements.spec.ts`
- Create: `tests/e2e/sync-page.spec.ts`

- [ ] **Step 1: Configure `vite.config.ts`, `.gitignore`, and `playwright.config.ts`**

- In `vite.config.ts` `build`: set `outDir: process.env.MIZE_OUT_DIR || 'dist'`.
- In `.gitignore`: add `dist-e2e`.
- In `playwright.config.ts`:
  - `chromium` project (`baseURL: 'http://127.0.0.1:4173'`, `testIgnore: '**/sync-page.spec.ts'`) backed by `pnpm preview --host 127.0.0.1 --port 4173`.
  - `sync-gdrive` project (`baseURL: 'http://127.0.0.1:4174'`, `testMatch: '**/sync-page.spec.ts'`) backed by `VITE_GOOGLE_CLIENT_ID=test-client-id.apps.googleusercontent.com MIZE_OUT_DIR=dist-e2e pnpm build && MIZE_OUT_DIR=dist-e2e pnpm preview --host 127.0.0.1 --port 4174`.

- [ ] **Step 2: Update existing E2E specs**

- `tests/e2e/app.spec.ts`:
  - Update `flyoutMetrics.links` to `['Recipes', 'Meals', 'Groceries', 'Sync & Backup']`; null-guard `dlg.querySelector('.drawer-footer')`.
  - Click `drawer.getByRole('link', { name: 'Sync & Backup' })`, assert `/sync` + `<h1>Sync & Backup</h1>` + drawer closed + Google Drive card cleanly omitted on unconfigured port `4173`, test Web Share Export, then navigate back via `Recipes` link.
- `tests/e2e/modal-focus.spec.ts`:
  - Verify pointer tap on `NavDrawer`'s `Sync & Backup` link navigates to `/sync`, waits for drawer close, lands focus on `<h1>Sync & Backup</h1>` with `pointerFocus: true` (no visible ring), and pressing `Tab` restores the visible focus ring! Also verify keyboard `Enter` shows visible focus ring on `<h1>`.
- `tests/e2e/ui-refinements.spec.ts`:
  - Update step 5 to navigate via `drawer.getByRole('link', { name: 'Sync & Backup' })`, wait for drawer close, verify `#sync-code-input` dash formatting & backspacing on `/sync`, and remove modal `Close` click.

- [ ] **Step 3: Write `tests/e2e/sync-page.spec.ts`**

Stub `window.google.accounts.oauth2` via `page.addInitScript` and intercept `https://www.googleapis.com/**` with a stateful mock Drive server:
1. **Zero network tax:** On `/`, assert 0 requests to `accounts.google.com` or `googleapis.com`. On `/sync`, assert 0 requests to `metered.ca` until **Pair Device** or **Connect** is clicked.
2. **Full Google Drive lifecycle:** Create recipe → `/sync` → **Connect Google Drive** → assert email + `Synced just now` + `cookbook.json` uploaded → edit recipe → wait for 4s debounced auto-sync → inject `401` → verify attention dot on desktop Sync link AND mobile compact `.menu-trigger` (`390×844`) with updated `aria-label` → `/sync` → **Reconnect** → assert recovery → **Disconnect** → confirm in `<Dialog>` → assert focus lands on `Connect Google Drive` and `localStorage` cleared.
3. **Deep-link `/sync/AB12CD34` on 390×844 mobile:** Verify `Device Sync` renders first above the fold, pre-fills code even offline, and clicking **Cancel** stops syncing and replaces URL to `/sync` WITHOUT unmounting/reordering cards!
4. **Layout stability (`getBoundingClientRect`):** Assert **0px unintended shift** of headings, card tops, and buttons across Disconnected → Connected → Syncing → Error → Reconnect transitions on both desktop (`1280×800`) and mobile (`390×844`).
5. **Accessibility, keyboard, offline Workbox SW reload & contrast audit:** Verify `Tab`/`Enter`/`Escape`, `>= 44px` mobile targets, heading hierarchy, offline `/sync` reload, and 0 `pageerror`s.

- [ ] **Step 4: Run full verification gate & LOC audit**

Run:
- `pnpm check && pnpm check:ext`
- `pnpm test`
- `pnpm build`
- `pnpm e2e:test`
- Check every created/modified non-test source file is `<= 350` LOC (`wc -l`).
- Perform live browser visual + a11y + performance check via Chrome DevTools / Playwright.

- [ ] **Step 5: Commit**

```bash
git add vite.config.ts .gitignore playwright.config.ts tests/e2e/
git commit -m "test(sync): add Google Drive sync E2E suite and update nav/sync page E2E specs"
```
