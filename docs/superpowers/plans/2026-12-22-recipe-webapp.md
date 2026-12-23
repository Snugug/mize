# Offline-First Recipe Web App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an installable, offline-first recipe and meal web application with grouped table recipes, deterministic NLP ingredient/time parsing, recipe scaling, Cook & Shop views, active/planned meals with combined shopping lists, and browser-only P2P sync + `.recipebook` backup.

**Architecture:** Svelte 5 + Vite + TypeScript + vanilla CSS SPA using hash routing (`#/`) for zero-config static hosting. All persistent records live in native IndexedDB inside a dedicated module Web Worker over a minimal typed RPC channel (no storage wrappers). Parsing, scaling, aggregation, and import run in zero-dependency pure TypeScript modules; multi-device sync adapts the exact Metered WebRTC + TURN + DTLS-bound HMAC proof + chunked delta-index protocol from `monsters-and-magic`.

**Tech Stack:** Svelte 5, Vite, TypeScript, vanilla CSS, `vite-plugin-pwa`, `@metered-ca/realtime`, `uqr`, Vitest, `fake-indexeddb`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-recipe-webapp-design.md`

## Global Constraints

- Target browsers: latest Chrome and iOS Safari (no Chrome-only APIs required for core features).
- Native IndexedDB only — no `idb`, `dexie`, or `y-indexeddb` wrappers.
- Reuse exact Metered credentials from `monsters-and-magic` (`pk_live_1ff7035630e4a4b14b0d2a37a859b7efb8bffca6` and `https://magicmonster.metered.live/api/v1/turn/credentials?apiKey=705b1138d594ba222e95f2962f2b93da8e90`) with isolated PBKDF2 salt (`recipes-sync-v1`) and realm (`recipes:`).
- Every non-test source file must be `<= 350` lines of code.
- Accessibility (WCAG 2.1/2.2 AA), zero interaction layout shift, and minimalist copy ("show, don't tell") are first-class requirements from initial authoring.
- TDD for all logic modules: write failing tests first, verify failure, implement minimal passing code, verify pass.

---

### Task 1: Project Scaffold, Tooling, PWA Shell & Core Types

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `svelte.config.js`, `.gitignore`, `index.html`
- Create: `public/icons/icon.svg`, `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/apple-touch-icon.png`
- Create: `src/lib/types.ts`, `src/styles/tokens.css`, `src/styles/base.css`

**Interfaces:**
- Produces: All shared TypeScript interfaces (`RecipeRecord`, `RecipeGroup`, `IngredientItem`, `GroupTimes`, `TimeSpan`, `YieldSpec`, `MealRecord`, `MealRecipeEntry`, `CookSessionRecord`, `ImageRecord`, `AggregatedIngredient`) in `src/lib/types.ts`.

- [ ] **Step 1:** Create project configuration files (`package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `svelte.config.js`, `.gitignore`, `index.html`) and generate crisp SVG + PNG PWA icons.
- [ ] **Step 2:** Write `src/lib/types.ts` with exact types matching Section 3 of the spec, plus `src/styles/tokens.css` and `src/styles/base.css` (warm editorial kitchen palette, light/dark `light-dark()` tokens with WCAG AA contrast, `tabular-nums`, `:focus-visible`, safe-area insets).
- [ ] **Step 3:** Run `pnpm install` and verify `pnpm check` passes.
- [ ] **Step 4:** Commit scaffold.

---

### Task 2: Deterministic NLP Engine, Scaling, Aggregation & Quick Paste Importer

**Files:**
- Create: `src/lib/nlp/units.ts`, `src/lib/nlp/ingredients.ts`, `src/lib/nlp/times.ts`, `src/lib/nlp/scale.ts`, `src/lib/nlp/aggregate.ts`, `src/lib/nlp/import.ts`, `src/lib/nlp/index.ts`
- Test: `tests/unit/nlp/ingredients.test.ts`, `tests/unit/nlp/times.test.ts`, `tests/unit/nlp/scale.test.ts`, `tests/unit/nlp/aggregate.test.ts`, `tests/unit/nlp/import.test.ts`

**Interfaces:**
- Consumes: `src/lib/types.ts`
- Produces:
  - `parseIngredientLine(raw: string, id?: string): IngredientItem`
  - `parseIngredientBlock(text: string): IngredientItem[]`
  - `canonicalizeIngredientName(name: string): string`
  - `parseProcedureTimes(procedure: string): GroupTimes`
  - `sumRecipeTimes(groups: RecipeGroup[]): { active?: TimeSpan; inactive?: TimeSpan; rest?: TimeSpan }`
  - `formatTimeSpan(span?: TimeSpan): string`
  - `scaleIngredient(item: IngredientItem, scale: number): ScaledIngredientDisplay`
  - `scaleYield(yieldSpec: YieldSpec, scale: number): string`
  - `formatQuantity(value: number, unit?: string): string`
  - `aggregateIngredients(sources: Array<{ recipeName: string; scale: number; ingredients: IngredientItem[] }>): AggregatedIngredient[]`
  - `importRecipeText(input: string): ImportedRecipeDraft`

- [ ] **Step 1:** Write failing unit tests for ingredient parsing, time parsing, scaling, aggregation, and Quick Paste import (covering snugug.com examples: *Brown Butter, Sage, and Wild Mushroom Dressing*, *Lobster Mac & Cheese*, *Tamago-Style Egg Sandwiches*).
- [ ] **Step 2:** Run `pnpm vitest run tests/unit/nlp` and confirm failures.
- [ ] **Step 3:** Implement `units.ts`, `ingredients.ts`, `times.ts`, `scale.ts`, `aggregate.ts`, `import.ts`, `index.ts` (each `<= 350` LOC).
- [ ] **Step 4:** Run `pnpm vitest run tests/unit/nlp` and confirm all tests pass.
- [ ] **Step 5:** Commit NLP engine.

---

### Task 3: Native IndexedDB Worker Storage Layer & Client Image Pipeline

**Files:**
- Create: `src/lib/db/rpc.ts`, `src/lib/db/schema.ts`, `src/lib/db/idb.ts`, `src/lib/db/operations.ts`, `src/lib/db/worker.ts`, `src/lib/db/client.ts`, `src/lib/media/image.ts`
- Test: `tests/integration/db.test.ts`

**Interfaces:**
- Consumes: `src/lib/types.ts`
- Produces:
  - `WorkerAPI` methods: `allRecipes(includeDeleted?)`, `getRecipe(id)`, `putRecipe(recipe)`, `deleteRecipe(id)`, `allMeals(includeDeleted?)`, `getMeal(id)`, `putMeal(meal)`, `setActiveMeal(id)`, `deleteMeal(id)`, `getSession(key)`, `putSession(session)`, `deleteSession(key)`, `getImage(hash)`, `putImage(image)`, `allImageHashes()`, `mergeArchive(payload)`
  - `database` typed RPC client in `src/lib/db/client.ts`
  - `compressAndHashImage(file: File | Blob): Promise<ImageRecord>`

- [ ] **Step 1:** Write failing integration tests using `fake-indexeddb` testing CRUD, tombstones, single-active-meal invariant during `setActiveMeal` & `mergeArchive`, image SHA-256 deduplication, and cook session persistence.
- [ ] **Step 2:** Run `pnpm vitest run tests/integration/db.test.ts` and confirm failure.
- [ ] **Step 3:** Implement native IndexedDB connection (`idb.ts`), schema (`schema.ts`), operations (`operations.ts`), RPC (`rpc.ts`), Worker (`worker.ts`), client (`client.ts`), and image compression (`src/lib/media/image.ts`).
- [ ] **Step 4:** Run `pnpm vitest run tests/integration/db.test.ts` and confirm all tests pass.
- [ ] **Step 5:** Commit storage & media layer.

---

### Task 4: P2P Sync (`monsters-and-magic` Protocol) & `.recipebook` Archive

**Files:**
- Create: `src/lib/sync/code.ts`, `src/lib/sync/qr.ts`, `src/lib/sync/secret.ts`, `src/lib/sync/servers.ts`, `src/lib/sync/signal.ts`, `src/lib/sync/queue.ts`, `src/lib/sync/connection.ts`, `src/lib/sync/transfer.ts`, `src/lib/sync/archive.ts`, `src/lib/sync/failures.ts`, `src/lib/sync/session.svelte.ts`
- Test: `tests/unit/sync/code.test.ts`, `tests/unit/sync/secret.test.ts`, `tests/unit/sync/archive.test.ts`, `tests/unit/sync/transfer.test.ts`

**Interfaces:**
- Consumes: `src/lib/types.ts`, `src/lib/db/client.ts`
- Produces:
  - `generateCode()`, `normalizeCode(input)`
  - `renderQrSvg(text: string): string`
  - `derive(code, realm)`, `prove(key, pc)`, `check(key, pc, proof)`
  - `buildIndex(recipes, meals, imageHashes)`, `computeDelta(recipes, meals, images, peerIndex)`, `packArchive(payload)`, `readArchive(text)`
  - `sync` reactive state + `host()`, `connect(code)`, `stop()`, `exportRecipeBook()`, `importRecipeBook(file)`

- [ ] **Step 1:** Write failing unit tests for Crockford codes, PBKDF2/HKDF + DTLS proof binding, unified delta archive packing/validation/filtering, and chunked `RTCDataChannel` exchange protocol (mock channel).
- [ ] **Step 2:** Run `pnpm vitest run tests/unit/sync` and confirm failure.
- [ ] **Step 3:** Implement all sync modules cleanly (each `<= 350` LOC) reusing the exact Metered settings from `monsters-and-magic` with isolated `recipes-sync-v1` salt and `recipes:` realm.
- [ ] **Step 4:** Run `pnpm vitest run tests/unit/sync` and confirm all tests pass.
- [ ] **Step 5:** Commit sync & backup layer.

---

### Task 5: Reactive App State, Hash Router, PWA Helpers & Accessible UI Primitives

**Files:**
- Create: `src/lib/state/router.svelte.ts`, `src/lib/state/cookbook.svelte.ts`, `src/lib/pwa/wakelock.svelte.ts`, `src/lib/pwa/sw.svelte.ts`
- Create: `src/components/ui/Icon.svelte`, `src/components/ui/Dialog.svelte`, `src/components/ui/StarRating.svelte`, `src/components/ui/ScaleBar.svelte`, `src/components/ui/Toast.svelte`, `src/components/ui/AppNav.svelte`

**Interfaces:**
- Consumes: `src/lib/db/client.ts`, `src/lib/types.ts`, `src/lib/nlp/index.ts`
- Produces: Reactive `cookbook` store (recipes, meals, activeMeal, toggleMealRecipe, updateRating, toggleFavorite, saveRecipe, deleteRecipe, toasts), `router` (hash route parsing & `navigate`), accessible UI primitives built to `modern-web-guidance`.

- [ ] **Step 1:** Implement `router.svelte.ts`, `cookbook.svelte.ts`, `wakelock.svelte.ts`, `sw.svelte.ts`.
- [ ] **Step 2:** Implement `Icon.svelte`, `Dialog.svelte` (native `<dialog>`, `overscroll-behavior: contain`, Safari light-dismiss fallback), `StarRating.svelte` (native `<input type="range">` / `<meter>` with Safari `attr()` fallback), `ScaleBar.svelte`, `Toast.svelte`, `AppNav.svelte`.
- [ ] **Step 3:** Verify `pnpm check` passes.
- [ ] **Step 4:** Commit state & UI primitives.

---

### Task 6: Recipes Library, Recipe Cook/Shop View & Structured Group Editor + Quick Paste

**Files:**
- Create: `src/views/LibraryView.svelte`, `src/components/recipe/RecipeCard.svelte`
- Create: `src/views/RecipeView.svelte`, `src/components/recipe/CookTable.svelte`, `src/components/recipe/ShopList.svelte`
- Create: `src/views/RecipeEditorView.svelte`, `src/components/recipe/GroupEditor.svelte`, `src/components/recipe/QuickPasteDialog.svelte`

- [ ] **Step 1:** Implement `RecipeCard.svelte` and `LibraryView.svelte` (search, Favorites/Difficulty/Rating filters, sort, `+ Meal` toggle, clean empty state).
- [ ] **Step 2:** Implement `CookTable.svelte` (semantic `<table>` with `@container` stacked mobile layout, per-ingredient and per-group check-offs, Wake Lock toggle, Reset), `ShopList.svelte` (aggregated summed rows, purchased check-offs, Reset), and `RecipeView.svelte`.
- [ ] **Step 3:** Implement `GroupEditor.svelte` (live NLP ingredient preview chips + clickable Active/Inactive/Rest override pills + group reorder), `QuickPasteDialog.svelte`, and `RecipeEditorView.svelte`.
- [ ] **Step 4:** Verify `pnpm check` passes and all files stay `<= 350` LOC.
- [ ] **Step 5:** Commit recipe views.

---

### Task 7: Meals Views, Sync/Backup Dialog & App Entry

**Files:**
- Create: `src/views/MealsView.svelte`, `src/views/MealDetailView.svelte`, `src/components/meal/AddRecipesDialog.svelte`, `src/components/sync/SyncDialog.svelte`
- Create: `src/App.svelte`, `src/main.ts`

- [ ] **Step 1:** Implement `MealsView.svelte`, `AddRecipesDialog.svelte`, and `MealDetailView.svelte` (inline meal rename, Active Meal toggle, Cook mode with horizontal recipe flipper & per-recipe scale controls, Shop mode with unified summed shopping list + recipe source tags + synced check-offs).
- [ ] **Step 2:** Implement `SyncDialog.svelte` (Crockford room code + SVG QR deep-link, connect input, phase states, Export/Import `.recipebook`, deep-link `#/sync/:code` auto-connect).
- [ ] **Step 3:** Wire `App.svelte` and `main.ts` with SW registration and update toast.
- [ ] **Step 4:** Run `pnpm check`, `pnpm test`, and `pnpm build` to verify clean compilation and green tests.
- [ ] **Step 5:** Commit Meals, Sync UI, and App shell.

---

### Task 8: Playwright E2E Suite & Real-Browser Accessibility/Layout/Performance Audit

**Files:**
- Create: `tests/e2e/app.spec.ts`

- [ ] **Step 1:** Write comprehensive Playwright E2E tests covering:
  - Authoring a grouped recipe with live NLP parsing (ingredients + active/inactive/rest times) + Quick Paste import
  - Scaling (`1× → 2×`) and verifying scaled yield + quantities
  - Cook View check-offs + Shop View same-ingredient summing & purchase check-offs
  - Adding recipes to Current Meal, creating a Planned Meal, flipping between active recipes, verifying combined Meal shopping list & per-recipe scaling
  - `.recipebook` export/import round-trip
  - Mobile viewport layout (stacked responsive table, bottom nav, touch targets)
  - Offline reload via Service Worker (`context.setOffline(true)`)
- [ ] **Step 2:** Run full test suite (`pnpm check && pnpm test && pnpm build && pnpm e2e:test`).
- [ ] **Step 3:** Audit the live production preview in Chrome via Chrome DevTools MCP: check accessibility tree, keyboard navigation, contrast, `getBoundingClientRect` layout stability on hover/check-off/scale/tab switches, mobile + desktop viewports, and runtime performance trace; fix any defects found and re-verify.
- [ ] **Step 4:** Verify all non-test source files are `<= 350` LOC and commit final verified work.
