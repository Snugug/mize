# Mize Recipe Clipper Chrome Extension — Design Specification

**Date:** 2026-12-25
**Status:** Reviewed & Hardened (post-independent spec review)
**Branch / Worktree:** `feat/chrome-extension` (`.worktrees/chrome-extension`)
**Scope:** Manifest V3 Chrome Side Panel extension that scrapes the active webpage, uses Chrome's on-device Prompt API (`LanguageModel`) to parse ingredients and steps into Mize's mise-en-place `RecipeGroup[]` phases, lets the user review and inline-edit the recipe (plus pick/remove a dish photo), and exports either via a single-recipe live P2P Sync QR code (`https://mize.place/sync/<CODE>`) or a `.mizerecipe` file download.

---

## 1. Overview & Goals

Give Mize desktop Chrome users a zero-backend, privacy-preserving browser clipper that turns any recipe webpage into a properly grouped Mize recipe:

1. **Scrape active tab** — Extract structured recipe data (JSON-LD `schema.org/Recipe`, Microdata fallback, or cleaned main-article text) and candidate dish photos from the active webpage.
2. **Group with Chrome's on-device Prompt API (`LanguageModel`)** — Feed compact extracted content into Gemini Nano with strict JSON Schema output (`responseConstraint`) and Mize's mise-en-place phase-grouping rules, then run Mize's deterministic NLP parsers (`parseIngredientLine`, `parseProcedureTimes`, `parseYieldString`, `reconcileGroupTimes`, `normalizeEquipmentItems`).
3. **Inline-editable Side Panel preview** — Stay open side-by-side with the recipe page so the user can edit title, yield, difficulty, equipment, source URL, dish photo, and every mise-en-place group (title, ingredients, procedure, active/inactive/rest times) before exporting.
4. **Two single-recipe export paths:**
   - **Sync QR code** — Host a one-way Mize WebRTC P2P sync session directly from the side panel, displaying a QR code for `https://mize.place/sync/<CODE>` (configurable custom origin in settings) plus the `XXXX-XXXX` code. Scanning it in Mize syncs **only** that one recipe and its compressed dish photo.
   - **Download `.mizerecipe`** — Download the single recipe (with bundled dish photo) as `<slug>.mizerecipe`, directly importable by Mize.

### Explicit Non-Goals
- No cloud API keys, backend servers, or remote scraping proxies.
- No full-cookbook storage or bidirectional sync inside the extension (the extension is a stateless single-recipe clipper).
- No Chrome Web Store submission packaging yet (unpacked MV3 build in `dist-extension/`).
- No modification to Mize's core editor, library, meal planner, or grocery views beyond the tiny backwards-compatible sync-index optimization, `copy` icon addition, and pure helper extraction below.

---

## 2. Shared Core Boundary & Mize Sync Optimization

The extension lives in `extension/` inside the repository and imports Mize's TypeScript/Svelte modules directly via `$lib`, `$components`, and `$styles`. Two targeted improvements in `src/lib/` keep the boundary pure so the extension bundle never pulls in IndexedDB or Web Workers:

### 2.1 Pure Module Extraction (Zero Breaking Changes)
1. **`src/lib/recipe/group.ts`** — Extract `emptyGroup(): RecipeGroup` out of `src/lib/state/recipe-editor.svelte.ts`. Re-export `emptyGroup` from `recipe-editor.svelte.ts`, and update `src/lib/import/mapper.ts` to import from `$lib/recipe/group`. Result: `mapper.ts` has zero Svelte-state or IndexedDB Worker dependencies.
2. **`src/lib/recipe/pack.ts`** — Extract `RECIPE_FILE_EXT`, `makeRecipeFilename`, and `packSingleRecipe` out of `src/lib/recipe/share.ts` (which imports `database`). Re-export all three from `share.ts` so every existing import and test remains unchanged. Result: the extension imports `packSingleRecipe` and `makeRecipeFilename` with zero DB dependency.
3. **`src/components/ui/Icon.svelte`** — Add `copy` (`content_copy.svg?raw` from `@material-symbols/svg-400`) to `IconName` and `SVGS` for the Sync QR code copy button.

### 2.2 Backwards-Compatible One-Way Push Sync (`SyncIndex.mode`)
Mize's `computeDelta()` (`src/lib/sync/archive.ts`) normally computes every recipe, meal, grocery list, and image missing from the peer's `SyncIndex`. Without signaling push-only mode, a phone holding hundreds of recipes and photos would serialize and upload its entire cookbook to the extension only for the extension to discard it.

- Add optional `mode?: 'push'` to `SyncIndex` in `src/lib/types.ts`.
- In `computeDelta()` (`src/lib/sync/archive.ts`), after validating `peer.version === 1`:
  - If `peer.mode === 'push'`, return `{ recipes: [], meals: [], missingImageHashes: [], grocery: undefined }` immediately.
- **Backwards compatibility:**
  - Updated Mize clients see `mode: 'push'`, upload an empty 0-record archive in <1 ms, receive the single recipe + photo, merge it non-destructively via `mergeArchive()`, and finish immediately.
  - Older/unmodified deployed `mize.place` clients ignore the unknown `mode` property; the extension's `absorb: async () => {}` silently discards any incoming payload and sends `ack`, so syncing still succeeds cleanly.

---

## 3. Manifest V3, Two-Pass Build Pipeline & Icons

### 3.1 Manifest (`extension/manifest.json`)
```json
{
  "manifest_version": 3,
  "minimum_chrome_version": "116",
  "name": "Mize Recipe Clipper",
  "version": "0.1.0",
  "description": "Clip recipes from any webpage into Mize mise-en-place groups using on-device AI, then sync via QR code or download.",
  "permissions": ["sidePanel", "tabs", "scripting", "storage"],
  "host_permissions": ["<all_urls>"],
  "background": {
    "service_worker": "service-worker.js",
    "type": "module"
  },
  "side_panel": {
    "default_path": "sidepanel.html"
  },
  "action": {
    "default_title": "Clip recipe to Mize",
    "default_icon": {
      "16": "icons/icon-16.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    }
  },
  "icons": {
    "16": "icons/icon-16.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png"
  }
}
```
- `minimum_chrome_version: "116"` guarantees `chrome.sidePanel.setPanelBehavior` availability.
- `tabs` + `scripting` + `host_permissions: ["<all_urls>"]` are required because `activeTab` does not activate from side panel button clicks and because the side panel fetches candidate dish photos across arbitrary recipe domains.
- `downloads` permission is NOT needed: `.mizerecipe` files download via a standard Blob `<a download>` element inside the side panel.
- Strict MV3 CSP: zero inline `<script>`, zero inline event handlers, zero `eval`/`new Function`, zero external stylesheet requests (offline-first system font stack overriding Typekit tokens in `panel.css`).

### 3.2 Service Worker (`extension/src/service-worker.ts`)
- Calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})` at top level and inside `chrome.runtime.onInstalled` so clicking the toolbar icon opens the side panel.
- Holds zero in-memory mutable state across events.

### 3.3 Two-Pass Extension Build & Icons
Because `chrome.scripting.executeScript({ files: ['content-extract.js'] })` executes classic scripts (not ES modules) and resolves to the **completion value of the last evaluated statement**, the extension build runs in **two explicit passes** via `scripts/build-extension.mjs` (invoked by `pnpm build:ext`):

1. **Icon generation (`scripts/generate-ext-icons.mjs`):** Pure Node.js (`node:zlib` + CRC32 PNG encoder, zero extra npm deps) renders Mize's exact gingham-and-spine icon geometry from `public/icons/icon.svg` at `16×16`, `48×48`, and `128×128` px into `dist-extension/icons/`.
2. **Pass 1 (`vite.extension.config.ts`):** Builds `extension/sidepanel.html` and `extension/src/service-worker.ts` as ES modules into `dist-extension/` (`emptyOutDir: true`), copying `extension/manifest.json` into `dist-extension/manifest.json`.
3. **Pass 2 (`vite.content.config.ts`):** Builds `extension/src/scrape/content-extract.ts` as a standalone single-file classic IIFE (`format: 'iife'`, `name: '__mizeExtract'`, `emptyOutDir: false`) into `dist-extension/content-extract.js` with an explicit Rollup footer expression that returns and cleans up the completion value:
   ```js
   (() => { const r = globalThis.__mizeExtract; delete globalThis.__mizeExtract; return r; })();
   ```
   This guarantees zero `import`/`export` syntax and guarantees `executeScript({ files: ['content-extract.js'] })` resolves to `[{ result: ScrapedPage }]`.

### 3.4 TypeScript, Vitest & Package Scripts
- `package.json` scripts:
  - `"build:ext": "node scripts/build-extension.mjs"`
  - `"check:ext": "svelte-check --tsconfig ./tsconfig.extension.json"`
- Add `happy-dom` as a `devDependency` so `tests/unit/extension/dom-extractor.test.ts` runs real DOM fixture tests directly in Vitest (`// @vitest-environment happy-dom`).
- Update `tsconfig.json` to add `"exclude": ["tests/unit/extension/**"]` so Mize's `pnpm check` never typechecks extension-only `chrome.*`/`LanguageModel` globals without their declarations.
- Add `tsconfig.extension.json` extending `./tsconfig.json` (clearing `exclude`), including `extension/**/*.ts`, `extension/**/*.svelte`, `extension/src/types/chrome-ai.d.ts`, and `tests/unit/extension/**/*.ts`.
- Add `dist-extension/` and `.worktrees/` to `.gitignore`.

---

## 4. Intelligent Page Scraping (`extension/src/scrape/`)

### 4.1 Pure DOM Extractor (`extension/src/scrape/jsonld.ts`, `extension/src/scrape/dom-extractor.ts`, `extension/src/scrape/content-extract.ts`)

```ts
export interface StructuredRecipeHint {
  name?: string;
  author?: string;
  description?: string;
  yieldText?: string;
  prepMinutes?: number;
  cookMinutes?: number;
  totalMinutes?: number;
  ingredients: string[];
  instructions: Array<{ section?: string; steps: string[] }>;
  equipment: string[];
  keywords: string[];
}

export interface ScrapedPage {
  url: string;
  title: string;
  originHost: string;
  structured: StructuredRecipeHint | null;
  pageText: string;
  imageCandidates: string[];
}
```

Extraction priority:
1. **JSON-LD (`schema.org/Recipe` in `jsonld.ts`):**
   - Scan all `<script type="application/ld+json">` tags; safely `JSON.parse` each independently (tolerating broken blocks without aborting valid siblings).
   - Index all `@id` nodes across `@graph` / nested arrays so `@id` references (e.g., Yoast/WordPress `image: { "@id": "...#primaryimage" }`) resolve cleanly.
   - Match nodes whose `@type` includes `'Recipe'` (string or array, with or without `http(s)://schema.org/` prefix).
   - Decode HTML entities and strip inline HTML tags safely using inert `new DOMParser().parseFromString(str, 'text/html').body.textContent` (never touching live DOM `innerHTML`).
   - Parse ISO-8601 durations including days and fractional units (e.g. `P1DT2H30M`, `PT1.5H`, `PT45M`) into integer minutes.
   - Extract `name`, `author` (string/object/array), `recipeYield` (string/number/array), `prepTime`/`cookTime`/`totalTime`, `recipeIngredient`, `recipeInstructions` (plain string split on newlines, `string[]`, `HowToStep[]`, and nested `HowToSection`/`itemListElement` preserving section titles), `tool`/`supply`, and `image` (string, `string[]`, `ImageObject.url` or `ImageObject.contentUrl`).
2. **Microdata fallback (`dom-extractor.ts`):**
   - If no JSON-LD recipe found, query `[itemtype*="schema.org/Recipe" i]` and extract `itemprop` fields (`name`, `author`, `recipeYield`, `prepTime`, `cookTime`, `totalTime`, `recipeIngredient`/`ingredients`, `recipeInstructions`, `image`).
3. **Readable main-content text (`pageText`):**
   - Always extracted (capped at 14,000 chars) as fallback when `structured` is null or missing ingredients/instructions.
   - Clones `<article>`, `<main>`, or `document.body`, removes `<script>`, `<style>`, `<noscript>`, `<svg>`, `<nav>`, `<header>`, `<footer>`, `<aside>`, `[role="navigation"]`, `[aria-hidden="true"]`, `#comments`, `.comments`, and collapses excess blank lines while preserving headings and list boundaries.
4. **Candidate dish images (`imageCandidates`, max 8):**
   - Priority order: JSON-LD `image` URLs → Microdata `image` → `meta[property="og:image"]` / `meta[name="twitter:image"]` → prominent `<img>` elements inside `<article>`/`<main>`/`<body>` (checking `currentSrc`, `src`, `data-src`, and `srcset` URLs, accepting images with `naturalWidth >= 300 && naturalHeight >= 200` OR lazy-loaded attributes `width >= 300 && height >= 200`, excluding `data:`, `.svg`, and avatar/logo/icon URL/class patterns).
   - Resolve relative URLs against `pageUrl`, keep only `http:` / `https:`, deduplicate preserving order.

### 4.2 Active Tab & Safe Image Fetch (`extension/src/scrape/tab-scraper.ts`, `extension/src/scrape/image-fetch.ts`)
- `isSupportedPageUrl(url)` enforces a strict `http:`/`https:` allowlist and excludes Chrome Web Store hosts (`chromewebstore.google.com`, `chrome.google.com/webstore`).
- `scrapeActiveTab(tabId, url)` validates `isSupportedPageUrl(url)`, runs `chrome.scripting.executeScript({ target: { tabId }, files: ['content-extract.js'] })`, maps Chrome injection rejections (enterprise policies, PDF viewer, `file://`) to `UnsupportedPageError`, and validates the returned `ScrapedPage`.
- `fetchDishImage(url, signal?)`:
  - Uses `fetch(url, { credentials: 'omit', signal: combinedTimeoutSignal })` (12 s timeout, never leaks user cookies).
  - Enforces a **strict raster MIME allowlist**: `image/jpeg`, `image/png`, `image/webp`, `image/avif`, `image/gif` (rejects `image/svg+xml`, HTML error pages, etc.).
  - Streams the response body via `response.body.getReader()` enforcing a hard **15 MB byte cap** while reading (never trusting `Content-Length` alone).
  - Passes the verified `Blob` into Mize's `compressAndHashImage(blob)` (≤1200 px WebP/JPEG + SHA-256 hash) returning `ImageRecord`.

---

## 5. On-Device Prompt API Grouping (`extension/src/ai/`)

### 5.1 Prompt API Lifecycle (`extension/src/ai/prompt-api.ts`)
Uses Chrome's `globalThis.LanguageModel` API (Chrome 138+):
- Shared options object passed to **both** `availability()` and `create()`:
  ```ts
  const MODEL_IO = {
    expectedInputs: [{ type: 'text' as const, languages: ['en'] }],
    expectedOutputs: [{ type: 'text' as const, languages: ['en'] }],
  };
  ```
- **Availability check (`checkPromptApiAvailability()`):**
  - If `!globalThis.LanguageModel` → `'unsupported'`.
  - Calls `LanguageModel.availability(MODEL_IO)` → `'available' | 'downloadable' | 'downloading' | 'unavailable'`.
- **Session creation & download progress:**
  - When `'downloadable'`, UI shows an explicit **Download AI Model** button (user activation). When `'downloading'`, UI attaches a progress monitor (catching `NotAllowedError` and offering a Resume button if user activation is required).
  - Calls `const params = typeof LanguageModel.params === 'function' ? await LanguageModel.params() : null`.
  - Passes `temperature` and `topK` **together** only when `params` is non-null:
    ```ts
    ...(params
      ? {
          temperature: Math.min(0.2, params.maxTemperature),
          topK: Math.max(1, Math.min(3, params.maxTopK)),
        }
      : {})
    ```
  - Passes `initialPrompts: [{ role: 'system', content: EXTENSION_SYSTEM_PROMPT }]`, `monitor`, and `signal`.
  - Always calls `session.destroy()` in a `finally` block.

### 5.2 Input Budgeting & Prompt Engineering (`extension/src/ai/prompt-builder.ts`)
- **Structured-first digest:** When `scraped.structured` has both non-empty `ingredients` and `instructions`, construct a compact digest (Title, Source URL, Yield, Prep/Cook/Total times, Equipment, Ingredients, Instructions with section headers) rather than dumping blog prose.
- **Unstructured fallback:** Otherwise combine any partial metadata with `scraped.pageText`.
- **Token quota fitting:**
  - Compute `remaining = Math.max(0, (session.inputQuota ?? 4096) - (session.inputUsage ?? 0) - 1200)`.
  - If `session.measureInputUsage` is available and `usage > remaining`, progressively shrink the prompt proportionally (trimming trailing `pageText` or long descriptions first, preserving ingredients and instructions).
  - If `session.prompt()` still throws `QuotaExceededError`, perform one automatic shorter-budget retry before surfacing a clean error.

### 5.3 Structured Output Schema & Orchestrator (`extension/src/ai/recipe-schema.ts`, `extension/src/ai/group-recipe.ts`)
- `PROMPT_API_RECIPE_SCHEMA` is strictly standard JSON Schema (no Gemini-cloud `propertyOrdering`, no `minItems: 1` on `groups`/`procedureLines` so `isRecipe: false` never forces hallucinated groups):
  - `isRecipe: boolean`
  - `name: string`
  - `yieldText: string`
  - `difficulty: 'easy' | 'medium' | 'hard'`
  - `equipment: string[]`
  - `groups: Array<{ title: string; ingredients: string[]; procedureLines: string[]; activeMinutes: number; inactiveMinutes: number; restMinutes: number }>`
  - `additionalProperties: false` on all objects.
- `EXTENSION_SYSTEM_PROMPT` adapts Mize's mise-en-place grouping rules from `src/lib/import/schema.ts`:
  - Group into 1–5 logical culinary phases pairing each distinct ingredient set with all sequential `procedureLines` to reach a sub-component milestone; split divided ingredients across phases.
  - Estimate realistic `activeMinutes`, `inactiveMinutes`, and `restMinutes`, reconciling against stated source times.
  - Set `isRecipe: false` and `groups: []` if the page is not a recipe.
- `groupScrapedRecipe(scraped, options)` (`group-recipe.ts`):
  - Calls `promptWithSchema(...)`, strips optional markdown code fences if present, parses JSON, checks `isRecipe === false` → throws `NotARecipeError`.
  - Runs Mize's `parseStructuredRecipe()` + `mapExtractedToEditorInput(extracted, scraped.url)` so all ingredients, times, yield, and equipment go through Mize's exact deterministic NLP.
- **Ungrouped JSON-LD fallback (`mapStructuredFallback(scraped)` in `recipe-schema.ts`):**
  - Offered only when `LanguageModel` is `'unavailable'` or `'unsupported'` AND `scraped.structured` has non-empty ingredients and instructions.
  - Maps `scraped.structured` through Mize's deterministic NLP (creating one group per `HowToSection` or a single phase when unsectioned, allocating ingredients into the first group and stated times cleanly) so the user can still edit groups manually and sync/download.

---

## 6. Side Panel UI & Inline Editor (`extension/src/panel/`)

### 6.1 Visual Design, Typography & Invariants
- Imports Mize's `src/styles/tokens.css`, `src/styles/base.css`, and `src/styles/controls.css`, plus `extension/src/panel/panel.css`.
- **Offline Typography Override (`panel.css`):** Because extension CSP omits remote Typekit fonts, `panel.css` overrides `--font-wordmark`, `--font-title`, `--font-body` with crisp local system serif/sans stacks, sets `--font-body-weight: 400`, `--font-body-bold-weight: 600`, and strips Abacaxi-specific `ss01`/`ss02` feature flags so body copy remains high-contrast and legible.
- **Responsive Narrow-Width Fit (`320px–480px`):** Keep outer panel horizontal padding compact (`0.75rem`), design header and photo-overlay controls around `controls.css`'s 44×44 px (`2.75rem`) touch-friendly targets at `<= 719px`, and verify `GroupTimeControls.svelte`'s 3-column strip fits cleanly at **320 px** without clipping or horizontal overflow.
- **Accessibility (WCAG 2.1/2.2 AA):** Semantic `<header>`, `<main>`, `<footer>`, native `<dialog>` for Sync QR, labeled inputs, `aria-live="polite"` status announcements, full keyboard traversal, high-contrast dual `:focus-visible` rings.
- **Zero Layout Shift:** Fixed 16:9 photo frame, transparent/fixed borders on interactive controls, non-shifting button feedback (`Download` / `Downloaded`, `Copy` / `Copied`), fixed-height top banner slot for stale-tab notification.
- **Show, Don't Tell:** Minimal labels and icon buttons with `title` + `aria-label`; no instructional paragraphs.

### 6.2 Components & State Flow
1. **`PanelHeader.svelte` (`.on-dark`):** Mize mark + `Mize` wordmark + active tab host badge, **Rescrape** icon button (`refresh`), and **Settings** icon button (`tune`) toggling a compact popover for **Mize App URL** (defaults to `https://mize.place`, persisted in `chrome.storage.local`, validated by `settings.ts`, with Reset button).
2. **`controller.svelte.ts`:**
   - Captures `currentWindowId` on mount (`chrome.windows.getCurrent()` / initial active tab `windowId`) and filters `chrome.tabs.onActivated` / `chrome.tabs.onUpdated` strictly to `currentWindowId` (and active tab).
   - Registers a `pagehide` handler on `window` to call `syncHost?.stop()`, abort any active scrape/AI/photo request, and revoke object URLs when the side panel closes.
   - Auto-runs scrape + AI grouping on initial open for supported pages when `LanguageModel` is `'available'`. If tabs change while editing, sets `tabChanged = true` (non-shifting subtle **"New page · Scrape"** bar) instead of silently wiping unsaved edits.
   - Manages lazy dish photo loading: fetches selected candidate via `fetchDishImage()`, stores `image: ImageRecord | null`, exposes `previewUrl = URL.createObjectURL(image.blob)` (always revoking previous URLs), auto-skips broken candidates, and exposes `ensurePhotoReady()` awaited before Sync QR or Download so an in-flight photo fetch is never silently dropped.
3. **`DishPhotoPicker.svelte`:** Fixed 16:9 frame displaying the verified `previewUrl` (or warm cream fallback when removed/none), with Prev/Next candidate arrows (`1/N`) and Remove/Restore icon button.
4. **`RecipeMetaEditor.svelte`:** Inline inputs for Title (required before export), Yield, Difficulty (`Easy` / `Medium` / `Hard`), Equipment (comma-separated), and Source URL.
5. **`RecipeDraftEditor.svelte`:** Composes `DishPhotoPicker`, `RecipeMetaEditor`, and Mize's `GroupEditor.svelte` keyed strictly by `{#each groups as group, i (group.id)}` plus **+ Add step** button.
6. **`ActionFooter.svelte`:** Sticky bottom bar with primary **Sync QR** button and secondary **Download `.mizerecipe`** button (both disabled when `name.trim() === ''` or while preparing photo).
7. **`SyncQrSheet.svelte`:** Native modal `<dialog>` (`showModal()`) so underlying fields cannot be edited while a QR session is live. Displays SVG QR code, formatted `XXXX-XXXX` code, **Copy** button (`copy` icon), live sync status (`Waiting…`, `Connecting…`, `Syncing…`, `Synced!`, or error + Retry), and Close button (calling `stop()` on close/Escape/`pagehide`).
8. **`StatusPanel.svelte`:** Clean status cards for `scraping`, `grouping` (with Cancel), `model-download` (Download / Resume button + progress bar), `model-unavailable` (with optional ungrouped JSON-LD fallback button when structured data exists), `unsupported-page`, `not-a-recipe`, and `error` (with Retry).

---

## 7. Single-Recipe Sync QR Protocol (`extension/src/sync/`)

### 7.1 Settings (`extension/src/sync/settings.ts`)
- `DEFAULT_MIZE_ORIGIN = 'https://mize.place'`.
- `normalizeMizeOrigin(raw)`: parses with `new URL(raw)`, strips path/query/hash/trailing slash, allows `https:` origins OR `http://localhost[:port]` / `http://127.0.0.1[:port]` for local dev, rejects all other schemes/hosts (e.g. `javascript:`, remote `http:`).
- Reads/writes `mizeOrigin` in `chrome.storage.local` (gracefully falling back to `DEFAULT_MIZE_ORIGIN` outside extension contexts).

### 7.2 Stable Draft Record (`extension/src/panel/draft.ts`)
- Holds a stable `draftId = crypto.randomUUID()` per scrape (regenerated only when scraping a new page) and monotonic `updatedAt = Math.max(Date.now(), prevUpdatedAt + 1)` on each build/export so editing a typo and re-syncing via QR updates the existing recipe in Mize via LWW (`incoming.updatedAt > existing.updatedAt`) rather than creating duplicates.
- `buildRecipeRecord(draft, imageHash?)` produces a fully validated `RecipeRecord` (`id`, `updatedAt`, `name`, `source`, `yield` via `parseYieldString`, `difficulty`, `equipment` via `normalizeEquipmentItems`, `rating: 0`, `favorite: false`, `groups` with valid UUIDs, optional `imageHash` omitted when absent) guaranteed to pass Mize's `isValidRecipe()`.

### 7.3 One-Way Sync Host (`extension/src/sync/single-sync.ts`)
- Reuses Mize's exact `generateCode`, `prepare(code, 'recipes:')`, `attend`, `open`, `channel`, `WAIT`, `prove`, `check`, `exchange`, `computeDelta`, `packArchive`, `renderQrSvg`, and failure classes (`Disconnected`, `Outdated`, `Unverified`).
- Uses extension-appropriate error copy (replacing Mize's `UNSAVED` message with `'Sync interrupted before finishing.'`).
- Announces push-only `SyncIndex`:
  ```json
  {
    "version": 1,
    "mode": "push",
    "recipes": { "<recipe.id>": 1735140000000 },
    "meals": {},
    "images": ["<image.hash>"]
  }
  ```
- Computes outgoing delta via Mize's `computeDelta([recipe], [], image ? [image.hash] : [], peerIndex)` — automatically validating `peerIndex.version === 1` and omitting the image if Mize already holds that hash.
- Streams `{ recipes: delta.recipes, meals: [], images }` via `packArchive`, ignores any incoming payload in `absorb: async () => {}`, and completes mutual `ack`.
- Automatically stops on `done`, `failed`, 10-minute expiry, dialog close, or `pagehide`.

---

## 8. File Plan & Size Budget (Hard `<= 350` LOC Cap)

Every new and modified non-test source file must remain `<= 350` LOC:

**Modified / Added in `src/`:**
- `src/lib/types.ts` — add optional `mode?: 'push'` to `SyncIndex`
- `src/lib/sync/archive.ts` — `peer.mode === 'push'` early return in `computeDelta`
- `src/lib/recipe/group.ts` — pure `emptyGroup()` extracted from `recipe-editor.svelte.ts`
- `src/lib/recipe/pack.ts` — pure `RECIPE_FILE_EXT`, `makeRecipeFilename`, `packSingleRecipe` extracted from `share.ts`
- `src/lib/recipe/share.ts` — re-export from `./pack`
- `src/lib/state/recipe-editor.svelte.ts` — re-export `emptyGroup` from `$lib/recipe/group`
- `src/lib/import/mapper.ts` — import `emptyGroup` from `$lib/recipe/group`
- `src/components/ui/Icon.svelte` — add `copy` icon (`content_copy.svg?raw`)

**New Extension Files (`extension/`):**
- `extension/manifest.json`
- `extension/sidepanel.html`
- `extension/src/types/chrome-ai.d.ts` — TS declarations for `LanguageModel` & `chrome.*`
- `extension/src/service-worker.ts` — MV3 action-click side panel setup
- `extension/src/scrape/types.ts` — `ScrapedPage`, `StructuredRecipeHint`, `UnsupportedPageError`
- `extension/src/scrape/jsonld.ts` — JSON-LD `schema.org/Recipe`, `@graph`/`@id` resolution, ISO-8601 durations, safe HTML stripping
- `extension/src/scrape/dom-extractor.ts` — Microdata, readable text cleaner, lazy-aware image candidate collector, `extractRecipeFromDocument()`
- `extension/src/scrape/content-extract.ts` — standalone classic-script entry calling `extractRecipeFromDocument(document, location.href)`
- `extension/src/scrape/tab-scraper.ts` — `isSupportedPageUrl()`, `getActiveTab()`, `scrapeActiveTab()`
- `extension/src/scrape/image-fetch.ts` — raster-allowlisted streaming image fetch (`credentials: 'omit'`, 15 MB cap) + `compressAndHashImage()`
- `extension/src/ai/prompt-builder.ts` — structured-first prompt builder & `inputQuota`/`inputUsage` trimming
- `extension/src/ai/recipe-schema.ts` — standard JSON Schema `PROMPT_API_RECIPE_SCHEMA`, `EXTENSION_SYSTEM_PROMPT`, `mapStructuredFallback()`
- `extension/src/ai/prompt-api.ts` — `LanguageModel` availability, `params()` clamping, `create()` with `MODEL_IO` + download progress, `prompt()`, abort & destroy
- `extension/src/ai/group-recipe.ts` — orchestrates `prompt-api` + `prompt-builder` + `QuotaExceededError` retry + `NotARecipeError` + Mize `parseStructuredRecipe`/`mapExtractedToEditorInput`
- `extension/src/sync/settings.ts` — `DEFAULT_MIZE_ORIGIN` (`https://mize.place`), `normalizeMizeOrigin()`, `chrome.storage.local` wrapper
- `extension/src/sync/single-sync.ts` — one-way single-recipe WebRTC sync host
- `extension/src/panel/draft.ts` — `ExtensionDraft`, `buildRecipeRecord()` (stable `draftId`, monotonic `updatedAt`), `.mizerecipe` Blob download helper
- `extension/src/panel/controller.svelte.ts` — Svelte 5 controller (`currentWindowId` tab tracking, `pagehide` cleanup, photo cache/revoke, scrape/group/sync orchestration)
- `extension/src/panel/main.ts` — Svelte mount entry
- `extension/src/panel/panel.css` — side-panel layout, offline system font overrides (`400`/`600`), narrow-width responsive polish
- `extension/src/panel/SidePanelApp.svelte` — top-level shell & view router
- `extension/src/panel/components/PanelHeader.svelte` — espresso masthead + settings popover
- `extension/src/panel/components/DishPhotoPicker.svelte` — fixed 16:9 verified-blob dish photo viewer + candidate switcher
- `extension/src/panel/components/RecipeMetaEditor.svelte` — title, yield, difficulty, equipment, source inputs
- `extension/src/panel/components/RecipeDraftEditor.svelte` — composes photo picker, meta editor, keyed `GroupEditor` list + add step
- `extension/src/panel/components/ActionFooter.svelte` — sticky Sync QR + Download `.mizerecipe` bar
- `extension/src/panel/components/SyncQrSheet.svelte` — modal `<dialog>` with QR SVG, `XXXX-XXXX` code, copy button, live sync states
- `extension/src/panel/components/StatusPanel.svelte` — scraping, grouping, model download/unavailable, unsupported-page, not-a-recipe, error states

**Build, Config & Scripts:**
- `vite.extension.config.ts`
- `vite.content.config.ts`
- `scripts/generate-ext-icons.mjs`
- `scripts/build-extension.mjs`
- `tsconfig.extension.json`
- `tsconfig.json` (exclude `tests/unit/extension/**`)
- `package.json` (`build:ext`, `check:ext`, `happy-dom`)
- `.gitignore` (`dist-extension/`, `.worktrees/`)

---

## 9. Verification & Testing Strategy

1. **Unit Tests (Vitest):**
   - `tests/unit/sync/archive.test.ts` — verify `mode: 'push'` returns empty delta while normal bidirectional sync is unchanged.
   - `tests/unit/extension/jsonld.test.ts` — JSON-LD `@graph`, `@id` image refs, `HowToSection`/`HowToStep`, ISO-8601 durations (including days/decimals), HTML entity/tag stripping, malformed JSON-LD resilience.
   - `tests/unit/extension/dom-extractor.test.ts` (`// @vitest-environment happy-dom`) — Microdata extraction, main-content text stripping, lazy-loaded candidate image filtering & deduplication.
   - `tests/unit/extension/prompt-api.test.ts` — mocked `LanguageModel` availability states (`available`, `downloadable`, `downloading`, `unavailable`), `MODEL_IO` passed to both `availability()` and `create()`, `params()` null/clamped `temperature`+`topK`, download progress callback, `responseConstraint` schema validation, `isRecipe: false` → `NotARecipeError`, `QuotaExceededError` retry, `AbortSignal`, guaranteed `session.destroy()`, and ungrouped JSON-LD fallback.
   - `tests/unit/extension/single-sync.test.ts` — push-mode `SyncIndex`, single-recipe + single-image stream, peer-already-has-image skip, discarding incoming archive, and `settings.ts` origin validation (`https://mize.place`, `http://localhost:*`, rejecting invalid schemes).
   - `tests/unit/extension/draft.test.ts` — stable `draftId` + monotonic `updatedAt`, `buildRecipeRecord()` passes `isValidRecipe()` and round-trips through `packSingleRecipe()` → `readArchive()`.
   - `tests/unit/extension/image-fetch.test.ts` — raster MIME allowlist (rejecting `image/svg+xml`), streaming 15 MB byte cap, `credentials: 'omit'`.
2. **Typechecking & Builds:**
   - `pnpm check` (Mize web app — 0 errors)
   - `pnpm check:ext` (Extension + extension tests — 0 errors)
   - `pnpm build` (Mize web app unaffected)
   - `pnpm build:ext` (produces complete `dist-extension/` with `manifest.json`, real 16/48/128 PNG icons, `service-worker.js`, `sidepanel.html` with zero inline scripts, and classic-script `content-extract.js` whose completion value evaluates to `ScrapedPage`)
3. **Real-Browser Verification (Playwright):**
   - Serve `dist-extension/` over a local static HTTP server (so `<script type="module">` loads cleanly) and verify in real Chromium at both **320×720** and **380×760** viewports with mocked `chrome.*` and `LanguageModel`:
     - Scrape → Prompt API grouping → Inline-editable preview renders with verified blob dish photo & mise-en-place groups.
     - Inline editing title, yield, ingredients, procedure, times, and adding/removing steps updates the packed `.mizerecipe` download accurately.
     - Clicking **Sync QR** opens the modal `<dialog>`, renders a crisp SVG QR code encoding `https://mize.place/sync/<CODE>`, formats and copies the code, and cleanly tears down on Escape/close.
     - Verify `content-extract.js` evaluates in a real browser page as a classic script and returns a valid `ScrapedPage` completion value.
     - Accessibility audit (landmarks, labels, keyboard Tab traversal, focus visibility, contrast).
     - Layout stability audit (`getBoundingClientRect` checks before/after hover, focus, photo cycling, download feedback, and inline editing; zero horizontal overflow at 320px).
