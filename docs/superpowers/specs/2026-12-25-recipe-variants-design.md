# Recipe Variants & Optional Steps — Design Specification

**Date:** 2026-12-25
**Status:** Hardened after independent architectural review
**Scope:** Embedded step-level recipe variants and first-class optional steps across Mize's Recipe Library, Cook/Shop views, Recipe Editor, Meals & Prep Plan, Global Grocery List, `.mizerecipe` sharing, and P2P sync.

---

## 1. Overview & Goals

Enable Mize recipes to define **variants** (e.g., *Vanilla Ice Cream* with *Coffee* and *Strawberry* variants, or *Sourdough Focaccia* with *Rosemary & Garlic* and *Caramelized Onion*) and **optional steps** (e.g., an optional *Chocolate Chip Filling* step on *Coffee*, or an optional *Garlic Herb Dipping Oil* step on *Sourdough Focaccia* that *Caramelized Onion* force-skips):

1. **Single source of truth for shared steps:** A variant stores only its deltas against the base recipe's `groups[]` — unchanged steps inherit automatically so refining a base step updates every variant that inherits it.
2. **Full step-level flexibility per variant:** A variant can override any base step (complete step replacement preserving `baseGroup.id`), **force-skip** any base step (required or optional), insert new variant-only steps before or after any base step, and merge additional equipment (e.g., `Blender` for Strawberry).
3. **First-class optional steps:** Any `RecipeGroup` (base, overridden, or inserted) can be marked `optional: true`. Optional steps default to **included** and can be toggled on/off via a clean checkbox on the step header in Cook view — immediately updating Hero total time, Shop ingredients, Global Grocery List, and Meal Prep Plan.
4. **First-class Meal & Grocery participation:** Meals and the Global Grocery List key recipe entries by `(recipeId, variantId)`, allowing multiple variants of the same recipe (e.g., both *Vanilla Ice Cream* and *Coffee*) to coexist in the same Meal or Grocery List with independent scales, optional-step exclusions, and live-linked checkmarks.
5. **Show, don't tell — zero clutter, zero truncation, zero layout shift:** No hidden overflow menus or truncated labels; no `"Variant Step"` / `"Added Step"` / `"Base"` / `"Show Base Diff"` badges in Cook mode; no `"N variants"` counts on Library cards; no black/near-black button fills on light surfaces; strictly `0px` layout shift on interactions.

### Explicit Non-Goals
- **Sub-recipes (Tandoor-style embedded recipe references):** Intentionally out of scope here and planned as a separate future feature. Keeping variants scoped to step deltas inside `RecipeRecord` leaves `RecipeGroup` cleanly extensible for embedded sub-recipe references later.
- **Per-variant photos, ratings, favorites, or yield overrides:** Kept out of v1 per YAGNI (variants support `name` and optional merged `equipment` only).
- **Variant-aware AI import:** The Gemini importer continues to produce base `RecipeGroup[]` recipes; users add variants manually in the editor.

---

## 2. Data Model (`src/lib/types.ts`)

### 2.1 Optional Steps & Embedded Variants

```ts
export interface RecipeGroup {
  id: string;
  title?: string;
  ingredients: IngredientItem[];
  procedure: string;
  times: GroupTimes;
  makeAhead?: MakeAheadSpec;
  optional?: boolean;
}

/**
 * Complete-step replacement for a base RecipeGroup (preserving baseGroup.id).
 * Complete replacement (rather than field-by-field merge) ensures clearing
 * title, makeAhead, or optional survives JSON serialization without resurrecting
 * base values.
 */
export type RecipeVariantStepOverride = Omit<RecipeGroup, 'id'>;

export interface RecipeVariantInsertedStep {
  /** Base group ID to insert after, or null to insert before the first base step. */
  afterGroupId: string | null;
  group: RecipeGroup;
}

export interface RecipeVariant {
  /** Strict safe ID matching /^[a-z0-9-]+$/i (no colons); generated via crypto.randomUUID(). */
  id: string;
  name: string;
  /** Extra equipment merged (case-insensitively deduped) with base recipe equipment. */
  equipment?: string[];
  /** Per-base-step full replacements keyed by base RecipeGroup.id. */
  overrides: Record<string, RecipeVariantStepOverride>;
  /** Base RecipeGroup.ids force-skipped by this variant (omitted entirely, even if optional). */
  skippedGroupIds: string[];
  /** Additional steps inserted relative to base step anchors. */
  insertedGroups: RecipeVariantInsertedStep[];
}
```

- `RecipeRecord` gains `variants?: RecipeVariant[]`.
- `RecipeDraftRecord` gains `variants?: RecipeVariant[]`.
- `ImportedRecipeFields` (`src/lib/import/schema.ts`) gains `variants?: RecipeVariant[]` so `.mizerecipe` file imports carry variants cleanly into the editor while Gemini imports leave it `undefined`.
- No IndexedDB schema version bump is required because existing stores already persist structured JS records.

### 2.2 Session, Meal, and Grocery Extensions

```ts
export interface MealRecipeEntry {
  recipeId: string;
  variantId?: string;
  scale: number;
  addedAt: number;
  checkedShopKeys?: string[];
  excludedOptionalGroupIds?: string[];
}

export interface GroceryRecipeEntry {
  recipeId: string;
  variantId?: string;
  scale: number;
  addedAt: number;
  checkedShopKeys: string[];
  excludedOptionalGroupIds?: string[];
}

export interface CookSessionRecord {
  key: string;
  scale: number;
  checkedIngredientIds: string[];
  checkedGroupIds: string[];
  checkedShopKeys: string[];
  excludedOptionalGroupIds?: string[];
  updatedAt: number;
}
```

### 2.3 Composite Entry Key & Plan Task ID Parsing

Define pure key helpers in `src/lib/recipe/variants.ts`:

```ts
export const VARIANT_KEY_SEP = '::';
export const SAFE_ID_RE = /^[a-z0-9-]+$/i;

export function recipeEntryKey(recipeId: string, variantId?: string): string {
  return variantId ? `${recipeId}${VARIANT_KEY_SEP}${variantId}` : recipeId;
}

export function parseRecipeEntryKey(key: string): {
  recipeId: string;
  variantId?: string;
} {
  const idx = key.indexOf(VARIANT_KEY_SEP);
  if (idx === -1) return { recipeId: key };
  return {
    recipeId: key.slice(0, idx),
    variantId: key.slice(idx + VARIANT_KEY_SEP.length) || undefined,
  };
}

/**
 * Parse a planner task ID of the form "<entryKey>:<groupId>" (or "reheat:<entryKey>:<groupId>").
 * Splits on the final colon because groupId never contains ':'.
 */
export function parsePlanTaskId(taskId: string): {
  isReheat: boolean;
  entryKey: string;
  groupId: string;
} {
  const isReheat = taskId.startsWith('reheat:');
  const body = isReheat ? taskId.slice('reheat:'.length) : taskId;
  const lastColon = body.lastIndexOf(':');
  if (lastColon === -1) return { isReheat, entryKey: body, groupId: '' };
  return {
    isReheat,
    entryKey: body.slice(0, lastColon),
    groupId: body.slice(lastColon + 1),
  };
}
```

- When `variantId` is omitted, `recipeEntryKey(recipeId)` returns `recipeId` verbatim — 100% backwards-compatible with every existing Meal, Grocery List, Cook Session (`recipe:<id>`, `meal:<mealId>:<id>`), and Prep Plan override key (`<recipeId>:<groupId>`).
- For a variant entry, session keys become `recipe:<recipeId>::<variantId>` and `meal:<mealId>:<recipeId>::<variantId>`, and Prep Plan task IDs become `<recipeId>::<variantId>:<groupId>`. Strict `SAFE_ID_RE` validation guarantees IDs never contain `:`, so `::` and final `:` parsing are unambiguous.

---

## 3. Pure Resolution & Invariants (`src/lib/recipe/variants.ts`)

### 3.1 `resolveRecipeVariant`

```ts
export interface ResolvedRecipeVariant {
  /** Effective RecipeRecord containing only INCLUDED steps (for Shop, Hero metadata, Planner). */
  activeRecipe: RecipeRecord;
  /** All steps for this variant, including excluded optional steps (for CookTable header toggles). */
  allGroups: RecipeGroup[];
  /** Resolved variant object, or undefined when viewing base or when variantId is not found. */
  variant?: RecipeVariant;
  /** Display name for meals, prep plan, and grocery sources: "Vanilla Ice Cream · Coffee" or "Vanilla Ice Cream". */
  displayName: string;
}

export function resolveRecipeVariant(
  base: RecipeRecord,
  variantId?: string,
  excludedOptionalGroupIds: readonly string[] = [],
): ResolvedRecipeVariant
```

**Deterministic resolution rules:**
1. Look up `variant = variantId ? base.variants?.find(v => v.id === variantId) : undefined`.
2. Build `allGroups`:
   - If `!variant`: `allGroups = base.groups`.
   - If `variant`:
     - Start with any `insertedGroups` whose `afterGroupId === null` (in array order).
     - Track `knownBaseIds = new Set(base.groups.map(g => g.id))`.
     - For each `baseGroup` in `base.groups`:
       - If `baseGroup.id` is **not** in `variant.skippedGroupIds`:
         - If `Object.hasOwn(variant.overrides, baseGroup.id)`, push `{ id: baseGroup.id, ...variant.overrides[baseGroup.id] }` (complete-step replacement — zero fallback to `baseGroup` fields).
         - Otherwise push `baseGroup`.
       - Append any `insertedGroups` whose `afterGroupId === baseGroup.id` (in array order).
     - Append any orphaned `insertedGroups` whose non-null `afterGroupId` is not in `knownBaseIds` so user content is never silently dropped.
3. Build `activeGroups`: filter `allGroups` removing any group where `Boolean(g.optional) && excludedSet.has(g.id)`. Non-optional groups can never be excluded.
4. Merge `variant?.equipment` into `base.equipment`, preserving base order and deduplicating case-insensitively.
5. Return `activeRecipe = { ...base, groups: activeGroups, equipment: mergedEquipment }`, `allGroups`, `variant`, and `displayName = variant ? "${base.name} · ${variant.name}" : base.name`.

### 3.2 Stale / Deleted Variant Policy (Zero Ghost Entries)
- **On `saveRecipe` (`src/lib/state/cookbook.svelte.ts`)**: After persisting a recipe, inspect all meals and the global grocery list for entries targeting `recipe.id`:
  - Remove any `MealRecipeEntry` or `GroceryRecipeEntry` whose `variantId` no longer exists in `recipe.variants`.
  - For surviving entries, prune `excludedOptionalGroupIds` to valid optional group IDs of the resolved variant, sanitize `checkedShopKeys` against `resolved.activeRecipe`, re-run `pruneMealPlan` + `recomputeMealSummaryCheckedKeys`, and save affected meals / grocery list (bumping `updatedAt` so cleanup propagates across P2P sync).
- **On `saveGrocery` (`src/lib/state/cookbook.svelte.ts`)**: Validate both `recipeId` and `variantId` (when `variantId` is set, it must exist in `recipe.variants`).
- **On read/render in Meals & Global Grocery** (for partially-synced archives): If an entry has a `variantId` that does not exist on the recipe (`entry.variantId && !resolved.variant`), **skip that entry** (treat like a deleted recipe) rather than silently aliasing it onto the base recipe (preventing duplicate base tabs, doubled ingredients, and un-removable ghost rows).
- **On `RecipeView` / `RecipeEditorView` URL navigation (`?v=<stale>`)**: Fall back cleanly to the base recipe and derive `effectiveVariantId = resolved.variant?.id` (`undefined` when stale) so stale URL params never create sessions, meal items, or grocery items with an invalid `variantId`.

### 3.3 Base-Step Mutation & Save Invariants (`src/lib/state/recipe-editor-variants.ts`)
- **Removing a base step (`groupId`)** (either interactively via `removeGroup` OR when `commitSave` strips empty base steps):
  - Delete `overrides[groupId]` from every variant.
  - Remove `groupId` from `skippedGroupIds` on every variant.
  - Re-anchor any `insertedGroups` with `afterGroupId === groupId` to the preceding surviving base step's ID (or `null` if none precedes it).
- **Normalizing variants on `commitSave`**:
  - Trim `variant.name` (fallback `'Variant'`); trim & dedupe `variant.equipment` (omit when empty).
  - Strip empty `insertedGroups` (no ingredients, no procedure, no title).
  - Omit `recipe.variants` when the array is empty.
- **Reordering base steps**: Anchors reference `baseGroup.id`, so overrides, skips, and insertions stay attached to their anchored base steps automatically.

### 3.4 Library Search Helper
`matchesVariantQuery(recipe: RecipeRecord, q: string): boolean` checks every variant's `name`, `equipment`, overridden `title` / `procedure` / `ingredients[].raw`, and inserted `group.title` / `group.procedure` / `group.ingredients[].raw`.

---

## 4. UI Architecture & Locked Interaction Design

All UI components strictly preserve the locked visual and UX design, Mize's 1970s Band & Spine palette, `.agents/rules/ui-no-black-buttons.md`, `ui-layout-stability`, `ui-show-dont-tell`, WCAG 2.1/2.2 AA, and the `<= 350` LOC source file cap.

### 4.1 Routing (`src/lib/state/routes.ts`, `src/App.svelte`)
- Extend `recipe-detail` and `recipe-edit` routes with optional `variantId?: string` parsed from `?v=<variantId>`:
  - `/recipe/<id>` → base recipe
  - `/recipe/<id>?v=<variantId>` → variant selected
  - `/recipe/<id>?mode=shop&v=<variantId>` → Shop mode for that variant
  - `/recipe/<id>/edit?v=<variantId>` → opens the Recipe Editor directly on that variant
- Extend `meal-detail` route `?r=<entryKey>` so deep-linking a dish inside a meal works for both base recipes and variants.
- `App.svelte` forwards `variantId={router.route.variantId}` to `RecipeView` and `initialVariantId={router.route.variantId}` to `RecipeEditorView`.

### 4.2 Library View (`src/views/LibraryView.svelte`, `src/components/recipe/RecipeCard.svelte`)
- `LibraryView.svelte` includes `matchesVariantQuery(r, q)` in `matchesQuery`.
- In `RecipeCard.svelte`, **only when `recipe.variants?.length > 0`**, render a full-width wrapping chip row (`grid-column: 1 / -1` inside `.card-top-inner`) containing direct `<a href={href('/recipe/' + recipe.id + '?v=' + encodeURIComponent(v.id))}>` chips for every variant:
  - Elevate **only the individual `<a>` chips** above the stretched card link (`position: relative; z-index: 1` on `.card-variant-chip`, NOT on `.card-variants` container, so empty space beside the chips still opens the base recipe).
  - No `"N variants"` label or counter badge — showing the chips directly communicates variants.
  - No truncation or `+N` hiding — all variants wrap cleanly.

### 4.3 Shared `VariantPicker.svelte` (`src/components/recipe/VariantPicker.svelte`)
- Renders a wrapping `role="group"` of mutually exclusive `<button type="button" aria-pressed={active}>` pills (every item visible in full — no `⋯` overflow menu, no horizontal scroll, no truncation), plus an optional `trailing` Svelte snippet that flows in the same `display: flex; flex-wrap: wrap; align-items: center;` container (via `display: contents` on the inner `role="group"` wrapper).
- **Unified geometry:** `--vpick-h: 2.2rem` desktop / `2.5rem` coarse/mobile, `line-height: 1`, constant border width so switching active state produces `0px` layout shift.
- **Two tones (zero black button fills, zero redundant underlines on filled pills):**
  - `tone="dark"` (Recipe Hero): transparent outlined inactive pills (`--spine-border`, `--spine-muted`), Harvest Gold filled active pill (`--spine-gold` fill, `--spine-bg` text — no bottom underline).
  - `tone="light"` (Recipe Editor): warm cream outlined inactive pills (`--surface`, `--border`, `--ink-muted`), Mize burnt-orange filled active pill (`--accent` fill, `--accent-ink` text).

### 4.4 Recipe View (`src/views/RecipeView.svelte`, `RecipeHero.svelte`, `RecipeHeroActions.svelte`, `CookTable.svelte`, `CookTableRow.svelte`, `CookTableStepHead.svelte`)
- **RecipeHero**: When `variants.length > 0`, renders `<VariantPicker tone="dark" />` inside a `.variant-strip` footer (`--spine-surface`, top border `--spine-border`) containing `[recipe.name, ...variants.map(v => v.name)]`. No `"Base"` label, no `"Variant:"` prose.
- **Hero Metadata & Shop Tab**: Driven by `resolved.activeRecipe`, so switching variants or toggling an optional step immediately updates Total Time, Active/Inactive/Rest badges, Equipment, and Shop ingredients.
- **Cook / Shop Mode Switching & Embedded Title**:
  - `switchMode` preserves `?v=${effectiveVariantId}` in the URL when switching between Cook and Shop tabs.
  - Embedded title in `MealDetailView` displays `resolved.displayName` and links to `/recipe/${recipeId}${effectiveVariantId ? '?v=' + encodeURIComponent(effectiveVariantId) : ''}`.
  - `RecipeShopSection` receives `scopeKey = recipe:${entryKey}`.
- **Race-Safe Per-Variant Sessions**:
  - Standalone session key is `recipe:${entryKey}`.
  - When `sessionKey` changes (e.g., switching variants or switching dishes in a meal), synchronously reset local state (or hydrate immediately from `initialSession` if matching) and track `loadedSessionKey` so an in-flight async load from the previous variant cannot leak or overwrite the newly selected variant's session.
  - Clicking **Reset checked steps** clears `checkedIngredientIds` and `checkedGroupIds` while keeping `excludedOptionalGroupIds` intact.
- **CookTable & Optional Step Checkbox (`CookTableRow.svelte` + `CookTableStepHead.svelte`)**:
  - Zero `"Variant Step"`, `"Added Step"`, or `"Show Base Diff"` chrome.
  - `showHeaderRow = Boolean(group.title?.trim()) || hasTimes || Boolean(group.optional)`. When `group.optional && !group.title?.trim()`, render visible `Step {index + 1}` beside the checkbox so it always has a visible label.
  - For any group with `group.optional === true`, render Mize's native flat checkbox directly before the step title (`checked={!excluded}`, `title={excluded ? 'Include optional step' : 'Skip optional step'}` — no redundant `"Optional"` or `"Included"` text).
  - Unchecking collapses that `<tbody>` cleanly to its header row (strikethrough muted title, times hidden while excluded, no double bottom border on the last collapsed `<tbody>`), persists `excludedOptionalGroupIds`, and updates Shop/Grocery/Meal Prep Plan live.
- **Hero Actions (`RecipeHeroActions.svelte`)**:
  - Receives the **base `RecipeRecord`** (so `shareRecipeFile(baseRecipe)` always exports the complete recipe with all variants and optional steps, never a flattened snapshot!), plus `variantId={effectiveVariantId}` and `excludedOptionalGroupIds` for `AddToMealPopover`, Global Grocery toggle, and Edit navigation (`/recipe/${recipeId}/edit${effectiveVariantId ? '?v=' + encodeURIComponent(effectiveVariantId) : ''}`).

### 4.5 Recipe Editor (`RecipeEditorView.svelte`, `VariantEditorBar.svelte`, `VariantStepsEditor.svelte`, `InheritedGroupCard.svelte`, `GroupEditor.svelte`, `GroupEditorHead.svelte`)
- **VariantEditorBar.svelte** (between `RecipeMetaForm` and `.groups-stack`):
  - Renders `<VariantPicker tone="light" />` with `trailing` actions (`margin-inline-start: auto`):
    - **Variant Details** icon button (`tune` icon, `title="Variant details"`): visible when a variant is active, reserved via `visibility: hidden` on the base tab (`0px` shift).
    - **`+ Variant`** button (`plus` icon + `Variant`, exact `--vpick-h` height and `line-height: 1` matching the pills and `tune` button).
  - Single row when everything fits; when variants wrap, earlier rows use full width and `[tune] [+ Variant]` stays pinned bottom-right.
  - **Add Variant Dialog** (`Dialog.svelte`): `Variant Name` (required, auto-focused, Enter submits) + `Extra Equipment` (optional) + `Cancel` / `Add Variant`. Zero page layout shift.
  - **Variant Details Dialog** (`Dialog.svelte`): live editable `Variant Name`, `Extra Equipment`, and `Delete` with inline `Confirm Delete` / `Keep` + `Done`. Zero page layout shift.
- **Optional Step Checkbox in `GroupEditorHead.svelte`**:
  - Clean Mize flat checkbox `☐ Optional` in `.step-card-head` beside the title input (works on base steps, customized variant steps, and inserted variant steps).
  - `GroupEditor` supports `accent?: 'override' | 'inserted'`, `showReorder` (base: `total > 1`; variant overridden/inserted: `false`), `allowRemove` (base: `total > 1`; variant overridden: `false`; variant inserted: `true`), and `headerExtra` snippet (`reset` icon button on overridden base steps).
  - **Stale textarea protection**: Key the step list container by `${editor.revision}:${editor.activeVariantId ?? 'base'}` and pass `syncKey` into `GroupEditor` so local `ingredientText` and `GroupTimeControls` draft state always re-sync when switching variants or resetting an override.
- **Inherited & Skipped Base Steps (`VariantStepsEditor.svelte`, `VariantStepActions.svelte`, `GroupEditor.svelte`, `InheritedGroupCard.svelte`)**:
  - Active inherited base steps render fully open in `GroupEditor` (`disabled={true}`, dashed border, muted recessed fields) so all base ingredients, procedures, optional state, and times are immediately readable without clicking first, while every form control remains disabled until unlocked.
  - Header action slot (`VariantStepActions.svelte`) pairs a single icon-only tri-state button with an independent secondary `eye-off` (`Skip step`) button that stays available in every state (`0px` shift across all transitions):
    - Locked (inherited): `lock` icon (`title="Unlock step"`, `aria-label="Unlock <title>"`, `aria-describedby` state `"Step is locked to base recipe"`) — unlocks `GroupEditor` in place.
    - Unlocked & equivalent to base (unchanged, or matching base after ignoring blank/trailing newlines and trailing whitespace): `lock-open-right` icon (`title="Lock step"`, `aria-label="Lock <title>"`, `aria-describedby` state `"Step is unlocked and matches base recipe"`) — re-locks the step back to inherited.
    - Modified from base: `reset` icon (`title="Reset step to base"`, `aria-label="Reset <title> to base"`, `aria-describedby` state `"Step is customized from base recipe"`) — resets changes and re-locks the step. Saving also strips any base-equivalent no-op overrides.
    - State transitions announce via a single polite `role="status"` live region in `VariantStepsEditor.svelte` while keeping focus stable on the tri-state button.
  - Skipped base steps collapse to `InheritedGroupCard` (compact dashed card with dimmed strikethrough title and `eye` `title="Restore step"`).
  - Slim `+ Insert Step` dividers between base steps insert a variant-only step anchored after that base step; the bottom `+ Add Step` button appends after the last base step when editing a variant.
- **Editor Lifecycle (`recipe-editor.svelte.ts`, `recipe-editor-variants.ts`, `drafts.svelte.ts`)**:
  - `load(recipeId, initialVariantId?)` validates `initialVariantId` against the loaded recipe AND any restored draft (falling back to base if missing).
  - `hasContent()` and `isDraftMeaningful(draft)` treat `variants.length > 0` as meaningful content.
  - `applyImported(imported)` replaces `this.variants = imported.variants ? structuredClone(imported.variants) : []` and resets `this.activeVariantId = undefined`.
  - `existingEquipment` scans both `r.equipment` and `v.equipment` across `r.variants`.
  - `handleExit` and `handleSubmit` preserve `?v=${activeVariantId}` when navigating back to `/recipe/${id}` if that variant still exists.

---

## 5. Meals, Prep Plan & Global Grocery Integration

### 5.1 Meals & Prep Plan
- **`cookbook.svelte.ts`**:
  - `getMealIdsForRecipe(recipeId, variantId?)`, `toggleRecipeInMeal(mealId, recipeId, scale, options?)`, and `createMealWithRecipe(name, recipeId, scale, options?)` all accept `{ variantId?: string; excludedOptionalGroupIds?: string[] }` and match/filter meal items strictly by `recipeEntryKey(entry.recipeId, entry.variantId)`.
- **Adding dishes (`AddToMealPopover.svelte`, `AddRecipesDialog.svelte`)**:
  - `AddToMealPopover` passes `{ variantId, excludedOptionalGroupIds }` when toggling/creating meals.
  - `AddRecipesDialog` takes `selectedKeys: string[]` (`entryKey`s) and `onToggleRecipe: (recipeId: string, variantId?: string) => void`, displaying indented variant checkbox rows beneath each recipe that has variants (search filter matches variant names as well).
- **`MealDetailView.svelte`, `src/lib/state/meal-detail.ts`, & `MealSessionsController`**:
  - `resolveMealItems(meal, recipeMap)` resolves each entry through `resolveRecipeVariant`, skips stale/unresolved `variantId` entries, and yields `{ entry, entryKey, baseRecipe, resolved }`.
  - Build `resolvedRecipeMap: Map<string, RecipeRecord>` keyed by `entryKey` (mapping to `resolved.activeRecipe`) for `PrepPlanView` → `PrepDaySection`.
  - Key `dishItems`, `selectedEntryKey`, `sessionLoadKey`, `sessionsByRecipe`, `countValidDoneLines`, `onControlledScaleChange`, and `onControlledExcludedOptionalChange` by `entryKey`.
  - `onControlledExcludedOptionalChange` updates `entry.excludedOptionalGroupIds`, sanitizes `entry.checkedShopKeys` against the new `resolved.activeRecipe`, and recomputes `meal.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap)`.
- **Prep Plan (`src/lib/planner/types.ts`, `extract.ts`, `solver.ts`, `oven.ts`, `windows.ts`, `mutations.ts`, `index.ts`, `PrepPlanView.svelte`, `PrepDaySection.svelte`, `PrepTaskCard.svelte`)**:
  - Add `entryKey: string` to `PlannerMealItem`, `AnalyzedStep`, and `PrepTask`.
  - `analyzeRecipeSteps` receives `(resolvedActiveRecipe, scale, entryKey, displayName)` and builds `id: "${entryKey}:${group.id}"`, `entryKey`, `recipeId: baseRecipeId`, `recipeName: displayName`.
  - Key `recipeStepMap` (`solver.ts`, `oven.ts`), `maxWaitByRecipe` & `lastLongWaitIdxByRecipe` (`windows.ts`), and all `PrepDaySection` / `PrepTaskCard` session lookups, step toggles, and `onOpenRecipe` callbacks by `entryKey` (looking up `RecipeGroup` from `resolvedRecipeMap.get(task.entryKey)` so overridden and inserted variant steps render and toggle accurately!).
  - `setMealOverride` (`mutations.ts`) uses `parsePlanTaskId(taskId)` to extract `(entryKey, groupId)` and constructs sibling override keys as `${entryKey}:${g.id}` against `resolvedActiveRecipe`.
  - `pruneMealPlan` (`planner/index.ts`) resolves each `MealRecipeEntry` and keeps overrides matching `resolved.allGroups` (so temporarily unchecking an optional step does not destroy a user's pinned schedule override for that step; only deleting a step/variant or removing the dish prunes it).

### 5.2 Global Grocery List & Live Checkmarks
- **`src/lib/grocery/model.ts`**:
  - `resolveEntryActiveRecipe(entry, recipeMap)` helper used by `materializeMealCheckedKeys`, `recomputeMealSummaryCheckedKeys`, `applyMealShopToggle`, and `applyMealShopReset`.
  - `applyMealShopToggle` and `applyMealShopReset` accept `targetEntryKeys: ReadonlySet<string> | undefined` and match strictly by `recipeEntryKey(entry.recipeId, entry.variantId)`, validating checked keys against `resolved.activeRecipe` (so variant-only and inserted-step ingredients check off reliably!).
- **`src/lib/grocery/aggregate.ts` & `src/lib/grocery/filters.ts`**:
  - `GrocerySourceRef` updates to:
    ```ts
    export type GrocerySourceRef =
      | { kind: 'meal-recipe'; mealId: string; entryKey: string }
      | { kind: 'standalone-recipe'; entryKey: string }
      | { kind: 'extra' };
    ```
  - `GroceryContribution` adds `entryKey?: string`.
  - `buildMealContributions` and `buildGlobalContributions` resolve each entry via `resolveRecipeVariant(base, entry.variantId, entry.excludedOptionalGroupIds)`, skipping stale `variantId`s, and use `resolved.displayName` for `sourceLabel` and `entryKey` for recipe filter options (`buildRecipeFilterOptions` / `filterContributions`).
- **`src/lib/state/recipe-session-queue.ts`**:
  - `readRecipeSession(entryKey)` and `mirrorRecipeSession(entryKey, patch)` key sessions as `recipe:${entryKey}` and preserve `excludedOptionalGroupIds: patch.excludedOptionalGroupIds ?? existing?.excludedOptionalGroupIds` so Grocery scale/checkmark mirrors never erase optional-step exclusions.
- **`src/lib/state/grocery.svelte.ts`, `grocery-links.svelte.ts`, & `recipe-shop-links.svelte.ts`**:
  - All standalone entry lookups, adds, removes, scale updates, and `setGroceryRecipeExcludedOptional(entryKey, excludedIds, options?)` operate on `entryKey` (carrying `variantId` and `excludedOptionalGroupIds` on `GroceryRecipeEntry` and mirroring `excludedOptionalGroupIds` back to the session on remove / clear list).
  - `addRecipeToGroceryList` reads `session?.excludedOptionalGroupIds` when not provided and sanitizes `checkedShopKeys` against `resolved.activeRecipe` (never raw base recipe).
  - **Per-key linking when an included Meal has different optional exclusions than standalone `RecipeView`**: In `recipe-shop-links.svelte.ts`, when a standalone recipe is not in `grocery.recipes` and links through included meals, a canonical key is linked to the subset of included meals whose `resolved.activeRecipe` actually contains that key; if no included meal contains that key (e.g., an optional step excluded in the meal but included locally), `RecipeView` falls back to local `checkedShopKeys` for that key so every Shop checkbox remains responsive.

---

## 6. Sharing, Sync & Backwards Compatibility

- **`.mizerecipe` sharing (`src/lib/recipe/share.ts`)**:
  - `packSingleRecipe` serializes the full base `RecipeRecord` (including `variants` and `group.optional`).
  - `parseMizeRecipeFile`:
    1. Regenerates UUIDs for all base groups (`baseGroupIdMap`) and their ingredients/alternatives, preserving `optional`.
    2. For each variant, regenerates `variant.id` (fresh UUID), remaps `overrides` keys via `baseGroupIdMap` (dropping orphaned keys and regenerating ingredient/alternative UUIDs inside each override), remaps `skippedGroupIds` via `baseGroupIdMap` (dropping orphans), and remaps `insertedGroups` (regenerating `group.id` and ingredient/alternative UUIDs, mapping `afterGroupId` via `baseGroupIdMap` with orphaned non-null anchors re-anchored to the last remapped base group ID or `null`).
- **P2P Sync & `.recipebook` Backup (`src/lib/sync/validate.ts`, `src/lib/sync/validate-recipe.ts`, `src/lib/sync/archive.ts`)**:
  - `archive.ts` switches from `rawRecipes.filter(isValidRecipe)` to `rawRecipes.map(sanitizeRecipe).filter((r): r is RecipeRecord => r !== undefined)`.
  - `validate-recipe.ts` (`sanitizeRecipe`) defensively validates `groups` (boolean `optional`, safe `group.id`), deduplicates `variants` by `SAFE_ID_RE`-validated `variant.id`, trims `name` and `equipment`, validates `overrides` (complete `RecipeVariantStepOverride` shape), `skippedGroupIds`, and `insertedGroups` (safe `group.id`, valid `afterGroupId`).
  - `sanitizeMeal` and `sanitizeGroceryList` validate `variantId` with `SAFE_ID_RE` (forbidding `:`), sanitize `excludedOptionalGroupIds` via `sanitizeStringList`, and deduplicate entries by `recipeEntryKey(raw.recipeId, variantId)`.
- **Zero migration burden:** Existing v1 records without `variants`, `optional`, `variantId`, or `excludedOptionalGroupIds` load and sync unchanged.

---

## 7. Modularity (`<= 350 LOC` Cap), Accessibility & Performance

### Planned File Splits to Guarantee `<= 350 LOC` Across All Non-Test Source Files
| Existing Near-Cap File | Planned Extraction |
|---|---|
| `src/lib/state/grocery-links.svelte.ts` (344 LOC) | Extract recipe-side shop linking into `src/lib/state/recipe-shop-links.svelte.ts`, re-exported from `grocery.svelte.ts`. |
| `src/lib/grocery/aggregate.ts` (343 LOC) | Extract sort/query/filter helpers into `src/lib/grocery/filters.ts`, re-exported from `src/lib/grocery/index.ts`. |
| `src/views/MealDetailView.svelte` (337 LOC) | Extract meal entry resolution & mutation helpers into `src/lib/state/meal-detail.ts`. |
| `src/components/recipe/GroupEditor.svelte` (323 LOC) | Extract step card header (title, Optional checkbox, controls) into `src/components/recipe/GroupEditorHead.svelte`. |
| `src/components/recipe/CookTableRow.svelte` (321 LOC) | Extract step header row (optional checkbox, title, time badges) into `src/components/recipe/CookTableStepHead.svelte`. |
| `src/views/RecipeView.svelte` (311 LOC) | Extract URL building & session/grocery coordination helpers into `src/lib/state/recipe-view-helpers.ts`. |
| `src/lib/state/recipe-editor.svelte.ts` (292 LOC) | Extract variant mutation, base-step deletion pruning, and save normalization into `src/lib/state/recipe-editor-variants.ts`. |
| `src/views/RecipeEditorView.svelte` (262 LOC) | Extract variant step rendering stack into `src/components/recipe/VariantStepsEditor.svelte`. |
| `src/lib/sync/validate.ts` (214 LOC) | Put `sanitizeRecipe` in `src/lib/sync/validate-recipe.ts` and re-export from `validate.ts`. |

### Accessibility & Performance
- **WCAG 2.1/2.2 AA:** `VariantPicker` uses `role="group"` + native `<button type="button" aria-pressed>`, Mize's dual focus ring (`>= 12:1`), `>= 40px` coarse touch targets. Optional step checkboxes use real `<input type="checkbox">` wrapped in `<label>` with explicit accessible names. Add/Details dialogs use Mize's native `<dialog closedby="any">`.
- **Performance & Layout Stability:** `resolveRecipeVariant` is pure and `$derived`-memoized. Zero layout shift (`0px` delta) on hover, focus, active variant switch, optional checkbox toggle (steps above stay fixed; header height constant), or opening Add/Details dialogs.

---

## 8. Testing & Verification Plan

1. **Unit Tests (`tests/unit/`):**
   - `tests/unit/recipe/variants.test.ts`: `resolveRecipeVariant` (base passthrough, complete-step override including clearing `title`/`makeAhead`/`optional` across JSON round-trip, force-skipping required & optional base steps, leading/middle/trailing insertions, orphaned anchor fallback, case-insensitive equipment merge, optional exclusion filtering, unknown `variantId` fallback, `matchesVariantQuery`, `recipeEntryKey`/`parseRecipeEntryKey`/`parsePlanTaskId`).
   - `tests/unit/recipe/share.test.ts`: `.mizerecipe` round-trip with variants & optional steps verifying UUID regeneration for base groups, variants, overrides, inserted groups, and nested ingredients/alternatives plus orphan pruning.
   - `tests/unit/sync/validate.test.ts`: `sanitizeRecipe` (malformed variants, forbidden `:` in IDs, deduped variants, boolean `optional`), `sanitizeMeal` and `sanitizeGroceryList` (composite-key dedup, `variantId` validation, `excludedOptionalGroupIds`).
   - `tests/unit/grocery/`: multi-variant meal & standalone grocery aggregation, checking off variant-only ingredients, optional step exclusion pruning checkmarks, live checkmark isolation between base & variant, per-key linking fallback when included meal excludes an optional step.
   - `tests/unit/planner/`: multi-variant meal scheduling without step collisions (`solver`, `oven`, `windows`), `setMealOverride` on variant tasks (`parsePlanTaskId`), optional step exclusion removing prep tasks while preserving overrides in `pruneMealPlan`.
2. **Integration Tests (`tests/integration/`):**
   - IndexedDB persistence, draft autosave/restore with variants, `mirrorRecipeSession` preserving `excludedOptionalGroupIds`, and `saveRecipe` stale-variant cleanup across meals & grocery list.
3. **E2E & Real-Browser Audit (`tests/e2e/recipe-variants.spec.ts` + Chrome DevTools MCP):**
   - End-to-end flow: create recipe with optional step → add named variants (`Coffee`, `Strawberry`) → customize step, insert optional middle step, force-skip optional base step → save → verify Library chips & search → verify Cook/Shop variant switching & optional step checkbox collapsing/recalculating times & ingredients → add both base and variant to a Meal and Global Grocery List → verify Prep Plan & live checkmarks → delete variant and confirm clean pruning.
   - Real-browser verification (Chrome DevTools MCP): `0px` layout shift check via `getBoundingClientRect`, zero black button fills, desktop & mobile viewports, keyboard navigation, contrast, and zero console errors.
