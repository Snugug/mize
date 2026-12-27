# Google Drive Backup & Sync + Dedicated Sync Page — Design Specification

**Date:** 2026-12-26
**Status:** Hardened after independent Dev Architect + UX/A11y/Performance review
**Scope:** Serverless, zero-backend Google Drive backup & two-way sync using `drive.appdata`, paired with upgrading Mize's Sync & Backup modal into a dedicated `/sync` (and `/sync/:code`) page where initial Google Drive connection, peer-to-peer device pairing, and `.recipebook` file backup live cleanly side by side.

---

## 1. Overview & Goals

Enable Mize users to back up their cookbook and keep it continuously synchronized across browsers and devices through their own Google Drive — **with zero Mize server backend**, narrowest OAuth permissions, and zero performance or privacy cost for users who never connect Drive.

### Core Requirements
1. **Zero server backend:** All OAuth and Drive REST API traffic flows directly from the user's browser to Google (`accounts.google.com` and `www.googleapis.com`). No backend proxy, no refresh-token server, no Mize user accounts.
2. **Narrowest Drive permissions (`drive.appdata`):** Requests only `https://www.googleapis.com/auth/drive.appdata` (non-sensitive scope). Mize can access only its own hidden app-data sandbox and cannot view, list, or modify any other file in My Drive.
3. **Single live-synced cookbook per Google account:** Synchronizes the exact same domain scope as P2P sync and `.recipebook` export — recipes (including variants, sub-recipe references, and deletion tombstones), meals (including prep plans and deletion tombstones), global grocery list, and dish photos. Local-only `sessions`, `drafts`, and `secrets` (Gemini API key, Drive access token) are **never** uploaded.
4. **Fast, incremental split storage:** Stores a compact `cookbook.json` catalog alongside immutable content-addressed raw image blobs (`img-<hash>`). Routine edits (star ratings, grocery checkoffs, recipe edits) upload only a small JSON file rather than re-encoding and re-uploading every photo.
5. **Automatic sync while session is active + clean Reconnect:** Syncs immediately on connect, after local cookbook edits (debounced 4s), on coming back online, and on tab visibility return (throttled 60s) while the ~1-hour browser access token is valid. Dirty state is persisted durably so offline and pre-close edits are never skipped. When the token expires, Mize never triggers unsolicited popups; it surfaces an accessible status indicator on the nav Sync trigger (and mobile compact menu button) and a one-click **Reconnect** action on the Sync page.
6. **Dedicated Sync & Backup page (`/sync` and `/sync/:code`):** Replaces `SyncDialog.svelte` with a lazy-loaded `SyncView.svelte` route navigated via semantic `<a>` links in `AppNav`, `NavDrawer`, and `LibraryView` empty state. Initial Google Drive connection lives on this updated Sync page.
7. **Build-time public OAuth Client ID (`VITE_GOOGLE_CLIENT_ID`):** Zero setup required from end users. Injected on main/production builds only (never on ephemeral PR preview URLs, which fail Google's strict Authorized JavaScript Origin check). If unset, the Google Drive section is cleanly omitted while Device Sync and File Backup continue working unchanged.

### Explicit Non-Goals
- **Multiple named backup snapshots / point-in-time restore UI in Drive:** Out of scope for v1; manual `.recipebook` Export/Import covers portable standalone snapshots.
- **Visible My Drive files (`drive.file`):** Rejected in favor of `drive.appdata` for narrowest permissions.
- **Chrome Extension Drive sync:** The extension has no persistent local cookbook database (it scrapes a single recipe and pushes via P2P `/sync/:code`); once received by the web app, Mize automatically backs it up to Google Drive if connected.
- **Remote Drive wipe UI ("Delete cloud backup"):** Out of scope for v1; disconnecting clears only the local browser link so other synced devices keep working uninterrupted. Users can delete Mize's hidden app data from Google Drive Settings → Manage Apps or revoke access at `myaccount.google.com/permissions`.

### Deployment & Google Cloud Prerequisites
- Register a Google Cloud OAuth 2.0 **Web application** Client ID with Authorized JavaScript Origins: `https://mize.place`, `https://mize-en-place.web.app`, and `http://localhost:5173` (plus `http://127.0.0.1:4173` for local preview testing).
- Complete Google OAuth **Brand Verification** (homepage + privacy policy; `drive.appdata` is a non-sensitive scope and does not require restricted-scope security assessment) before exceeding the 100-user Testing cap.
- Set `Cross-Origin-Opener-Policy: same-origin-allow-popups` in `firebase.json` headers for HTML responses so GIS popups communicate cleanly and future security headers never silently break OAuth.
- Pass `VITE_GOOGLE_CLIENT_ID` in `.github/workflows/ci.yml` only for non-PR builds (`github.event_name != 'pull_request'`).

---

## 2. Architecture & Module Boundaries

Every non-test source file strictly stays `<= 350` LOC with clear single-responsibility boundaries:

| File | Responsibility |
| --- | --- |
| `src/lib/sync/gdrive-types.ts` | Shared types for Drive metadata, sync status/phase, `DriveCatalogPayload`, `DriveFileEntry`, `DriveSyncProgress`, and `DriveApiError`. |
| `src/lib/sync/gdrive-meta.ts` | Durable `localStorage` metadata store (`mize.gdrive.meta.v1`: `linked`, `email`, `permissionId`, `cookbookFileId`, `lastSyncedRevisionId`, `lastSyncedAt`, `localDirty`, `mutationSeq`, `pendingPhotoSync`) plus `BroadcastChannel('mize-gdrive-sync')` helper. |
| `src/lib/sync/gdrive-auth.ts` | `VITE_GOOGLE_CLIENT_ID` lookup, GIS script loader (`preloadGis()`), synchronous `requestAccessToken` via `initTokenClient` with both `callback` and `error_callback` (using `login_hint`), `drive.appdata` scope verification, and encrypted token cache in IDB `secrets`. |
| `src/lib/sync/gdrive-api.ts` | Pure `fetch`-based Google Drive v3 REST client (`fetchAccountIdentity`, paginated `listAppDataFiles` with `q: 'trashed = false'`, `getFileMetadata`, `downloadFileBytes`, `downloadFileText`, binary `multipart/related` `createAppDataFile` with `parents: ['appDataFolder']`, `updateFileMedia`, automatic `uploadType=resumable` for payloads > 4 MB, `deleteFile`) with typed errors and 429/rate-limit exponential backoff. |
| `src/lib/sync/gdrive-catalog.ts` | Pure serialization (with tombstone compaction), parsing, forward-compat version check (`version > 1` → `update_required`), sanitization, multi-catalog LWW reconciliation (deterministic tie-breaking), and local-newer-than-remote diffing for `cookbook.json`. |
| `src/lib/sync/gdrive-sync.ts` | Stateless two-way sync cycle runner: fast-path revision check, duplicate catalog reconciliation, bounded-concurrency photo download/upload with progress callbacks and SHA-256 verification, raster MIME allowlist, best-effort `headRevisionId` pre-check retry loop, server-clock 24h orphan photo pruning, and `MergeSummary` reporting. |
| `src/lib/sync/gdrive-session.svelte.ts` | Reactive Svelte 5 store (`driveState`), lightweight `initDriveSync()` boot entry (dynamically imports sync engine only when `linked === true`), DB mutation subscription + durable dirty tracking + 4s debounce, online/visibility triggers, `sessionEpoch` + `AbortController` race guards, `navigator.locks` (`ifAvailable: true`) serialization, and multi-tab `BroadcastChannel` handling. |
| `src/views/SyncView.svelte` | Lazy-loaded dedicated `/sync` and `/sync/:code` page composing `GoogleDriveSection`, `DeviceSyncSection`, and `FileBackupSection`, with deep-link DOM-first ordering, SPA focus management, and `document.title` update. |
| `src/components/sync/GoogleDriveSection.svelte` | Google Drive connect / connected / syncing (determinate + indeterminate `<progress>`) / reconnect-needed / error UI card + native `<Dialog>` disconnect confirmation. |
| `src/components/sync/DeviceSyncSection.svelte` | P2P WebRTC pairing UI extracted from `SyncDialog.svelte`; hosts only on explicit **Pair Device** click or `/sync/:code` deep link, adds **Cancel**, mode-aware **Retry**, and post-sync **View Recipes** CTA. |
| `src/components/sync/FileBackupSection.svelte` | Updated `.recipebook` export/import card with container query, reserved feedback slot below buttons, disabled state during active export/import, and post-import **View Recipes** CTA. |

### Modified Existing Files
- `src/lib/db/client.ts` — Define `DatabaseClient = WorkerAPI & { mergeArchiveRemote: WorkerAPI['mergeArchive'] }`, add `onCookbookMutated(listener)` fired on syncable writes (`putRecipe`, `deleteRecipe`, `putMeal`, `deleteMeal`, `putGroceryList`, `mergeArchive` — explicitly excluding `putImage` so unsaved editor drafts don't trigger Drive syncs), and implement `mergeArchiveRemote` via `bind('mergeArchive', true, false)` so persistent storage, quota recovery, and storage estimates still run without firing `onCookbookMutated`.
- `src/lib/state/cookbook.svelte.ts` — Fix two systemic bugs exposed by continuous sync:
  1. Make `saveRecipe` timestamps strictly monotonic (`Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1, (plain.updatedAt || 0) + 1)`) so clock skew across synced devices never lets remote LWW overwrite a freshly saved local edit.
  2. Guard `loadCookbook()` with `if (loadSeq !== seq) return;` before assigning `cookbook.*` so background Drive sync loads never clobber fresher local edits.
- `src/lib/sync/validate.ts` & `src/lib/sync/validate-recipe.ts` — Strictly allowlist raster image MIME types (`image/webp`, `image/jpeg`, `image/png`, `image/avif`, `image/gif` — rejecting `image/svg+xml` XSS vector), validate `deletedAt` in `sanitizeMeal`, and validate `imageHash` format in `sanitizeRecipe`.
- `src/lib/state/routes.ts` — Allow `/sync` (`{ name: 'sync' }`) and `/sync/:code` (`{ name: 'sync', code }`).
- `src/App.svelte` — Remove `SyncDialog` modal state and `onOpenSync` callbacks; lazy-render `SyncView` when `router.route.name === 'sync'`; guard `UpdatePrompt` with `router.route.name !== 'sync' && driveState.status !== 'syncing' && syncState.phase !== 'syncing'`; call `initDriveSync()` on mount and clean up on destroy; sync `document.title` (`Sync & Backup — Mize` on `/sync`, `Mize` elsewhere).
- `src/components/ui/AppNav.svelte` & `src/components/ui/app-nav.css` — Convert Sync trigger to `<a href={href('/sync')}>` with `aria-current={isSync ? 'page' : undefined}`, visible border+surface active state (passing WCAG 1.4.1), zero-shift status indicator on both Sync link AND `.menu-trigger` when `isCompact && !drawerExpanded`, and mirror link geometry in `.fit-probe`.
- `src/components/ui/NavDrawer.svelte` & `src/components/ui/nav-drawer.css` — Promote **Sync & Backup** into `<nav class="drawer-nav" aria-label="Primary">` as a labeled `.drawer-link` (with `onclick={handleNavClick}` and inline status indicator), leaving the wake-lock toggle cleanly centered in `.drawer-footer`.
- `src/views/LibraryView.svelte` — Replace empty-state `onOpenSync` button with `<a href={href('/sync')} class="btn">`.
- `src/components/ui/Icon.svelte` — Add bundled `@material-symbols/svg-400/rounded/` icons (`cloud`, `cloud-done`, `cloud-off`, `devices`).
- `privacy.html` & `about.html` — Update `privacy.html` lede, date (`December 26, 2026`), add **Google Drive Sync** section (including Google API Services User Data Policy + Limited Use disclosure), update **Retention, deletion, and updates** (`Manage Apps` + `myaccount.google.com/permissions`), and align `about.html`.
- `firebase.json` — Add `Cross-Origin-Opener-Policy: same-origin-allow-popups` header for HTML routes.
- `.github/workflows/ci.yml` — Pass `VITE_GOOGLE_CLIENT_ID` on non-PR builds only.
- Remove `src/components/sync/SyncDialog.svelte`.
- Update affected existing tests (`tests/integration/cookbook.test.ts`, `tests/integration/grocery.test.ts`, `tests/e2e/app.spec.ts`, `tests/e2e/modal-focus.spec.ts`, `tests/e2e/ui-refinements.spec.ts`).

---

## 3. Auth, Token Lifecycle & Privacy (`gdrive-auth.ts`)

### 3.1 Configuration & Preloading Without Blocking User Activation
- `getGoogleClientId()` reads `import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || ''`; `isDriveConfigured()` returns `Boolean(getGoogleClientId())`.
- `https://accounts.google.com/gsi/client` is **never** included in `index.html` and **never** loaded on boot. Users who never visit `/sync` make zero requests to `accounts.google.com` (and linked users with a still-valid cached token sync directly against `www.googleapis.com/drive/v3` without loading `gsi/client` at all!).
- **Preserving transient user activation (Safari/iOS/Firefox):** When `SyncView` mounts and `isDriveConfigured() && navigator.onLine`, `preloadGis()` loads `https://accounts.google.com/gsi/client` (10s timeout; resets failed loader promise on error so retry works) and instantiates the `TokenClient` immediately. Thus, clicking **Connect Google Drive** or **Reconnect** invokes `tokenClient.requestAccessToken(...)` **synchronously inside the click handler** with zero async gap before `window.open()`.
- While GIS is still loading on `/sync`, the Connect/Reconnect button remains enabled only once `gisReady` is true (or shows a crisp retryable error if GIS fails/times out due to ad-blockers or network issues — never triggering an async popup call that Safari would block).

### 3.2 `initTokenClient` Callback + `error_callback` & Granular Scope Check
- Register **both** `callback` and `error_callback` on `google.accounts.oauth2.initTokenClient`:
  - `callback(response)`: handles OAuth2 token responses and OAuth2 protocol errors (`response.error`, e.g., `access_denied`).
  - `error_callback(err)`: handles browser/popup failures (`err.type`: `'popup_closed'`, `'popup_failed_to_open'`, `'unknown'`) so closing or blocking the popup **never** leaves the auth Promise hanging.
  - Route both through a single active-request slot; invoking a new request cancels/rejects any stale pending slot cleanly.
- On token response:
  1. Verify `google.accounts.oauth2.hasGrantedAllScopes(response, DRIVE_APPDATA_SCOPE)` (with whitespace-delimited `response.scope` fallback). If unchecked on Google's granular consent screen, reject with `scope_denied` and do **not** persist token or link.
  2. Compute `expiresAt = Date.now() + Number(response.expires_in) * 1000`.
  3. Fetch identity via `GET /drive/v3/about?fields=user(emailAddress,permissionId)`.
  4. **Account-switch protection on Reconnect:** If reconnecting an already-linked account (`meta.linked === true`) and `meta.permissionId` (or `meta.email`) is set, compare against the fetched identity:
     - If they **differ**, immediately discard the token (do NOT persist to `secrets` or merge!), keep status `'reconnect_needed'`, and display a clear `role="alert"` error: `Signed in as {newEmail} instead of {prevEmail}. Reconnect with {prevEmail}, or Disconnect first.`
     - If `about.get` fails on initial connect, leave `email` empty (never keep a stale email from a different account).
  5. Persist `{ accessToken, expiresAt }` encrypted via `const res = await database.putSecret('gdrive-token', ...)`. Only broadcast `{ type: 'token_updated' }` on `BroadcastChannel` when `res.ok === true` (if WebCrypto is unavailable, keep token in memory for the current tab only).

### 3.3 Token Expiry, Reconnect & Single-Device Disconnect
- `TOKEN_SKEW_MS = 120_000` (2 minutes): tokens within 2 minutes of `expiresAt` are treated as expired before starting a sync cycle.
- **Connect:** Calls `requestAccessToken({ prompt: 'select_account' })` synchronously inside the click handler.
- **Reconnect:** Calls `requestAccessToken({ prompt: '', ...(meta.email ? { login_hint: meta.email } : {}) })` synchronously inside the click handler.
- **No background popups:** When the token expires or any Drive API call returns HTTP `401`, clear memory + `secrets` token, preserve `localDirty`, transition to `status = 'reconnect_needed'`, and wait for user-initiated **Reconnect**.
- **Single-device Disconnect (never global OAuth revoke):**
  - Increment `sessionEpoch`, abort any in-flight `AbortController`, cancel debounce timers.
  - Clear in-memory token, delete `'gdrive-token'` from IDB `secrets`, delete `mize.gdrive.meta.v1` from `localStorage`.
  - Broadcast `{ type: 'disconnected' }` on `BroadcastChannel('mize-gdrive-sync')` so sibling tabs immediately abort any in-flight sync and reset to `disconnected`.
  - **Do NOT call `google.accounts.oauth2.revoke(token)`**, because Google's revoke endpoint invalidates Mize's OAuth grant across *all* of the user's synced devices. Local recipes and remote Drive app data remain intact.

---

## 4. Drive Storage Layout & Two-Way Sync Protocol

### 4.1 Files in `appDataFolder`
- **`cookbook.json`** — Compact canonical catalog (no `photoMeta` map — eliminates multi-MB Blob Worker reads on every edit and prevents cross-device metadata ping-pong):
  ```ts
  export interface DriveCatalogPayload {
    version: 1;
    recipes: RecipeRecord[];      // includes compacted tombstones
    meals: MealRecord[];          // includes compacted tombstones
    grocery?: GroceryListRecord;  // omitted if updatedAt <= 0
  }
  ```
  - **Tombstone compaction on serialization:** When serializing `cookbook.json`, tombstoned recipes (`deletedAt != null`) strip `groups: []`, `equipment: []`, `variants: undefined`, `imageHash: undefined`, `source: ''`, `name: ''` (keeping `id`, `updatedAt`, `deletedAt`, valid minimal `yield`/`difficulty`/`rating`/`favorite` accepted by `sanitizeRecipe`). Tombstoned meals strip `items: []`, `checkedShopKeys: []`, `plan: undefined`, `name: ''` (keeping `id`, `updatedAt`, `deletedAt`). This keeps `cookbook.json` tiny even after hundreds of deletions.
  - **Forward compatibility:** If parsed `payload.version` is a number `> 1`, throw a typed `UpdateRequiredError`, abort sync cleanly without touching local IDB or pushing to Drive, and display `Update Mize to sync.`
- **`img-<hash>`** — One raw binary file per dish photo, named `img-${hash}` where `hash` matches `/^[a-z0-9_-]{8,128}$/i` (normally 64-char SHA-256 hex). Uploaded with `parents: ['appDataFolder']` and its allowlisted raster MIME type (`image/webp`, `image/jpeg`, `image/png`, `image/avif`, `image/gif`).

### 4.2 Drive API v3 Protocol Details (`gdrive-api.ts`)
- Every `files.get`, `files.create`, and `files.update` explicitly passes `?fields=id,name,createdTime,modifiedTime,headRevisionId,version,mimeType,size`.
- Revision token helper: `revisionToken(file) = file.headRevisionId || file.version || file.modifiedTime || ''`.
- `files.list` passes `spaces=appDataFolder`, `q=trashed = false`, `pageSize=1000`, `fields=nextPageToken,files(id,name,createdTime,modifiedTime,headRevisionId,version,mimeType,size)` and paginates until `nextPageToken` is absent.
- `createAppDataFile` constructs RFC 2387 `multipart/related` using a `Blob` array with CRLF (`\r\n`) boundaries (preserving raw binary bytes intact) and `parents: ['appDataFolder']`.
- For any upload (create or update) whose body exceeds **4 MB** (`4 * 1024 * 1024`), automatically use Drive's 2-step `uploadType=resumable` protocol (initiate session → `PUT` binary payload) to bypass the 5 MB `multipart`/`media` ceiling.
- Retries `429` and `403` (`rateLimitExceeded` / `userRateLimitExceeded`) up to 3 times with exponential backoff + jitter, honoring `Retry-After` (capped at 30s).

### 4.3 Two-Way Sync Cycle (`runDriveSyncCycle`)

Serialized across tabs with `navigator.locks.request('mize-gdrive-sync', { ifAvailable: true }, ...)` (with in-tab mutex fallback when `navigator.locks` is unavailable). Background triggers skip if the lock is already held (the holder's post-sync `mutationSeq` check handles any newly arrived edits); explicit user-initiated sync waits/coalesces cleanly.

1. **Capture epoch & dirty snapshot:** Record `startEpoch = sessionEpoch` and `startMutationSeq = meta.mutationSeq`.
2. **Fast-path check:** If `meta.cookbookFileId`, `meta.lastSyncedRevisionId`, `!meta.localDirty`, `!meta.pendingPhotoSync`, and `!options.force`:
   - `GET /drive/v3/files/{cookbookFileId}?fields=...`
   - On `404`: clear `cookbookFileId` & `lastSyncedRevisionId` and fall through to Step 3.
   - Let `remoteRev = revisionToken(remote)`. If `Boolean(remoteRev && meta.lastSyncedRevisionId && remoteRev === meta.lastSyncedRevisionId)`: update `lastSyncedAt`, return `{ changed: false }`.
3. **List `appDataFolder`:**
   - Paginate `listAppDataFiles`.
   - Partition into:
     - `catalogFiles`: all files where `name === 'cookbook.json'`, sorted deterministically by `createdTime` ascending, then `id` ascending.
     - `remoteImages`: `Map<hash, DriveFileEntry[]>` (each list sorted by `createdTime` ascending, then `id` ascending) for names matching `^img-([a-z0-9_-]{8,128})$/i`.
4. **Pull & reconcile remote catalog(s):**
   - If `catalogFiles.length > 0`:
     - `canonical = catalogFiles[0]`; `duplicateCatalogs = catalogFiles.slice(1)`.
     - Download and parse `canonical` AND every file in `duplicateCatalogs`. **If ANY catalog fails JSON parsing or schema validation (or has `version > 1`), abort the entire sync immediately** — never silently skip or delete an unreadable catalog!
     - LWW-merge all remote catalogs in memory by `updatedAt` (deterministic tie-breaker for equal `updatedAt`: prefer tombstoned record over live record, else keep earlier/canonical file) into `remoteMerged`.
   - Else: `remoteMerged = { recipes: [], meals: [], grocery: undefined }`.
5. **Pull missing remote photos:**
   - Read local `allImageHashes()`.
   - Identify every `r.imageHash` on live (`!r.deletedAt`) recipes in `remoteMerged.recipes` where `!localImageSet.has(hash)` and `remoteImages.has(hash)`.
   - Download missing photos with bounded concurrency (`MAX_CONCURRENCY = 4`), emitting determinate progress `{ phase: 'photos', completed, total }`.
   - For each downloaded file:
     - Validate allowlisted raster MIME type (`image/webp`, `image/jpeg`, `image/png`, `image/avif`, `image/gif` — never `image/svg+xml`).
     - Reject empty buffers; if `hash` is 64-char hex and `crypto.subtle` is available, verify `sha256Hex(buffer) === hash.toLowerCase()`.
     - Build `ImageRecord` (`{ hash, blob, mimeType, width: 0, height: 0, byteLength: buffer.byteLength }`).
     - If a download fails transiently (network/5xx), set `incompletePhotoDownload = true` and continue merging recipes so text edits are never blocked; if a file is permanently corrupt (hash mismatch / invalid MIME), skip it.
   - Also check if any live recipe in `remoteMerged` references a hash NOT yet present in `remoteImages` or locally (`incompletePhotoDownload = true` so we re-check next sync when the other device finishes uploading).
6. **Merge remote into local IndexedDB:**
   - Call `database.mergeArchiveRemote({ recipes: remoteMerged.recipes, meals: remoteMerged.meals, images: downloadedImages, grocery: remoteMerged.grocery })` (LWW merge; preserves quota recovery & storage estimates; does **not** bump `mutationSeq`).
7. **Upload missing local photos FIRST:**
   - Read merged local state `[localRecipes, localMeals, localImageHashes, localGrocery]` (`allRecipes(true)`, `allMeals(true)`).
   - Collect live local `imageHash`es present in local IDB that are NOT in `remoteImages`.
   - Fetch only those missing blobs via `database.getImagesByHashes(toUpload)` (never reading already-synced photos!).
   - Upload in bounded batches (`MAX_CONCURRENCY = 4`) with determinate progress callbacks. Track `incompletePhotoUpload = true` if any upload fails.
8. **Push `cookbook.json` (best-effort optimistic concurrency, up to 2 retries):**
   - Compute `needsCatalogPush`: `true` if `catalogFiles.length === 0`, OR `duplicateCatalogs.length > 0`, OR local merged state has any recipe/meal/grocery missing from or strictly newer than `remoteMerged`.
   - If `needsCatalogPush`:
     - If updating `canonical`: fetch `getFileMetadata(canonical.id)` immediately before writing; if `revisionToken(fresh) !== revisionToken(canonical)` (and retries < 2), loop back to Step 3 to re-read, LWW-merge, and retry. *(Documented limitation: Drive v3 does not provide atomic `If-Match` CAS on media PATCH; this pre-check narrows the race window, and monotonic local LWW guarantees eventual zero-loss convergence on subsequent syncs.)*
     - Serialize compacted `DriveCatalogPayload` and `PATCH` `canonical.id` (or `POST` new `cookbook.json` in `appDataFolder`). Capture returned `writtenFile` (`id`, `revisionToken`, `modifiedTime`).
     - Best-effort delete `duplicateCatalogs` and duplicate `img-<hash>` entries (keeping `entries[0]` per hash).
9. **Safe server-clock orphan photo pruning:**
   - Only if `needsCatalogPush` succeeded, `writtenFile.modifiedTime` is valid, `!incompletePhotoUpload`, and zero duplicate catalogs remain:
     - Let `serverNowMs = Date.parse(writtenFile.modifiedTime)` (strictly server-to-server comparison — immune to client clock skew!).
     - Let `liveHashes` = set of `r.imageHash` across non-deleted `localRecipes`.
     - For any `img-<hash>` in `remoteImages` where `!liveHashes.has(hash)` AND `serverNowMs - Date.parse(file.modifiedTime) > 86_400_000` (24h grace window): best-effort `deleteFile(file.id)`.
10. **Epoch-guarded finalize:**
    - **Before mutating `localStorage` or `driveState`:** check `if (signal.aborted || sessionEpoch !== startEpoch || !readStoredMeta()?.linked) return;` (prevents Disconnect-vs-in-flight-sync resurrection!).
    - Compute `hasIncompletePhotos = incompletePhotoDownload || incompletePhotoUpload`.
    - Update `mize.gdrive.meta.v1`:
      - `cookbookFileId`: canonical/written file ID
      - `lastSyncedRevisionId`: if `hasIncompletePhotos`, keep `''` (forces full check next sync so missing photos are retried!); else store latest `revisionToken`
      - `pendingPhotoSync`: `hasIncompletePhotos`
      - `lastSyncedAt`: `Date.now()`
      - `localDirty`: `meta.mutationSeq !== startMutationSeq || incompletePhotoUpload`
    - If `mergedSummary` merged any recipes, meals, images, or grocery list: call `loadCookbook()` and post `{ type: 'synced', merged: true, lastSyncedAt }` on `BroadcastChannel`. Else post `{ type: 'synced', merged: false, lastSyncedAt }`.
    - If `localDirty` is still `true` (user edited mid-sync), schedule one debounced follow-up sync.

---

## 5. Auto-Sync Scheduling, Multi-Tab Coordination & Error Handling

### 5.1 Durable Dirty Tracking & Triggers (`gdrive-session.svelte.ts`)
- `onCookbookMutated` (subscribed once on `initDriveSync()`) synchronously persists `localDirty: true` and `mutationSeq + 1` to `mize.gdrive.meta.v1` whenever `linked === true`, and posts `{ type: 'dirty', mutationSeq }` on `BroadcastChannel`.
- **Boot (`initDriveSync`):** Reads `mize.gdrive.meta.v1` synchronously (tiny footprint; zero Drive API/GIS bundle loaded if `!linked`). If `linked === true`, dynamically imports the Drive sync runner, checks encrypted token in `secrets`:
  - Valid token + online → triggers immediate background sync.
  - Expired/missing token → sets `driveState.status = 'reconnect_needed'` (no popup).
- **Local edit:** Starts/resets a **4-second debounce** timer (when valid token + online), then runs background sync.
- **Network `online` event:** Sets `driveState.offline = false`. If valid token and (`localDirty || pendingPhotoSync || Date.now() - lastSyncedAt > 60_000`), syncs immediately (`force: localDirty || pendingPhotoSync`).
- **Tab `visibilitychange` (`visible`):** Re-checks token expiry (switches to `reconnect_needed` if expired while backgrounded). If valid token, online, and (`localDirty || pendingPhotoSync || Date.now() - lastSyncedAt > 60_000`), triggers background sync.
- **`BroadcastChannel('mize-gdrive-sync')`:**
  - `dirty`: updates local `hasPendingChanges = true` and `mutationSeq`.
  - `synced`: refreshes metadata/timestamps and calls `loadCookbook()` if `merged: true`.
  - `token_updated`: reloads encrypted token from IDB `secrets` so reconnecting in Tab 1 restores Tab 2 immediately.
  - `disconnected`: increments `sessionEpoch`, aborts any in-flight `AbortController`, clears in-memory state.

### 5.2 Complete Error Handling & Recovery Matrix
| Condition | Behavior | User-Facing Feedback |
| --- | --- | --- |
| Offline (`!navigator.onLine`) | Disable network actions; persist `localDirty` on edits; resume on `online` | `Offline` (or `Offline · changes pending`) |
| HTTP `401` / token expired | Clear memory + `secrets` token; preserve `localDirty` | `Session expired` + **Reconnect** button |
| Popup closed / `access_denied` | Stay in previous state (no hang; handled via `error_callback` + `callback`) | Polite inline message: `Sign-in cancelled.` |
| `popup_failed_to_open` | Stay in previous state | `role="alert"`: `Pop-up blocked. Allow pop-ups and try again.` |
| GIS script load error / 10s timeout | Reset script loader so retry works | `role="alert"`: `Could not load Google sign-in.` |
| User unchecked `drive.appdata` scope | Do not store token or mark linked | `role="alert"`: `Google Drive permission is required.` |
| Wrong account on Reconnect | Discard token; do not merge; keep `reconnect_needed` | `role="alert"`: `Signed in as {new} instead of {prev}. Reconnect with {prev}, or Disconnect first.` |
| HTTP `403` `storageQuotaExceeded` | Pause auto-retry until manual sync | `role="alert"`: `Google Drive storage is full.` |
| HTTP `429` / rate limit | Retry 3× with exponential backoff + jitter (`Retry-After` capped 30s) | `role="alert"`: `Google Drive is busy. Try again shortly.` |
| `cookbook.json` `version > 1` | Abort sync; never overwrite Drive or local DB | `role="alert"`: `Update Mize to sync.` |
| Corrupt `cookbook.json` on Drive | Abort sync; never overwrite or delete | `role="alert"`: `Remote backup could not be read.` |
| Network error / `5xx` | Preserve `localDirty`; keep Retry available | `role="alert"`: `Sync failed. Try again.` |

---

## 6. Updated Sync & Backup Page UX (`/sync`)

### 6.1 Navigation, Status Indicators & Accessibility
- **Routes (`src/lib/state/routes.ts`):** `/sync` → `{ name: 'sync' }`, `/sync/:code` → `{ name: 'sync', code }`.
- **Consistent accessible name:** Standardize on `Sync & Backup` across `AppNav`, `NavDrawer`, `<h1>`, and `document.title` (`Sync & Backup — Mize`).
- **`AppNav.svelte` (desktop spine & tablet bar):**
  - Sync utility control is `<a href={href('/sync')} class="spine-btn sync-link" aria-current={isSync ? 'page' : undefined} ...>` (mirrored in `.fit-probe`).
  - Active page state passes WCAG 1.4.1 (non-color indicator using reserved `1px solid transparent` border → **0px shift**): `background: var(--spine-surface); color: var(--spine-gold-bright); border-color: var(--spine-gold-bright); text-decoration: none;`.
  - **Accessible status indicator (0px shift):** Positioned absolutely inside `.spine-btn` (with `position: relative`) when `isDriveConfigured() && driveState.linked`:
    - `reconnect_needed` or `error`: solid 8px `--spine-orange` (`#e46a1a`, **5.37:1** on `--spine-bg`, **4.78:1** on `--spine-surface`) dot with `1.5px solid var(--spine-bg)` ring (switching to `--spine-surface` on hover/active).
    - `syncing`: distinct **hollow ring** indicator (2px `--spine-gold-bright` border, transparent center — visually distinct from the solid attention dot even in monochrome and under `prefers-reduced-motion: reduce`!).
    - `@media (forced-colors: active)`: explicit `background: Highlight; border-color: Canvas;` (solid) and `border-color: Highlight;` (ring).
    - Accessible name reflects status concisely: `Sync & Backup`, `Sync & Backup (Syncing)`, `Sync & Backup (Google Drive session expired)`, `Sync & Backup (Google Drive sync error)`.
  - **Mobile compact parity:** When `isCompact && !drawerExpanded`, mirror the exact same status indicator and accessible name suffix onto `.menu-trigger` (`Open menu` / `Open menu — Google Drive session expired` / etc.) so mobile users always see attention states!
- **`NavDrawer.svelte` (mobile flyout):**
  - Move **Sync & Backup** into `<nav class="drawer-nav" aria-label="Primary">` as a labeled `.drawer-link` with `aria-current={isSync ? 'page' : undefined}`, `onclick={handleNavClick}`, and an inline status indicator when `syncing` / `reconnect_needed` / `error`.
- **`LibraryView.svelte` empty state:** `Sync / Import` becomes `<a href={href('/sync')} class="btn">`.

### 6.2 Sync Page Layout, Layout Stability & Focus Management (`SyncView.svelte`)
- **Page header:** `<h1 tabindex="-1">Sync & Backup</h1>` with Mize's standard `2px solid var(--border-strong)` rule.
- **SPA focus on navigation:** On `SyncView` mount, programmatically focus `<h1>` (or `Device Sync`'s `<h2 tabindex="-1">` when `initialCode` is present) calling `suppressPointerFocusIfNeeded()` from `$lib/ui/focus-modality.ts` so keyboard/screen-reader users land cleanly without showing a focus ring for mouse/touch clicks.
- **Band & Spine responsive grid (`max-inline-size: 56rem`):**
  - All three cards share Mize's card surface: `background: var(--surface); border: 1.5px solid var(--border-strong); border-radius: var(--radius-md);` with Krete `<h2>` headings (`--font-title`) and `<section aria-labelledby={headingId}>`.
  - **Normal visit (`/sync`):**
    - When `isDriveConfigured()` is true: `Google Drive` spans full width on row 1 (accented with Mize's 9px left tri-stripe matching `UpdatePrompt` and `privacy.html`), and `Device Sync` + `File Backup` sit side-by-side below (`grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start;` so expanding a QR code never stretches `File Backup`).
    - When `isDriveConfigured()` is false: `Device Sync` + `File Backup` occupy the 2-column row with zero orphan cards.
  - **QR / Extension deep link (`/sync/:code`):**
    - `DeviceSyncSection` is rendered **first in DOM order** (full-width row 1, preserving WCAG 1.3.2 Meaningful Sequence & 2.4.3 Focus Order) so mobile users see the active transfer immediately above the fold, with `Google Drive` and `File Backup` below.
    - Once the deep-linked session finishes, fails, or is cancelled, call `navigate('/sync', { replace: true })` so refreshing never retries an expired single-use code.
  - **Below `48rem`:** Clean single-column stack with `var(--space-4)` gap.

### 6.3 Card Designs (Show, Don't Tell + Zero Layout Shift)

1. **`GoogleDriveSection.svelte`** *(rendered when `isDriveConfigured()`)*:
   - **Header row:** `<h2>Google Drive</h2>` + single-line account slot (`min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`) reserved cleanly when `linked`.
   - **Action bar (fixed geometry, 0px shift):**
     - Disconnected: **Connect Google Drive** (`btn btn-primary`, disabled while offline or while GIS is still loading).
     - Connected / Syncing / Error: **Sync Now** (`btn btn-primary`, fixed label — uses `aria-disabled="true"` + click guard while syncing so focus never drops to `<body>` and width never shifts!), **Retry** (`aria-label="Retry Google Drive sync"` on error), and a visually demoted **Disconnect** (`btn btn-ghost`, aligned inline-end).
     - Reconnect needed: **Reconnect** (`btn btn-primary`, `aria-label="Reconnect Google Drive"`, disabled offline) + **Disconnect** (`btn btn-ghost`).
   - **Disconnect confirmation:** Native `<Dialog>` (`title="Disconnect Google Drive?"`) with `Cancel` and `Disconnect` (`btn btn-danger`). Shows concise note `Unsynced changes stay on this device.` only when `driveState.hasPendingChanges` is true. Zero layout shift on the card.
   - **Reserved status/progress stage below buttons (`min-block-size: 2.5rem`):**
     - When `syncing`: `<progress class="progress-bar" aria-label="Syncing with Google Drive">` (reusing `src/styles/progress.css`; determinate `value`/`max` during photo download/upload batches, indeterminate during catalog check/merge) — **outside** live regions.
     - When idle & linked: concise status (`Synced <time datetime={iso}>just now</time>` updated on a 60s timer outside live regions, or `Changes pending`, or `Offline`, or `Offline · changes pending`, or `Session expired`).
     - When disconnected: blank unless `Offline` (no redundant `"Not connected"` prose next to `Connect Google Drive`).
     - Post-sync with newly merged remote records: includes compact `<a href={href('/')} class="btn btn-sm">View Recipes</a>` CTA.
   - **Permanently mounted live regions (outside ticking `<time>` and `<progress>`):**
     - `<p class="status-err" role="alert">{driveState.error}</p>`
     - `<p class="sr-only" aria-live="polite" aria-atomic="true">{politeAnnouncement}</p>` (fires only on manual sync completion or remote merge summary, never on background no-op or ticking timestamps).

2. **`DeviceSyncSection.svelte`**:
   - Heading: `<h2 tabindex="-1">Device Sync</h2>` (NO `aria-live` on the `<section>`!).
   - **Idle (default on `/sync`):** Zero Metered network traffic until user clicks **Pair Device** (`btn btn-primary`, disabled offline) or submits the **Device code** form (`Connect`, disabled offline or `< 4` chars).
   - **Active (`waiting` / `finding` / `connecting` / `syncing`):** Displays pairing code (`aria-label={`Pairing code ${formatCode(syncState.code)}`}`), QR SVG (`role="img"`, `aria-label="Pairing QR code"`), `<progress>` for connecting/syncing, and an explicit **Cancel** button (`stop()`, returns to idle, replaces `/sync/:code` URL).
   - **Done / Failed:** Tracks last attempted mode (`'host' | 'connect'` + `lastPeerCode`) so **Retry** (`aria-label="Retry device sync"`) retries the actual failed mode and preserves the entered code on `connect` failure. On `done`, shows merge summary + **View Recipes** link + **Sync Again**.
   - Permanently mounted reserved feedback/alert slot below controls.

3. **`FileBackupSection.svelte`**:
   - Heading: `<h2>File Backup</h2>`, defines its own `container-type: inline-size` wrapper.
   - **Export** (`aria-label="Export .recipebook backup"`) and **Import** (`aria-label="Import .recipebook or .mizerecipe"`), both disabled while either export or import is in flight.
   - Permanently mounted reserved feedback slot **below** the buttons (`role="alert"` for invalid file/export failure; `aria-live="polite"` for merge summary + compact **View Recipes** link on successful import).

---

## 7. Verification & Testing Strategy

### Unit & Integration Tests (Vitest + `fake-indexeddb`)
1. **`tests/unit/sync/gdrive-catalog.test.ts`** — Serialization + tombstone compaction, sanitization (including `sanitizeMeal.deletedAt`, `sanitizeRecipe.imageHash`, raster MIME allowlist rejecting `image/svg+xml`), forward-compat `version > 1` rejection, multi-catalog LWW merge + deterministic tie-breaking, and local-newer-than-remote diffing.
2. **`tests/unit/sync/gdrive-api.test.ts`** — Paginated `listAppDataFiles` (`q=trashed = false`), RFC 2387 binary `multipart/related` creation with `parents: ['appDataFolder']`, `uploadType=resumable` above 4 MB, explicit `?fields=...` query params, `fetchAccountIdentity`, and typed error + `429`/rate-limit retry backoff.
3. **`tests/unit/sync/gdrive-sync.test.ts`** — Full two-way sync against an in-memory mock Drive server + `fake-indexeddb`:
   - First-ever backup (photos uploaded before `cookbook.json`), fresh device restore, fast-path no-op (guarding against `undefined === undefined`).
   - Concurrent multi-device edits + deletions converging with monotonic `saveRecipe` timestamps under simulated clock skew.
   - Duplicate `cookbook.json` reconciliation (and aborting without deletion if any duplicate is corrupt or `version > 1`).
   - Mid-sync `headRevisionId` conflict retry loop.
   - Missing-photo retry (incomplete photo download/upload leaves `pendingPhotoSync = true` and bypasses fast-path on next sync).
   - Corrupted SHA-256 or `image/svg+xml` MIME rejected without blocking recipe sync.
   - Server-clock 24h orphan photo pruning (immune to client clock skew).
   - Disconnect-vs-in-flight-sync epoch guard prevents link resurrection.
4. **`tests/unit/sync/gdrive-auth.test.ts`** — `preloadGis()` timeout/retry, synchronous `requestAccessToken` with `callback` + `error_callback` (`popup_closed`, `popup_failed_to_open`, `access_denied`), `login_hint`, granular scope check (`scope_denied`), account-switch rejection on Reconnect, `putSecret` `{ ok: false }` handling, and single-device Disconnect without global revoke.
5. **`tests/unit/sync/gdrive-meta.test.ts`** — Durable `localDirty` / `mutationSeq` persistence across reloads.
6. **`tests/unit/router.test.ts`**, **`tests/integration/cookbook.test.ts`**, **`tests/integration/grocery.test.ts`** — `/sync` + `/sync/:code` routes, monotonic `saveRecipe`, `loadCookbook()` race guard, and updated `$lib/db/client` mocks.

### Real-Browser E2E, Accessibility & Layout Stability Audit (Playwright + Chrome DevTools)
- **`tests/e2e/sync-page.spec.ts`**:
  - Navigation to `/sync` from `AppNav`, `NavDrawer` (mobile primary nav), and empty `LibraryView`.
  - Verify ZERO requests to `accounts.google.com` on `/` and ZERO requests to Metered signaling on `/sync` until **Pair Device** or **Connect** is clicked.
  - Full mocked Google Drive flow: Connect → Sync → Edit Recipe → Debounced Auto-Sync → `401` Expiry (attention dot visible on desktop Sync link AND mobile compact `.menu-trigger`!) → Reconnect → Disconnect confirmation dialog → Disconnected.
  - Deep-link `/sync/AB12CD34`: verify `Device Sync` renders first above the fold on 390×844 mobile, Cancel stops session and replaces URL to `/sync`.
  - Layout stability (`getBoundingClientRect` 0px shift across Connect/Sync/Error/Offline transitions), keyboard navigation, focus management, contrast, and desktop (1280×800) + mobile (390×844) viewports.
- Update existing E2E specs (`tests/e2e/app.spec.ts`, `tests/e2e/modal-focus.spec.ts`, `tests/e2e/ui-refinements.spec.ts`) for the dedicated `/sync` page.
- Full verification gate: `pnpm test`, `pnpm check`, `pnpm check:ext`, `pnpm build`, and `pnpm e2e:test`.
