# On-Device Prompt API Progressive Enhancement for Scan & Text Import — Design Specification

**Date:** 2026-12-25
**Status:** Approved (independently reviewed & verified)
**Scope:** Progressively enhance Mize's web app **Scan** (multimodal photo/page OCR) and **Text** recipe import flows using Chrome's shipped on-device Prompt API (`LanguageModel`, Chrome 148+), allowing users to import recipes without configuring a Gemini API key while unifying and modernizing the shared Prompt API runtime used by both the web app and the Chrome extension.

---

## 1. Overview & Goals

Enable users in browsers with Chrome's shipped on-device Prompt API (`LanguageModel`) to use **Scan** and **Text** import inside Mize's `ImportRecipeDialog` without entering a Gemini API key, while keeping existing BYOK Gemini Helium flows intact everywhere else.

### Core Decisions
1. **Provider Precedence (Progressive Enhancement):**
   - **Gemini API key saved (`keyStatus !== 'none'`)**: Link, Scan, and Text all use the existing Gemini Helium cloud importer (`extractRecipeWithGemini`).
   - **No Gemini API key (`keyStatus === 'none'`)**:
     - **File (`.mizerecipe`)**: Works offline everywhere (unchanged).
     - **Link (URL)**: Requires a Gemini API key (on-device Prompt API cannot fetch remote URLs).
     - **Text**: Uses on-device Prompt API (`modality: 'text'`) when `'available'`; gates behind a **Download model** step when `'downloadable'` or `'downloading'`; falls back to the existing **Gemini API key required** gate when `'unavailable'` or `'unsupported'`.
     - **Scan**: Uses on-device Prompt API (`modality: 'multimodal'`, image + text) when `'available'`; gates behind a **Download model** step when `'downloadable'` or `'downloading'`; falls back to the existing **Gemini API key required** gate when `'unavailable'` or `'unsupported'`.
2. **Default Initial Tab:**
   - Opening `ImportRecipeDialog` with no Gemini API key still defaults to **File**, with **Scan** and **Text** immediately usable (or gated behind Download model) when selected.
3. **Shipped Chrome 148+ Prompt API Only:**
   - Remove all pre-release / legacy Prompt API compatibility code across the web app, the Chrome extension, and all test mocks:
     - **Remove:** `inputQuota`, `inputUsage`, `measureInputUsage`, `LanguageModel.params()`, `temperature`, `topK`, and any `'no' | 'readily' | 'after-download'` or `window.ai` code/mocks.
     - **Use strictly:** global `LanguageModel` (`'LanguageModel' in globalThis`), `LanguageModel.availability({ expectedInputs, expectedOutputs })` returning `'available' | 'downloadable' | 'downloading' | 'unavailable'`, `LanguageModel.create({ expectedInputs, expectedOutputs, initialPrompts, monitor })` (never passing `signal` to `create()`), `downloadprogress` event normalized to `[0, 1]`, `session.contextWindow`, `session.contextUsage`, `session.measureContextUsage(input, options)`, `session.clone()`, `session.prompt(input, { responseConstraint, signal })`, and guaranteed `session.destroy()`.
4. **Offline Support:**
   - On-device Prompt API extraction works offline once the model is `'available'` — never fail with `'offline'` when extracting via Prompt API.
5. **Hard File-Size Cap (`<= 350` LOC):**
   - Every created or modified non-test source file must remain strictly `<= 350` LOC via clean modular boundaries.

### Explicit Non-Goals
- No provider switcher UI when both a Gemini API key and Prompt API exist.
- No URL fetching via Prompt API (Link remains Gemini-only).
- No local polyfill or WebGPU/Transformers.js model bundling for unsupported browsers.
- No new npm dependencies.

---

## 2. Shared Shipped Prompt API Core (`src/lib/ai/`)

Both the web app (`tsconfig.json`) and Chrome extension (`tsconfig.extension.json`, which maps `$lib/*` to `src/lib/*`) share one tested Chrome 148+ Prompt API runtime.

### 2.1 Ambient Type Definitions (`src/lib/ai/language-model.d.ts`)
Move `LanguageModel*` ambient interfaces out of `extension/src/types/chrome-ai.d.ts` into `src/lib/ai/language-model.d.ts` (included by both `tsconfig.json` and `tsconfig.extension.json`), leaving only `declare namespace chrome` inside `extension/src/types/chrome-ai.d.ts`.

Strictly shipped API surface declared in `src/lib/ai/language-model.d.ts`:
- `LanguageModelAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available'`
- `LanguageModelExpectedIO = { type: 'text' | 'image' | 'audio'; languages?: string[] }`
- `LanguageModelImageValue = Blob | ImageBitmap | OffscreenCanvas | HTMLCanvasElement | HTMLImageElement | ImageData`
- `LanguageModelContentPart = { type: 'text'; value: string } | { type: 'image'; value: LanguageModelImageValue }`
- `LanguageModelMessage = { role: 'system' | 'user' | 'assistant'; content: string | LanguageModelContentPart[]; prefix?: boolean }`
- `LanguageModelDownloadProgressEvent extends Event { readonly loaded: number; readonly total?: number }`
- `LanguageModelCreateMonitor extends EventTarget` (`downloadprogress` listener)
- `LanguageModelAvailabilityOptions = { expectedInputs?: LanguageModelExpectedIO[]; expectedOutputs?: LanguageModelExpectedIO[] }`
- `LanguageModelCreateOptions extends LanguageModelAvailabilityOptions { initialPrompts?: LanguageModelMessage[]; monitor?: (monitor: LanguageModelCreateMonitor) => void }`
- `LanguageModelPromptOptions = { responseConstraint?: Record<string, unknown> | RegExp; omitResponseConstraintInput?: boolean; signal?: AbortSignal }`
- `LanguageModelSession`:
  - `readonly contextUsage?: number`
  - `readonly contextWindow?: number`
  - `prompt(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): Promise<string>`
  - `measureContextUsage?(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): Promise<number>`
  - `clone?(): Promise<LanguageModelSession>`
  - `destroy(): void`
- `LanguageModelStatic`:
  - `availability(options?: LanguageModelAvailabilityOptions): Promise<LanguageModelAvailability>`
  - `create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>`

### 2.2 Shared Runtime (`src/lib/ai/prompt-api.ts`, `<= 280` LOC)
- **Modality configurations** (passed identically to `availability()` and `create()`):
  ```ts
  export type PromptModality = 'text' | 'multimodal';
  export type PromptApiAvailability =
    | 'available'
    | 'downloadable'
    | 'downloading'
    | 'unavailable'
    | 'unsupported';
  ```
  - `'text'`: `{ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }`
  - `'multimodal'`: `{ expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }`
- **Typed Error Classes & Predicates:**
  - `PromptApiUnavailableError`: thrown when `LanguageModel` is missing or `availability()` returns `'unavailable'`.
  - `PromptApiModelNotReadyError`: thrown when `requireAvailable: true` and `availability()` returns `'downloadable' | 'downloading'` (prevents silently freezing behind a spinner during a multi-GB model re-download if Chrome evicted the model).
  - `PromptApiQuotaError`: thrown when measured context usage or `QuotaExceededError` exceeds `contextWindow` even after shrinking.
  - `isNotAllowedError(err: unknown): boolean`: shared check (`DOMException` / error with `name === 'NotAllowedError'`), re-exported by `extension/src/panel/errors.ts` to eliminate duplication.
- **Typed `RunStructuredPromptArgs` (discriminated union):**
  ```ts
  interface RunStructuredPromptBase {
    systemPrompt: string;
    schema: Record<string, unknown>;
    onDownloadProgress?: (fraction: number) => void;
    signal?: AbortSignal;
    /** When true, throw PromptApiModelNotReadyError unless availability() is 'available'. */
    requireAvailable?: boolean;
  }

  export type RunStructuredPromptArgs =
    | (RunStructuredPromptBase & {
        modality?: 'text';
        userPrompt: string;
        shrinkPrompt?: (ratio: number) => string;
      })
    | (RunStructuredPromptBase & {
        modality: 'multimodal';
        messages: LanguageModelMessage[];
      });
  ```
- **Download progress normalization:**
  - `normalizeProgress(event)`: if `typeof event.total === 'number' && event.total > 1`, returns `clamp01(event.loaded / event.total)`; otherwise returns `clamp01(event.loaded)`.
  - `downloadPromptModel(modality: PromptModality = 'text', options?: { onProgress?: (fraction: number) => void }): Promise<void>`:
    - **Preserves synchronous user activation:** retrieves `getLanguageModel()`, throws `PromptApiUnavailableError` if missing, and calls `lm.create({ ...io, monitor })` **synchronously** without awaiting `lm.availability()` first so Chrome's transient user gesture is never lost. Immediately calls `session.destroy()` once `create()` resolves.
- **Race-free, leak-free session caching & cloning:**
  - Maintain:
    - `cachedBaseSessions = new Map<string, LanguageModelSession>()`
    - `pendingBaseCreates = new Map<string, Promise<LanguageModelSession>>()`
    - `cacheEpoch = 0`
  - Cache key is `${modality}:${systemPrompt}`.
  - `destroyCachedPromptSessions()`: increments `cacheEpoch`, calls `destroy()` on every session in `cachedBaseSessions`, and clears both maps. Any in-flight `create()` whose captured `epoch !== cacheEpoch` calls `created.destroy()` immediately on resolution instead of caching a zombie session.
  - `createOrReuseBaseSession(lm, modality, systemPrompt, onDownloadProgress)`:
    - If `cachedBaseSessions.has(key)`, returns that session.
    - If `pendingBaseCreates.has(key)` and `!onDownloadProgress`, awaits the existing in-flight creation promise (deduplicating `warmPromptSession` + `acquireTaskSession` races!).
    - Otherwise starts `lm.create({ ...io, initialPrompts: [{ role: 'system', content: systemPrompt }], monitor })`, stores the promise in `pendingBaseCreates` (when `!onDownloadProgress`), removes from `pendingBaseCreates` in `finally`, and on resolution:
      - If `epoch !== cacheEpoch`: calls `created.destroy()` and throws `AbortError` (or returns destroyed-safe path; for `warmPromptSession`, silently exits).
      - If `typeof created.clone === 'function'`: destroys any existing entry at `key` first, stores `created` in `cachedBaseSessions`, and returns it.
      - Otherwise returns `created` directly (non-cloneable session owned solely by caller).
  - `acquireTaskSession(...)`: acquires base session; if `typeof base.clone === 'function'`, attempts `base.clone()`, and if `clone()` fails, destroys and deletes `cachedBaseSessions.get(key)` before recreating once cleanly.
  - `warmPromptSession(modality, systemPrompt)`: checks `availability(io) === 'available'`; if already cached or pending, returns immediately; otherwise creates a base session and caches it only when `typeof created.clone === 'function'` (immediately destroying a non-cloneable session if returned, and never sharing non-cloneable sessions via `pendingBaseCreates`). Never called when `availability` is `'downloadable'` or `'downloading'`, and catches/ignores errors silently.
- **Context budgeting (shipped Chrome 148+ only):**
  - `OUTPUT_TOKEN_RESERVE = 1200`.
  - Helper `getFiniteContextWindow(session)`: returns `session.contextWindow` only when `typeof session.contextWindow === 'number' && Number.isFinite(session.contextWindow) && session.contextWindow > 0`; otherwise `undefined`.
  - Helper `computeRemainingBudget(session, windowSize)`:
    - `const used = typeof session.contextUsage === 'number' && Number.isFinite(session.contextUsage) ? Math.max(0, session.contextUsage) : 0;`
    - `const hardRemaining = Math.max(0, windowSize - used);`
    - `const reserve = Math.min(OUTPUT_TOKEN_RESERVE, Math.floor(hardRemaining * 0.4));`
    - Returns `Math.max(1, hardRemaining - reserve)` (guaranteed `<= hardRemaining`, never exceeding `windowSize - used`).
  - Helper `measureUsageStrict(session, input, schema, signal)`:
    - If `typeof session.measureContextUsage !== 'function'`, returns `null`.
    - Calls `session.measureContextUsage(input, { responseConstraint: schema, signal })`.
    - On error: if `signal?.aborted` or `err.name === 'AbortError'`, rethrows immediately; if `isQuotaError(err)`, throws `PromptApiQuotaError` immediately; otherwise returns `null`.
    - Validates `typeof usage === 'number' && Number.isFinite(usage)` before returning.
  - **Text mode (`userPrompt`):** if `windowSize` is finite and `shrinkPrompt` is provided, iterates up to 3 times using `measureUsageStrict` to fit within `remaining`. On `QuotaExceededError` during `session.prompt()`, retries once with `shrinkPrompt(ratio * 0.5)`; if still failing, throws `PromptApiQuotaError`.
  - **Multimodal mode (`messages`):** if `windowSize` is finite, runs `measureUsageStrict` before `session.prompt()`; if `usage !== null && usage > remaining`, throws `PromptApiQuotaError` immediately. On `QuotaExceededError` during `session.prompt()`, throws `PromptApiQuotaError`.
  - **Always** destroys the task session in `finally`.

### 2.3 Extension Compatibility (`extension/src/ai/prompt-api.ts`)
Replace the duplicated implementation in `extension/src/ai/prompt-api.ts` with a thin wrapper over `$lib/ai/prompt-api` (`modality: 'text'`, mapping `0..1` fraction to `Math.round(fraction * 100)` for extension's `onProgress`, mapping `PromptApiQuotaError` to `'This page is too long for on-device AI. Try importing page metadata instead.'`, and aliasing `destroyCachedPromptSession` → `destroyCachedPromptSessions`). Re-export `PromptApiUnavailableError` from `extension/src/ai/recipe-schema.ts` and `isNotAllowedError` from `extension/src/panel/errors.ts`.

---

## 3. Web-App On-Device Extraction Pipeline (`src/lib/import/`)

### 3.1 Error Codes (`src/lib/import/gemini-http.ts`)
Extend `ImportErrorCode` in `src/lib/import/gemini-http.ts` with:
- `'quota_exceeded'`
- `'prompt_api_unavailable'`
- `'unsupported_image'`

### 3.2 Shared Sequential Image Resizing (`src/lib/import/input.ts`)
Refactor `downscaleSingleImage` in `src/lib/import/input.ts` around a shared `downscaleImageToBlob(file: Blob, allowUnresizedHeic: boolean)` helper:
- Decodes via `createImageBitmap`, downscales to `MAX_IMAGE_EDGE = 1600` JPEG (`0.82`), closes `ImageBitmap`, and zeroes `OffscreenCanvas` dimensions in `finally`.
- `prepareImageBlobsForPromptApi(files: readonly Blob[]): Promise<Blob[]>`:
  - Uses `allowUnresizedHeic = false`: if `createImageBitmap` fails, accepts only browser-decodable raster MIME types (`image/jpeg`, `image/png`, `image/webp`) `<= 4 MB`; otherwise throws `new ImportError('unsupported_image', 'Unsupported image format for on-device scan. Use JPEG, PNG, or WebP.')`.
  - Enforces `MAX_IMPORT_IMAGES` (6) and `MAX_TOTAL_IMAGE_BYTES` (15 MB), throwing `new ImportError('quota_exceeded', ...)` if exceeded.
  - Returns `Blob[]` directly with zero base64 encoding overhead.
- `prepareImagesForGemini(files: readonly Blob[]): Promise<EncodedInlineImage[]>`:
  - Uses `allowUnresizedHeic = true` and base64-encodes the resulting `Blob` via `bytesToBase64`, preserving 100% existing Gemini behavior (including HEIC/HEIF fallback).

### 3.3 Prompt API Web Extractor (`src/lib/import/prompt-api-import.ts`, `<= 210` LOC)
- **Schema builder (`buildPromptApiRecipeSchema(includeDishPhotoIndex: boolean)`):**
  - Standard JSON Schema with `additionalProperties: false` on root and group objects, zero Gemini-only `propertyOrdering`, and no `minItems: 1` on `groups`/`procedureLines` so `isRecipe: false` returns `groups: []` cleanly.
  - Base properties: `isRecipe` (`boolean`), `name` (`string`), `source` (`string`), `yieldText` (`string`), `difficulty` (`'easy' | 'medium' | 'hard'`), `equipment` (`string[]`), `groups` (`Array<{ title, ingredients, procedureLines, activeMinutes, inactiveMinutes, restMinutes }>`).
  - When `includeDishPhotoIndex` is `true` (Scan mode with no explicit user-chosen `dishPhoto`), adds `dishPhotoIndex: { type: 'integer', minimum: -1 }` and includes it in `required`, instructing the model to return `-1` if no attached photo primarily depicts the finished dish (`parseStructuredRecipe` in `src/lib/import/mapper.ts` already maps `< 0` to `undefined`, preventing small constrained-decoding models from defaulting an optional integer to `0` and accidentally turning Recipe Page 0 into the dish photo).
  - When `includeDishPhotoIndex` is `false` (Text mode, or Scan mode where the user already provided an explicit `dishPhoto`), omits `dishPhotoIndex` entirely to save output tokens.
- **System prompt (`WEB_PROMPT_API_SYSTEM_PROMPT`):**
  - Compact Mize mise-en-place grouping prompt tailored for Gemini Nano (1–5 logical culinary phases, divided ingredient splitting, timing allocation, equipment normalization, `isRecipe: false` contract, and `dishPhotoIndex` rule when present).
- **`extractRecipeWithPromptApi(req: PromptApiExtractRequest): Promise<ExtractedRecipe>`:**
  - `req`: `{ text?: string; images?: Blob[]; hasExplicitDishPhoto?: boolean; existingEquipment?: string[]; signal?: AbortSignal }`.
  - Calls `runStructuredPrompt` with `requireAvailable: true`:
    - **Text mode (`text` present, no images):** formats compact prompt (`DEFAULT_MAX_TEXT_CHARS = 9000`, `MIN_TEXT_CHARS = 1200`, optional `existingEquipment` up to 40 items) with `shrinkPrompt(ratio)`.
    - **Scan mode (`images.length > 0`):** builds a single `LanguageModelMessage` (`role: 'user'`) with leading `{ type: 'text', value }` prompt (+ `existingEquipment`) followed by `{ type: 'text', value: 'Photo i:' }` + `{ type: 'image', value: images[i] }` per page.
  - Strips optional markdown JSON fences, parses JSON, rejects `isRecipe === false` with `ImportError('not_a_recipe', 'No recipe found. Try clearer pages or recipe text.')`, decodes via `parseStructuredRecipe()`, and returns `ExtractedRecipe`.
  - Error mapping:
    - `AbortError` → `ImportError('aborted', 'Import canceled.')`
    - `PromptApiModelNotReadyError` → rethrown (or mapped so controller refreshes capabilities and opens `PromptModelGate`)
    - `PromptApiQuotaError` → `ImportError('quota_exceeded', isScan ? 'Too many pages for on-device AI. Try fewer pages or use a Gemini API key.' : 'Recipe text is too long for on-device AI. Shorten it or use a Gemini API key.')`
    - `PromptApiUnavailableError` → `ImportError('prompt_api_unavailable', 'On-device AI is unavailable. Set up a Gemini API key to import.')`
    - Invalid JSON / empty groups → `ImportError('invalid_response', 'On-device AI did not return a valid recipe. Try again or use a Gemini API key.')`

---

## 4. Import Dialog State Machine, Modularity & UI/UX

### 4.1 Modular Split (Keeping Every File Strictly `<= 350` LOC)
1. **`src/lib/import/import-runner.ts` (`<= 175` LOC):**
   - Pure gate/capability helpers:
     - `modalityForMode(mode: ImportMode): PromptModality | null` (`'scan' -> 'multimodal'`, `'text' -> 'text'`, else `null`)
     - `isPromptApiSupported(avail: PromptApiAvailability): boolean` (`avail !== 'unavailable' && avail !== 'unsupported'`)
     - `resolveImportGate(mode, hasApiKey, textAvail, scanAvail): 'none' | 'download' | 'key'`
       - `'file'` or `'key'` or `hasApiKey` → `'none'`
       - `'url'` → `'key'`
       - `'scan'` → evaluates `scanAvail` strictly (`'available' -> 'none'`, `'downloadable' | 'downloading' -> 'download'`, else `'key'`)
       - `'text'` → evaluates `textAvail` strictly (`'available' -> 'none'`, `'downloadable' | 'downloading' -> 'download'`, else `'key'`)
     - `fileKeyPromptPrefix(textAvail, scanAvail): string` (handles all 4 capability combinations: `"Link, scan, or text?"`, `"Link or scan?"`, `"Link or text?"`, `"Importing from a link?"`)
   - Async orchestration helpers:
     - `checkImportCapabilities()` → `Promise.all([getKeyStatus(), checkPromptApiAvailability('text'), checkPromptApiAvailability('multimodal')])`
     - `executeRecipeImport(args)` → dispatches to Gemini cloud when `apiKey` exists, or to `prepareImageBlobsForPromptApi` + `extractRecipeWithPromptApi` when running on-device for Scan/Text, invoking `onStage(label)` and returning `{ fields, dishFile }`.
2. **`src/lib/import/dialog-controller.svelte.ts` (`<= 310` LOC):**
   - Reactive states added:
     - `textAvailability = $state<PromptApiAvailability>('unsupported')`
     - `scanAvailability = $state<PromptApiAvailability>('unsupported')`
     - `downloadingModality = $state<PromptModality | null>(null)`
     - `downloadProgress = $state<number | null>(null)` (`0..1` fraction)
     - `downloadError = $state('')`
     - `downloadErrorWasNotAllowed = $state(false)`
     - `downloadStatusAnnouncement = $state('')`
     - `focusScanOnMount = $state(false)` (set true when transitioning out of completed download on Scan tab so `ImportScanPane` focuses its file input cleanly)
   - Sequence counters:
     - `openSeq` (guards `syncOpen(true)` capability probe)
     - `requestSeq` (guards active import extraction)
     - `downloadSeq` (independent of `openSeq`/`requestSeq`; guards `startModelDownload()` state cleanup so close/reopen never deadlocks)
   - Computed getters:
     - `hasApiKey`: `this.keyStatus !== 'none'`
     - `activeGate`: `resolveImportGate(this.mode, this.hasApiKey, this.textAvailability, this.scanAvailability)`
     - `activeModality`: `modalityForMode(this.mode)`
     - `activePromptAvailability`: `this.mode === 'scan' ? this.scanAvailability : this.mode === 'text' ? this.textAvailability : 'unsupported'`
     - `isDownloadingActiveMode`: `this.downloadingModality !== null && this.downloadingModality === this.activeModality`
     - `canSubmitActiveMode`: `this.ready && (this.mode === 'url' || this.mode === 'scan' || this.mode === 'text') && this.activeGate === 'none'`
     - `filePromptPrefix`: `fileKeyPromptPrefix(this.textAvailability, this.scanAvailability)`
   - Lifecycle & transitions:
     - `syncOpen(true)`: sets `ready = false`, clears transient errors & `downloadStatusAnnouncement = ''`, increments `openSeq`, awaits `checkImportCapabilities()`, sets `keyStatus`, `textAvailability`, `scanAvailability`, picks initial mode (`hasApiKey ? 'url' : 'file'`), sets `ready = true`.
     - `syncOpen(false)`: aborts extraction, clears `downloadStatusAnnouncement = ''`, `focusScanOnMount = false`, calls `destroyCachedPromptSessions()` to release RAM/VRAM immediately when dialog closes.
     - `destroy()`: calls `syncOpen(false)` + `revokeAllPhotos()`.
     - `saveKey()`: after saving key, calls `destroyCachedPromptSessions()`.
     - `setMode(next)`: blocked only when `this.busy` (rail stays enabled during background model downloads so users can switch to File or API Key without feeling trapped). Clears `errorMessage`, `errorCode`, `idleNotice`, `downloadError`, `downloadErrorWasNotAllowed`, `focusScanOnMount`. If switching to `'scan'` or `'text'` with `!hasApiKey` and modality availability === `'available'`, opportunistically calls `void warmPromptSession(modality, WEB_PROMPT_API_SYSTEM_PROMPT)`.
     - `startModelDownload()`:
       - Determines `target = this.activeModality`; returns if `!target || this.downloadingModality === target`.
       - Increments `downloadSeq`, sets `downloadingModality = target`, `downloadProgress = null`, `downloadError = ''`, `downloadErrorWasNotAllowed = false`, `downloadStatusAnnouncement = ''`.
       - Calls `downloadPromptModel(target, { onProgress })` **synchronously** from the click handler before any `await`.
       - On success: refreshes both `textAvailability` and `scanAvailability` (even if user switched tabs or closed/reopened, as long as `seq === downloadSeq`). If still open and on a tab matching `target` whose gate is now `'none'`, sets `downloadStatusAnnouncement = 'On-device AI model ready.'`, sets `focusScanOnMount = (this.mode === 'scan')`, and calls `void warmPromptSession(target, WEB_PROMPT_API_SYSTEM_PROMPT)`.
       - On error (if `seq === downloadSeq`): sets `downloadErrorWasNotAllowed = isNotAllowedError(err)` and `downloadError = downloadErrorWasNotAllowed ? 'Click Download model to start.' : 'Could not download AI model. Try again or use a Gemini API key.'`.
       - `finally`: if `seq === downloadSeq`, ALWAYS clears `downloadingModality = null` and `downloadProgress = null` (never gated on `isOpen` or `openSeq` — prevents close/reopen deadlock).
     - `runImport(...)`: replaces `runGeminiImport(...)`; when `PromptApiModelNotReadyError` is caught (model evicted mid-session), refreshes `textAvailability` and `scanAvailability` so the UI returns cleanly to `PromptModelGate` instead of failing opaquely.
3. **`src/components/import/ImportGatePane.svelte` (`<= 195` LOC):**
   - Cleanly encapsulates BOTH modal gates inside `.pane-scroll.pane-center` so `ImportRecipeDialog.svelte` stays `<= 295` LOC:
     - **`gate === 'key'`**: existing minimal key gate (`<Icon name="key" size={26} />`, `Gemini API key required`, `Set up key` button — 100% identical to current UI and tests).
     - **`gate === 'download'`**: aligned with `extension/src/panel/components/StatusPanel.svelte` and `ImportRecipeDialog`'s key gate typography (`var(--font-body)` bold `0.96rem` matching `.gate-title`, `:focus { outline: none; }` on programmatic heading focus):
       - **Idle (`!downloading`)**:
         - `<Icon name="download" size={26} />`
         - `<h2 bind:this={headingEl} tabindex="-1" class="gate-title">AI model required</h2>`
         - `.gate-actions` row:
           - Primary button (`btn btn-primary`): calls `onDownload()` **synchronously first**, then `await tick(); headingEl?.focus();` (preserving Chrome's user activation AND WCAG 2.4.3 focus order). Label is `'Retry'` when `error && !errorWasNotAllowed`, `'Resume download'` when `availability === 'downloading'`, else `'Download model'`.
           - Secondary button (`btn`): `Use API key` (routes to `'key'` tab).
       - **Downloading (`downloading`)**:
         - `<h2 bind:this={headingEl} tabindex="-1" class="gate-title">Downloading AI model…</h2>`
         - Native `<progress class="progress-bar" max="1" value={progress ?? undefined} aria-label="AI model download progress"></progress>` (using shared `src/styles/progress.css`).
         - `<p class="gate-meta tabular">{progress !== null ? `${Math.round(progress * 100)}%` : 'Preparing…'}</p>` (NO `aria-live` on percentage text — prevents screen-reader spam across hundreds of `downloadprogress` events!).
         - Secondary button (`btn btn-ghost`): `Use API key`.
       - **Always-mounted reserved error slot** (`.gate-error`, `min-block-size: 1.45rem`, `role="alert"`): renders `{error}` when non-empty with zero vertical layout shift.
4. **`src/components/import/ImportRecipeDialog.svelte` (`<= 295` LOC):**
   - Renders persistent `<p class="sr-only" role="status" aria-live="polite">{ctrl.downloadStatusAnnouncement}</p>` inside `.import-main` from dialog mount so completion is announced reliably (WCAG 4.1.3).
   - `handleDialogPaste` guards with `if (!ctrl.ready || ctrl.busy || !ctrl.canSubmitActiveMode) return;`.
   - Footer **Import** submit button renders strictly when `ctrl.canSubmitActiveMode` (never flashes before `ctrl.ready`).
   - `ImportModeRail` receives `busy={ctrl.busy}` (never locks rail during model download).
5. **`src/components/import/ImportScanPane.svelte` (`<= 260` LOC):**
   - Accepts optional `focusOnMount?: boolean`; when true on mount, focuses the `Add pages` file `<input>` (or first focusable control) so transitioning from `PromptModelGate` after download completion never drops focus to `document.body` (WCAG 2.4.3).
6. **`src/components/import/ImportFileStep.svelte` (`<= 145` LOC):**
   - Accepts `keyPromptPrefix?: string` (default `'Link, scan, or text?'`), preserving the exact `Set up Gemini API key` button label.
7. **`src/components/import/ImportStatusBar.svelte` (`<= 160` LOC):**
   - Accepts `hasApiKey: boolean`.
   - Shows inline `Update key` when `errorCode === 'invalid_key'`.
   - Shows inline `Set up key` when `!hasApiKey` and `errorCode` is `'quota_exceeded' | 'prompt_api_unavailable' | 'unsupported_image'`.
8. **Shared Progress Bar Styles (`src/styles/progress.css`, `<= 85` LOC):**
   - Shared native `progress.progress-bar` styling extracted from `extension/src/panel/progress-indicators.css` (imported by both `src/styles/controls.css` or `ImportGatePane.svelte` and `extension/src/panel/progress-indicators.css`), preserving Mize's `--accent` fill, `--surface-subtle` track, RTL support, and `prefers-reduced-motion` handling.

### 4.2 Privacy Policy (`privacy.html`)
Add one concise sentence in the **Mize web app** section of `privacy.html` noting that in supported Chrome browsers, **Scan** and **Text** import can run locally on your device using Chrome's built-in Prompt API (`LanguageModel`) without an API key or sending recipe content to external servers.

---

## 5. Error Handling & Edge Cases Matrix

| Scenario | Behavior |
|---|---|
| `LanguageModel` missing (Safari, Firefox, older Chrome) | `availability` → `'unsupported'`; Scan, Text, Link show `Gemini API key required` gate with zero console errors. |
| Hardware unsupported (`availability()` → `'unavailable'`) | Same graceful fallback to `Gemini API key required` gate. |
| Text `'available'`, Scan `'unavailable'` | Text opens directly; Scan shows `Gemini API key required` gate; File prompt reads `"Link or scan?"`. |
| Text `'downloadable'`, Scan `'unavailable'` | Starting Text download and switching to Scan shows Scan's `Gemini API key required` gate (never Text's download progress). |
| Model `'downloadable'` or `'downloading'` | Clicking Scan or Text shows `ImportGatePane` (`download` mode). `create()` is NEVER called without a user click. |
| `create()` rejects with `NotAllowedError` | Clears `downloadingModality`, keeps gate visible, shows `"Click Download model to start."` in reserved alert slot, button stays `Download model` / `Resume download`. |
| Non-`NotAllowedError` download failure | Clears `downloadingModality`, shows plain-language error in reserved alert slot, button label becomes `Retry` alongside `Use API key`. |
| Dialog closed & reopened mid-download | `downloadSeq` ensures completion/failure still clears `downloadingModality` and refreshes availability; zero deadlock. |
| Model evicted between open and Import click | `runStructuredPrompt` (`requireAvailable: true`) throws `PromptApiModelNotReadyError`; controller refreshes capabilities and transitions cleanly back to Download gate. |
| User clicks Cancel mid-inference | `AbortController.abort()` sent to `prompt()` & `measureContextUsage()`; `AbortError` ignored cleanly; `session.destroy()` runs in `finally`. |
| Oversized text or too many scan pages | `measureContextUsage` shrinks text or rejects oversized scan immediately with `PromptApiQuotaError` → actionable message + inline `Set up key` button. |
| Non-finite `contextWindow` (`Infinity`/`NaN`) | Budgeting skips token-limit math safely and falls back cleanly to `QuotaExceededError` handling. |
| Non-recipe text or photo | Schema emits `isRecipe: false` → `ImportError('not_a_recipe', ...)`; editor draft untouched. |
| Offline with model `'available'` | Text and Scan succeed completely offline. |
| HEIC attached in on-device Scan (desktop Chrome) | `ImportError('unsupported_image', 'Unsupported image format for on-device scan. Use JPEG, PNG, or WebP.')` + inline `Set up key` button. |

---

## 6. Verification & Testing Strategy

1. **Unit tests (Vitest, TDD):**
   - `tests/unit/ai/prompt-api.test.ts`:
     - All 5 availability states for `'text'` and `'multimodal'`, asserting exact `expectedInputs`/`expectedOutputs`.
     - Strict shipped-API verification: never touches `inputQuota`, `inputUsage`, `measureInputUsage`, `params`, `temperature`, `topK`, or passes `signal` to `create()`.
     - Deduplicated in-flight `warmPromptSession` + `acquireTaskSession` race test, post-destroy `cacheEpoch` zombie cleanup test, `clone()` failure recovery, and `destroyCachedPromptSessions()`.
     - Synchronous `lm.create()` invocation in `downloadPromptModel()` (before any `await`), normalized `downloadprogress` (`0..1` and `loaded/total > 1`), and `NotAllowedError`.
     - `requireAvailable: true` throwing `PromptApiModelNotReadyError` when `availability !== 'available'`.
     - `contextWindow` budgeting for finite, small, and `Infinity` windows; `measureContextUsage` `AbortError` and `QuotaExceededError` propagation; multimodal pre-check rejection; guaranteed `session.destroy()`.
   - `tests/unit/import/prompt-api-import.test.ts`:
     - Text extraction (`existingEquipment`, fence stripping, `isRecipe: false`, invalid JSON, `QuotaExceededError`, `AbortError`, offline execution).
     - Multimodal scan extraction (`Blob` parts + `Photo N:` labels, `dishPhotoIndex: -1` vs `>= 0`, omitted `dishPhotoIndex` when `hasExplicitDishPhoto: true`, HEIC rejection, oversized quota error).
   - `tests/unit/import/import-runner.test.ts`:
     - `resolveImportGate`, `modalityForMode`, `fileKeyPromptPrefix` (all 4 combinations), and key-precedence dispatch.
   - `tests/unit/extension/prompt-api.test.ts`:
     - Updated to verify strict shipped Chrome 148+ API (no `params()`/`temperature`/`topK`) while keeping all extension grouping, progress, cloning, and fallback assertions passing.
2. **Playwright E2E tests (`tests/e2e/recipe-import.spec.ts`, new Prompt API E2E spec, & `tests/e2e/extension-sidepanel.spec.ts`):**
   - Remove legacy `LanguageModel.params()` mocks from `tests/e2e/extension-sidepanel.spec.ts`.
   - Existing BYOK tests remain green.
   - Missing/unsupported `LanguageModel` fallback test (`delete self.LanguageModel`): zero console errors, key gate shown on Link/Scan/Text.
   - Available Prompt API without key: File stays default tab, Scan & Text open directly, clipboard paste works, fixed modal dimensions (`<= 1px` variance across all states), offline import succeeds, explicit dish photo and auto `dishPhotoIndex` both work.
   - Download gate flow: `downloadable` → gate renders (exact modal dimensions) → click `Download model` → focus moves to heading, `<progress max="1">` updates, polite live region announces readiness, Scan focuses file input on transition. Also test `NotAllowedError`, retry flow, cross-tab isolation during download, and close/reopen recovery.
   - Split capability (`text: available`, `multimodal: unavailable`) and key precedence (saved Gemini key overrides available `LanguageModel`).
3. **Real-Browser Verification & Static Checks:**
   - Desktop (`1280×860`) and mobile (`375×812`) layout stability (`getBoundingClientRect`), keyboard navigation, focus management, WCAG AA contrast, and live Chrome Built-in AI inspection.
   - `pnpm run check`, `pnpm run check:ext`, `pnpm test`, `pnpm run build`, `pnpm run build:ext`, `pnpm run e2e:test`, `pnpm run e2e:ext`, plus verifying every modified/created non-test source file is `<= 350` LOC.
