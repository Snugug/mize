# Recipe Variants & Optional Steps — Design Specification

**Date:** 2026-12-25
**Status:** Draft for review
**Scope:** Embedded step-level recipe variants and first-class optional steps across Mize's Recipe Library, Cook/Shop views, Recipe Editor, Meals & Prep Plan, Global Grocery List, `.mizerecipe` sharing, and P2P sync.

---

## 1. Overview & Goals

Enable Mize recipes to define **variants** (e.g., *Vanilla Ice Cream* with *Coffee* and *Strawberry* variants, or *Sourdough Focaccia* with *Rosemary & Garlic* and *Caramelized Onion*) and **optional steps** (e.g., an optional *Chocolate Chip Filling* step on *Coffee*, or an optional *Garlic Herb Dipping Oil* step on *Sourdough Focaccia* that *Caramelized Onion* force-skips):

1. **Single source of truth for shared steps:** A variant stores only its deltas against the base recipe's `groups[]` — unchanged steps inherit automatically so refining a base step updates every variant that inherits it.
2. **Full step-level flexibility per variant:** A variant can override any base step's title, ingredients, procedure, times, make-ahead spec, or `optional` flag; **force-skip** any base step (required or optional); insert new variant-only steps before or after any base step; and merge additional equipment (e.g., `Blender` for Strawberry).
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

export interface RecipeVariantStepOverride {
  title?: string;
  ingredients?: IngredientItem[];
  procedure?: string;
  times?: GroupTimes;
  makeAhead?: MakeAheadSpec;
  optional?: boolean;
}

export interface RecipeVariantInsertedStep {
  /** Base group ID to insert after, or null to insert before the first base step. */
  afterGroupId: string | null;
  group: RecipeGroup;
}

export interface RecipeVariant {
  id: string;
  name: string;
  /** Extra equipment merged (case-insensitively deduped) with base recipe equipment. */
  equipment?: string[];
  /** Per-base-step overrides keyed by base RecipeGroup.id. */
  overrides: Record<string, RecipeVariantStepOverride>;
  /** Base RecipeGroup.ids force-skipped by this variant (omitted entirely, even if optional). */
  skippedGroupIds: string[];
  /** Additional steps inserted relative to base step anchors. */
  insertedGroups: RecipeVariantInsertedStep[];
}
```

- `RecipeRecord` gains `variants?: RecipeVariant[]`.
- `RecipeDraftRecord` gains `variants?: RecipeVariant[]`.
- No IndexedDB schema version bump is required because `recipes`, `drafts`, `sessions`, `meals`, and `grocery` already store structured JS objects keyed by `id`/`key`.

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

### 2.3 Composite Entry Key

Define pure key helpers in `src/lib/recipe/variants.ts`:

```ts
export const VARIANT_KEY_SEP = '::';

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
```

- When `variantId` is omitted, `recipeEntryKey(recipeId)` returns `recipeId` verbatim — 100% backwards-compatible with every existing Meal, Grocery List, Cook Session (`recipe:<id>`, `meal:<mealId>:<id>`), and Prep Plan override key (`<recipeId>:<groupId>`).
- For a variant entry, session keys become `recipe:<recipeId>::<variantId>` and `meal:<mealId>:<recipeId>::<variantId>`, and Prep Plan task IDs become `<recipeId>::<variantId>:<groupId>`. Because UUIDs and variant IDs contain only `[a-z0-9-]`, `::` and `:` never collide; task ID parsing uses a dedicated `parsePlanTaskId(taskId)` helper splitting on the final `:` (`lastIndexOf(':')`) rather than `split(':')[0]`.

---

## 3. Pure Resolution & Invariants (`src/lib/recipe/variants.ts`)

### 3.1 `resolveRecipeVariant`

```ts
export interface ResolvedRecipeVariant {
  /** Effective RecipeRecord containing only INCLUDED steps (for Shop, Hero metadata, Planner). */
  activeRecipe: RecipeRecord;
  /** All steps for this variant, including excluded optional steps (for CookTable header toggles). */
  allGroups: RecipeGroup[];
  /** Resolved variant object, or undefined when viewing the base recipe or when variantId is stale. */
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
1. Look up `variant = variantId ? base.variants?.find(v => v.id === variantId) : undefined`. If `variantId` is unknown/deleted, gracefully fall back to the base recipe (`variant: undefined`).
2. Build `allGroups`:
   - Start with any `insertedGroups` whose `afterGroupId === null` (in array order).
   - For each `baseGroup` in `base.groups`:
     - If `baseGroup.id` is **not** in `variant.skippedGroupIds`:
       - If `variant.overrides[baseGroup.id]` exists, merge overridden fields (`title`, `ingredients`, `procedure`, `times`, `makeAhead`, `optional`) onto `baseGroup` preserving `baseGroup.id`.
       - Otherwise include `baseGroup` unchanged.
     - Append any `insertedGroups` whose `afterGroupId === baseGroup.id` (in array order).
   - Any orphaned `insertedGroups` whose `afterGroupId` no longer matches a base group are appended at the end so user content is never silently lost.
3. Build `activeGroups`: filter `allGroups` removing any group where `Boolean(g.optional) && excludedSet.has(g.id)`. (Non-optional groups can never be excluded by `excludedOptionalGroupIds`.)
4. Merge `variant.equipment` into `base.equipment`, preserving base order and deduplicating case-insensitively.
5. Return `activeRecipe = { ...base, groups: activeGroups, equipment: mergedEquipment }`, `allGroups`, `variant`, and `displayName = variant ? "${base.name} · ${variant.name}" : base.name`.

### 3.2 Base-Step Mutation Invariants

When editing the base recipe in `RecipeEditorController`:
- **Removing a base step (`groupId`)**:
  - Delete `overrides[groupId]` from every variant.
  - Remove `groupId` from `skippedGroupIds` on every variant.
  - Re-anchor any `insertedGroups` with `afterGroupId === groupId` to the preceding base step's ID (or `null` if the deleted step was index 0).
- **Reordering base steps**: Anchors are by `baseGroup.id` (not numeric index), so overrides, skips, and insertions follow their anchored steps automatically.
- **Deleting a variant**: Any existing Meal or Grocery entry referencing a deleted `variantId` gracefully resolves to the base recipe (or is pruned cleanly when the meal/grocery list is next mutated).

### 3.3 Library Search Helper

`matchesVariantQuery(recipe: RecipeRecord, q: string): boolean` checks every variant's `name`, `equipment`, overridden `title` / `procedure` / `ingredients[].raw`, and inserted `group.title` / `group.procedure` / `group.ingredients[].raw`.

---

## 4. UI Architecture & Interaction Design

All UI components adhere to Mize's 1970s Band & Spine palette, `.agents/rules/ui-no-black-buttons.md`, `ui-layout-stability`, `ui-show-dont-tell`, WCAG 2.1/2.2 AA, and the `<= 350` LOC source file cap.

### 4.1 Routing (`src/lib/state/routes.ts`)
- Extend `recipe-detail` and `recipe-edit` routes with optional `variantId?: string` parsed from `?v=<variantId>`:
  - `/recipe/<id>` → base recipe
  - `/recipe/<id>?v=<variantId>` → variant selected
  - `/recipe/<id>?mode=shop&v=<variantId>` → Shop mode for that variant
  - `/recipe/<id>/edit?v=<variantId>` → opens the Recipe Editor directly on that variant
- Extend `meal-detail` route `?r=<entryKey>` so deep-linking a dish inside a meal works for both base recipes and variants.

### 4.2 Library View (`src/views/LibraryView.svelte`, `src/components/recipe/RecipeCard.svelte`)
- `LibraryView.svelte` includes `matchesVariantQuery(r, q)` in `matchesQuery`.
- In `RecipeCard.svelte`, **only when `recipe.variants?.length > 0`**, render a full-width wrapping chip row (`grid-column: 1 / -1; position: relative; z-index: 1;` inside `.card-top-inner`) containing direct `<a href={href('/recipe/' + recipe.id + '?v=' + encodeURIComponent(v.id))}>` chips for every variant:
  - No `"N variants"` label or counter badge — showing the chips directly communicates variants.
  - No truncation or `+N` hiding — all variants wrap cleanly.
  - Clicking anywhere else on the card opens the base recipe via the existing stretched `.card-title a::after` link.

### 4.3 Shared `VariantPicker.svelte` (`src/components/recipe/VariantPicker.svelte`)
- Renders a wrapping `role="group"` of mutually exclusive `<button type="button" aria-pressed={active}>` pills (every item visible in full — no `⋯` overflow menu, no horizontal scroll, no truncation), plus an optional `trailing` Svelte snippet that flows in the same `display: flex; flex-wrap: wrap; align-items: center;` container (via `display: contents` on the inner `role="group"` wrapper).
- **Unified geometry:** `--vpick-h: 2.2rem` desktop / `2.5rem` coarse/mobile, `line-height: 1`, transparent/fixed-width borders so switching active state produces `0px` shift.
- **Two tones (zero black button fills, zero redundant underlines on filled pills):**
  - `tone="dark"` (Recipe Hero): transparent outlined inactive pills (`--spine-border`, `--spine-muted`), Harvest Gold filled active pill (`--spine-gold` fill, `--spine-bg` text — no bottom underline).
  - `tone="light"` (Recipe Editor): warm cream outlined inactive pills (`--surface`, `--border`, `--ink-muted`), Mize burnt-orange filled active pill (`--accent` fill, `--accent-ink` text).

### 4.4 Recipe View (`src/views/RecipeView.svelte`, `src/components/recipe/RecipeHero.svelte`, `CookTable.svelte`, `CookTableRow.svelte`)
- **RecipeHero**: When `variants.length > 0`, renders `<VariantPicker tone="dark" />` inside a `.variant-strip` footer (`--spine-surface`, top border `--spine-border`) containing `[recipe.name, ...variants.map(v => v.name)]`. No `"Base"` label, no `"Variant:"` prose.
- **Hero Metadata & Shop Tab**: Driven by `resolved.activeRecipe`, so switching variants or toggling an optional step immediately updates Total Time, Active/Inactive/Rest badges, Equipment, and Shop ingredients.
- **CookTable & CookTableRow**:
  - Zero `"Variant Step"`, `"Added Step"`, or `"Show Base Diff"` chrome.
  - **Optional Step Checkbox (`1 · Checkbox`)**: For any group with `group.optional === true`, render Mize's native flat checkbox directly before the step title inside `.step-head-row` (`checked={!excluded}`, `title={excluded ? 'Include optional step' : 'Skip optional step'}` — no extra `"Optional"` or `"Included"` text).
  - Unchecking collapses that `<tbody>` cleanly to its header row (strikethrough muted title, times hidden while excluded), persists `excludedOptionalGroupIds` to the session (or Meal/Grocery entry when linked/embedded), and removes its ingredients from Shop/Grocery and its tasks from Meal Prep Plan.
  - Checking it back on restores the step body, times, ingredients, and prep tasks immediately.
- **Hero Actions (`RecipeHeroActions.svelte`)**:
  - `AddToMealPopover` receives `{ recipeId, variantId, scale, excludedOptionalGroupIds }`.
  - Global Grocery toggle button targets `recipeEntryKey(recipeId, variantId)` and carries `excludedOptionalGroupIds`.
  - Edit button navigates to `/recipe/${recipeId}/edit` (or `/recipe/${recipeId}/edit?v=${variantId}` to land directly on the variant being viewed).

### 4.5 Recipe Editor (`src/views/RecipeEditorView.svelte`, `VariantEditorBar.svelte`, `InheritedGroupCard.svelte`, `GroupEditor.svelte`, `recipe-editor.svelte.ts`)
- **VariantEditorBar.svelte** (sits between `RecipeMetaForm` and `.groups-stack`):
  - Renders `<VariantPicker tone="light" />` with `trailing` actions (`margin-inline-start: auto`):
    - **Variant Details** icon button (`tune` icon, `title="Variant details"`): visible when a variant is active, reserved via `visibility: hidden` when viewing the base recipe (`0px` shift).
    - **`+ Variant`** button (`plus` icon + `Variant`, exact `--vpick-h` height and `line-height: 1` matching the pills and `tune` button).
  - Single row when everything fits; when variants wrap, earlier rows use full width and `[tune] [+ Variant]` stays pinned bottom-right.
  - **Add Variant Dialog** (Mize's `Dialog.svelte`): `Variant Name` (required, auto-focused, Enter submits) + `Extra Equipment` (optional) + `Cancel` / `Add Variant`. Zero page layout shift.
  - **Variant Details Dialog** (Mize's `Dialog.svelte`): live editable `Variant Name`, `Extra Equipment`, and `Delete` with inline `Confirm Delete` / `Keep` + `Done`. Zero page layout shift.
- **Optional Step Checkbox in `GroupEditor.svelte`**:
  - Clean Mize flat checkbox `☐ Optional` in `.step-card-head` beside the title input (works on base steps, customized variant steps, and inserted variant steps).
  - Supports optional `accent?: 'override' | 'inserted'` (subtle `inset 4px 0 0` left bar in `--accent` or `--active-time-soft`), `showReorder`, `allowRemove`, and `headerExtra` snippet (used for the `reset` icon button on customized base steps).
- **Inherited Base Steps (`InheritedGroupCard.svelte`)**:
  - Compact dashed-border card showing step title, time badges (when not skipped), and icon-only buttons with hover `title`:
    - When active: `edit` (`title="Customize step"` — clones base step into `variant.overrides[id]` and expands into `GroupEditor`) and `eye-off` (`title="Skip step"` — force-skips base step via `skippedGroupIds`).
    - When skipped: dimmed strikethrough title and `eye` (`title="Restore step"`).
  - Slim `+ Insert Step` dividers between base steps insert a variant-only step anchored after that base step; the bottom `+ Add Step` button appends after the last base step when editing a variant.

---

## 5. Meals, Prep Plan & Global Grocery Integration

### 5.1 Meals & Prep Plan
- **Adding dishes:**
  - `AddToMealPopover`: checks membership and toggles by `recipeEntryKey(recipeId, variantId)`, storing `variantId` and `excludedOptionalGroupIds` on newly added `MealRecipeEntry` items.
  - `AddRecipesDialog`: lists each recipe; when a recipe has variants, renders indented child checkbox rows for each variant beneath the base recipe row so users can select *Vanilla Ice Cream*, *Coffee*, or both independently (search filter matches variant names too).
- **`MealDetailView.svelte` & `MealSessionsController`**:
  - Resolve every `MealRecipeEntry` via `resolveRecipeVariant(baseRecipe, entry.variantId, entry.excludedOptionalGroupIds)`.
  - Key dish tabs (`MealRailDishes`), cook sessions (`meal:${meal.id}:${ek}`), and step progress counts by `ek = recipeEntryKey(entry.recipeId, entry.variantId)`.
  - Dish label displays `resolved.displayName` (`Vanilla Ice Cream` vs `Vanilla Ice Cream · Coffee`).
  - Embedded `RecipeView` receives `variantId={entry.variantId}`, `controlledExcludedOptionalIds={entry.excludedOptionalGroupIds ?? []}`, and `onControlledExcludedOptionalChange` so toggling an optional step inside a Meal persists directly to `meal.items` and immediately updates **Meal Shop**, **Global Grocery** (if included), and **Prep Plan**.
- **Prep Plan (`src/lib/planner/extract.ts`, `solver.ts`, `mutations.ts`)**:
  - `buildPrepPlan` accepts resolved `{ entryKey, displayName, recipe: resolved.activeRecipe, scale }` items.
  - `analyzeRecipeSteps` uses `entryKey` for task IDs (`${entryKey}:${group.id}`) and `displayName` for `recipeName` so two variants of the same recipe produce distinct, non-colliding tasks with accurate variant times, equipment, and optional-step exclusions. `MealDetailView` uses `parsePlanTaskId(taskId)` when resolving the target resolved recipe for `setMealOverride`.
  - `pruneMealPlan` validates overrides against active `entryKey:groupId` task IDs.

### 5.2 Global Grocery List & Live Checkmarks
- **`src/lib/grocery/model.ts` & `src/lib/grocery/aggregate.ts`**:
  - `GrocerySourceRef` updates to:
    ```ts
    export type GrocerySourceRef =
      | { kind: 'meal-recipe'; mealId: string; entryKey: string }
      | { kind: 'standalone-recipe'; entryKey: string }
      | { kind: 'extra' };
    ```
  - `buildMealContributions` and `buildGlobalContributions` resolve every `MealRecipeEntry` and `GroceryRecipeEntry` through `resolveRecipeVariant(base, entry.variantId, entry.excludedOptionalGroupIds)`.
  - Source labels use `resolved.displayName` (and `${resolved.displayName} (${meal.name})` in Global Grocery).
  - `buildRecipeFilterOptions` keys filter options by `entryKey` so users can filter Global Grocery specifically to *Vanilla Ice Cream · Coffee* or *Vanilla Ice Cream*.
- **`src/lib/state/grocery.svelte.ts` & `grocery-links.svelte.ts`**:
  - Standalone grocery lookup/toggle/scale/optional-exclusion operations match by `recipeEntryKey(recipeId, variantId)`.
  - Toggling an optional step on a standalone recipe that is in the Global Grocery List updates `entry.excludedOptionalGroupIds` on the grocery entry (mirroring back to the recipe session) and prunes any `checkedShopKeys` for ingredients no longer present.
  - Live checkmark toggling (`toggleLinkedShopItem`, `toggleRecipeShopKey`, `resetRecipeShopKeys`) targets the exact `entryKey` so checking off `coffee beans` on *Coffee* never interferes with *Vanilla Ice Cream*.

---

## 6. Sharing, Sync & Backwards Compatibility

- **`.mizerecipe` sharing (`src/lib/recipe/share.ts`)**:
  - `packSingleRecipe` automatically includes `recipe.variants` and `group.optional` inside the single `RecipeRecord`.
  - `parseMizeRecipeFile` preserves `variants` and `optional` while regenerating fresh UUIDs for base groups, ingredients, and inserted groups (remapping `overrides`, `skippedGroupIds`, and `insertedGroups[].afterGroupId` to the new base group IDs so imported `.mizerecipe` files stay internally consistent!).
- **P2P Sync & `.recipebook` Backup (`src/lib/sync/validate.ts`)**:
  - `isValidRecipe` remains backwards-compatible with existing v1 archives; add a `sanitizeRecipe` pass (or validate `variants` structure defensively: valid `id`/`name`, sanitized `equipment`, sanitized `overrides` / `skippedGroupIds` / `insertedGroups`, boolean `optional`).
  - `sanitizeMeal` and `sanitizeGroceryList` preserve optional `variantId` (non-empty string) and `excludedOptionalGroupIds` (deduped string list), and deduplicate entries by `recipeEntryKey(raw.recipeId, variantId)` instead of `recipeId` alone.
- **Zero migration burden:** Existing recipes, meals, grocery lists, sessions, and archives without `variants`, `optional`, `variantId`, or `excludedOptionalGroupIds` load and sync unchanged.

---

## 7. Modularity, Accessibility & Performance

- **File-size budget (`<= 350 LOC` per non-test source file):**
  - Keep variant resolution & key helpers in a dedicated `src/lib/recipe/variants.ts`.
  - Keep variant editor UI split into focused components: `VariantPicker.svelte`, `VariantEditorBar.svelte`, `InheritedGroupCard.svelte`, and extract variant mutation methods into a dedicated helper `src/lib/state/recipe-editor-variants.ts` so `recipe-editor.svelte.ts` stays well under 350 lines.
  - Extract any growing sections of `RecipeEditorView.svelte` (e.g., variant step list rendering into `VariantStepsEditor.svelte`) so no file crosses 350 LOC.
- **Accessibility (WCAG 2.1/2.2 AA):**
  - `VariantPicker`: `role="group"` with descriptive `aria-label`, native `<button type="button" aria-pressed>`, full keyboard operability, Mize's dual focus ring (`>= 12:1`), `>= 40px` touch targets on coarse pointers.
  - Optional step checkboxes: real `<input type="checkbox">` wrapped in `<label>` with accessible names (`Include optional step <title>`), native Space/click toggling.
  - `Add Variant` / `Variant Details`: Mize's native `<dialog closedby="any">` via `Dialog.svelte` with focus management & restoration.
- **Performance & Layout Stability:**
  - `resolveRecipeVariant` is pure, `$derived`-memoized, and O(steps), adding negligible work per render.
  - Zero vertical or horizontal layout shift on hover, focus, active variant switch, optional checkbox toggle (steps above never move; header row height stays constant), or opening Add/Details dialogs.

---

## 8. Testing & Verification Plan

1. **Unit Tests (`tests/unit/`):**
   - `variants.test.ts`: `resolveRecipeVariant` (base passthrough, step override merging, force-skipping required & optional base steps, leading/middle/trailing insertions, orphaned anchor fallback, case-insensitive equipment merge, optional step exclusion filtering, unknown `variantId` fallback, `matchesVariantQuery`, `recipeEntryKey`/`parseRecipeEntryKey`).
   - `share.test.ts`: `.mizerecipe` round-trip with variants & optional steps, verifying base group ID regeneration properly remaps `overrides`, `skippedGroupIds`, and `insertedGroups[].afterGroupId`.
   - `validate.test.ts`: defensive sanitization of `variants`, `optional`, `variantId`, `excludedOptionalGroupIds`, and composite-key deduplication in meals and grocery lists.
   - `grocery` & `planner` unit tests: two variants of the same recipe in one meal/grocery list, independent scales, optional step exclusion removing ingredients and prep tasks, live checkmark isolation between base and variant.
2. **Integration Tests (`tests/integration/`):**
   - IndexedDB persistence & draft auto-save/restore with variants and optional steps.
3. **E2E & Real-Browser Audit (`tests/e2e/recipe-variants.spec.ts` + Chrome DevTools MCP):**
   - Full round-trip: create recipe with an optional step → add named variants (`Coffee`, `Strawberry`) → customize step, insert optional middle step, force-skip optional base step → save → verify Library chips & search → verify Cook/Shop variant switching & optional step checkbox collapsing/recalculating times & ingredients → add both base and variant to a Meal and Global Grocery List → verify Prep Plan & live checkmarks.
   - Real-browser bounding-box audit (`0px` shift on variant switching, 0→1 variant dialog open, and optional toggle) plus desktop & mobile viewport + keyboard/a11y checks.
