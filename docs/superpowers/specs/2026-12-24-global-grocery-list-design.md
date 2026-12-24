# Global Grocery List & Recipe Filtering — Design Specification

**Date:** 2026-12-24
**Status:** Revised after critic review (Round 5)
**Scope:** Top-level Global Grocery List (`/grocery`) collecting included meals, standalone recipes, and ad-hoc manual items; live per-source linked checkmarks across global, meal, and recipe shop lists; shared multi-select recipe filtering on both Meal Grocery List and Global Grocery List; full IndexedDB v4 persistence, P2P sync, and `.recipebook` backup support.

---

## 1. Goals & Constraints

- **Global Grocery List (`/grocery`):** A first-class top-level view reachable from primary navigation (`AppNav` → **Groceries**) that collects:
  - All recipes from meals toggled into the global grocery list (`meal.includeInGroceryList === true`) — updating live whenever recipes are added, removed, or rescaled in those meals.
  - Individual recipes explicitly added to the global grocery list (`grocery.recipes`), each with its own adjustable scale.
  - Free-form manual items (`grocery.manualItems`) stored as literal text (not NLP-parsed, so non-food items like `"3-pack sponges"` or `"paper towels"` stay intact).
- **Per-source linked checkmarks (Approach 1):**
  - Checkmarks across the Global Grocery List, Meal Grocery Lists, and Recipe Shop tabs are all live-linked through per-source ownership (`MealRecipeEntry.checkedShopKeys`, `GroceryRecipeEntry.checkedShopKeys`, `ManualGroceryItem.checked`).
  - Checking or unchecking an ingredient affects only the visible contributing sources that actually use that ingredient for the current view/filter.
  - Removing a meal from the global list preserves other meals' checkmarks; adding a new recipe or meal that needs an already-bought ingredient (e.g., more butter) accurately shows only the newly needed remaining quantity instead of falsely marking it bought.
- **Recipe filter on both Meal Grocery List and Global Grocery List:**
  - Shared multi-select `RecipeFilterPopover` allows picking one or more recipes (plus `"Other"` on the Global Grocery List when manual items exist).
  - Active filters recalculate aggregated quantities to show only the amounts needed for the selected recipes and scope checkbox toggles and reset actions to those selected sources.
- **Full Sync & Backup:**
  - Everything in the global grocery list — meal inclusion flags, per-entry checkmarks, standalone recipes & scales, and manual items — syncs via WebRTC P2P sync and `.recipebook` export/import while staying backwards-compatible with `version: 1` archives and older peers.
- **Platform & Engineering Constraints:**
  - 100% offline-first, zero new runtime dependencies; works cleanly on latest Chrome and iOS Safari.
  - Strict `<= 350` LOC cap per non-test source file.
  - Grounded in Mize's 1970s **Band & Spine** design language (`tokens.css`, `controls.css`), WCAG 2.2 AA accessible, zero layout shift on interactions, "Show, Don't Tell" minimal UI copy, modern web platform primitives (`popover="auto"`, CSS Anchor Positioning gated with `@supports (position-area: block-end)`), and real-browser verified.

---

## 2. Data Model, Persistence & Sync

### 2.1 Domain Types (`src/lib/types.ts`)

```ts
export interface MealRecipeEntry {
  recipeId: string;
  scale: number;
  addedAt: number;
  /** Per-recipe purchased canonical keys within this meal (falls back to legacy MealRecord.checkedShopKeys when absent). */
  checkedShopKeys?: string[];
}

export interface MealRecord {
  id: string;
  updatedAt: number;
  deletedAt?: number;
  name: string;
  serveDate?: string;
  serveTime?: string;
  items: MealRecipeEntry[];
  /** Legacy/summary checked keys kept synced as the set of keys checked across all meal recipes that use them. */
  checkedShopKeys: string[];
  includeInGroceryList?: boolean;
  plan?: MealPlanConfig;
}

export interface GroceryRecipeEntry {
  recipeId: string;
  scale: number;
  addedAt: number;
  checkedShopKeys: string[];
}

export interface ManualGroceryItem {
  id: string;
  text: string;
  checked: boolean;
  addedAt: number;
}

export interface GroceryListRecord {
  id: 'global';
  updatedAt: number;
  recipes: GroceryRecipeEntry[];
  manualItems: ManualGroceryItem[];
}
```

Sync & archive type extensions (remaining `version: 1` for backwards compatibility):

```ts
export interface SyncIndex {
  version: 1;
  recipes: Record<string, number>;
  meals: Record<string, number>;
  images: string[];
  groceryUpdatedAt?: number;
}

export interface ArchivePayload {
  version: 1;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: SerializedImageRecord[];
  grocery?: GroceryListRecord;
}

export interface MergeSummary {
  recipesMerged: number;
  mealsMerged: number;
  imagesMerged: number;
  groceryMerged?: boolean;
}
```

### 2.2 IndexedDB Schema, Monotonic Timestamps & Worker RPC

- Bump `DB_VERSION` in `src/lib/db/schema.ts` from `3` to `4`.
- Add `STORES.grocery = 'grocery'` with `{ keyPath: 'id', indexes: {} }`. Existing `upgrade()` in `src/lib/db/idb.ts` automatically creates new object stores without affecting existing stores.
- Add `getGroceryList(): Promise<GroceryListRecord | undefined>` and `putGroceryList(grocery: GroceryListRecord): Promise<void>` in `src/lib/db/operations.ts` and bind them in `src/lib/db/client.ts` (`putGroceryList` with `isWrite = true`).
- To keep every source file `<= 350` LOC, move `mergeArchive` and `pruneOrphanImages` into `src/lib/db/maintenance.ts` and re-export them from `src/lib/db/operations.ts` so `WorkerAPI` and all callers remain unchanged.
- **Monotonic LWW timestamps:** Every mutation to `cookbook.grocery` and `saveMeal` / `toggleRecipeInMeal` sets `updatedAt = Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1)` so minor device clock skew never produces stale writes that lose on sync.
- **`mergeArchive` LWW rule:** Opens a transaction spanning `[STORES.recipes, STORES.meals, STORES.images, STORES.grocery]`. Only considers `input.grocery` when `input.grocery && input.grocery.updatedAt > 0` (so an untouched `EMPTY_GROCERY_LIST` with `updatedAt: 0` never overwrites or reports merged, while an explicitly emptied list with `updatedAt > 0` syncs normally). Merges when `!existing || input.grocery.updatedAt > existing.updatedAt`, setting `groceryMerged: true` only when the local record was updated (and `groceryMerged: false` otherwise).

### 2.3 Sync & `.recipebook` Archive Contract (`src/lib/sync/archive.ts`, `src/lib/sync/session.svelte.ts`)

- `buildIndex(recipes, meals, imageHashes, grocery?)` sets `groceryUpdatedAt: grocery.updatedAt` only when `grocery && grocery.updatedAt > 0`.
- `computeDelta(recipes, meals, localImageHashes, peerIndexText, grocery?)` includes `grocery` in `DeltaResult` only when `grocery && grocery.updatedAt > 0` and `!(typeof peer.groceryUpdatedAt === 'number' && peer.groceryUpdatedAt >= grocery.updatedAt)`.
- `packArchive({ recipes, meals, images, grocery })` includes `grocery` only when `grocery && grocery.updatedAt > 0`.
- `readArchive(text)` validates and sanitizes `parsed.grocery` and `parsed.meals`:
  - `sanitizeGroceryList`: requires `id === 'global'`, finite `updatedAt > 0`, array `recipes`, array `manualItems`. Sanitizes `recipes` (valid UUID `recipeId`, positive finite `scale <= 20`, finite `addedAt`, string-only `checkedShopKeys`, deduplicated by `recipeId` keeping highest `addedAt`) and `manualItems` (non-empty string `id`, non-empty trimmed `text`, boolean `checked`, finite `addedAt`, deduplicated by `id`).
  - `sanitizeMeal`: spreads `...meal` to preserve `serveDate`, `serveTime`, `plan`, and `deletedAt`; filters `meal.checkedShopKeys` to strings; deletes `includeInGroceryList` (`delete copy.includeInGroceryList`) when non-boolean so no `undefined` own property is stored in IDB; explicitly constructs sanitized & deduplicated `MealRecipeEntry` objects (valid UUID `recipeId`, positive finite `scale <= 20`, finite `addedAt`, and string-only `checkedShopKeys` only when `Array.isArray(item.checkedShopKeys)`).
- `SyncDialog.svelte` renders `{#if syncState.summary.groceryMerged} · grocery list{/if}` **before** `" updated"` (e.g., `1 recipes · 1 meals · 0 photos · grocery list updated`).

---

## 3. Linked Checkmark & Aggregation Semantics (`src/lib/grocery/`)

### 3.1 Per-Source Ownership & Legacy Meal Fallback (`src/lib/grocery/model.ts`)

- `EMPTY_GROCERY_LIST`: `{ id: 'global', updatedAt: 0, recipes: [], manualItems: [] }`.
- `getIngredientKey(item: IngredientItem): string`: returns `item.canonicalKey || item.raw.toLowerCase()`.
- `getRecipeCanonicalKeys(recipe: RecipeRecord): Set<string>`: returns every non-empty `getIngredientKey(item)` across all groups of `recipe` (matching `aggregateIngredients`).
- `getMealEntryCheckedKeys(meal: MealRecord, entry: MealRecipeEntry, recipe?: RecipeRecord): string[]`:
  - If `Array.isArray(entry.checkedShopKeys)`, returns `entry.checkedShopKeys.filter((k) => typeof k === 'string')`.
  - Otherwise (legacy meal saved before per-entry keys), falls back to `meal.checkedShopKeys` intersected with `getRecipeCanonicalKeys(recipe)` when `recipe` is available (or `[...meal.checkedShopKeys]` if `recipe` is unavailable).
- `materializeMealCheckedKeys(meal: MealRecord, recipeMap: Map<string, RecipeRecord>): MealRecord`: ensures every `MealRecipeEntry` has an explicit `checkedShopKeys: string[]` before mutating.
- `recomputeMealSummaryCheckedKeys(meal: MealRecord, recipeMap: Map<string, RecipeRecord>): string[]`: computes the canonical keys across `meal.items` where **every** meal entry whose recipe contains that key has it checked, keeping `meal.checkedShopKeys` accurate for backwards compatibility.
- **No cross-recipe key pollution:** When `applyMealShopToggle(meal, key, targetRecipeIds, checked, recipeMap)` sets `checked === true`, it ONLY adds `key` to targeted entries whose recipe actually contains `key` (`getRecipeCanonicalKeys(recipe).has(key)`). When `checked === false`, it removes `key` from all targeted entries.
- When a recipe is added to or removed from a meal (`MealDetailView`, `toggleRecipeInMeal`, `createMealWithRecipe`), existing legacy entries are materialized first, any newly added `MealRecipeEntry` is initialized with `checkedShopKeys: []`, and `meal.checkedShopKeys` is recomputed via `recomputeMealSummaryCheckedKeys` on **both** addition and removal so legacy summary keys stay accurate for older peers.

### 3.2 Partial-Check Aggregation (`src/lib/grocery/aggregate.ts`)

Each recipe contribution in either Meal Grocery List or Global Grocery List is represented as:

```ts
export type GrocerySourceRef =
  | { kind: 'meal-recipe'; mealId: string; recipeId: string }
  | { kind: 'standalone-recipe'; recipeId: string };

export interface GroceryContribution {
  ref: GrocerySourceRef;
  recipeId: string;
  recipeName: string;
  sourceLabel: string;
  scale: number;
  ingredients: IngredientItem[];
  checkedShopKeys: string[];
}

export interface LinkedShopItem extends AggregatedIngredient {
  checked: boolean;
  partial: boolean;
  /** Source labels that already have this ingredient checked (non-empty only when partial === true). */
  checkedSources: string[];
  /** Contributing refs currently visible for this row. */
  contributorRefs: GrocerySourceRef[];
  /** Unchecked contributing refs currently visible for this row. */
  uncheckedRefs: GrocerySourceRef[];
}
```

- **Source labels (unconditional):**
  - In **Meal Grocery List**: `sourceLabel = recipe.name`.
  - In **Global Grocery List**:
    - Standalone recipe: `sourceLabel = recipe.name`.
    - Recipe inside an included meal: always `"${recipe.name} (${meal.name})"` so both recipe and meal attribution are unambiguous.
- **Row calculation (`buildLinkedShopItems(contributions)`):**
  1. Run `aggregateIngredients` over all `contributions` (passing `recipeName: c.sourceLabel`) to establish canonical keys and a **stable row order** (toggling checkboxes never reorders rows).
  2. For each `canonicalKey`, find all contributions `S_all` that contain `canonicalKey`, and partition into `S_checked` and `S_unchecked`.
  3. Determine display & toggle state:
     - **All checked (`S_unchecked.length === 0`)**: `checked = true`, `partial = false`, full combined amount & sources across `S_all`, `checkedSources = []`. Toggling **unchecks** `canonicalKey` on all `S_all`.
     - **None checked (`S_checked.length === 0`)**: `checked = false`, `partial = false`, full combined amount & sources across `S_all`, `checkedSources = []`. Toggling **checks** `canonicalKey` on all `S_all`.
     - **Partially checked (`S_checked.length > 0 && S_unchecked.length > 0`)**: `checked = false`, `partial = true`. Re-aggregate **only `S_unchecked`** (filtering their ingredients to `key === canonicalKey`) so `amountSummary`, `segments`, `alternatives`, `displayName`, and `sources` show **only what remains to buy**; populate `checkedSources` with the unique `sourceLabel`s of `S_checked`. Toggling **checks** `canonicalKey` on `S_unchecked` (completing the row).
- **Duplicate recipe in both standalone + included meal:**
  - Treated as two distinct `GroceryContribution`s (e.g., making Pasta Tuesday standalone at 1× and Sunday in Dinner meal at 2× sums to 3× in Global).
  - Filtering by `recipeId` selects all contributions matching that `recipeId`.

### 3.3 Recipe Shop Tab (`/recipe/:id?mode=shop`) Linking & Scale Sync

On standalone `RecipeView` (`embedded === false`):
1. **Standalone in global list** (`grocery.recipes` contains `recipeId` as `standaloneEntry`):
   - **Scale:** `activeScale = controlledScale ?? standaloneEntry?.scale ?? scale`. Editing scale on `RecipeView` updates `standaloneEntry.scale` (passing `{ mirrorSession: false }` since `persistSession(next)` already writes the full session) + `CookSessionRecord`, AND editing scale on `/grocery` (`setGroceryRecipeScale`) mirrors the new scale to `CookSessionRecord('recipe:${recipeId}')` via the shared per-key serialized session queue (preserving cook progress) so both views always stay in sync.
   - **Checkmarks:** Shop tab reads/writes `standaloneEntry.checkedShopKeys` directly and mirrors changes to `CookSessionRecord('recipe:${recipeId}')` via the shared per-key serialized session queue.
2. **Not standalone, but in >= 1 included meal** (`meal.includeInGroceryList === true` and `meal.items` contains `recipeId`):
   - Shop tab links to those included meals' `MealRecipeEntry.checkedShopKeys` for `recipeId` (a key is checked when every included meal entry for `recipeId` has it checked; toggling computes current state directly from live meal state and updates all included meal entries for `recipeId` containing that key).
   - **No local session pollution:** Toggling or resetting a meal-only linked recipe does **not** mirror meal checkmarks into standalone `CookSessionRecord('recipe:${recipeId}')`, so un-including the meal never leaves ghost checkmarks on the standalone recipe.
3. **Not in the global list at all**:
   - Shop tab reads/writes local `CookSessionRecord('recipe:${recipeId}')` as today.
4. **Adding / Removing standalone recipe (from `RecipeView` OR `/grocery` `AddRecipesDialog`):**
   - **Add (`addRecipeToGroceryList(recipeId, scale?, seedCheckedKeys?)`)**:
     - If `!cookbook.ready`, awaits `ensureCookbookLoaded()` first so pre-load calls never overwrite persisted IDB state.
     - If `recipeId` is already in `>= 1` included meal, adding it standalone represents a **separate cooking occurrence** (consistent with Approach 1 & §3.2) and starts with `checkedShopKeys: []` unless `seedCheckedKeys` is explicitly provided by a non-meal-linked caller (`RecipeView` passes `undefined` when meal-linked so `addRecipeToGroceryList` owns the rule in one place).
     - Otherwise (not in any included meal), if `seedCheckedKeys` is omitted, reads `readRecipeSession(recipeId)` (chained onto the shared per-key session queue so any in-flight remove/mirror write finishes first) and seeds `checkedShopKeys` from `session.checkedShopKeys`; if `scale` is omitted, defaults to `session?.scale || 1`.
     - **Canonical-key sanitization:** Always deduplicates and intersects the seeded keys (whether sourced from `seedCheckedKeys` or `CookSessionRecord`) with `getRecipeCanonicalKeys(recipe)` when `recipe` is loaded so stale keys from edited recipes never leak into `grocery.recipes`.
     - **Race safety:** Any `await` (`ensureCookbookLoaded`, `readRecipeSession`) happens *before* snapshotting and mutating `cookbook.grocery`; membership is re-checked synchronously after the `await` so rapid multi-select or double-clicks in `AddRecipesDialog` never drop or duplicate entries.
   - **Remove (`removeRecipeFromGroceryList(recipeId)`)**:
     - Awaits `ensureCookbookLoaded()` if `!cookbook.ready`, reads `entry` synchronously, removes it synchronously from `cookbook.grocery` via `saveGrocery(...)`, and queues `mirrorRecipeSession(recipeId, { scale: entry.scale, checkedShopKeys: [...entry.checkedShopKeys] })` (awaiting both promises before returning) so rapid multi-removals never drop edits and a rapid remove → re-add sees the mirrored session via `readRecipeSession`.
     - In `RecipeView.svelte`, when toggling an active `standaloneEntry` OFF, synchronously updates local `$state` (`scale = activeScale; checkedShopKeys = [...standaloneEntry.checkedShopKeys];`) before removing so UI does not snap back to stale mount-time local state or overwrite the copied-back IDB session on the next interaction.
5. **Shared serialized session queue, Cook-tab persistence & Reset button accuracy on `RecipeView`:**
   - A shared per-key serialized session queue (`readRecipeSession(recipeId)`, `writeRecipeSession(record)`, and `mirrorRecipeSession(recipeId, patch)`) in `src/lib/state/grocery-links.svelte.ts` serializes **all** reads/writes on `recipe:*` sessions — `RecipeView`'s mount `$effect` calls `readRecipeSession(recipeId)` whenever `!embedded && !sessionKeyOverride` (using `database.getSession(key)` only for `meal:*` embedded overrides), and `RecipeView.persistSession()` calls `writeRecipeSession(record)` for `recipe:*` keys instead of raw `database.putSession()`, eliminating any concurrent read-modify-write race between `mirrorRecipeSession`, `readRecipeSession`, and `persistSession`.
   - `persistSession()` writes `checkedShopKeys: standaloneEntry ? [...standaloneEntry.checkedShopKeys] : [...checkedShopKeys]` (never writing meal-only checkmarks into standalone session and never writing stale mount-time keys when standalone-linked).
   - `hasShopProgress` is computed as `shopItems.some((i) => effectiveCheckedSet.has(i.canonicalKey))` so edited recipes with removed ingredients never leave a ghost Reset button enabled.

### 3.4 Reset Scoping & Partial-Check Reset Availability

- **Reset enabled condition (CRITICAL):**
  - On **Meal Grocery List** (`ShopList`): Reset is enabled whenever ANY visible item is checked OR partial (`items.some((i) => checkedSet.has(i.canonicalKey) || (i.checkedSources?.length ?? 0) > 0)`).
  - On **Global Grocery List** (`GroceryView`): Reset is enabled whenever `linkedItems.some((i) => i.checked || i.partial) || (showManual && cookbook.grocery.manualItems.some((m) => m.checked))`.
- **Reset scope:**
  - **Meal Grocery List Reset**: unchecks only the currently visible (filtered) recipes' `checkedShopKeys` in that meal, then recomputes `meal.checkedShopKeys`.
  - **Global Grocery List Reset (`resetGlobalGroceryChecks(selectedFilterIds)`)**:
    - Explicitly branches on `const isFiltered = selectedFilterIds.length > 0;` and `const recipeIds = selectedFilterIds.filter((id) => id !== MANUAL_FILTER_ID);`:
      - Reset recipe/meal entries ONLY when `!isFiltered || recipeIds.length > 0` (passing `isFiltered ? new Set(recipeIds) : undefined` — so filtering to `['__manual__']` resets **zero** recipes/meals!).
      - Reset manual items ONLY when `!isFiltered || selectedFilterIds.includes(MANUAL_FILTER_ID)`.
    - **No spurious sync writes:** Only persists a meal (`saveMeal`) or `cookbook.grocery` (`putGroceryList`) if at least one checkmark on that record actually changed (avoiding gratuitous LWW `updatedAt` bumps on untouched meals).
    - Mirrors `checkedShopKeys: []` to `CookSessionRecord('recipe:${recipeId}')` (via serialized queue) for every standalone recipe whose `checkedShopKeys` was actually cleared.
  - **Recipe Shop Tab Reset**: unchecks all keys for that recipe's linked target (standalone entry + standalone session mirror, included meal entries for that recipe without touching standalone session, or local session).

---

## 4. UI, Navigation & Interaction Design

All new UI follows Mize's **Band & Spine** design tokens (`tokens.css` / `controls.css`), "Show, Don't Tell" copy minimalism, WCAG 2.2 AA contrast & keyboard navigation, and strict zero layout shift on hover/focus/toggle.

### 4.1 Primary Navigation & Routing

- **Route (`src/lib/state/routes.ts`):** Add `{ name: 'grocery' }` matching `/grocery`.
- **`src/App.svelte`:** Render `<GroceryView />` when `router.route.name === 'grocery'`.
- **`src/components/ui/AppNav.svelte`:** Add **Groceries** (`href('/grocery')`, `cart` icon, `aria-current={isGrocery ? 'page' : undefined}`) as the 3rd primary nav item after Recipes and Meals.
  - On desktop (`> 820px`), use `grid-template-columns: minmax(0, 1fr) 12px` on `.spine-rail`, tighten `.spine-core` inline padding to `0.2rem`, and set `.nav-item` to `padding: 0.45rem 0.1rem; font-size: 0.68rem; letter-spacing: 0.02em;` so `"GROCERIES"` fits cleanly inside `--spine-width` (`6.5rem`) even under wider fallback sans fonts without clipping or pushing `.spine-tri-stripe`.
  - Under `@media (max-width: 620px)`, tighten `.spine-core` padding/gap, scale `.brand` to `1.65rem`, replace the existing `@media (max-width: 480px)` icon-hiding rule with `@media (max-width: 520px)`, and tighten `.nav-item` font-size (`0.72rem`), letter-spacing (`0.02em`), and inline padding (`0.35rem`), with a further compact step at `@media (max-width: 420px)` (`.brand` `1.5rem`, `.spine-core` `gap: 0.2rem; padding-inline: 0.4rem`, `.nav-item` `padding-inline: 0.25rem; font-size: 0.7rem`) so Brand + 3 nav items (`Recipes`, `Meals`, `Groceries`) + Wake Lock + Sync fit comfortably with fallback font metrics across `375px–820px` with `>= 44px` touch height and `0px` horizontal overflow.

### 4.2 Icons (`src/components/ui/Icon.svelte`)

Bundle 2 additional offline Material Symbols Rounded SVGs from `@material-symbols/svg-400`:
- `'cart-add'` (`add_shopping_cart.svg`)
- `'filter'` (`filter_list.svg`)

### 4.3 Individual Recipe Inclusion (`src/components/recipe/RecipeHeroActions.svelte` + `src/views/RecipeView.svelte`)

- Extract `RecipeHeroActions.svelte` so `RecipeView.svelte` remains well below 350 LOC (`~295` LOC).
- Inside `RecipeHeroActions.svelte` (alongside `AddToMealPopover`, Favorite, Edit), render the Grocery List toggle icon button:
  - Off (`!inGlobalStandalone`): `<Icon name="cart-add" size={18} />`, `aria-pressed="false"`, `aria-label="Add to grocery list"`, `title="Add to grocery list"`.
  - On (`inGlobalStandalone`): `<Icon name="cart-filled" size={18} />`, highlighted with `--spine-gold-bright`, `aria-pressed="true"`, `aria-label="Remove from grocery list"`, `title="In grocery list"`.
  - Uses `.btn.btn-ghost.btn-icon` with identical box dimensions in both states (zero layout shift).

### 4.4 Meal Inclusion Toggle (`src/components/meal/MealHeader.svelte`, `src/views/MealsView.svelte`)

- **`MealHeader.svelte`** (used by `MealDetailView`):
  - Wrap the toggle button and `<MealDateTimeBar>` in a new `.meal-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; min-inline-size: 0; }` flex container (with `inline-size: 100%` at `@media (max-width: 600px)` matching `MealDateTimeBar`).
  - Render `<button type="button" class={['btn', 'btn-sm', 'grocery-toggle', includeInGroceryList && 'active']} aria-pressed={includeInGroceryList} aria-label="Include in global grocery list" title="Include in global grocery list">` with fixed text `"Groceries"` and `<Icon name={includeInGroceryList ? 'cart-filled' : 'cart-add'} size={16} />`.
  - Style `.grocery-toggle` with `min-block-size: 2.75rem`, fixed label & consistent `1.5px` border, `.btn.grocery-toggle.active` with `--spine-bg` / `--spine-ink`, and high-specificity `.btn.grocery-toggle.active:hover:not(:disabled)` (`background: var(--spine-surface); border-color: var(--spine-bg); color: var(--spine-gold-bright);`) so hover beats `controls.css` and never inverts contrast or shifts width.
- **`MealsView.svelte`**:
  - On each meal card's `.meal-actions`, add the same labeled `Groceries` toggle button (`aria-pressed={Boolean(meal.includeInGroceryList)}`, `aria-label={`Include ${meal.name} in global grocery list`}`, `title="Include in global grocery list"`) with identical `.btn.grocery-toggle.active` and `.btn.grocery-toggle.active:hover:not(:disabled)` styling, visually distinct from the icon-only Prep Plan, Meal Grocery List (`cart`), and Delete controls.

### 4.5 Shared Recipe Filter (`src/components/grocery/RecipeFilterPopover.svelte`)

- Multi-select popover following `modern-web-guidance` `viewport-aware-dropdowns` and strict zero layout shift:
  - Trigger button: `position: relative`, uses `.btn.btn-sm` (or explicit `@media (max-width: 719px), (pointer: coarse) { min-block-size: 2.75rem; }`), `popovertarget={popoverId}`, `popovertargetaction="toggle"`, `aria-expanded={open}` (NO `aria-haspopup`), explicit `anchor-name`, `<Icon name="filter" size={15} />`, `<span>Recipes</span>`, and `.caret`.
  - **Zero-shift count badge:** When `selected.length > 0`, render `.rf-badge` **out of flow** (`position: absolute; inset-block-start: -0.4rem; inset-inline-end: -0.4rem; pointer-events: none;`) on the trigger button so toggling `0 → 1` causes `0px` button resize or sibling shift!
  - Popover panel (`popover="auto"`, `position-anchor`):
    - Gate `inset: auto; margin: 0.35rem 0 0; position-area: block-end span-inline-end; position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;` inside `@supports (position-area: block-end)`.
    - Header row with `Recipes` heading + `"Clear"` button (`class="btn btn-ghost btn-sm"`, `disabled={selected.length === 0}`, `visibility: hidden` when disabled, `>= 2.75rem` on mobile/coarse pointers). Activating `"Clear"` moves focus to the first checkbox in `.rf-list` (falling back to the trigger button) so focus never drops to `document.body`.
    - Checklist `<div class="rf-list" role="group" aria-label="Filter by recipe">` with styled checkbox rows (`min-block-size: 2.5rem`; `>= 2.75rem` on mobile/coarse pointers).
- Both `MealShopSection` and `GroceryView` prune stale IDs from `selectedIds` whenever `filterOptions` changes.

### 4.6 Shared `ShopList.svelte` Enhancements

- Accept optional `barControls?: Snippet` rendered in `.shop-bar` (with `flex-wrap: wrap` so `375px` viewports never overflow).
- Accept optional `checkedSources?: string[]` on items (`ShopListItem = AggregatedIngredient & { checkedSources?: string[] }`).
  - Guard `.sources` rendering on `showSources && (item.sources.length > 0 || (item.checkedSources?.length ?? 0) > 0)`.
  - For partial items, render `<span class="checked-sources">{#if item.sources.length > 0}{' · '}{/if}<span aria-hidden="true">✓ </span><span class="sr-only">purchased for </span>{item.checkedSources.join(' · ')}</span>` preserving `--ink-faint` WCAG AA contrast (`>= 4.5:1`).
- Enable Reset button whenever `items.some((i) => checkedSet.has(i.canonicalKey) || (i.checkedSources?.length ?? 0) > 0)`.
- Accept optional `emptyText?: string` (default `'No ingredients.'`).

### 4.7 Global Grocery List View (`src/views/GroceryView.svelte`)

- **Header**: `<h1>Groceries</h1>` + `Add Recipes` button (disabled while `!cookbook.ready`; reuses `AddRecipesDialog` with `title="Add Recipes"`).
- **Sources Panel (`src/components/grocery/GrocerySourcesPanel.svelte`)**:
  - **Meals group** (shown whenever `cookbook.meals.length > 0`):
    - Chips for each included meal (`<a href={href(`/meal/${meal.id}?mode=shop`)}>{meal.name}</a>` + `×` button to un-include). Both chip links and `×` remove buttons enforce `>= 2.75rem` (`44px`) touch targets on `(max-width: 719px), (pointer: coarse)`.
    - Persistent `"Meals"` multi-select `popover="auto"` trigger (`class="btn btn-sm"`, `>= 2.75rem` on mobile/coarse pointers; always mounted whenever `cookbook.meals.length > 0` so toggling the last un-included meal NEVER unmounts the trigger/popover or drops keyboard focus!), gated with `@supports (position-area: block-end)`, listing all meals as checkboxes (`aria-expanded`, no `aria-haspopup`) with `min-block-size: 2.75rem` on `(max-width: 719px), (pointer: coarse)` for each popover `<label>` row.
  - **Recipes group** (shown when standalone `grocery.recipes` resolved entries exist):
    - Rows for each standalone recipe: link `<a href={href(`/recipe/${recipe.id}?mode=shop`)}>{recipe.name}</a>` (`display: inline-flex; align-items: center;` with `min-block-size: 2.75rem` on `(max-width: 719px), (pointer: coarse)`), inline multiplier `<input type="number" min="0.25" max="20" step="0.25">` with `font-size: max(1rem, 0.88rem)` (iOS Safari no-zoom guard), `min-block-size: 2.75rem` on mobile/coarse pointers, `onblur` recovery back to `String(entry.scale)` for empty/out-of-range edits, and `×` remove button (`>= 2.75rem` on mobile/coarse pointers).
- **Filter & Checklist (`ShopList` + `ManualItemsSection`)**:
  - Unified `.list-bar` with `RecipeFilterPopover` (when `filterOptions.length > 0`) and Reset button (enabled whenever any visible recipe item is checked/partial OR any visible manual item is checked; `visibility: hidden` when disabled for zero layout shift).
  - Render `<ShopList showBar={false} ... />` when `linkedItems.length > 0`.
  - Render `<ManualItemsSection />` with quick-add form (`placeholder="Add item"`, `aria-label="Add grocery item"`, submit disabled while `!cookbook.ready`) and manual item checklist (visible when `shouldShowManualItems(selectedFilterIds)`).
    - **Adding a manual item while a recipe-only filter is active:** `addManualGroceryItem` mutates `cookbook.grocery` synchronously before `await database.putGroceryList(...)`, and `handleAddManual` guards `if (!text.trim()) return;` before updating `cookbook.grocery` and appending `MANUAL_FILTER_ID` to `selectedFilterIds` (when `selectedFilterIds.length > 0 && !selectedFilterIds.includes(MANUAL_FILTER_ID)`) so the stale-ID pruning `$effect` already sees `MANUAL_FILTER_ID` in `filterOptions` and the newly added item appears immediately.
  - **Empty state guard:** Only render the empty message when `cookbook.ready && linkedItems.length === 0 && (!showManual || cookbook.grocery.manualItems.length === 0)` so there is no flash on initial IDB load and no stray `"No ingredients."` above manual items.

---

## 5. Error Handling & Edge Cases

- **Pre-load write protection**: `cookbook.svelte.ts` tracks only the *in-flight* `loadCookbook()` promise (`inFlightLoad`, cleared in `finally`) and exposes `ensureCookbookLoaded()` (`if (cookbook.ready) return; return inFlightLoad ?? loadCookbook();`). All grocery and meal-inclusion mutators (`addRecipeToGroceryList`, `removeRecipeFromGroceryList`, `setGroceryRecipeScale`, `setMealIncludedInGroceryList`, manual item mutations, `toggleLinkedShopItem`, `resetGlobalGroceryChecks`) await `ensureCookbookLoaded()` when `!cookbook.ready`, and `/grocery` disables `"Add Recipes"` and the manual quick-add submit button while `!cookbook.ready`, preventing pre-load writes from overwriting persisted IDB state while remaining cleanly resettable across reloads and tests.
- **Deleted recipes**: Missing/tombstoned recipes referenced by `grocery.recipes` or `meal.items` are skipped cleanly during rendering and pruned on the next grocery mutation **only when `cookbook.ready === true`** (preventing any pre-load write from wiping standalone recipes).
- **Deleted meals**: Tombstoned meals are excluded by `database.allMeals()`, immediately removing their groceries from `/grocery`.
- **Malformed sync/archive payloads**: `readArchive` sanitizes `grocery` and `meals` without failing valid data; untouched `updatedAt: 0` grocery objects never overwrite or falsely report merged.
- **Stale filter IDs**: Automatically pruned when recipes or manual items are removed.
- **Scale bounds**: Validated (`Number.isFinite(val) && val > 0 && val <= 20`, rounded to 2 decimals) with `onblur` recovery on inline inputs.

---

## 6. Architecture & File Breakdown (all `<= 350` LOC)

| File | Role |
|---|---|
| `src/lib/types.ts` | Add `GroceryRecipeEntry`, `ManualGroceryItem`, `GroceryListRecord`, `MealRecipeEntry.checkedShopKeys`, `MealRecord.includeInGroceryList`, optional sync/archive fields |
| `src/lib/db/schema.ts` | Bump `DB_VERSION = 4`, add `STORES.grocery` |
| `src/lib/db/maintenance.ts` | Extracted `mergeArchive` (with LWW `grocery` merge gated on `updatedAt > 0`) and `pruneOrphanImages` |
| `src/lib/db/operations.ts` | Add `getGroceryList` / `putGroceryList`, re-export `maintenance.ts` |
| `src/lib/db/client.ts` | Bind `getGroceryList` / `putGroceryList` on `database` RPC client |
| `src/lib/sync/archive.ts` | Extend `buildIndex`, `computeDelta`, `packArchive`, `readArchive` with grocery & meal sanitization |
| `src/lib/sync/session.svelte.ts` | Include `grocery` in P2P sync and `.recipebook` export/import |
| `src/lib/grocery/model.ts` | Pure per-source checkmark helpers, legacy meal fallback/migration, non-polluting toggle/reset planners |
| `src/lib/grocery/aggregate.ts` | `buildLinkedShopItems`, partial-check remaining aggregation, recipe filter option builder |
| `src/lib/grocery/index.ts` | Barrel exports |
| `src/lib/state/cookbook.svelte.ts` | Add `cookbook.grocery`, `ensureCookbookLoaded()`, load in `loadCookbook()`, monotonic `updatedAt` in `saveMeal`, delegate `toggleRecipeInMeal` to `saveMeal` (synchronous `cookbook.meals` update without redundant `loadCookbook()`), `checkedShopKeys: []` on new meal entries |
| `src/lib/state/grocery.svelte.ts` | Core reactive grocery mutations (standalone recipe add/remove/scale, meal inclusion toggle, manual item CRUD, monotonic `updatedAt`, readiness guard, `cookbook.ready`-guarded orphan pruning; re-exports linked actions) |
| `src/lib/state/grocery-links.svelte.ts` | Shared per-key serialized session queue (`writeRecipeSession`, `mirrorRecipeSession`), linked checkmark toggle (`toggleLinkedShopItem`), filtered reset (`resetGlobalGroceryChecks`), and Recipe Shop tab linking (`getRecipeShopCheckedKeys`, `toggleRecipeShopKey`, `resetRecipeShopKeys`) |
| `src/lib/state/routes.ts` | Add `/grocery` route |
| `src/components/ui/Icon.svelte` | Add `cart-add` and `filter` icons |
| `src/components/ui/AppNav.svelte` | Add `Groceries` primary nav link + `<= 520px` single-row fit without overflow |
| `src/components/sync/SyncDialog.svelte` | Show `· grocery list` before `updated` in sync summary when merged |
| `src/components/meal/AddRecipesDialog.svelte` | Accept optional `title` prop (default `'Meal Recipes'`) |
| `src/components/recipe/ShopList.svelte` | Support `barControls` snippet, `checkedSources` partial display with sr-only label, partial-aware Reset, `emptyText` |
| `src/components/recipe/RecipeHeroActions.svelte` | Extracted hero actions (AddToMealPopover, Grocery List toggle, Favorite, Edit) keeping `RecipeView.svelte` well under 350 LOC |
| `src/components/grocery/RecipeFilterPopover.svelte` | Shared multi-select recipe filter popover with out-of-flow zero-shift badge |
| `src/components/grocery/GrocerySourcesPanel.svelte` | Included meals (persistent multi-select popover + chips) & standalone recipes (iOS-safe inline scale + remove) |
| `src/components/grocery/ManualItemsSection.svelte` | Ad-hoc manual items quick-add & checklist |
| `src/components/meal/MealShopSection.svelte` | Meal grocery list + recipe filter section (extracted from `MealDetailView`) |
| `src/components/meal/MealHeader.svelte` | Add `.meal-controls` wrapper + `Groceries` toggle button |
| `src/views/MealDetailView.svelte` | Wire `MealShopSection`, `includeInGroceryList` toggle, legacy materialization on add |
| `src/views/MealsView.svelte` | Add `Groceries` inclusion toggle on meal cards |
| `src/views/RecipeView.svelte` | Wire `RecipeHeroActions`, live-linked Shop tab checkmarks, bidirectional scale sync, accurate `hasShopProgress` |
| `src/views/GroceryView.svelte` | Top-level `/grocery` page |
| `src/App.svelte` | Mount `GroceryView` for `grocery` route |

---

## 7. Verification Strategy

- **Unit tests (`vitest`)**:
  - `tests/unit/grocery/model.test.ts`: legacy meal fallback/migration, non-polluting per-entry toggle, partial/filtered reset, summary recomputation.
  - `tests/unit/grocery/aggregate.test.ts`: partial-check remaining quantities, choice/alternative partial checks, duplicate recipe across standalone + meal, multi-select recipe filtering + recalculation, stable ordering.
  - `tests/unit/sync/archive.test.ts` & `tests/unit/router.test.ts`: `/grocery` route parsing, `grocery` sync index/delta/archive round-trip, `updatedAt: 0` exclusion, legacy v1 compatibility, malformed grocery & meal sanitization preserving `serveDate`/`serveTime`/`plan`/`deletedAt`.
- **Integration tests (`vitest` + `fake-indexeddb`)**:
  - `tests/integration/db.test.ts`: IDB v4 `grocery` CRUD, LWW `mergeArchive` (including `grocery: undefined` preservation, `updatedAt: 0` no-op, newer empty list overwrite).
  - `tests/integration/grocery.test.ts`: standalone add/remove/scale (including seeding from `CookSessionRecord` when added without args, bidirectional scale mirroring, copy-back on remove), monotonic `updatedAt` under clock skew, meal toggle + auto-update on recipe add, cross-view linked checkmarks, filtered reset + standalone session mirroring, deleted recipe/meal pruning.
- **E2E & Real-Browser Verification (`playwright` + Chrome DevTools MCP)**:
  - `tests/e2e/global-grocery.spec.ts`: desktop (`1280×860`) and mobile (`390×844` / `375×812`) flows — individual recipe add/scale/link, meal toggle + auto-update on new recipe, partial-check remaining quantities + Reset enabled on partial-only state (both Meal & Global), multi-select recipe filter on both Meal & Global, manual items (including adding while recipe-only filter active), scale sync `/grocery` → `/recipe/:id?mode=shop`, persistence across reload, zero layout shift (`RecipeFilterPopover` `0 → 1` badge, `Groceries` toggles), Escape focus restoration, `AppNav` 3-link fit at `375px` with zero horizontal overflow, and `>= 44px` touch targets.
  - Real-browser accessibility & performance audit via Chrome DevTools MCP before claiming completion.
