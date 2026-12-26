# Mize Recipe Clipper Chrome Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an MV3 Chrome Side Panel extension in `extension/` that scrapes the active webpage, uses Chrome's on-device Prompt API (`LanguageModel`) to parse ingredients and steps into Mize's mise-en-place `RecipeGroup[]` phases, lets the user inline-edit the recipe and dish photo, and exports either via a single-recipe live P2P Sync QR code (`https://mize.place/sync/<CODE>`) or a `.mizerecipe` file download.

**Architecture:** Co-located Svelte 5 + Vite MV3 extension sharing Mize's `$lib`, `$components`, and `$styles` directly after extracting two tiny pure modules (`src/lib/recipe/group.ts`, `src/lib/recipe/pack.ts`) so the extension never bundles IndexedDB or Web Workers. Uses a two-pass Vite build (`dist-extension/`): Pass 1 builds `sidepanel.html` + `service-worker.js` (ESM) with generated PNG icons; Pass 2 builds `content-extract.js` as a standalone classic IIFE with a lexical completion-value footer for `chrome.scripting.executeScript({ files })`. Mize gains a 3-line backwards-compatible `SyncIndex.mode === 'push'` delta short-circuit so single-recipe QR sync uploads 0 bytes from Mize back to the extension.

**Tech Stack:** TypeScript 5.9, Svelte 5, Vite 6, Chrome Extensions MV3 (`sidePanel`, `tabs`, `scripting`, `storage`), Chrome Prompt API (`LanguageModel`), `@metered-ca/realtime`, `uqr`, Vitest + `happy-dom`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-chrome-extension-design.md`

## Global Constraints

- **Worktree isolation:** All edits and commits stay inside `.worktrees/chrome-extension` on branch `feat/chrome-extension`.
- **Hard `<= 350` LOC cap:** Every non-test source file (`*.ts`, `*.svelte`, `*.css`, `*.mjs`, `*.json` except lockfiles) MUST be `<= 350` lines.
- **MV3 strictness:** `manifest_version: 3`, `minimum_chrome_version: "116"`, zero inline `<script>` or inline handlers, zero `eval`/`new Function`, zero global mutable state in `service-worker.ts`, all `chrome.*` calls use `async`/`await`, real PNG icons generated at 16/48/128px.
- **No DB/Worker in extension:** Extension imports MUST never pull in `$lib/db/*` or `$lib/state/*`.
- **Accessibility & Layout Stability:** WCAG 2.1/2.2 AA (semantic landmarks, labeled controls, high-contrast `:focus-visible`, >= 4.5:1 contrast, offline `400`/`600` font weights overriding Typekit and stripping Krete/Abacaxi-only OpenType feature flags), zero layout shift on hover/focus/edit/photo-swap/download, show-don't-tell minimal copy, verified in real Chromium at both `320×720` and `380×760`.
- **TDD & Verification:** Write failing tests first for each module, verify failure, implement minimal clean code, verify pass, commit cleanly.

---

## Task 1: Shared Core Extraction, `SyncIndex.mode: 'push'`, `copy` Icon & Tooling Setup

**Files:**
- Create: `src/lib/recipe/group.ts`
- Create: `src/lib/recipe/pack.ts`
- Modify: `src/lib/types.ts` (add `mode?: 'push'` to `SyncIndex`)
- Modify: `src/lib/sync/archive.ts` (short-circuit `computeDelta` when `peer.mode === 'push'`)
- Modify: `src/lib/recipe/share.ts` (re-export `RECIPE_FILE_EXT`, `makeRecipeFilename`, `packSingleRecipe` from `./pack`)
- Modify: `src/lib/state/recipe-editor.svelte.ts` (re-export `emptyGroup` from `$lib/recipe/group`)
- Modify: `src/lib/import/mapper.ts` (import `emptyGroup` from `$lib/recipe/group`)
- Modify: `src/components/ui/Icon.svelte` (add `copy` icon from `@material-symbols/svg-400/rounded/content_copy.svg?raw`)
- Modify: `tsconfig.json` (exclude `tests/unit/extension/**`)
- Create: `tsconfig.extension.json`
- Modify: `.gitignore` (add `dist-extension/`, `.worktrees/`)
- Modify: `package.json` (add `happy-dom` devDep + `build:ext`, `check:ext`, `e2e:ext` scripts)
- Test: `tests/unit/sync/archive.test.ts`

**Interfaces:**
- Produces:
  - `src/lib/recipe/group.ts`: `export function emptyGroup(): RecipeGroup`
  - `src/lib/recipe/pack.ts`: `export const RECIPE_FILE_EXT = '.mizerecipe'`, `export function makeRecipeFilename(name: string): string`, `export async function packSingleRecipe(recipe: RecipeRecord, image?: ImageRecord): Promise<string>`
  - `src/lib/types.ts`: `SyncIndex.mode?: 'push'`
  - `src/lib/sync/archive.ts`: `computeDelta(...)` returns `{ recipes: [], meals: [], missingImageHashes: [], grocery: undefined }` when `peer.mode === 'push'`
  - `src/components/ui/Icon.svelte`: `IconName` includes `'copy'`

- [ ] **Step 1: Install `happy-dom` devDependency**
  Run: `pnpm add -D happy-dom`

- [ ] **Step 2: Write failing test in `tests/unit/sync/archive.test.ts`**
  Assert that when `peerIndexText` contains `{ version: 1, mode: 'push', recipes: {}, meals: {}, images: [] }`, `computeDelta(...)` returns `{ recipes: [], meals: [], missingImageHashes: [], grocery: undefined }` while normal indices still compute full deltas.

- [ ] **Step 3: Run test to verify failure**
  Run: `pnpm test tests/unit/sync/archive.test.ts`

- [ ] **Step 4: Implement pure extractions, `mode: 'push'`, `copy` icon, and TS/gitignore/package setup**
  - Create `src/lib/recipe/group.ts`, `src/lib/recipe/pack.ts`, `tsconfig.extension.json`.
  - Update `share.ts`, `recipe-editor.svelte.ts`, `mapper.ts`, `types.ts`, `archive.ts`, `Icon.svelte`, `tsconfig.json`, `.gitignore`, `package.json`.

- [ ] **Step 5: Verify all Mize tests and typecheck pass**
  Run: `pnpm test && pnpm check`

- [ ] **Step 6: Commit**
  `git commit -m "refactor(core,sync): extract pure recipe helpers and add push-mode sync delta skip"`

---

## Task 2: Extension Manifest, Types, Service Worker, Icon Generator & Two-Pass Build

**Files:**
- Create: `extension/manifest.json`
- Create: `extension/sidepanel.html` (initial shell, wired to `src/panel/main.ts`)
- Create: `extension/src/panel/main.ts` (initial mount stub, replaced in Task 6)
- Create: `extension/src/scrape/content-extract.ts` (initial stub returning `null`, replaced in Task 3)
- Create: `extension/src/types/chrome-ai.d.ts`
- Create: `extension/src/service-worker.ts`
- Create: `scripts/generate-ext-icons.mjs`
- Create: `scripts/build-extension.mjs`
- Create: `vite.extension.config.ts`
- Create: `vite.content.config.ts`

**Interfaces:**
- Produces:
  - `extension/src/types/chrome-ai.d.ts`: ambient declarations for `LanguageModel`, `LanguageModelSession`, `LanguageModelParams`, `LanguageModelCreateOptions`, `LanguageModelAvailability`, and minimal `chrome.{sidePanel,tabs,scripting,storage,runtime,windows}` types.
  - `scripts/generate-ext-icons.mjs`: `export async function generateExtensionIcons(outDir: string): Promise<void>` generating valid 16×16, 48×48, 128×128 PNG files matching `public/icons/icon.svg`.
  - `vite.extension.config.ts`: `root: path.resolve('extension')`, `publicDir: false`, `base: './'`, `svelte({ configFile: path.resolve('svelte.config.js') })`, `$lib`/`$components`/`$styles` aliases, explicit `rollupOptions.output.entryFileNames` placing `service-worker.js` at root and sidepanel assets under `assets/`.
  - `vite.content.config.ts`: `lib: { entry, formats: ['iife'], name: '__mizeExtract', fileName: () => 'content-extract.js' }`, `rollupOptions.output.exports = 'default'`, `emptyOutDir: false`, Rollup footer `(() => { const r = __mizeExtract; __mizeExtract = undefined; return r; })();`.

- [ ] **Step 1: Create `extension/src/types/chrome-ai.d.ts`, `extension/manifest.json`, `extension/src/service-worker.ts`, and initial entry stubs (`sidepanel.html`, `main.ts`, `content-extract.ts`)**
- [ ] **Step 2: Create `scripts/generate-ext-icons.mjs`, `vite.extension.config.ts`, `vite.content.config.ts`, and `scripts/build-extension.mjs`**
- [ ] **Step 3: Verify `pnpm check:ext && pnpm build:ext` succeeds immediately and inspect generated `dist-extension/` files + PNG dimensions**
- [ ] **Step 4: Commit**
  `git commit -m "build(extension): add MV3 manifest, service worker, icon generator, and two-pass Vite build"`

---

## Task 3: Intelligent Page Scraper (`jsonld.ts`, `dom-extractor.ts`, `content-extract.ts`, `tab-scraper.ts`, `image-fetch.ts`)

**Files:**
- Create: `extension/src/scrape/types.ts`
- Create: `extension/src/scrape/jsonld.ts`
- Create: `extension/src/scrape/dom-extractor.ts`
- Modify: `extension/src/scrape/content-extract.ts`
- Create: `extension/src/scrape/tab-scraper.ts`
- Create: `extension/src/scrape/image-fetch.ts`
- Test: `tests/unit/extension/jsonld.test.ts` (`// @vitest-environment happy-dom`)
- Test: `tests/unit/extension/dom-extractor.test.ts` (`// @vitest-environment happy-dom`)
- Test: `tests/unit/extension/tab-scraper.test.ts`
- Test: `tests/unit/extension/image-fetch.test.ts`

**Interfaces:**
- Produces:
  - `extension/src/scrape/types.ts`: `StructuredRecipeHint`, `ScrapedPage`, `UnsupportedPageError`
  - `extension/src/scrape/jsonld.ts`: `parseIsoDurationMinutes(raw?: string): number | undefined`, `extractJsonLdRecipe(rawScripts: string[], pageUrl: string): { hint: StructuredRecipeHint | null; images: string[] }`
  - `extension/src/scrape/dom-extractor.ts`: `extractRecipeFromDocument(doc: Document, pageUrl: string): ScrapedPage`
  - `extension/src/scrape/content-extract.ts`: `export default extractRecipeFromDocument(document, location.href)`
  - `extension/src/scrape/tab-scraper.ts`: `isSupportedPageUrl(url?: string): boolean`, `getActiveTab(): Promise<chrome.tabs.Tab | null>`, `scrapeActiveTab(tabId: number, url?: string): Promise<ScrapedPage>`
  - `extension/src/scrape/image-fetch.ts`: `fetchDishImage(url: string, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch; compress?: (blob: Blob) => Promise<ImageRecord> }): Promise<ImageRecord>`

- [ ] **Step 1: Write failing tests (`jsonld.test.ts`, `dom-extractor.test.ts`, `tab-scraper.test.ts`, `image-fetch.test.ts`)**
  - `jsonld.test.ts` (`happy-dom`): `@graph` with `@id` image object (`contentUrl` & `url`), Yoast `@type: ['Recipe']`, `HowToSection` + `HowToStep`, `P1DT2H30M` & `PT1.5H` ISO durations, inert `DOMParser` HTML stripping/entity decoding, malformed JSON-LD resilience.
  - `dom-extractor.test.ts` (`happy-dom`): JSON-LD priority, Microdata fallback, noise stripping (`<nav>`, `<footer>`, `<aside>`, `<script>`, `#comments`), lazy-loaded `<img>` (`data-src`/`srcset` + `width`/`height`), exclusion of `data:`, `.svg`, small icons/avatars.
  - `tab-scraper.test.ts`: `isSupportedPageUrl` strict allowlist (`http:`/`https:`, blocking `chrome://`, `file://`, `chromewebstore.google.com`, `chrome.google.com/webstore`), `scrapeActiveTab` mapping injection rejections to `UnsupportedPageError`.
  - `image-fetch.test.ts`: `credentials: 'omit'`, raster MIME allowlist rejecting `image/svg+xml` and `text/html`, streaming 15 MB byte cap without `Content-Length`, valid `image/jpeg` delegation to `compress`.

- [ ] **Step 2: Run tests to verify failure**
- [ ] **Step 3: Implement scraper modules (`<= 350` LOC each)**
- [ ] **Step 4: Run tests + `pnpm check:ext && pnpm build:ext` and verify pass**
- [ ] **Step 5: Commit**
  `git commit -m "feat(extension): add intelligent recipe page scraper and safe image fetcher"`

---

## Task 4: On-Device Prompt API Grouping Pipeline (`prompt-builder.ts`, `recipe-schema.ts`, `prompt-api.ts`, `group-recipe.ts`)

**Files:**
- Create: `extension/src/ai/prompt-builder.ts`
- Create: `extension/src/ai/recipe-schema.ts`
- Create: `extension/src/ai/prompt-api.ts`
- Create: `extension/src/ai/group-recipe.ts`
- Test: `tests/unit/extension/prompt-api.test.ts`

**Interfaces:**
- Consumes: `ScrapedPage`, `StructuredRecipeHint` from `../scrape/types`; `parseStructuredRecipe`, `mapExtractedToEditorInput`, `normalizeYieldInput`, `normalizeEquipmentItems`, `reconcileGroupTimes` from `$lib/import/mapper`; `parseIngredientLine` from `$lib/nlp`; `ImportedRecipeFields` from `$lib/import/schema`.
- Produces:
  - `extension/src/ai/recipe-schema.ts`: `PROMPT_API_RECIPE_SCHEMA`, `EXTENSION_SYSTEM_PROMPT`, `NotARecipeError`, `PromptApiUnavailableError`, `mapStructuredFallback(scraped: ScrapedPage): ImportedRecipeFields`
  - `extension/src/ai/prompt-builder.ts`: `MIN_PROMPT_CHARS`, `buildRecipePromptInput(scraped: ScrapedPage, maxChars?: number): string`
  - `extension/src/ai/prompt-api.ts`: `PromptApiAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported'`, `checkPromptApiAvailability(): Promise<PromptApiAvailability>`, `downloadPromptModel(options?: { onProgress?: (pct: number) => void; signal?: AbortSignal }): Promise<void>`, `runStructuredPrompt(args: { systemPrompt: string; userPrompt: string; schema: Record<string, unknown>; onDownloadProgress?: (pct: number) => void; signal?: AbortSignal; shrinkPrompt?: (ratio: number) => string }): Promise<string>`
  - `extension/src/ai/group-recipe.ts`: `groupScrapedRecipe(scraped: ScrapedPage, options?: { onDownloadProgress?: (pct: number) => void; signal?: AbortSignal }): Promise<ImportedRecipeFields>`

- [ ] **Step 1: Write failing tests in `tests/unit/extension/prompt-api.test.ts`**
  - All 5 availability states (`available`, `downloadable`, `downloading`, `unavailable`, `unsupported`).
  - `MODEL_IO` passed to both `availability()` and `create()`.
  - `params()` non-null clamps and passes both `temperature` & `topK`; `params()` null omits both.
  - `downloadPromptModel` emits `0..100%` progress and surfaces `NotAllowedError` cleanly.
  - `PROMPT_API_RECIPE_SCHEMA` omits `propertyOrdering` and omits `minItems: 1` on `groups`/`procedureLines`.
  - `isRecipe: false` throws `NotARecipeError`.
  - Valid JSON response (including fenced JSON) maps cleanly via Mize NLP preserving `scraped.url` as `source`.
  - `session.inputQuota - session.inputUsage - OUTPUT_RESERVE` triggers `shrinkPrompt`, and `QuotaExceededError` triggers one shorter-budget retry.
  - `AbortSignal` propagates and `session.destroy()` ALWAYS runs in `finally`.
  - `mapStructuredFallback(scraped)` converts JSON-LD recipe with `HowToSection` groups into valid `ImportedRecipeFields`.

- [ ] **Step 2: Run test to verify failure**
- [ ] **Step 3: Implement `prompt-builder.ts`, `recipe-schema.ts`, `prompt-api.ts`, `group-recipe.ts`**
- [ ] **Step 4: Run tests + `pnpm check:ext` and verify pass**
- [ ] **Step 5: Commit**
  `git commit -m "feat(extension): add on-device Prompt API recipe grouping pipeline"`

---

## Task 5: Single-Recipe Sync Host, Settings & Draft Packer (`settings.ts`, `single-sync.ts`, `draft.ts`)

**Files:**
- Create: `extension/src/sync/settings.ts`
- Create: `extension/src/sync/single-sync.ts`
- Create: `extension/src/panel/draft.ts`
- Test: `tests/unit/extension/single-sync.test.ts`
- Test: `tests/unit/extension/draft.test.ts`

**Interfaces:**
- Consumes: `$lib/sync/{code,connection,secret,transfer,archive,qr,failures}`, `$lib/recipe/pack`, `$lib/import/mapper`, `$lib/nlp`, `$lib/types`.
- Produces:
  - `extension/src/sync/settings.ts`: `DEFAULT_MIZE_ORIGIN = 'https://mize.place'`, `normalizeMizeOrigin(raw: string): string | null`, `loadMizeOrigin(): Promise<string>`, `saveMizeOrigin(raw: string): Promise<string>`
  - `extension/src/sync/single-sync.ts`: `SingleSyncPhase`, `SingleSyncState`, `buildPushIndex(recipe: RecipeRecord, image?: ImageRecord): string`, `buildSingleRecipeDelta(recipe: RecipeRecord, image: ImageRecord | undefined, peerIndexText: string): Promise<string>`, `createSingleRecipeSyncHost(opts: { recipe: RecipeRecord; image?: ImageRecord; mizeOrigin: string; onState: (state: SingleSyncState) => void }): { stop: () => void }`
  - `extension/src/panel/draft.ts`: `ExtensionDraft`, `createDraftFromImported(fields: ImportedRecipeFields, prevDraftId?: string, prevUpdatedAt?: number): ExtensionDraft`, `buildRecipeRecord(draft: ExtensionDraft, imageHash?: string): { recipe: RecipeRecord; updatedAt: number }`, `downloadMizeRecipeFile(recipe: RecipeRecord, image?: ImageRecord): Promise<string>`

- [ ] **Step 1: Write failing tests (`single-sync.test.ts`, `draft.test.ts`)**
  - `settings.ts`: `normalizeMizeOrigin` (`https://mize.place`, trailing slash/path stripped, `http://localhost:5173`, `http://127.0.0.1:4173`, rejecting `javascript:`, remote `http:`, empty), plus `loadMizeOrigin`/`saveMizeOrigin` with mocked `chrome.storage.local` and non-extension fallback.
  - `single-sync.ts`: `buildPushIndex` emits `version: 1`, `mode: 'push'`, single recipe ID, empty `meals: {}`, image hash; `buildSingleRecipeDelta` packs ONLY the single recipe + image (with `recipe.imageHash = image.hash`), omits image when peer already has it, rejects invalid peer index version; verify incoming archive is discarded in `absorb`.
  - `draft.ts`: stable `draftId` + monotonic `updatedAt`, `buildRecipeRecord` passes Mize's `isValidRecipe()`, omits `imageHash` when absent, round-trips through `packSingleRecipe()` → `readArchive()`.

- [ ] **Step 2: Run tests to verify failure**
- [ ] **Step 3: Implement `settings.ts`, `single-sync.ts`, `draft.ts`**
- [ ] **Step 4: Run tests + `pnpm check:ext` and verify pass**
- [ ] **Step 5: Commit**
  `git commit -m "feat(extension): add single-recipe push sync host, settings, and draft builder"`

---

## Task 6: Inline-Editable Side Panel UI & Controller

**Files:**
- Modify: `extension/sidepanel.html`
- Create: `extension/src/panel/panel.css`
- Modify: `extension/src/panel/main.ts`
- Create: `extension/src/panel/controller.svelte.ts`
- Create: `extension/src/panel/SidePanelApp.svelte`
- Create: `extension/src/panel/components/PanelHeader.svelte`
- Create: `extension/src/panel/components/StatusPanel.svelte`
- Create: `extension/src/panel/components/DishPhotoPicker.svelte`
- Create: `extension/src/panel/components/RecipeMetaEditor.svelte`
- Create: `extension/src/panel/components/RecipeDraftEditor.svelte`
- Create: `extension/src/panel/components/ActionFooter.svelte`
- Create: `extension/src/panel/components/SyncQrSheet.svelte`

- [ ] **Step 1: Update `extension/sidepanel.html`, create `extension/src/panel/panel.css` (overriding offline fonts `400`/`600`, stripping Krete/Abacaxi OpenType features, compact `320px` padding & tight `.spec-cell` fit), and update `main.ts`**
- [ ] **Step 2: Create `extension/src/panel/controller.svelte.ts`**
  - Captures `currentWindowId` to scope `tabs.onActivated`/`tabs.onUpdated`.
  - Registers `pagehide` teardown (stops sync host, aborts active scrape/AI/photo fetch, revokes blob URLs).
  - Handles all 5 Prompt API states (including `'downloading'` `NotAllowedError` resume fallback), verified-blob dish photo cycling (`fetchDishImage(url, { signal })`, auto-skipping failed candidates, `ensurePhotoReady()` before export), and inline draft edits.
- [ ] **Step 3: Build UI components (`PanelHeader`, `StatusPanel`, `DishPhotoPicker`, `RecipeMetaEditor`, `RecipeDraftEditor` keyed by `group.id`, `ActionFooter`, `SyncQrSheet` modal `<dialog>` with `data-sync-url` + Copy button, `SidePanelApp`)**
- [ ] **Step 4: Verify `pnpm check && pnpm check:ext && pnpm test && pnpm build && pnpm build:ext`**
- [ ] **Step 5: Commit**
  `git commit -m "feat(extension): build inline-editable Mize Side Panel UI and QR sync sheet"`

---

## Task 7: Real-Browser E2E, Accessibility, Layout Stability & Classic-Script Verification

**Files:**
- Create: `scripts/serve-extension.mjs`
- Create: `playwright.extension.config.ts`
- Modify: `playwright.config.ts` (add `testIgnore: /extension-sidepanel\.spec\.ts/`)
- Create: `tests/e2e/extension-sidepanel.spec.ts`

- [ ] **Step 1: Create `scripts/serve-extension.mjs` and `playwright.extension.config.ts`, update `playwright.config.ts`**
  - `scripts/serve-extension.mjs` serves `dist-extension/` on `http://127.0.0.1:4174` with correct MIME types for `.html`, `.js`, `.css`, `.png`, `.svg`, `.json`.
  - `playwright.extension.config.ts` launches `node scripts/serve-extension.mjs` as `webServer` and runs `tests/e2e/extension-sidepanel.spec.ts`.

- [ ] **Step 2: Write `tests/e2e/extension-sidepanel.spec.ts` (zero `node:*` imports so `pnpm check` stays clean)**
  - Intercepts `https://magicmonster.metered.live/**` via `page.route()` (returning `[]`) AND stubs Metered's realtime WebSocket in `addInitScript` so `SyncQrSheet` stays deterministically in `'waiting'` offline with 0 console errors.
  - Serves real decodable PNG bytes (`/icons/icon-128.png`) as the mocked dish photo so `fetchDishImage` runs real Chromium `createImageBitmap()` + `<canvas>.toBlob()`.
  - Verifies at BOTH **`320×720`** and **`380×760`** viewports:
    1. Auto-scrape + Prompt API grouping renders verified `blob:` dish photo, metadata, and mise-en-place `GroupEditor` cards with 0 console errors and 0 horizontal overflow (`scrollWidth <= clientWidth`).
    2. Inline editing title, yield, ingredients, procedure, and adding a step updates the downloaded `.mizerecipe` JSON payload (captured via `URL.createObjectURL` spy + click verification and validated via `readArchive()`).
    3. Clicking **Sync QR** opens the modal `<dialog>`, renders `<svg role="img" aria-label="Sync QR code">` whose `<path d>` exactly matches `renderQrSvg('https://mize.place/sync/' + code)`, copies cleanly, and closes on Escape.
    4. Layout stability (`getBoundingClientRect`) across hover, focus, photo cycling/removal, and download confirmation.
    5. Accessibility: semantic `<header>`/`<main>`/`<footer>`, accessible names on all interactive controls, keyboard Tab traversal.
  - Fetches `/content-extract.js` via Playwright `request.get('/content-extract.js')` and evaluates it verbatim via `page.evaluate()` on a fixture recipe HTML document in real Chromium to prove the classic IIFE completion value returns a complete `ScrapedPage`.

- [ ] **Step 3: Run `pnpm e2e:ext` and `pnpm check && pnpm check:ext && pnpm test && pnpm build && pnpm build:ext`**
- [ ] **Step 4: Commit**
  `git commit -m "test(extension): add Playwright real-browser, a11y, layout, and classic-script verification"`
