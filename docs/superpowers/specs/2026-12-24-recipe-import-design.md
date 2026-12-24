# In-App Recipe Import (Gemini BYOK) — Design Specification

**Date:** 2026-12-24
**Status:** Approved (reviewed & hardened)
**Scope:** Browser-only, zero-backend recipe importer inside the Recipe Editor using a user-supplied Google Gemini API key encrypted at rest in a dedicated non-synced IndexedDB store.

---

## 1. Overview & Goals

Enable Mize users on **latest iOS Safari** and **Desktop Chrome** to import recipes directly into the Recipe Editor from:
1. **Public recipe URLs** (fetched server-side by Gemini’s `url_context` tool—no Cloud Function, Worker, or CORS proxy).
2. **Copied recipe text** (including paywalled/logged-in pages copied manually by the user, notes, or emails).
3. **Photos & screenshots** (one or multiple cookbook pages, handwritten cards, or mobile screenshots of paywalled apps/social posts).

The importer turns flat or unstructured source material into Mize’s **grouped** `RecipeGroup[]` format—pairing each step’s procedure with the exact ingredients used in that step (splitting divided ingredients across groups)—while delegating quantity/unit/canonical-key/time parsing to Mize’s existing deterministic NLP (`src/lib/nlp/`).

### Explicit Non-Goals
- No offscreen `<iframe>` scraping (blocked by Same-Origin Policy, `X-Frame-Options`/`frame-ancestors`, and Safari ITP / storage partitioning).
- No backend proxy, Cloud Function, or Cloudflare Worker.
- No iOS Shortcut, Web Share Target, or Bookmarklet.
- No multi-provider selector (Gemini only for v1).
- No auto-download of third-party hero images from URLs (blocked by cross-origin CORS without a proxy; users add a dish photo manually via `RecipePhotoPanel`).
- No syncing or exporting of the user’s Gemini API key.

---

## 2. Encrypted Non-Synced API Key Storage

### Architecture (Option 1: Non-Extractable WebCrypto AES-GCM in IndexedDB)
Add a dedicated local-only object store `secrets` (`keyPath: 'id'`) to the existing `mize-recipes` IndexedDB database (bump `DB_VERSION` from `2` to `3` in `src/lib/db/schema.ts`).

- **Strict non-sync boundary:** `secrets` is **never** read by `allRecipes`, `allMeals`, `allImageHashes`, `buildIndex`, `computeDelta`, `packArchive`, `mergeArchive`, or `pruneOrphanImages`. It cannot leak into WebRTC P2P sync or `.recipebook` exports.
- **At-rest encryption inside the DB Worker (`src/lib/db/secrets.ts`):**
  - Master key record `{ id: 'key:master', key: CryptoKey }` is generated with `crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])` (`extractable: false`) and persisted using `store.add(...)` (catching `ConstraintError` and re-reading the winning key to avoid multi-tab races). Transactions are never held open across `crypto.subtle.*` awaits, and resolved keys are cached in a `WeakMap<IDBDatabase, Promise<CryptoKey>>` so `resetDatabase()` and `onversionchange` invalidate them automatically.
  - Encrypted secret record `{ id: 'secret:gemini-api-key', iv: Uint8Array(12), ciphertext: ArrayBuffer, updatedAt: number }` stores AES-GCM ciphertext of UTF-8 encoded key bytes.
  - `putSecret` returns a typed outcome (`{ ok: true } | { ok: false; reason: 'crypto_unavailable' | 'uncloneable_key' }`) so missing `crypto.subtle` or Safari Private Browsing `DataCloneError` degrades cleanly to session-only memory storage without losing error type across Worker RPC.
  - Because `key:master` is non-extractable and lives inside the DB Worker, the raw key never appears in plaintext in `localStorage`, IndexedDB storage inspectors, or disk grep dumps.
- **Session-only mode:** Users can uncheck *"Remember encrypted on this device"* in the key setup view to hold the key solely in JS memory (`src/lib/import/key-store.ts`, tracking `persisted` separately from the cached key) for the active tab session (nothing written to IndexedDB).
- **Graceful failure / cleanup:**
  - If `crypto.subtle` is unavailable or non-extractable `CryptoKey` persistence fails (`DataCloneError`), keep the key in session memory with a concise note—never fall back to plaintext `localStorage`.
  - If stored ciphertext fails decryption (corrupted record), delete the broken record and return `undefined` so the UI routes back to key setup while preserving the user's entered URL/text/photos.
  - When reopening key management with a saved key, keep the password field empty (never pre-fill plaintext into DOM). Provide a one-click **Forget Key** action that deletes both the in-memory session key and the IndexedDB secret record.

---

## 3. Gemini Extraction Pipeline

### Model & Endpoint
- **Model:** `gemini-helium` (defined as `GEMINI_MODEL` in `src/lib/import/gemini-http.ts`) with **`thinkingConfig: { thinkingLevel: 'MEDIUM' }`** (`GEMINI_THINKING_LEVEL` in `src/lib/import/gemini.ts`).
- **Endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent`
- **Auth header:** `x-goog-api-key: <apiKey>` (verified live CORS support for `Origin` + `Access-Control-Request-Headers: content-type, x-goog-api-key`; keeps the key out of URLs and logs).
- **Zero new npm dependencies:** Native `fetch()` with `AbortController` and `150_000` ms timeout.

### Unified Input Classification (`src/lib/import/input.ts`)
Users have one text/link `<textarea>` plus a multi-photo picker / drag-drop / clipboard paste area:
- **Public URL detection:** If the trimmed text is a single valid `http:` or `https:` URL with no whitespace/newlines and a dotted public hostname (excludes `localhost`), classify as `url`.
- **Raw text:** Otherwise, non-empty text is classified as `text`.
- **Photos:** 0–6 image files (`Blob[]`), resized/compressed **sequentially** client-side (closing `ImageBitmap` and releasing canvas memory on each iteration to avoid iOS Safari memory spikes) to max edge `1600px` JPEG (0.82) for crisp OCR on mobile screenshots and cookbook spreads, encoded via `bytesToBase64` (`src/lib/sync/secret.ts`). Fallback raw encoding validates Gemini-supported MIME types (`image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif`) and caps fallback size at 4 MB/image and 15 MB total.
- A request is valid if at least one of `url`, `text`, or `images.length > 0` is provided.

### Handling Gemini’s `url_context`, Thinking Parts, & Errors
Gemini’s `generateContent` endpoint rejects combining `tools: [{ url_context: {} }]` with `responseMimeType: 'application/json'` (`400 INVALID_ARGUMENT`), and `gemini-3.1-flash-lite` can emit `thought: true` parts. We handle all of these cleanly:

- Always set `generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' }` and filter out `part.thought === true` when extracting candidate text.
- Fast-fail when `navigator.onLine === false`, enforce a 60s request timeout (`'timeout'`) distinct from user cancel (`'aborted'`), scrub any occurrence of `apiKey` from error strings, only map HTTP `400` to `'invalid_key'` when details/message indicate an API key error, and handle `500`/`503`, `MAX_TOKENS`, `RECITATION`/`SAFETY`, and empty candidates cleanly.
- Instruct Gemini to write concise paraphrased steps (avoiding verbatim `RECITATION` blocks on cookbook pages) and include any make-ahead guidance directly in `procedureLines` (visible/editable in `GroupEditor` and already parsed by `src/lib/planner/extract.ts`).

1. **Text and/or Photo imports (no tools):**
   - Single `generateContent` call with `generationConfig.responseMimeType = 'application/json'` and `generationConfig.responseSchema = EXTRACTED_RECIPE_SCHEMA`.
2. **Public URL imports (`url` present):**
   - **Call 1:** `generateContent` with `tools: [{ url_context: {} }]` (plus any attached `inlineData` images) and **no** `responseMimeType`.
   - Inspect `urlContextMetadata`/`url_context_metadata` defensively (both camelCase and snake_case): if `urlMetadata.length > 0` and none succeeded (`URL_RETRIEVAL_STATUS_SUCCESS`), abort immediately with `'blocked_url'` when `images.length === 0`.
   - Parse JSON via fence-stripping + balanced-brace extraction (`src/lib/import/mapper.ts`). If valid, finish in **1 API call**.
   - **Call 2 (fallback only if Call 1 returned prose or invalid JSON):** Send Call 1’s text to `generateContent` **without tools** and **with** `responseMimeType: 'application/json'` + `responseSchema`, explicitly instructing it to emit `status: 'blocked' | 'not_a_recipe'` if Call 1 was a refusal/error.

### Intermediate Schema & Deterministic NLP Mapping (`src/lib/import/schema.ts`, `src/lib/import/mapper.ts`)
The LLM never computes UUIDs, `canonicalKey`, `AmountRange`, or `TimeSpan`. It returns a slim, schema-validated payload:

```ts
export interface ExtractedGroup {
  title?: string;
  ingredients: string[];      // raw lines for THIS step only; divided amounts split
  procedureLines: string[];   // concise steps (including any make-ahead note as a visible line)
}

export interface ExtractedRecipe {
  status: 'ok' | 'blocked' | 'not_a_recipe';
  reason?: string;
  name?: string;
  source?: string;
  yieldText?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  equipment?: string[];
  groups?: ExtractedGroup[];
}
```

Mapping to editor fields (`mapExtractedToEditorInput`):
- `name`: trimmed string (fallback `'Untitled Recipe'`).
- `source`: model’s `source` if non-empty, else the submitted public `url` if any, else `''`.
- `yieldInput`: normalize leading `"serves"` / `"makes"` / `"yield:"` / `"about"` (e.g., `"Serves 6"` → `"6 servings"`, `"Makes 12 cookies"` → `"12 cookies"`), verify it begins with a valid positive number via `parseYieldString()` (fallback `'4 servings'`).
- `difficulty`: validated enum `'easy' | 'medium' | 'hard'` (fallback `'medium'`).
- `equipmentInput`: deduplicated comma-separated list.
- `groups`: each group gets a fresh `crypto.randomUUID()`, non-empty `ingredients` parsed via `parseIngredientLine()`, `procedure` joined with `'\n'`, `times` parsed via `parseProcedureTimes(procedure)`. Empty groups are dropped; if none remain, fall back to `[emptyGroup()]`.

---

## 4. Editor Entry Point & Guided Modal UX

### Entry Point (`src/views/RecipeEditorView.svelte` & `src/components/recipe/RecipeEditorHeader.svelte`)
- Extract `RecipeEditorHeader.svelte` from `RecipeEditorView.svelte` so both files stay well below 350 LOC.
- Add an **Import** button inside `.ed-actions` alongside `Discard`/`Cancel` and `Save`. On viewports `<= 520px`, hide the text label visually (compact icon-only button with `aria-label="Import recipe"` + `title="Import recipe"`) so `.ed-actions` stays `<= 172px` at 375px and preserves single-line short headings (`"New Recipe"`) and bottom-row wrapping invariants in `tests/e2e/ui-refinements.spec.ts`. Disable **Import** until `editor.hydrated` is true.
- Render `<ImportRecipeDialog />` as a **sibling outside `<form class="editor">`** so `<form>` elements are never nested.

### Guided Modal (`ImportRecipeDialog.svelte`, `GeminiKeyStep.svelte`, `ImportFormStep.svelte`)
Reuses Mize’s native `<dialog>` wrapper (`Dialog.svelte`, `wide`), split cleanly into shell + step subcomponents:
- Abort in-flight requests idempotently inside `onClose`, `$effect` when `!open`, and `onDestroy`, and guard post-`await` hydration with `signal.aborted`, a monotonic `requestId`, and `open` so Escape / backdrop dismissal can never overwrite editor fields after closing.

1. **View A — Gemini API Key Setup** *(auto-shown when no key is available, or toggled via a compact "API Key" button in the Import view)*:
   - Clear, concise 3-step onboarding pointing directly to `https://aistudio.google.com/api-keys` (`target="_blank" rel="noopener noreferrer"`):
     1. Open Google AI Studio API Keys.
     2. Create an API key and copy it.
     3. Paste it below.
   - Masked `<input type="password">` with `autocomplete="off"`, `autocorrect="off"`, `autocapitalize="none"`, `spellcheck="false"`, `font-size: max(1rem, 1em)` (no iOS auto-zoom), and an accessible show/hide `<button type="button" aria-pressed={...}>`.
   - Checkbox: *"Save encrypted on this device"* (checked by default; unchecking stores in memory for the current session only). Short privacy line noting keys stay local to this device and are never synced.
   - Actions: **Save & Continue** (validates non-empty format on submit, never on keystroke) and, when a saved key already exists, **Forget Key** and **Back**.
2. **View B — Import Recipe** *(default view once a key is ready)*:
   - Compact status bar at top showing key state (*"Gemini key ready"* / *"Session key"*) with a **Manage Key** button to switch to View A.
   - **Link or recipe text** `<textarea>` with visible `<label>` and concise placeholder (`https://... or pasted recipe text`). Supports pasting images directly from clipboard (`onpaste`).
   - **Photos** area: multi-file picker (`<input type="file" accept="image/*" multiple class="sr-only">`) + drag-and-drop zone + thumbnail strip (up to 6 photos) with per-photo remove buttons (revoking object URLs cleanly on remove/unmount).
   - **Overwrite warning:** If the editor currently has content (`editor.hasContent()`), show a reserved inline notice noting that importing will replace current editor fields (changes remain an unsaved draft until **Save**).
   - **Status / error region:** Reserved `role="status"` / `aria-live="polite"` slot (zero layout shift) announcing *"Reading recipe…"* during fetch and clear actionable errors for invalid key (`401`/`403`), rate limit (`429`), network offline, paywalled/blocked URL, or non-recipe content.
   - **Submit / Cancel:** **Import Recipe** disables while in-flight; **Cancel** aborts any active `fetch` via `AbortController` and closes the dialog.

### Editor Hydration (`src/lib/state/recipe-editor.svelte.ts`)
- Add `hasContent(): boolean` and `applyImported(data: ImportedRecipeFields): void` on `RecipeEditorController`.
- `applyImported` updates `name`, `source`, `yieldInput`, `difficulty`, `equipmentInput`, `groups`, increments `revision`, and calls `markDirty()` so draft autosave captures it immediately while keeping existing `imageHash` (if editing an existing recipe) and never committing to `recipes` until the user clicks **Save**.

---

## 5. Accessibility, Performance, & Modularity Constraints

- **WCAG AA:** Native `<dialog>` focus management, visible `<label for>`, `aria-describedby` for errors/hints, `aria-pressed` on key visibility toggle, `aria-live` status updates, `>=44px` touch targets on coarse pointers, `max(1rem, 1em)` font size on inputs, AA contrast using existing Mize tokens.
- **Zero layout shift:** Transparent borders on hover/focus states, reserved status/error slot, fixed thumbnail grid sizing, `.ed-actions` auto-measured by `.ed-reserve`.
- **File size cap (`<= 350` LOC):** Every new/edited non-test source file stays strictly `<= 350` lines by splitting crypto storage, Gemini API client, schema/NLP mapper, key store, and dialog subviews cleanly.
