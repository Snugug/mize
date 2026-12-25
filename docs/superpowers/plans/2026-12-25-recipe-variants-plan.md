# Recipe Variants & Optional Steps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add embedded step-level recipe variants and first-class optional steps across Mize's Library, Recipe Cook/Shop views, Recipe Editor, Meals & Prep Plan, Global Grocery List, `.mizerecipe` sharing, and P2P sync.

**Architecture:** Store `optional?: boolean` on any `RecipeGroup` and `variants?: RecipeVariant[]` directly on `RecipeRecord`, where each variant holds complete-step overrides (`Omit<RecipeGroup, 'id'>`), force-skipped base step IDs, anchor-relative inserted steps, and extra equipment. Resolve every read path through one pure `resolveRecipeVariant(base, variantId?, excludedOptionalGroupIds?)` helper and key Meal, Prep Plan, Cook Session, and Global Grocery entries by a backwards-compatible composite `recipeEntryKey(recipeId, variantId)` (`recipeId` for base, `recipeId::variantId` for variants).

**Tech Stack:** Svelte 5 (runes), TypeScript, Vite, IndexedDB Worker, Vitest, Playwright, `svelte-check` (`pnpm check`).

**Spec:** `docs/superpowers/specs/2026-12-25-recipe-variants-design.md`

## Global Constraints

- **Locked UI & UX (STRICT — zero deviations):**
  - **Library (`RecipeCard.svelte`)**: Full-width wrapping variant `<a>` chips (`grid-column: 1 / -1`) beneath title/stars/actions; elevate only the individual `<a>` chips (`position: relative; z-index: 1`), never the container; NO `"N variants"` text, NO truncation, NO `+N` hiding.
  - **Recipe Hero (`RecipeHero.svelte`)**: Wrapping `role="group"` pill buttons (`VariantPicker` `tone="dark"`) in `.variant-strip` showing base recipe name + all variants in full; Harvest Gold filled active pill (`--spine-gold` fill, `--spine-bg` text) with **NO bottom underline**; transparent outlined inactive pills (`--spine-border`, `--spine-muted`); NO `"Base"` or `"Variant"` labels; NO `⋯` overflow menu; NO truncation.
  - **Cook View (`CookTable.svelte` / `CookTableRow.svelte` / `CookTableStepHead.svelte`)**: Zero `"Variant Step"`, `"Added Step"`, `"Base"`, or `"Show Base Diff"` badges/chrome. Optional steps default to **included** and use Mize's flat checkbox right before the step title (`checked={!excluded}`, hover `title="Skip optional step"` / `"Include optional step"`, NO redundant `"Optional"` or `"Included"`/`"Skipped"` text). Unchecking collapses the step body to the muted strikethrough header row (no double bottom border when last) and excludes it from Shop, Hero Total Time, Global Grocery, and Meal Prep Plan.
  - **Recipe Editor (`VariantEditorBar.svelte`, `VariantPicker.svelte`, `InheritedGroupCard.svelte`, `GroupEditorHead.svelte`)**: Wrapping pills (`tone="light"`, Mize burnt-orange `--accent` active fill — **NO black/espresso button fills**!), with `[tune]` + `[+ Variant]` inside the same wrapping flex container (`margin-inline-start: auto`) so they stay on one row when fitting and stick bottom-right while earlier rows flow full-width when wrapping; identical button heights (`2.2rem` desktop / `2.5rem` coarse/mobile) and `line-height: 1`; `tune` slot reserved via `visibility: hidden` (`0px` layout shift). `+ Variant` and `tune` open Mize's native `Dialog.svelte` (`0px` shift). `GroupEditorHead` uses Mize's flat checkbox `☐ Optional`. `InheritedGroupCard` uses **icon-only** `edit` / `eye-off` / `eye` buttons (no `"Customize"` / `"Restore"` text buttons, no step-count text).
- **Hard `<= 350 LOC` cap** on every non-test source file (`*.ts`, `*.svelte`, `*.css`). Never game line counts by deleting comments or collapsing lines — use the planned modular splits.
- **No black/near-black background buttons** on light surfaces (`.agents/rules/ui-no-black-buttons.md`).
- **Zero layout shift** on interactions (`ui-layout-stability.md`).
- **Show, don't tell** (`ui-show-dont-tell.md`).
- **Zero regressions** to existing recipes, meals, grocery lists, sessions, or v1 `.recipebook` / `.mizerecipe` archives without variants/optional steps.
- **Every task leaves `pnpm check` and `pnpm vitest run` green** before advancing.

---

## File Map

### New Source Files
- `src/lib/recipe/variants.ts` — `VARIANT_KEY_SEP`, `SAFE_ID_RE`, `isSafeId`, `recipeEntryKey`, `parseRecipeEntryKey`, `parsePlanTaskId`, `resolveRecipeVariant`, `matchesVariantQuery`.
- `src/lib/sync/validate-recipe.ts` — `sanitizeRecipe` (preserves `deletedAt`, validates groups, `optional`, `variants`, overrides, skips, insertions).
- `src/lib/grocery/filters.ts` — extracted `sortShopItems`, `filterShopItemsByQuery`, `buildMealFilterOptions`, `buildRecipeFilterOptions`, `filterContributions`.
- `src/lib/state/recipe-shop-links.svelte.ts` — extracted `getIncludedMealsForRecipe`, `getRecipeShopCheckedKeys` (with `linkedKeys`), `toggleRecipeShopKey`, `resetRecipeShopKeys`.
- `src/lib/state/cookbook-prune.ts` — pure `pruneRecipeReferences(recipe, meals, grocery, allRecipes)` for stale-variant/optional cleanup on `saveRecipe`.
- `src/lib/state/recipe-view-helpers.ts` — URL helpers (`buildRecipeDetailUrl`, `buildRecipeEditUrl`) + standalone session/grocery/optional coordination helpers for `RecipeView`.
- `src/lib/state/recipe-editor-variants.ts` — pure variant mutation, base-step deletion re-anchoring, and `commitSave` normalization helpers.
- `src/lib/state/recipe-editor-io.ts` — extracted draft snapshot, photo compression, and commit/delete persistence helpers so `recipe-editor.svelte.ts` stays `< 280 LOC`.
- `src/lib/state/meal-detail.ts` — `resolveMealItems`, `buildMealDishItems`, `collectTargetEntryKeys`, `toggleMealEntry`, `setMealEntryScale`, `setMealEntryExcludedOptionals`.
- `src/components/recipe/VariantPicker.svelte` — shared wrapping `role="group"` pill selector (`tone="dark" | "light"`) with optional `trailing` snippet.
- `src/components/recipe/CookTableStepHead.svelte` — extracted step header row with optional-step checkbox.
- `src/components/recipe/GroupEditorHead.svelte` — extracted step editor header with `☐ Optional` checkbox and controls.
- `src/components/recipe/InheritedGroupCard.svelte` — compact dashed card for inherited/skipped base steps with icon-only `edit`/`eye-off`/`eye` actions.
- `src/components/recipe/VariantEditorBar.svelte` — wrapping variant bar with `[tune] [+ Variant]` and native `Dialog` modals.
- `src/components/recipe/VariantStepsEditor.svelte` — variant step stack (inherited cards, customized `GroupEditor`, inserted `GroupEditor`, `+ Insert Step` hairlines).

---

### Task 1: Core Domain Types & Pure Variant Resolver

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/import/schema.ts`
- Create: `src/lib/recipe/variants.ts`
- Create Test: `tests/unit/recipe/variants.test.ts`

**Interfaces:**
- Produces:
  - Types in `src/lib/types.ts`: `RecipeGroup.optional?`, `RecipeVariantStepOverride = Omit<RecipeGroup, 'id'>`, `RecipeVariantInsertedStep`, `RecipeVariant`, `RecipeRecord.variants?`, `RecipeDraftRecord.variants?`, `MealRecipeEntry.{variantId?, excludedOptionalGroupIds?}`, `GroceryRecipeEntry.{variantId?, excludedOptionalGroupIds?}`, `CookSessionRecord.excludedOptionalGroupIds?`.
  - `ImportedRecipeFields.variants?` in `src/lib/import/schema.ts`.
  - `src/lib/recipe/variants.ts`: `VARIANT_KEY_SEP`, `SAFE_ID_RE`, `isSafeId(v)`, `recipeEntryKey(recipeId, variantId?)`, `parseRecipeEntryKey(key)`, `parsePlanTaskId(taskId)`, `resolveRecipeVariant(base, variantId?, excludedOptionalGroupIds?)`, `matchesVariantQuery(recipe, q)`.

- [ ] **Step 1: Write failing unit tests in `tests/unit/recipe/variants.test.ts`**
  Cover `recipeEntryKey`/`parseRecipeEntryKey`/`parsePlanTaskId`, complete-step override surviving `JSON.parse(JSON.stringify(...))` without resurrecting cleared `title`/`makeAhead`/`optional`, force-skipping required & optional base steps, leading/middle/trailing insertions, orphaned anchor fallback, case-insensitive equipment merge, optional exclusion filtering (keeping excluded optionals in `allGroups` and omitting from `activeRecipe.groups`), unknown `variantId` fallback, and `matchesVariantQuery`.
- [ ] **Step 2: Run `pnpm vitest run tests/unit/recipe/variants.test.ts` to verify failure.**
- [ ] **Step 3: Implement types (`src/lib/types.ts`, `src/lib/import/schema.ts`) and `src/lib/recipe/variants.ts` (`<= 180 LOC`).**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/recipe/variants.test.ts && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 2: `.mizerecipe` Sharing & Defensive Sync Validation

**Files:**
- Create: `src/lib/sync/validate-recipe.ts`
- Modify: `src/lib/sync/validate.ts`
- Modify: `src/lib/sync/archive.ts`
- Modify: `src/lib/recipe/share.ts`
- Create Test: `tests/unit/sync/validate.test.ts`
- Modify Test: `tests/unit/recipe/share.test.ts`

**Interfaces:**
- Consumes: `SAFE_ID_RE`, `isSafeId`, `recipeEntryKey` from `src/lib/recipe/variants.ts`.
- Produces:
  - `sanitizeRecipe(value: unknown): RecipeRecord | undefined` in `src/lib/sync/validate-recipe.ts` (re-exported from `validate.ts`), preserving `deletedAt` for tombstones, omitting `variants` when empty/absent, validating `optional` strictly as boolean (`true` only), deduplicating variants by `SAFE_ID_RE` `variant.id`, and sanitizing `overrides`, `skippedGroupIds`, `insertedGroups`.
  - Updated `sanitizeMeal` & `sanitizeGroceryList` in `validate.ts`: when `raw.variantId !== undefined && !isSafeId(raw.variantId)` drop the entire entry (`continue`); deduplicate entries by `recipeEntryKey(recipeId, variantId)`; omit `excludedOptionalGroupIds` when empty (preserving strict `toEqual` compatibility in `tests/unit/sync/archive.test.ts`).
  - Updated `readArchive` in `archive.ts` using `rawRecipes.map(sanitizeRecipe).filter(...)`.
  - Updated `parseMizeRecipeFile` in `share.ts` preserving `variants` and `optional` with fresh UUIDs for base groups, variants, overrides, inserted groups, and nested ingredients/alternatives + orphan pruning/re-anchoring.

- [ ] **Step 1: Add failing tests in `tests/unit/sync/validate.test.ts` and `tests/unit/recipe/share.test.ts`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/sync/ tests/unit/recipe/share.test.ts` to verify failure.**
- [ ] **Step 3: Implement `validate-recipe.ts`, update `validate.ts`, `archive.ts`, and `share.ts` (`<= 350 LOC` each).**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/sync/ tests/unit/recipe/share.test.ts && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 3: Deterministic Meal Prep Planner Pipeline (Before Grocery/Cookbook so `pruneMealPlan` Understands Variants)

**Files:**
- Modify: `src/lib/planner/types.ts`
- Modify: `src/lib/planner/extract.ts`
- Modify: `src/lib/planner/solver.ts`
- Modify: `src/lib/planner/oven.ts`
- Modify: `src/lib/planner/windows.ts`
- Modify: `src/lib/planner/mutations.ts`
- Modify: `src/lib/planner/index.ts`
- Create Test: `tests/unit/planner-variants.test.ts`

**Interfaces:**
- Consumes: `resolveRecipeVariant`, `recipeEntryKey`, `parsePlanTaskId` from `src/lib/recipe/variants.ts`.
- Produces:
  - `PlannerMealItem`: `{ recipe: RecipeRecord; scale: number; entryKey?: string; displayName?: string }` (defaults `entryKey = recipe.id`, `displayName = recipe.name`).
  - `AnalyzedStep.entryKey: string` and `PrepTask.entryKey: string`.
  - `analyzeRecipeSteps(recipe, scale, entryKey = recipe.id, displayName = recipe.name)` (preserves 2-arg call compatibility for existing tests).
  - `recipeStepMap` (`solver.ts`, `oven.ts`), `maxWaitByRecipe` / `lastLongWaitIdxByRecipe` / tie-breaker (`windows.ts`) keyed by `entryKey`.
  - `setMealOverride(meal, resolvedRecipe, taskId, override)` using `parsePlanTaskId(taskId)`, skipping sibling day-pin clamping when `isReheat` is true, and building sibling keys as `${entryKey}:${g.id}`.
  - `pruneMealPlan(meal, recipes)` resolving each `MealRecipeEntry` and keeping keys matching `resolved.allGroups` (skipping unresolved stale `variantId`s).

- [ ] **Step 1: Write failing unit tests in `tests/unit/planner-variants.test.ts`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/planner-variants.test.ts` to verify failure.**
- [ ] **Step 3: Implement `entryKey` propagation across `src/lib/planner/*.ts` (`<= 350 LOC` each).**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/planner-*.test.ts && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 4: Grocery Model, Filters, Session Queue, Live Checkmarks & Cookbook Stale-Variant Cleanup

**Files:**
- Create: `src/lib/grocery/filters.ts`
- Modify: `src/lib/grocery/model.ts`
- Modify: `src/lib/grocery/aggregate.ts`
- Modify: `src/lib/grocery/index.ts`
- Modify: `src/lib/state/recipe-session-queue.ts`
- Create: `src/lib/state/recipe-shop-links.svelte.ts`
- Modify: `src/lib/state/grocery-links.svelte.ts`
- Modify: `src/lib/state/grocery.svelte.ts`
- Create: `src/lib/state/cookbook-prune.ts`
- Modify: `src/lib/state/cookbook.svelte.ts`
- Modify: `src/views/MealDetailView.svelte` (minimal line 229 `ref.recipeId` → `ref.entryKey` so `pnpm check` stays green)
- Modify Test: `tests/unit/grocery/aggregate.test.ts` (line 123 `recipeId` → `entryKey`)
- Create Test: `tests/unit/grocery/variants-grocery.test.ts`
- Modify Test: `tests/integration/grocery.test.ts`

**Interfaces:**
- Consumes: `resolveRecipeVariant`, `recipeEntryKey`, `parseRecipeEntryKey`, `pruneMealPlan`.
- Produces:
  - `GrocerySourceRef` with `entryKey: string` on `meal-recipe` and `standalone-recipe`; `GroceryContribution` with `entryKey?: string` and `recipeName: resolved.displayName`.
  - `buildRecipeFilterOptions` / `filterContributions` in `src/lib/grocery/filters.ts` keying/matching on `c.entryKey ?? c.recipeId`.
  - `resolveEntryActiveRecipe(entry, recipeMap)` in `src/lib/grocery/model.ts` (returns `undefined` for stale `variantId`s); `applyMealShopToggle` / `applyMealShopReset` matching `targetEntryKeys`.
  - `readRecipeSession(entryKey)` & `mirrorRecipeSession(entryKey, patch)` in `recipe-session-queue.ts` preserving `excludedOptionalGroupIds`.
  - `src/lib/state/recipe-shop-links.svelte.ts` (re-exported from `grocery.svelte.ts`): keeps `getIncludedMealsForRecipe(recipeId, variantId?)`, `getRecipeShopCheckedKeys(recipeId, localCheckedKeys, options?)` returning `{ linked: boolean; checkedKeys: string[]; linkedKeys: ReadonlySet<string> }`, `toggleRecipeShopKey(recipeId, key, scale, options?)`, `resetRecipeShopKeys(recipeId, scale, options?)`.
  - `src/lib/state/grocery.svelte.ts`: `getGroceryRecipeEntry(recipeId, variantId?)`, `isRecipeInGroceryList(recipeId, variantId?)`, `addRecipeToGroceryList(recipeId, scale?, seedCheckedKeys?, options?)` (bails on stale `variantId`, reads `session?.excludedOptionalGroupIds`, sanitizes keys against `resolved.activeRecipe`), `removeRecipeFromGroceryList(recipeId, variantId?)` (mirrors `excludedOptionalGroupIds`), `toggleRecipeInGroceryList`, `setGroceryRecipeScale(recipeId, scale, options?)`, `setGroceryRecipeExcludedOptional(recipeId, excludedIds, options?)`, `clearGlobalGroceryList` (mirrors `excludedOptionalGroupIds` by `entryKey`).
  - `src/lib/state/cookbook-prune.ts` + `cookbook.svelte.ts`: `getMealIdsForRecipe(recipeId, variantId?)`, `toggleRecipeInMeal(mealId, recipeId, scale?, options?)`, `createMealWithRecipe(name, recipeId, scale?, options?)`, `saveGrocery` validating both `recipeId` and `variantId`, and `saveRecipe` pruning stale `variantId` / `excludedOptionalGroupIds` / `checkedShopKeys` / meal plan overrides across meals & global grocery.

- [ ] **Step 1: Write failing tests in `tests/unit/grocery/variants-grocery.test.ts` and `tests/integration/grocery.test.ts`, and update `tests/unit/grocery/aggregate.test.ts:123`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/grocery/ tests/integration/grocery.test.ts` to verify failure.**
- [ ] **Step 3: Implement `filters.ts`, `recipe-shop-links.svelte.ts`, `cookbook-prune.ts`, and update `model.ts`, `aggregate.ts`, `index.ts`, `recipe-session-queue.ts`, `grocery-links.svelte.ts`, `grocery.svelte.ts`, `cookbook.svelte.ts`, and `MealDetailView.svelte:229`. Verify every file `<= 350 LOC`.**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/grocery/ tests/integration/ && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 5: Routing, Library Search & RecipeCard Variant Chips

**Files:**
- Modify: `src/lib/state/routes.ts`
- Modify: `src/views/LibraryView.svelte`
- Modify: `src/components/recipe/RecipeCard.svelte` (extract `RecipeCardVariants.svelte` if approaching 340 LOC)
- Modify Test: `tests/unit/router.test.ts`

**Interfaces:**
- Consumes: `matchesVariantQuery`.
- Produces: `Route` with optional `variantId?: string` (omitted when `?v=` absent so existing `toEqual` tests pass); full-width clickable variant chips on `RecipeCard`.

- [ ] **Step 1: Add failing route tests in `tests/unit/router.test.ts` for `/recipe/abc?v=coffee`, `/recipe/abc?mode=shop&v=coffee`, `/recipe/abc/edit?v=coffee`, `/meal/m1?r=abc::coffee`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/router.test.ts` to verify failure.**
- [ ] **Step 3: Update `routes.ts`, `LibraryView.svelte`, and `RecipeCard.svelte` (elevate ONLY individual `.card-variant-chip` `<a>` elements via `position: relative; z-index: 1`, never the `.card-variants` container; NO `"N variants"` text; NO truncation).**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/router.test.ts && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 6: `VariantPicker`, Recipe Hero, Optional-Step `CookTable`, `AddToMealPopover` & `RecipeView`

**Files:**
- Create: `src/components/recipe/VariantPicker.svelte`
- Create: `src/components/recipe/CookTableStepHead.svelte`
- Create: `src/lib/state/recipe-view-helpers.ts`
- Modify: `src/components/recipe/RecipeHero.svelte`
- Modify: `src/components/recipe/RecipeHeroActions.svelte`
- Modify: `src/components/recipe/AddToMealPopover.svelte`
- Modify: `src/components/recipe/RecipeShopSection.svelte`
- Modify: `src/components/recipe/CookTable.svelte`
- Modify: `src/components/recipe/CookTableRow.svelte`
- Modify: `src/views/RecipeView.svelte`
- Modify: `src/App.svelte` (wire `variantId={router.route.variantId}` into `<RecipeView>`)
- Create Test: `tests/unit/recipe/view-helpers.test.ts`

**Interfaces:**
- Consumes: `resolveRecipeVariant`, `recipeEntryKey`, `grocery.svelte.ts`, `recipe-shop-links.svelte.ts`, `cookbook.svelte.ts`.
- Produces:
  - `VariantPicker.svelte` (`items`, `activeId`, `ariaLabel`, `tone: 'dark' | 'light'`, `onSelect`, `trailing?`).
  - `AddToMealPopover.svelte` accepting optional `variantId?: string` and `excludedOptionalGroupIds?: string[]`.
  - `RecipeShopSection.svelte` accepting optional `scopeKey?: string` (defaults to `recipe:${recipeId}`).
  - `CookTable` / `CookTableRow` / `CookTableStepHead` supporting `excludedOptionalGroupIds` and `onToggleOptionalGroup`.
  - `RecipeView` supporting `variantId?`, `controlledExcludedOptionalIds?`, `onControlledExcludedOptionalChange?`, race-safe per-variant session loading (`loadedSessionKey` guard), standalone-grocery `excludedOptionalGroupIds` sync (`activeExcludedOptionalIds`), per-key meal-link fallback (`shopLink.linkedKeys.has(key)`), `?v=` preserved across `switchMode`, and passing base `RecipeRecord` to `RecipeHeroActions` for `shareRecipeFile`.

- [ ] **Step 1: Write failing unit tests in `tests/unit/recipe/view-helpers.test.ts`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/recipe/view-helpers.test.ts` to verify failure.**
- [ ] **Step 3: Implement `VariantPicker.svelte`, `CookTableStepHead.svelte`, `recipe-view-helpers.ts` (containing substantive session/grocery/optional coordination helpers so `RecipeView.svelte` stays `< 310 LOC`), and update `RecipeHero`, `RecipeHeroActions`, `AddToMealPopover`, `RecipeShopSection`, `CookTable`, `CookTableRow`, `RecipeView`, and `App.svelte`. Verify locked UI strictly and every file `<= 350 LOC`.**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/recipe/ && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 7: Recipe Editor — Variants & Optional Steps

**Files:**
- Create: `src/lib/state/recipe-editor-variants.ts`
- Create: `src/lib/state/recipe-editor-io.ts`
- Create: `src/components/recipe/GroupEditorHead.svelte`
- Create: `src/components/recipe/InheritedGroupCard.svelte`
- Create: `src/components/recipe/VariantEditorBar.svelte`
- Create: `src/components/recipe/VariantStepsEditor.svelte`
- Modify: `src/lib/state/recipe-editor.svelte.ts`
- Modify: `src/lib/state/drafts.svelte.ts`
- Modify: `src/components/recipe/GroupEditor.svelte`
- Modify: `src/views/RecipeEditorView.svelte`
- Modify: `src/App.svelte` (wire `initialVariantId={router.route.variantId}` into `<RecipeEditorView>`)
- Create Test: `tests/unit/recipe/editor-variants.test.ts`

**Interfaces:**
- Consumes: `VariantPicker.svelte`, `Dialog.svelte`, `GroupEditor.svelte`.
- Produces: Pure variant editor mutations, base-step deletion re-anchoring, save normalization, draft/commit IO extraction, and full variant + optional-step editing UI.

- [ ] **Step 1: Write failing unit tests in `tests/unit/recipe/editor-variants.test.ts` covering `pruneVariantsForRemovedBaseGroup`, `normalizeVariantsForSave`, complete-step `customizeBaseStep`/`updateVariantOverride`, and `isDraftMeaningful` with variants.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/recipe/editor-variants.test.ts` to verify failure.**
- [ ] **Step 3: Implement `recipe-editor-variants.ts`, `recipe-editor-io.ts`, `GroupEditorHead.svelte`, `InheritedGroupCard.svelte`, `VariantEditorBar.svelte`, `VariantStepsEditor.svelte`, and update `recipe-editor.svelte.ts`, `drafts.svelte.ts`, `GroupEditor.svelte` (`syncKey`, `accent`, `showReorder`, `allowRemove`, `headerExtra`), `RecipeEditorView.svelte` (validate `activeVariantId` against saved recipe after `discardDraft()` in `handleExit`, validate `initialVariantId` after both `applyBase` and async `applyDraft`, scan variant equipment in `existingEquipment`), and `App.svelte`. Verify locked UI strictly and every file `<= 350 LOC`.**
- [ ] **Step 4: Run `pnpm vitest run tests/unit/recipe/ && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 8: Meals & Prep Plan UI Integration

**Files:**
- Create: `src/lib/state/meal-detail.ts`
- Modify: `src/lib/state/meal-sessions.svelte.ts`
- Modify: `src/components/meal/AddRecipesDialog.svelte`
- Modify: `src/components/meal/PrepPlanView.svelte`
- Modify: `src/components/meal/PrepDaySection.svelte`
- Modify: `src/components/meal/PrepTaskCard.svelte`
- Modify: `src/views/MealDetailView.svelte`
- Create Test: `tests/unit/meal-detail.test.ts`

**Interfaces:**
- Consumes: `resolveRecipeVariant`, `recipeEntryKey`, `parsePlanTaskId`, `applyMealShopToggle`, `applyMealShopReset`, `pruneMealPlan`, `recomputeMealSummaryCheckedKeys`.
- Produces: `resolveMealItems`, `buildMealDishItems`, `collectTargetEntryKeys`, `toggleMealEntry`, `setMealEntryScale`, `setMealEntryExcludedOptionals` in `src/lib/state/meal-detail.ts`, and multi-variant + optional-step UI across Meals and Prep Plan.

- [ ] **Step 1: Write failing unit tests in `tests/unit/meal-detail.test.ts`.**
- [ ] **Step 2: Run `pnpm vitest run tests/unit/meal-detail.test.ts` to verify failure.**
- [ ] **Step 3: Implement `meal-detail.ts` and update `meal-sessions.svelte.ts` (preserve `excludedOptionalGroupIds` in `syncFromRecipeView` & `mutate`), `AddRecipesDialog.svelte` (indented variant checkbox rows matching `selectedKeys: string[]`, filter matches variant names), `PrepPlanView.svelte` & `PrepDaySection.svelte` (`recipeMap: ReadonlyMap<string, RecipeRecord>` keyed by `entryKey`, callbacks keyed by `task.entryKey`), `PrepTaskCard.svelte` (`onOpenRecipe(task.entryKey)`), and `MealDetailView.svelte` (pass `entryKey` as `MealDishItem.recipeId` with `resolved.displayName`, `setMealOverride` using `resolvedRecipeMap.get(parsePlanTaskId(taskId).entryKey)`, `buildPrepPlan` passing `entryKey` & `displayName`, embedded `RecipeView` passing `variantId` & `controlledExcludedOptionalIds`). Verify every file `<= 350 LOC`.**
- [ ] **Step 4: Run `pnpm vitest run && pnpm check` to verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 9: E2E Suite, `<= 350 LOC` Audit, Production Build & Real-Browser Verification

**Files:**
- Create: `tests/e2e/recipe-variants.spec.ts`

- [ ] **Step 1: Write Playwright E2E suite in `tests/e2e/recipe-variants.spec.ts`** covering:
  1. Creating a recipe with an optional base step + adding named variants (`Coffee`, `Strawberry`, `Mint Chip`, etc.) + customizing step + inserting an optional middle step + force-skipping optional base step + verifying `0px` layout shift (`getBoundingClientRect`) on `+ Variant` dialog open and variant switching.
  2. Library card chips (no `"N variants"` text, direct jump to `?v=coffee`, search matching variant names & ingredients).
  3. Recipe Cook & Shop switching, optional checkbox collapsing step body, updating Total Time & Shop ingredients, preserving per-variant state across reload.
  4. Adding both base recipe and variant to the same Meal and Global Grocery List: distinct dishes in Meal Rail, distinct prep tasks in Prep Plan, variant-only ingredient checkmarks in Global Grocery & Meal Shop without cross-contaminating base.
  5. Deleting a variant prunes its stale Meal & Grocery entries cleanly.
- [ ] **Step 2: Run full suite & audits:**
  - `pnpm vitest run`
  - `pnpm check && pnpm build`
  - `pnpm exec playwright test`
  - `wc -l` check verifying every non-test file under `src/` is `<= 350 LOC`.
- [ ] **Step 3: Real-browser verification via Chrome DevTools MCP** (desktop & mobile viewports, `0px` shift check, zero black buttons, zero redundant underlines, zero hidden/truncated variant pills, keyboard navigation, contrast, zero console errors).
- [ ] **Step 4: Commit E2E tests.**
