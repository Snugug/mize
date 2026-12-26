# On-Device Prompt API Progressive Enhancement for Scan & Text Import — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Progressively enhance Mize's web app **Scan** (multimodal photo OCR) and **Text** recipe import flows using Chrome's shipped on-device Prompt API (`LanguageModel`, Chrome 148+) when no Gemini API key is configured, while unifying and modernizing the shared Prompt API runtime used by both the web app and Chrome extension.

**Architecture:** Extract a strictly shipped Chrome 148+ `LanguageModel` runtime (`src/lib/ai/prompt-api.ts`, `src/lib/ai/prompt-api-budget.ts`, `src/lib/ai/language-model.d.ts`) supporting both `'text'` and `'multimodal'` modalities with race-free base-session caching, `contextWindow`/`measureContextUsage` budgeting, and normalized `downloadprogress` monitoring. Wire `extension/src/ai/prompt-api.ts` onto that shared core, add a web-app extractor (`src/lib/import/prompt-api-import.ts`) reusing Mize's existing `parseStructuredRecipe`/`mapExtractedToEditorInput` pipeline and resized image `Blob`s, and split `ImportDialogController` + `ImportRecipeDialog` cleanly via `import-runner.ts`, `model-download.svelte.ts`, and `ImportGatePane.svelte` so every source file remains strictly `<= 350` LOC with zero modal/internal layout shift and WCAG AA accessibility.

**Tech Stack:** TypeScript 5.8, Svelte 5 (runes), Vite 6, Vitest 3 (`environment: 'node'`), Playwright, Chrome 148+ Built-in Prompt API (`LanguageModel`).

**Spec:** [docs/superpowers/specs/2026-12-25-prompt-api-import-design.md](../specs/2026-12-25-prompt-api-import-design.md)

## Global Constraints

- **Shipped Chrome 148+ Prompt API only:** Zero legacy/deprecated APIs anywhere in `src/`, `extension/`, or `tests/` — forbid `inputQuota`, `inputUsage`, `measureInputUsage`, `LanguageModel.params()`, `temperature`, `topK`, `window.ai`, `'no' | 'readily' | 'after-download'`, and `signal` on `LanguageModel.create()`.
- **Provider precedence:** When a Gemini API key is saved (`keyStatus !== 'none'`), Link, Scan, and Text use Gemini Helium cloud; when no key is saved, Text (`'text'`) and Scan (`'multimodal'`) use Prompt API if `'available'`, gate behind `ImportGatePane` (`'download'`) if `'downloadable' | 'downloading'`, or fall back to the `Gemini API key required` gate if `'unavailable' | 'unsupported'`. Link always requires a Gemini API key.
- **Default tab:** Opening `ImportRecipeDialog` without a Gemini API key always defaults to `'file'`.
- **Hard file size cap:** Every created or modified non-test source file MUST stay strictly `<= 350` LOC.
- **Zero layout shift & WCAG AA:** Fixed `.import-shell` dimensions (`<= 1px` variance across all tabs and gates), `0px` heading vertical shift inside `ImportGatePane` across Idle ↔ Downloading ↔ Error (both `1280×860` and `375×812`), always-mounted 2-line reserved `.gate-error` slot (`min-block-size: 2.75rem`), native `<progress max="1">` with `@media (forced-colors: active)` and no `aria-live` on percentage ticks, persistent `sr-only` polite live region for completion announcements, synchronous user activation on `downloadPromptModel()` before `await tick(); headingEl?.focus()`, `suppressPointerFocusIfNeeded` + unclipped focus ring in `ImportScanPane`, and `>= 44px` mobile/coarse touch targets.
- **Show, Don't Tell copy:** Concise, device-agnostic labels and errors without repeating adjacent button CTAs.
- **Zero new npm dependencies.**
- **TDD:** Every task writes failing tests first, watches them fail, implements minimal passing code, verifies green, and commits.

---

### Task 1: Shared Shipped Prompt API Types, Context Budgeting & Core Runtime (`src/lib/ai/`)

**Files:**
- Create: `src/lib/ai/language-model.d.ts` (~75 LOC)
- Create: `src/lib/ai/prompt-api-budget.ts` (~110 LOC)
- Create: `src/lib/ai/prompt-api.ts` (~225 LOC)
- Test: `tests/unit/ai/prompt-api.test.ts`

**Interfaces:**
- Consumes: global `LanguageModel` (Chrome 148+ shipped API)
- Produces:
  - Ambient types in `src/lib/ai/language-model.d.ts` (`LanguageModelAvailability`, `LanguageModelExpectedIO`, `LanguageModelImageValue`, `LanguageModelContentPart`, `LanguageModelMessage`, `LanguageModelDownloadProgressEvent`, `LanguageModelCreateMonitor`, `LanguageModelAvailabilityOptions`, `LanguageModelCreateOptions`, `LanguageModelPromptOptions`, `LanguageModelSession`, `LanguageModelStatic`, `declare var LanguageModel`)
  - Exports from `src/lib/ai/prompt-api-budget.ts` (re-exported from `src/lib/ai/prompt-api.ts`):
    - `export class PromptApiUnavailableError extends Error`
    - `export class PromptApiModelNotReadyError extends Error`
    - `export class PromptApiQuotaError extends Error`
    - `export function isNotAllowedError(err: unknown): boolean`
    - `export function isQuotaError(err: unknown): boolean`
    - `export function fitTextPromptToContextWindow(session, initialPrompt, schema, signal?, shrinkPrompt?): Promise<{ prompt: string; ratio: number }>`
    - `export function assertMultimodalFitsContextWindow(session, messages, schema, signal?): Promise<void>`
  - Exports from `src/lib/ai/prompt-api.ts`:
    - `export type PromptModality = 'text' | 'multimodal'`
    - `export type PromptApiAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported'`
    - `export type RunStructuredPromptArgs` (discriminated union for `'text'` with `userPrompt` + optional `shrinkPrompt` vs `'multimodal'` with `messages`)
    - Re-exports: `PromptApiUnavailableError`, `PromptApiModelNotReadyError`, `PromptApiQuotaError`, `isNotAllowedError`
    - `export function checkPromptApiAvailability(modality?: PromptModality): Promise<PromptApiAvailability>`
    - `export function downloadPromptModel(modality?: PromptModality, options?: { onProgress?: (fraction: number) => void }): Promise<void>`
    - `export function warmPromptSession(modality: PromptModality, systemPrompt: string): Promise<void>`
    - `export function runStructuredPrompt(args: RunStructuredPromptArgs): Promise<string>`
    - `export function destroyCachedPromptSessions(): void`

- [ ] **Step 1: Create `src/lib/ai/language-model.d.ts` with strictly shipped Chrome 148+ types**

Declare only the shipped Chrome 148+ surface (`availability`, `create`, `expectedInputs`, `expectedOutputs`, `initialPrompts`, `monitor`, `downloadprogress` with `loaded`/`total?`, `contextUsage`, `contextWindow`, `measureContextUsage`, `prompt`, `clone`, `destroy`, multimodal `LanguageModelContentPart`). Zero legacy fields (`inputQuota`, `inputUsage`, `measureInputUsage`, `params`, `temperature`, `topK`).

- [ ] **Step 2: Write failing unit tests in `tests/unit/ai/prompt-api.test.ts`**

Cover:
1. All 5 availability states (`'unsupported'`, `'available'`, `'downloadable'`, `'downloading'`, `'unavailable'`) for both `'text'` and `'multimodal'` modalities, verifying exact `expectedInputs`/`expectedOutputs` options.
2. Strictly shipped Chrome 148+ API compliance: `create()` receives `expectedInputs`, `expectedOutputs`, `initialPrompts`, and NEVER receives `signal`, `temperature`, or `topK`; legacy `params`, `inputQuota`, `inputUsage`, `measureInputUsage` are never called or read.
3. Synchronous user-activation preservation in `downloadPromptModel()`: `lm.create()` is called synchronously on the first tick before any `await` (without awaiting `availability()` first), normalizes `0..1` and `loaded/total` (`total > 1`) progress events, ignores non-finite (`NaN`/`Infinity`) `loaded` values without emitting, destroys the probe session, and propagates `NotAllowedError` detected by `isNotAllowedError()`.
4. `requireAvailable: true` throws `PromptApiModelNotReadyError` when `availability()` returns `'downloadable'` or `'downloading'`, without calling `create()`.
5. Race-free & leak-free session caching:
   - Concurrent `warmPromptSession` + `runStructuredPrompt` deduplicates to a single `lm.create()` call and clones cleanly.
   - Concurrent `warmPromptSession` + `runStructuredPrompt` when `lm.create()` returns a **non-cloneable** session: `warmPromptSession` destroys its non-cloneable session and resolves `pendingBaseCreates` to `null`; `runStructuredPrompt` creates its own private session without use-after-destroy or double-destroy.
   - Calling `destroyCachedPromptSessions()` while `warmPromptSession` is awaiting `lm.create()` destroys the late-resolving zombie session instead of caching it (`cacheEpoch`).
   - `clone()` failure destroys and evicts the broken base session before recreating once.
6. Context budgeting (`prompt-api-budget.ts`):
   - Finite `contextWindow` shrinks text prompts via `measureContextUsage` + `shrinkPrompt`, and retries once on `QuotaExceededError` before throwing `PromptApiQuotaError`.
   - `Infinity` / `NaN` `contextWindow` skips budgeting math safely without throwing or producing `NaN`.
   - Small `contextWindow` (e.g., `1000` with `contextUsage: 400`) computes `remaining <= windowSize - contextUsage`.
   - Multimodal messages check `measureContextUsage` before prompting and throw `PromptApiQuotaError` immediately when oversized.
   - `measureContextUsage` throwing `AbortError` rethrows `AbortError`; throwing `QuotaExceededError` throws `PromptApiQuotaError`.
   - `session.destroy()` runs in `finally` on success, `AbortError`, and `PromptApiQuotaError`.

- [ ] **Step 3: Run unit test to verify RED**

Run: `pnpm vitest run tests/unit/ai/prompt-api.test.ts`
Expected: FAIL (`Cannot find module '$lib/ai/prompt-api'`).

- [ ] **Step 4: Implement `src/lib/ai/prompt-api-budget.ts` (`<= 125` LOC) and `src/lib/ai/prompt-api.ts` (`<= 240` LOC)**

Key design invariant for `pendingBaseCreates` (`Map<string, Promise<LanguageModelSession | null>>`):
- The shared promise resolves to `created` **only** when `epoch === cacheEpoch && typeof created.clone === 'function'` (after destroying any existing entry at `key` and storing `created` in `cachedBaseSessions`), and resolves to `null` otherwise.
- When `warmPromptSession` originates a create that turns out non-cloneable (or stale epoch), it destroys `created` and resolves the shared promise to `null`.
- When `acquireTaskSession` originates a create that turns out non-cloneable (with matching epoch), it keeps `created` privately for itself while resolving the shared `pendingBaseCreates` entry to `null`; any concurrent waiter receiving `null` creates its own private session.
- `normalizeProgress(event)`: if `!Number.isFinite(event.loaded)` return `null` (skip callback); if `typeof event.total === 'number' && Number.isFinite(event.total) && event.total > 1` return `clamp01(event.loaded / event.total)`; else return `clamp01(event.loaded)`.

- [ ] **Step 5: Run unit tests, web typecheck, and LOC check to verify GREEN**

Run: `pnpm vitest run tests/unit/ai/prompt-api.test.ts && pnpm run check && wc -l src/lib/ai/language-model.d.ts src/lib/ai/prompt-api-budget.ts src/lib/ai/prompt-api.ts`
Expected: PASS, 0 web type errors, all files `<= 350` LOC. (Note: `pnpm run check:ext` turns green in Task 2 once duplicate `LanguageModel*` declarations in `extension/src/types/chrome-ai.d.ts` are removed.)

- [ ] **Step 6: Commit Task 1**

```bash
git add src/lib/ai/language-model.d.ts src/lib/ai/prompt-api-budget.ts src/lib/ai/prompt-api.ts tests/unit/ai/prompt-api.test.ts
git commit -m "feat(ai): add shared shipped Chrome 148+ Prompt API runtime"
```

---

### Task 2: Wire Chrome Extension to Shared Shipped Prompt API & Remove Legacy Code

**Files:**
- Modify: `extension/src/types/chrome-ai.d.ts` (remove duplicated `LanguageModel*` declarations; keep `declare namespace chrome`)
- Modify: `extension/src/ai/prompt-api.ts` (~65 LOC thin wrapper over `$lib/ai/prompt-api`)
- Modify: `extension/src/ai/recipe-schema.ts` (re-export `PromptApiUnavailableError` from `$lib/ai/prompt-api`)
- Modify: `extension/src/panel/errors.ts` (re-export `isNotAllowedError` from `$lib/ai/prompt-api`)
- Modify: `tests/unit/extension/prompt-api.test.ts` (replace legacy `params`/`temperature`/`topK` tests with strict shipped-API assertions)
- Modify: `tests/e2e/extension-sidepanel.spec.ts` (remove leftover legacy `params` mock properties)

**Interfaces:**
- Consumes: `$lib/ai/prompt-api`
- Produces:
  - Preserves all existing exports of `extension/src/ai/prompt-api.ts`, `extension/src/ai/recipe-schema.ts`, and `extension/src/panel/errors.ts`

- [ ] **Step 1: Update `tests/unit/extension/prompt-api.test.ts` (TDD RED for removing legacy `params`/`temperature`/`topK`)**

Update the assertions so they verify `create()` receives `expectedInputs`/`expectedOutputs`/`initialPrompts` and NEVER includes `temperature`, `topK`, or `signal`, and never calls `LanguageModel.params`.

- [ ] **Step 2: Run extension prompt-api test to verify RED**

Run: `pnpm vitest run tests/unit/extension/prompt-api.test.ts`
Expected: FAIL because current `extension/src/ai/prompt-api.ts` still calls `lm.params()` and passes `temperature`/`topK`.

- [ ] **Step 3: Refactor extension Prompt API files onto `$lib/ai/prompt-api`**

1. Trim `extension/src/types/chrome-ai.d.ts` to `declare namespace chrome` only.
2. Re-export `PromptApiUnavailableError` from `$lib/ai/prompt-api` in `extension/src/ai/recipe-schema.ts`.
3. Re-export `isNotAllowedError` from `$lib/ai/prompt-api` in `extension/src/panel/errors.ts`.
4. Replace `extension/src/ai/prompt-api.ts` with a ~65 LOC thin wrapper over `$lib/ai/prompt-api` (`modality: 'text'`, `Math.round(fraction * 100)` progress conversion, `PromptApiQuotaError` → `'This page is too long for on-device AI. Try importing page metadata instead.'`, and `destroyCachedPromptSession` → `destroyCachedPromptSessions`).
5. Remove legacy `params` mocks from `tests/e2e/extension-sidepanel.spec.ts` (lines ~207–212 and ~411).

- [ ] **Step 4: Run extension tests, both typechecks, and legacy grep check to verify GREEN**

Run: `pnpm vitest run tests/unit/extension/prompt-api.test.ts && pnpm run check && pnpm run check:ext`
Verify zero references to `inputQuota|inputUsage|measureInputUsage|LanguageModel\.params` across `src/`, `extension/`, and `tests/` (excluding negative assertions in tests).

- [ ] **Step 5: Commit Task 2**

```bash
git add extension/src/types/chrome-ai.d.ts extension/src/ai/prompt-api.ts extension/src/ai/recipe-schema.ts extension/src/panel/errors.ts tests/unit/extension/prompt-api.test.ts tests/e2e/extension-sidepanel.spec.ts
git commit -m "refactor(extension): share shipped Prompt API core and remove legacy fallbacks"
```

---

### Task 3: Extended `ImportErrorCode` & Shared Blob Image Preparation (`src/lib/import/`)

**Files:**
- Modify: `src/lib/import/gemini-http.ts:10-22` (add `'quota_exceeded' | 'prompt_api_unavailable' | 'unsupported_image'` to `ImportErrorCode`)
- Modify: `src/lib/import/input.ts` (~190 LOC: refactor downscaling into shared `downscaleImageToBlob` + export `prepareImageBlobsForPromptApi`)
- Test: `tests/unit/import/input-blobs.test.ts`

**Interfaces:**
- Consumes: `ImportError` from `$lib/import/gemini-http`
- Produces:
  - Extended `ImportErrorCode` in `src/lib/import/gemini-http.ts`
  - `export function prepareImageBlobsForPromptApi(files: readonly Blob[]): Promise<Blob[]>` in `src/lib/import/input.ts`
  - Existing `prepareImagesForGemini(files)` preserved unchanged in behavior

- [ ] **Step 1: Write failing unit tests in `tests/unit/import/input-blobs.test.ts`**

Stub `createImageBitmap` and `OffscreenCanvas` via `vi.stubGlobal` (restoring via `vi.unstubAllGlobals()` in `afterEach`, since Vitest runs in `environment: 'node'`). Cover:
1. Downscaling valid images invokes `createImageBitmap` + `OffscreenCanvas` (`drawImage` + `convertToBlob({ type: 'image/jpeg', quality: 0.82 })`), returns JPEG `Blob`s without allocating `arrayBuffer()`, calls `bitmap.close()`, and zeroes `canvas.width = 0` / `canvas.height = 0`.
2. When `createImageBitmap` throws, browser-decodable raster MIME (`image/jpeg`, `image/png`, `image/webp`) `<= 4 MB` passes through as a `Blob`.
3. When `createImageBitmap` throws on `image/heic`, `prepareImageBlobsForPromptApi` throws `ImportError` with `code === 'unsupported_image'`, whereas `prepareImagesForGemini` still accepts `image/heic`.
4. Enforces `MAX_IMPORT_IMAGES` (6) cap and throws `ImportError` with `code === 'quota_exceeded'` when combined bytes exceed `MAX_TOTAL_IMAGE_BYTES` (15 MB) or single unresized fallback exceeds 4 MB.

- [ ] **Step 2: Run unit test to verify RED**

Run: `pnpm vitest run tests/unit/import/input-blobs.test.ts`
Expected: FAIL (`prepareImageBlobsForPromptApi` not exported).

- [ ] **Step 3: Update `src/lib/import/gemini-http.ts` and `src/lib/import/input.ts`**

1. Extend `ImportErrorCode` in `src/lib/import/gemini-http.ts` with `'quota_exceeded' | 'prompt_api_unavailable' | 'unsupported_image'`.
2. Refactor `downscaleSingleImage` in `src/lib/import/input.ts` into `downscaleImageToBlob(file: Blob, allowUnresizedHeic: boolean)` returning `{ blob, mimeType, byteLength }` (reading `jpeg.size` directly without `arrayBuffer()` for Prompt API).
3. Export `prepareImageBlobsForPromptApi(files: readonly Blob[]): Promise<Blob[]>` using `allowUnresizedHeic = false` and throwing `ImportError('unsupported_image', 'Unsupported image format for on-device scan. Use JPEG, PNG, or WebP.')` or `ImportError('quota_exceeded', 'Combined photo size is too large. Try fewer pages.')`.
4. Keep `prepareImagesForGemini(files)` delegating to `downscaleImageToBlob(file, true)` + `bytesToBase64`.

- [ ] **Step 4: Run unit tests to verify GREEN**

Run: `pnpm vitest run tests/unit/import/input-blobs.test.ts tests/unit/import/gemini.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/lib/import/gemini-http.ts src/lib/import/input.ts tests/unit/import/input-blobs.test.ts
git commit -m "feat(import): add blob image preparation and Prompt API error codes"
```

---

### Task 4: Web-App On-Device Recipe Extractor (`src/lib/import/prompt-api-import.ts`)

**Files:**
- Create: `src/lib/import/prompt-api-import.ts` (~205 LOC)
- Test: `tests/unit/import/prompt-api-import.test.ts`

**Interfaces:**
- Consumes: `$lib/ai/prompt-api` (`runStructuredPrompt`, `PromptApiModelNotReadyError`, `PromptApiQuotaError`, `PromptApiUnavailableError`), `$lib/import/gemini-http` (`ImportError`), `$lib/import/mapper` (`parseStructuredRecipe`), `$lib/import/schema` (`ExtractedRecipe`)
- Produces:
  - `export const WEB_PROMPT_API_SYSTEM_PROMPT: string`
  - `export function buildPromptApiRecipeSchema(includeDishPhotoIndex: boolean): Record<string, unknown>`
  - `export interface PromptApiExtractRequest { text?: string; images?: Blob[]; hasExplicitDishPhoto?: boolean; existingEquipment?: string[]; signal?: AbortSignal }`
  - `export function extractRecipeWithPromptApi(req: PromptApiExtractRequest): Promise<ExtractedRecipe>`

- [ ] **Step 1: Write failing unit tests in `tests/unit/import/prompt-api-import.test.ts`**

Cover:
1. `buildPromptApiRecipeSchema(false)` omits `dishPhotoIndex`, sets `additionalProperties: false`, omits `propertyOrdering`, and omits `minItems` on `groups`/`procedureLines`; `buildPromptApiRecipeSchema(true)` includes `dishPhotoIndex: { type: 'integer', minimum: -1 }` in `properties` and `required`.
2. Empty input (no text, no images) throws `ImportError('not_a_recipe', ...)`.
3. Text extraction: passes `modality: 'text'`, `requireAvailable: true`, `existingEquipment` (capped to 40), strips markdown JSON fences, succeeds when `vi.stubGlobal('navigator', { onLine: false })`, and shrinks long text when `contextWindow` is tight.
4. Multimodal scan extraction: passes `modality: 'multimodal'`, `requireAvailable: true`, `messages` with `Photo 0:` + `{ type: 'image', value: blob }` parts, omits `dishPhotoIndex` schema when `hasExplicitDishPhoto: true`, maps `dishPhotoIndex: -1` to `undefined` and `dishPhotoIndex: 1` to `1` when `hasExplicitDishPhoto` is false.
5. Error mapping (concise Show, Don't Tell copy that does not repeat the adjacent `Set up key` button):
   - `isRecipe: false` → `ImportError('not_a_recipe', 'No recipe found. Try clearer pages or recipe text.')`
   - Invalid JSON or empty groups → `ImportError('invalid_response', 'Could not read a valid recipe.')`
   - `PromptApiQuotaError` (scan) → `ImportError('quota_exceeded', 'Too many pages for on-device AI. Try fewer pages.')`
   - `PromptApiQuotaError` (text) → `ImportError('quota_exceeded', 'Recipe text is too long for on-device AI. Shorten it.')`
   - `PromptApiUnavailableError` → `ImportError('prompt_api_unavailable', 'On-device AI is unavailable.')`
   - `PromptApiModelNotReadyError` → rethrown untouched so controller refreshes and shows Download gate
   - `AbortError` → `ImportError('aborted', 'Import canceled.')`

- [ ] **Step 2: Run unit test to verify RED**

Run: `pnpm vitest run tests/unit/import/prompt-api-import.test.ts`
Expected: FAIL (`Cannot find module '$lib/import/prompt-api-import'`).

- [ ] **Step 3: Implement `src/lib/import/prompt-api-import.ts` (`<= 215` LOC)**

Implement `WEB_PROMPT_API_SYSTEM_PROMPT`, `buildPromptApiRecipeSchema`, text prompt formatting/shrinking (`DEFAULT_MAX_TEXT_CHARS = 9000`, `MIN_TEXT_CHARS = 1200`), multimodal message construction, JSON fence stripping, and strict `ImportError` / `PromptApiModelNotReadyError` mapping.

- [ ] **Step 4: Run unit test to verify GREEN**

Run: `pnpm vitest run tests/unit/import/prompt-api-import.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

```bash
git add src/lib/import/prompt-api-import.ts tests/unit/import/prompt-api-import.test.ts
git commit -m "feat(import): add on-device Prompt API text and multimodal scan extractor"
```

---

### Task 5: Import Runner, Model Download Sub-Store & Controller Composition (`src/lib/import/`)

**Files:**
- Create: `src/lib/import/import-runner.ts` (~165 LOC)
- Create: `src/lib/import/model-download.svelte.ts` (~125 LOC — reactive Svelte 5 sub-store for Prompt API availability, warming, and download lifecycle)
- Modify: `src/lib/import/dialog-controller.svelte.ts` (keep strictly `<= 295` LOC)
- Test: `tests/unit/import/import-runner.test.ts`
- Test: `tests/unit/import/model-download.test.ts`

**Interfaces:**
- Consumes: `$lib/ai/prompt-api`, `$lib/import/gemini`, `$lib/import/input`, `$lib/import/key-store`, `$lib/import/mapper`, `$lib/import/prompt-api-import`
- Produces:
  - From `src/lib/import/import-runner.ts`:
    - `export type ImportGate = 'none' | 'download' | 'key'`
    - `export type ImportMode = 'file' | 'url' | 'scan' | 'text' | 'key'`
    - `export function modalityForMode(mode: ImportMode): PromptModality | null`
    - `export function isPromptApiSupported(avail: PromptApiAvailability): boolean`
    - `export function resolveImportGate(mode, hasApiKey, textAvail, scanAvail): ImportGate`
    - `export function fileKeyPromptPrefix(textAvail, scanAvail): string` (`'Link, scan, or text?'` | `'Link or scan?'` | `'Link or text?'` | `'Import from a link?'`)
    - `export function checkImportCapabilities(): Promise<{ keyStatus: KeyStatus; textAvailability: PromptApiAvailability; scanAvailability: PromptApiAvailability }>`
    - `export function executeRecipeImport(params: ExecuteImportParams): Promise<{ fields: ImportedRecipeFields; dishFile?: File }>`
  - From `src/lib/import/model-download.svelte.ts`:
    - `export class ModelDownloadStore` managing `textAvailability`, `scanAvailability`, `downloadingModality`, `downloadProgress`, `downloadError`, `downloadErrorWasNotAllowed`, `statusAnnouncement`, `downloadSeq`, plus `setAvailability(text, scan)`, `refreshAvailability()`, `availabilityFor(modality)`, `isDownloading(modality)`, `clearError()`, `resetTransient()`, `warmIfReady(modality, systemPrompt)`, `startDownload(modality, onReady?)`
  - Updated `ImportDialogController` in `src/lib/import/dialog-controller.svelte.ts` (re-exporting `export type { ImportMode } from './import-runner'` so `ImportModeRail.svelte` keeps compiling cleanly) exposing `model: ModelDownloadStore`, `focusScanOnMount`, `hasApiKey`, `activeGate`, `activeModality`, `activePromptAvailability`, `isDownloadingActiveMode`, `canSubmitActiveMode`, `filePromptPrefix`, `startModelDownload()`, and `runImport(...)` (keeping a 1-line `runGeminiImport` alias until Task 6 updates `ImportRecipeDialog.svelte`).

- [ ] **Step 1: Write failing unit tests in `tests/unit/import/import-runner.test.ts` and `tests/unit/import/model-download.test.ts`**

In `tests/unit/import/import-runner.test.ts`:
1. `resolveImportGate` across all combinations of `mode`, `hasApiKey`, and `PromptApiAvailability` (including split capabilities: text `'available'` + scan `'unavailable'`, and text `'downloadable'` + scan `'unavailable'`).
2. `fileKeyPromptPrefix` for all 4 combinations (`'Link, scan, or text?'`, `'Link or scan?'`, `'Link or text?'`, `'Import from a link?'`).
3. `executeRecipeImport`:
   - Uses Gemini when `apiKey` is provided (even if `LanguageModel` is `'available'`).
   - Uses on-device Prompt API for `'text'` and `'scan'` when `apiKey` is absent.
   - Prefers explicit `dishPhotoFile` over model's `dishPhotoIndex`; falls back to `pageFiles[dishPhotoIndex]` in `'scan'` mode when no explicit `dishPhotoFile` is given.
   - Rejects `'url'` without `apiKey`.

In `tests/unit/import/model-download.test.ts`:
1. `startDownload()` calls `LanguageModel.create()` synchronously before any `await`, streams `downloadProgress` (`0..1`), refreshes both `textAvailability` and `scanAvailability` on completion, clears `downloadingModality` in `finally`, and invokes `onReady` callback.
2. Prevents concurrent cross-modality downloads while any `downloadingModality !== null`.
3. `NotAllowedError` sets `downloadErrorWasNotAllowed = true` and device-agnostic copy (`'Select Download model to start.'` or `'Select Resume download to continue.'` when `availability === 'downloading'`).
4. Non-`NotAllowedError` sets `downloadErrorWasNotAllowed = false` and concise `'Could not download AI model.'`.
5. `resetTransient()` during an in-flight download does NOT deadlock `downloadingModality` when the download resolves or rejects (guarded strictly by `downloadSeq`).
6. `clearError()` clears `downloadError` and `downloadErrorWasNotAllowed`.

- [ ] **Step 2: Run unit tests to verify RED**

Run: `pnpm vitest run tests/unit/import/import-runner.test.ts tests/unit/import/model-download.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `import-runner.ts`, `model-download.svelte.ts`, and refactor `dialog-controller.svelte.ts`**

1. Create `src/lib/import/import-runner.ts` (`<= 175` LOC).
2. Create `src/lib/import/model-download.svelte.ts` (`<= 135` LOC).
3. Refactor `src/lib/import/dialog-controller.svelte.ts` (`<= 295` LOC):
   - Re-export `export type { ImportMode } from './import-runner';`
   - Own `readonly model = new ModelDownloadStore();`
   - Call `destroyCachedPromptSessions()` in `syncOpen(false)`, `destroy()`, and `saveKey()`.
   - In `setMode(next)`: blocked only while `this.busy`; clears `model.clearError()` and `focusScanOnMount = false`; calls `this.model.warmIfReady(modality, WEB_PROMPT_API_SYSTEM_PROMPT)` when `!this.hasApiKey`.
   - In `startModelDownload()`: resets `focusScanOnMount = false`, invokes `this.model.startDownload(target, () => ...)` synchronously; inside `onReady`, if dialog is still open and on the matching tab with `activeGate === 'none'`, sets `model.statusAnnouncement = 'On-device AI model ready.'`, `focusScanOnMount = (this.mode === 'scan')`, and warms the session.
   - In `runImport(...)`: guard `loadApiKey()` strictly behind `if (this.hasApiKey)` so no-key Prompt API imports never redirect to `'key'`. Catch `PromptApiModelNotReadyError` → await `this.model.refreshAvailability()` so the active tab transitions cleanly to the Download gate without leaving `busy = true` or showing an opaque error.

- [ ] **Step 4: Run unit tests, typecheck, and LOC check to verify GREEN**

Run: `pnpm vitest run tests/unit/import/import-runner.test.ts tests/unit/import/model-download.test.ts && pnpm run check && wc -l src/lib/import/import-runner.ts src/lib/import/model-download.svelte.ts src/lib/import/dialog-controller.svelte.ts`
Expected: PASS, 0 type errors, every file strictly `<= 350` LOC.

- [ ] **Step 5: Commit Task 5**

```bash
git add src/lib/import/import-runner.ts src/lib/import/model-download.svelte.ts src/lib/import/dialog-controller.svelte.ts tests/unit/import/import-runner.test.ts tests/unit/import/model-download.test.ts
git commit -m "feat(import): add Prompt API capability routing and model download store"
```

---

### Task 6: Shared Progress CSS, `ImportGatePane.svelte`, Modal UI/UX Wiring & Privacy Copy

**Files:**
- Create: `src/styles/progress.css` (~85 LOC — shared native `progress.progress-bar` styling + `@media (forced-colors: active)` + `@media (prefers-reduced-motion: reduce)`)
- Modify: `extension/src/panel/progress-indicators.css` (`@import '$styles/progress.css';` on line 1 before `@property`, remove duplicated `progress.progress-bar` rules, retain spinner reduced-motion rules)
- Create: `src/components/import/ImportGatePane.svelte` (~195 LOC — unified key gate + model download gate with zero internal vertical shift)
- Modify: `src/components/import/ImportRecipeDialog.svelte` (keep strictly `<= 305` LOC)
- Modify: `src/components/import/ImportModeRail.svelte` (mobile/coarse `min-block-size: 2.75rem` on `.rail-btn`)
- Modify: `src/components/import/ImportFileStep.svelte` (~145 LOC — add `keyPromptPrefix` prop)
- Modify: `src/components/import/ImportScanPane.svelte` (~270 LOC — add `focusOnMount` prop, `suppressPointerFocusIfNeeded`, unclipped `.pages-grid` focus ring padding, 6-page fallback focus)
- Modify: `src/components/import/ImportStatusBar.svelte` (~170 LOC — add `hasApiKey` prop, inline `Set up key` for `'quota_exceeded' | 'prompt_api_unavailable' | 'unsupported_image' | 'invalid_response'`, mobile `>= 44px` `.inline-action` touch target)
- Modify: `src/lib/import/dialog-controller.svelte.ts` (remove temporary `runGeminiImport` alias)
- Modify: `privacy.html` (add one concise sentence noting Chrome Prompt API progressive enhancement for Scan & Text)

**Interfaces:**
- Consumes: `ImportDialogController` getters/methods from Task 5, `suppressPointerFocusIfNeeded` from `$lib/ui/focus-modality`
- Produces: Complete progressive-enhancement Import modal UI matching both Mize web app and Chrome extension paradigms with zero modal/internal layout shift and WCAG AA compliance

- [ ] **Step 1: Create `src/styles/progress.css` with `@media (forced-colors: active)` and wire `extension/src/panel/progress-indicators.css`**

1. Extract `progress.progress-bar` styling, `@keyframes mize-progress-bar-indeterminate`, and `.progress-bar` `@media (prefers-reduced-motion: reduce)` rules into `src/styles/progress.css`.
2. Add `@media (forced-colors: active)` inside `src/styles/progress.css`:
   ```css
   @media (forced-colors: active) {
     progress.progress-bar {
       border: 1px solid CanvasText;
       background: Canvas;
     }

     progress.progress-bar::-webkit-progress-value {
       forced-color-adjust: none;
       background: Highlight;
     }

     progress.progress-bar::-moz-progress-bar {
       forced-color-adjust: none;
       background: Highlight;
     }
   }
   ```
3. Place `@import '$styles/progress.css';` on line 1 of `extension/src/panel/progress-indicators.css` (before `@property` declarations) and keep only the `progress.loading-spinner` rules and its reduced-motion block there.

- [ ] **Step 2: Create `src/components/import/ImportGatePane.svelte` (`<= 195` LOC)**

- In `<script lang="ts">`, write `import '$styles/progress.css';` (NOT inside `<style>`, so selectors remain global).
- Define its own `.gate-pane` container (`flex: 1 1 auto; min-block-size: 0; padding: var(--space-4); display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 0.65rem; color: var(--ink-muted); overflow-y: auto;`) so it owns its styles cleanly.
- Use `<h2 class="gate-title">` for **both** `'key'` and `'download'` gates (consistent heading hierarchy under `<Dialog>`'s `<h1>`), resetting all Krete display-heading overrides from `base.css`:
  ```css
  .gate-title {
    font-family: var(--font-body);
    font-weight: var(--font-body-bold-weight);
    font-size: 0.96rem;
    line-height: 1.5;
    font-variant-ligatures: common-ligatures contextual;
    font-variant-numeric: lining-nums tabular-nums ordinal;
    font-feature-settings: var(--font-body-features);
    color: var(--ink);
  }

  .gate-title:focus {
    outline: none;
    box-shadow: none;
  }
  ```
- When `gate === 'key'`:
  - `<Icon name="key" size={26} />`
  - `<h2 class="gate-title">Gemini API key required</h2>`
  - `<button type="button" class="btn btn-primary" onclick={onSetupKey}>Set up key</button>`
- When `gate === 'download'`:
  - **Keep `<Icon name="download" size={26} />` rendered in BOTH Idle and Downloading states** so the icon never vanishes and shifts the heading.
  - **Single persistent `<h2 bind:this={headingEl} tabindex="-1" class="gate-title">{downloading ? 'Downloading AI model…' : 'AI model required'}</h2>`** outside `{#if downloading}` so `bind:this` never races and focus never drops to `document.body` on failure or transition!
  - **Fixed-height `.gate-stage`** (`inline-size: min(100%, 19rem); min-block-size: 6.25rem; display: grid; align-content: center; justify-items: center; gap: 0.55rem;`):
    - If `downloading`:
      - `<progress class="progress-bar" max="1" value={progress ?? undefined} aria-label="AI model download progress"></progress>`
      - `<p class="gate-meta tabular">{progress !== null ? `${Math.round(progress * 100)}%` : 'Preparing…'}</p>` (NO `aria-live` on percentage text!)
      - `<button type="button" class="btn" onclick={onSetupKey}>Use API key</button>` (consistent `.btn` styling — no morph to `.btn-ghost`!)
    - Else:
      - `<div class="gate-actions">`
        - `<button type="button" class="btn btn-primary" onclick={handleDownloadClick}><Icon name="download" size={18} /><span>{primaryLabel}</span></button>` where `handleDownloadClick` calls `onDownload()` **synchronously first**, then `await tick(); headingEl?.focus();`, and `primaryLabel = error && !errorWasNotAllowed ? 'Retry' : availability === 'downloading' ? 'Resume download' : 'Download model'`.
        - `<button type="button" class="btn" onclick={onSetupKey}>Use API key</button>`
      - `</div>`
  - **Always-mounted reserved error slot** (`.gate-error`, `min-block-size: 2.75rem`, `display: flex; align-items: flex-start; justify-content: center; gap: 0.35rem;`, `role="alert"`): renders `<Icon name="warning" size={15} /><span>{error}</span>` when `error` is non-empty, guaranteeing `0px` vertical shift across desktop and `375×812` mobile!

- [ ] **Step 3: Update `ImportRecipeDialog.svelte`, `ImportModeRail.svelte`, `ImportFileStep.svelte`, `ImportScanPane.svelte`, `ImportStatusBar.svelte`, `dialog-controller.svelte.ts`, and `privacy.html`**

1. `ImportRecipeDialog.svelte` (`<= 305` LOC):
   - Wrap `syncOpen` inside `$effect` using `untrack(() => ctrl.syncOpen(isOpen))` (`import { onDestroy, untrack } from 'svelte'`).
   - Render `<ImportGatePane ... />` when `ctrl.activeGate !== 'none'`.
   - Mount persistent `<p class="sr-only" role="status" aria-live="polite">{ctrl.model.statusAnnouncement}</p>` inside `.import-main`.
   - Guard `handleDialogPaste` with `if (!ctrl.ready || ctrl.busy || !ctrl.canSubmitActiveMode) return;`.
   - Guard footer **Import** submit button strictly with `ctrl.canSubmitActiveMode` and submit via `ctrl.runImport(onImported, onClose, existingEquipment)`.
   - Pass `keyPromptPrefix={ctrl.filePromptPrefix}` to `ImportFileStep`, `focusOnMount={ctrl.focusScanOnMount}` to `ImportScanPane`, and `hasApiKey={ctrl.hasApiKey}` to `ImportStatusBar`.
2. `ImportModeRail.svelte`: bump `.rail-btn` to `min-block-size: 2.75rem;` under `@media (max-width: 719px), (pointer: coarse)`.
3. `ImportFileStep.svelte`: accept `keyPromptPrefix = 'Link, scan, or text?'` and render `{keyPromptPrefix}` before `Set up Gemini API key`.
4. `ImportScanPane.svelte`:
   - Accept `focusOnMount = false`.
   - Bind `addInputEl` on `Add pages` `<input type="file">` and `splitEl` on `.roles-split`.
   - In `onMount`: when `focusOnMount`, focus `addInputEl ?? splitEl?.querySelector<HTMLElement>('.tile-remove, input[type="file"]')` and call `suppressPointerFocusIfNeeded(target)` from `$lib/ui/focus-modality`.
   - Add `padding: 4px; margin: -4px;` to `.pages-grid` so `.add-tile`'s outer 4px focus ring is never clipped.
   - Update `.add-tile:has(:focus-visible)` selector to `.add-tile:has(:focus-visible:not([data-pointer-focus]))`.
5. `ImportStatusBar.svelte`:
   - Accept `hasApiKey: boolean`.
   - Show inline `Update key` when `errorCode === 'invalid_key'`.
   - Show inline `Set up key` when `!hasApiKey` and `errorCode` is `'quota_exceeded' | 'prompt_api_unavailable' | 'unsupported_image' | 'invalid_response'`.
   - Under `@media (max-width: 719px), (pointer: coarse)`, style `.inline-action` with `display: inline-flex; align-items: center; min-block-size: 2.75rem; padding-inline: 0.35rem;`.
6. Remove temporary `runGeminiImport` alias from `dialog-controller.svelte.ts`.
7. Update `privacy.html` Mize web app section with one concise sentence noting local Chrome Prompt API (`LanguageModel`) progressive enhancement for Scan and Text without an API key.

- [ ] **Step 4: Run typechecks, unit tests, builds, and LOC checks**

Run: `pnpm run check && pnpm run check:ext && pnpm test && pnpm run build && pnpm run build:ext`
Check LOC of every created/modified non-test source file — verify EVERY single file is strictly `<= 350` LOC!

- [ ] **Step 5: Commit Task 6**

```bash
git add src/styles/progress.css extension/src/panel/progress-indicators.css src/components/import/ImportGatePane.svelte src/components/import/ImportRecipeDialog.svelte src/components/import/ImportModeRail.svelte src/components/import/ImportFileStep.svelte src/components/import/ImportScanPane.svelte src/components/import/ImportStatusBar.svelte src/lib/import/dialog-controller.svelte.ts privacy.html
git commit -m "feat(import): progressively enhance Scan and Text dialog with Prompt API"
```

---

### Task 7: Playwright E2E Suite & Real-Browser Accessibility / Layout Verification

**Files:**
- Create: `tests/e2e/prompt-api-import.spec.ts`

**Interfaces:**
- Verifies end-to-end behavior across desktop (`1280×860`) and mobile (`375×812`) viewports with zero regressions to existing `tests/e2e/recipe-import.spec.ts` and `tests/e2e/extension-sidepanel.spec.ts`.

- [ ] **Step 1: Write `tests/e2e/prompt-api-import.spec.ts`**

Include tests covering:
1. **Unsupported browser fallback (`delete self.LanguageModel`):** Zero console/page errors; File shows `'Link, scan, or text?'`; Link, Scan, and Text all show `Gemini API key required` gate with fixed modal dimensions (`<= 1px` variance).
2. **Available Prompt API (Text + Scan) without API key (desktop `1280×860` & mobile `375×812`, including offline!):**
   - File remains default tab with `'Import from a link?'` prefix; Link still shows `Gemini API key required`.
   - Switching to Text and Scan opens inputs directly without a key gate; fixed modal bounding box (`<= 1px` variance across File, Link gate, Scan, Text, API Key).
   - After `/recipe/new` finishes initial hydration/worker boot, enable `context.setOffline(true)` and verify Text import + optional dish photo succeeds completely offline with zero `pageerror`s, populating the editor with parsed groups and photo.
   - Scan import with attached recipe pages + clipboard image paste works without an API key, mapping `dishPhotoIndex` or explicit dish photo cleanly.
3. **Download gate lifecycle + zero internal vertical shift (`downloadable` → `Download model` → `<progress max="1">` → live-region announcement → active pane) on desktop `1280×860` AND mobile `375×812`:**
   - Assert BOTH `dialog.boundingBox()` (`<= 1px`) AND `ImportGatePane`'s `<h2>` `getBoundingClientRect().y` (`<= 1px`!) stay rock-steady across Idle → Downloading → Error!
   - Clicking `Download model` moves focus to `Downloading AI model…` heading (`document.activeElement`), updates `<progress max="1">` from `downloadprogress` (`0.4`, `1.0`), announces `'On-device AI model ready.'` in the persistent `sr-only` polite live region, and transitions to Scan with focus on the file input (not `document.body`).
   - Test `NotAllowedError` recovery (focus stays intact, device-agnostic copy shown), non-`NotAllowedError` failure → `Retry` button + reserved alert slot zero shift, cross-tab isolation during download (switching to unavailable Scan or File/Key), and close/reopen without deadlock.
4. **Mid-session model eviction (`PromptApiModelNotReadyError`) & inline `Set up key` recovery:**
   - Open dialog with `'available'`, flip mock `availability()` to `'downloadable'` before clicking Import → transitions cleanly back to Download gate (`busy = false`).
   - Trigger `QuotaExceededError` on Scan/Text without an API key → shows concise error + inline `Set up key` button → clicking `Set up key` switches cleanly to the `'key'` tab.
5. **Split capability (`text: available`, `multimodal: unavailable`):**
   - File shows `'Link or scan?'`; Text opens directly; Scan shows `Gemini API key required`.
6. **Gemini API key precedence:**
   - When `LanguageModel` is `'available'` AND a Gemini API key is saved, Scan and Text route to Gemini REST endpoint (0 calls to `LanguageModel.create`).

- [ ] **Step 2: Run full test and build verification suite**

Run:
- `pnpm run check`
- `pnpm run check:ext`
- `pnpm test`
- `pnpm run build`
- `pnpm run build:ext`
- `pnpm run e2e:test`
- `pnpm run e2e:ext`

Expected: All 0 errors, 100% passing.

- [ ] **Step 3: Perform real-browser accessibility, layout stability, and live Chrome Built-in AI verification**

Inspect the running app in a real browser (desktop `1280×860` and mobile `375×812`) verifying:
- Accessibility tree, ARIA labels/roles, polite live region, keyboard traversal, focus order across Download gate -> Downloading -> Active pane.
- `getBoundingClientRect` zero layout shift on hover, focus, tab switch, error display, and download progress transitions.
- Live Chrome Prompt API availability check if supported on host Chrome.

- [ ] **Step 4: Commit Task 7**

```bash
git add tests/e2e/prompt-api-import.spec.ts
git commit -m "test(e2e): add Prompt API progressive enhancement coverage for Scan and Text"
```
