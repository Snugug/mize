# In-App Recipe Import (Gemini BYOK) — Implementation Plan

**Spec:** `docs/superpowers/specs/2026-12-24-recipe-import-design.md`
**Date:** 2026-12-24

---

## Architecture & File Map (All Source Files `<= 350` LOC)

| File | Responsibility | Action |
|---|---|---|
| `src/lib/db/schema.ts` | Add `secrets` store (`keyPath: 'id'`), bump `DB_VERSION` to `3` | Edit |
| `src/lib/db/secrets.ts` | Non-extractable WebCrypto AES-GCM encrypt/decrypt/has/delete inside DB Worker | Create |
| `src/lib/db/operations.ts` | Re-export secret ops (never touch `secrets` in sync/archive/prune ops) | Edit |
| `src/lib/db/client.ts` | Bind `hasSecret`, `putSecret`, `getSecret`, `deleteSecret` on `database` RPC client | Edit |
| `src/lib/import/key-store.ts` | Manage Gemini API key across in-memory session state and encrypted IDB store | Create |
| `src/lib/import/input.ts` | Classify URL vs raw text, resize/encode images for Gemini (`inlineData`) | Create |
| `src/lib/import/schema.ts` | Prompt instructions, Gemini `responseSchema`, runtime JSON validator, NLP mapper | Create |
| `src/lib/import/gemini.ts` | `fetch()` Gemini 3.1 Flash-Lite client (`url_context` + fallback, `inlineData`, error classification) | Create |
| `src/lib/state/recipe-editor.svelte.ts` | Add `hasContent()` and `applyImported()` to `RecipeEditorController` | Edit |
| `src/components/ui/Icon.svelte` | Add `key`, `eye`, `eye-off`, `photo-add`, `lock` Material Symbols | Edit |
| `src/components/import/GeminiKeyStep.svelte` | Guided Google AI Studio key setup view (3 steps, link, masked input, toggle, forget) | Create |
| `src/components/import/ImportRecipeDialog.svelte` | Unified modal wrapping key setup + URL/text/photo import form | Create |
| `src/views/RecipeEditorView.svelte` | Add `Import` button in `.ed-actions` and sibling `<ImportRecipeDialog />` outside `<form>` | Edit |
| `tests/integration/db-secrets.test.ts` | Encrypted round-trip, non-extractable key check, sync/export isolation, corruption recovery | Create |
| `tests/unit/import/mapper.test.ts` | URL vs text classification, JSON fence stripping, validation, grouped NLP mapping | Create |
| `tests/unit/import/gemini.test.ts` | Mocked `fetch` tests for text, images, `url_context` 1-call + 2-call fallback, paywall/401/429 errors | Create |
| `tests/e2e/recipe-import.spec.ts` | Real-browser Playwright tests: onboarding, key persistence/forget, URL/text/photo mocked import, overwrite guard, zero layout shift, a11y | Create |

---

## Step-by-Step Tasks

### Task 1: Encrypted Non-Synced `secrets` Store in DB Worker
1. Update `src/lib/db/schema.ts`: bump `DB_VERSION` to `3`, add `secrets: 'secrets'` to `STORES` and `SCHEMA` (`{ keyPath: 'id', indexes: {} }`).
2. Create `src/lib/db/secrets.ts`:
   - `MASTER_KEY_ID = 'key:master'`, prefix secrets with `secret:`.
   - `getOrCreateMasterKey(db)`: load existing non-extractable AES-GCM `CryptoKey` or generate via `crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])` and persist in `secrets`.
   - `putSecret(name, plaintext)`: random 12-byte IV, AES-GCM encrypt UTF-8 bytes, store `{ id, iv, ciphertext, updatedAt }`.
   - `getSecret(name)`: read master key + secret record, decrypt to UTF-8 string. If decryption throws (`OperationError` / corrupted data), delete the broken secret record and return `undefined`.
   - `hasSecret(name)`: check record existence without decrypting.
   - `deleteSecret(name)`: delete secret record.
3. Re-export `putSecret`, `getSecret`, `hasSecret`, `deleteSecret` from `src/lib/db/operations.ts` and bind them in `src/lib/db/client.ts`.
4. Verify `mergeArchive`, `allRecipes`, `allMeals`, `allImageHashes`, `packArchive`, and `pruneOrphanImages` never touch `STORES.secrets`.
5. Create `src/lib/import/key-store.ts` coordinating:
   - In-memory `sessionKey` (for session-only mode and avoiding repeated decrypts within a session).
   - `getKeyStatus()`: `'saved' | 'session' | 'none'`.
   - `saveApiKey(key, persist)`: trims key; if `persist`, stores via `database.putSecret('gemini-api-key', trimmed)` and caches in memory; if `!persist`, clears any persisted record and holds only in memory.
   - `loadApiKey()`: returns `sessionKey` or loads from `database.getSecret('gemini-api-key')`.
   - `clearApiKey()`: wipes `sessionKey` and calls `database.deleteSecret('gemini-api-key')`.

### Task 2: Input Classifier, Image Encoder, Schema & NLP Mapper
1. Create `src/lib/import/input.ts`:
   - `classifyTextInput(raw)`: detects single `http:`/`https:` URL vs raw recipe text.
   - `prepareImageForGemini(file)`: resizes image to max 1200px edge (JPEG 0.82 via canvas/ImageBitmap, with direct FileReader/arrayBuffer fallback if canvas fails) and encodes to base64 `inlineData`.
   - Constants: `MAX_IMPORT_IMAGES = 6`, `MAX_IMAGE_EDGE = 1200`.
2. Create `src/lib/import/schema.ts`:
   - `SYSTEM_INSTRUCTION`: instructs Gemini to extract a recipe into Mize’s grouped format (pairing each step’s ingredients with its procedure, splitting divided ingredients across groups, preserving exact amounts/units, extracting equipment, yield, difficulty, and make-ahead notes; returning `status: 'blocked'` or `'not_a_recipe'` when applicable).
   - `EXTRACTED_RECIPE_SCHEMA`: OpenAPI/Gemini JSON Schema matching `ExtractedRecipe`.
   - `parseModelJson(rawText)`: strips optional markdown code fences, locates JSON object, parses, and validates all fields defensively.
   - `mapExtractedToEditorInput(extracted, fallbackSource?)`: maps validated `ExtractedRecipe` into `{ name, source, yieldInput, difficulty, equipmentInput, groups }` using `parseIngredientLine`, `parseProcedureTimes`, `parseYieldString`, and `emptyGroup`.

### Task 3: Gemini 3.1 Flash-Lite REST Client
1. Create `src/lib/import/gemini.ts`:
   - `GEMINI_MODEL = 'gemini-3.1-flash-lite'`.
   - `ImportError` class with typed `code`: `'invalid_key' | 'rate_limited' | 'network' | 'blocked_url' | 'not_a_recipe' | 'invalid_response' | 'aborted' | 'api_error'`.
   - `extractRecipeWithGemini({ apiKey, url, text, images, signal, fetchImpl })`:
     - Uses `x-goog-api-key` header (never puts key in URL).
     - Text/photo path: 1 call with `responseMimeType: 'application/json'` + `responseSchema`.
     - URL path: Call 1 with `tools: [{ url_context: {} }]` (no `responseMimeType`). Check `candidates[0].urlContextMetadata.urlMetadata` for failed/paywall/unsafe retrieval -> throw `'blocked_url'`. Parse JSON directly; if invalid/prose, run Call 2 without tools + with `responseMimeType: 'application/json'` + `responseSchema`.
     - Maps HTTP `400`/`401`/`403` (API key errors), `429` (quota/rate limit), offline/network failures, and `AbortError` into concise user-actionable messages.

### Task 4: Editor Integration & Guided Modal UI
1. Update `src/components/ui/Icon.svelte` to add `key`, `eye`, `eye-off`, `photo-add`, `lock`.
2. Update `src/lib/state/recipe-editor.svelte.ts`: add `hasContent()` and `applyImported(imported)` (hydrates fields + groups, increments `revision`, marks draft dirty).
3. Create `src/components/import/GeminiKeyStep.svelte`:
   - 3-step guide with direct link to `https://aistudio.google.com/api-keys`.
   - Accessible masked input (`autocomplete="off"`, `autocorrect="off"`, `autocapitalize="none"`, `spellcheck="false"`, `font-size: max(1rem, 1em)`) + `aria-pressed` visibility toggle.
   - "Save encrypted on this device" checkbox + concise local-only privacy notice.
   - Validate on submit, clear error on input, `Forget Key` + `Back` controls when editing existing key.
4. Create `src/components/import/ImportRecipeDialog.svelte`:
   - Uses `Dialog.svelte` (`wide`), manages view switching (`'key'` vs `'import'`) with focus movement on step transition.
   - URL/text `<textarea>` + paste-image listener + multi-photo picker & dropzone + preview strip with remove buttons and `URL.revokeObjectURL` cleanup.
   - Reserved status/error region (`role="status"`, `aria-live="polite"`) for zero layout shift.
   - Overwrite notice when `hasExistingContent` is true.
   - `AbortController` cleanup when closing dialog or canceling in-flight request.
5. Update `src/views/RecipeEditorView.svelte`:
   - Add `Import` button in `.ed-actions` next to `Discard`/`Cancel` and `Save`.
   - Render `<ImportRecipeDialog />` **outside** `<form class="editor">` so forms are never nested.

### Task 5: Automated Tests & Real-Browser Verification
1. Write unit tests (`tests/unit/import/mapper.test.ts`, `tests/unit/import/gemini.test.ts`).
2. Write integration tests (`tests/integration/db-secrets.test.ts`) verifying AES-GCM encryption at rest, non-extractable key, corrupted-record recovery, and complete isolation from sync/archive export.
3. Write Playwright E2E tests (`tests/e2e/recipe-import.spec.ts`) mocking `generativelanguage.googleapis.com` via `page.route()` to test first-time key onboarding, encrypted persistence across reload, forget key, URL/text/photo import into editor draft, paywalled URL error state, mobile + desktop viewports, keyboard navigation, and zero layout shift.
4. Run `pnpm check`, `pnpm test`, `pnpm build`, and `pnpm e2e:test`, plus inspect in a real browser (layout stability, contrast, focus order, file line counts `<= 350`).
