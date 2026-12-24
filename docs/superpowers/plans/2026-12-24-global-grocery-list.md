# Global Grocery List & Recipe Filtering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a synced top-level Global Grocery List (`/grocery`) that collects included meals, standalone recipes, and manual items with live per-source linked checkmarks across Global, Meal, and Recipe Shop views, plus shared multi-select recipe filtering on both Meal and Global grocery lists.

**Architecture:** Extend `MealRecord` (`includeInGroceryList`, per-entry `MealRecipeEntry.checkedShopKeys`) and add a singleton `grocery` IndexedDB store (`DB_VERSION = 4`) synced via backwards-compatible `version: 1` P2P/archive payloads. Implement pure per-source checkmark and partial-quantity aggregation modules under `src/lib/grocery/`, reactive mutations & linked session queue split cleanly across `src/lib/state/grocery.svelte.ts` and `src/lib/state/grocery-links.svelte.ts`, and Band & Spine UI components (`RecipeFilterPopover`, `GrocerySourcesPanel`, `ManualItemsSection`, `MealShopSection`, `RecipeHeroActions`, `GroceryView`) wired into `AppNav`, `RecipeView`, `MealDetailView`, `MealsView`, and `App.svelte`.

**Tech Stack:** Svelte 5 (runes), TypeScript, native IndexedDB via Web Worker RPC, Vitest + `fake-indexeddb`, Playwright, Material Symbols Rounded (`@material-symbols/svg-400`), CSS Anchor Positioning + native Popover API.

**Spec:** [docs/superpowers/specs/2026-12-24-global-grocery-list-design.md](../specs/2026-12-24-global-grocery-list-design.md)

## Global Constraints

- **No new runtime dependencies:** Use only packages already in `package.json` and offline `@material-symbols/svg-400` SVGs.
- **Strict file size cap:** Every non-test source file MUST stay `<= 350` LOC without stripping comments/whitespace.
- **Sync backwards compatibility:** Keep `SyncIndex.version === 1` and `ArchivePayload.version === 1`; all new fields on `MealRecord`, `SyncIndex`, `ArchivePayload`, and `MergeSummary` are optional and defensively validated in `readArchive`. Untouched `updatedAt: 0` grocery records never sync or merge.
- **Monotonic LWW timestamps:** Grocery and meal mutations compute `Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1)`.
- **UI & accessibility:** Band & Spine tokens (`tokens.css` / `controls.css`), WCAG 2.2 AA contrast & keyboard navigation, `>= 44px` touch targets on mobile/coarse pointers, strict zero layout shift on hover/focus/toggle/badge transitions, "Show, Don't Tell" copy minimalism (no explanatory prose on page).
- **Modern web platform guidance:** Gate anchor positioning (`inset: auto; margin: ...; position-area: ...; position-try-fallbacks: ...`) inside `@supports (position-area: block-end)`. Do not add `aria-haspopup` on plain popover triggers (`RecipeFilterPopover` and `GrocerySourcesPanel` meal picker use `aria-expanded` + `role="group"`).
- **TDD & verification:** Write failing tests first for each task, run `pnpm test` and `pnpm check`, and finish with Playwright E2E + real-browser Chrome DevTools MCP a11y/perf verification.

---

### Task 1: Domain Types, IndexedDB v4 Schema, Operations & Archive Sync

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/db/schema.ts`
- Create: `src/lib/db/maintenance.ts`
- Modify: `src/lib/db/operations.ts`
- Modify: `src/lib/db/client.ts`
- Modify: `src/lib/sync/archive.ts`
- Modify: `src/lib/sync/session.svelte.ts`
- Modify: `src/components/sync/SyncDialog.svelte`
- Test: `tests/integration/db.test.ts`
- Test: `tests/unit/sync/archive.test.ts`

**Interfaces:**
- Produces:
  - Types in `src/lib/types.ts`: `GroceryRecipeEntry`, `ManualGroceryItem`, `GroceryListRecord`, `MealRecipeEntry.checkedShopKeys?: string[]`, `MealRecord.includeInGroceryList?: boolean`, `SyncIndex.groceryUpdatedAt?: number`, `ArchivePayload.grocery?: GroceryListRecord`, `MergeSummary.groceryMerged?: boolean`
  - DB operations (`src/lib/db/operations.ts` & `database` client): `getGroceryList(): Promise<GroceryListRecord | undefined>`, `putGroceryList(grocery: GroceryListRecord): Promise<void>`, `mergeArchive(input: MergeInput): Promise<MergeSummary>` (with optional `grocery?: GroceryListRecord`)
  - Sync helpers (`src/lib/sync/archive.ts`): `buildIndex(recipes, meals, imageHashes, grocery?)`, `computeDelta(recipes, meals, localImageHashes, peerIndexText, grocery?)`, `packArchive({ recipes, meals, images, grocery? })`, `readArchive(text)` returning `{ recipes, meals, images, grocery? }`

- [ ] **Step 1: Write failing DB & archive tests**

Append tests to `tests/integration/db.test.ts`:
```ts
  it('stores, reads, and LWW-merges the global grocery list in IDB v4', async () => {
    expect(await getGroceryList()).toBeUndefined();

    // Untouched updatedAt: 0 grocery never writes or reports merged
    const emptyZero = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { id: 'global', updatedAt: 0, recipes: [], manualItems: [] },
    });
    expect(emptyZero.groceryMerged).toBe(false);
    expect(await getGroceryList()).toBeUndefined();

    const local: GroceryListRecord = {
      id: 'global',
      updatedAt: 2000,
      recipes: [
        {
          recipeId: '00000000-0000-4000-8000-000000000001',
          scale: 2,
          addedAt: 1500,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
      manualItems: [
        { id: 'm1', text: 'Paper towels', checked: false, addedAt: 1600 },
      ],
    };
    await putGroceryList(local);
    expect(await getGroceryList()).toEqual(local);

    // Archive without grocery preserves existing local grocery
    const omitted = await mergeArchive({ recipes: [], meals: [], images: [] });
    expect(omitted.groceryMerged).toBe(false);
    expect(await getGroceryList()).toEqual(local);

    // Stale remote does not overwrite
    const staleSummary = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { ...local, updatedAt: 1000, manualItems: [] },
    });
    expect(staleSummary.groceryMerged).toBe(false);
    expect((await getGroceryList())?.manualItems).toHaveLength(1);

    // Newer remote overwrites (including an explicitly emptied list with updatedAt > 0)
    const newerSummary = await mergeArchive({
      recipes: [],
      meals: [],
      images: [],
      grocery: { id: 'global', updatedAt: 3000, recipes: [], manualItems: [] },
    });
    expect(newerSummary.groceryMerged).toBe(true);
    expect(await getGroceryList()).toEqual({
      id: 'global',
      updatedAt: 3000,
      recipes: [],
      manualItems: [],
    });
  });
```

Append tests to `tests/unit/sync/archive.test.ts`:
```ts
  it('includes grocery list in sync index, delta, and archive round-trip while staying v1 compatible', async () => {
    const grocery: GroceryListRecord = {
      id: 'global',
      updatedAt: 5000,
      recipes: [
        {
          recipeId: recipeA.id,
          scale: 1.5,
          addedAt: 4000,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
      manualItems: [
        { id: 'man-1', text: 'Paper towels', checked: false, addedAt: 4500 },
      ],
    };
    const mealWithInclude: MealRecord = {
      ...mealA,
      serveDate: '2026-11-26',
      serveTime: '18:00',
      includeInGroceryList: true,
      plan: { strategy: 'auto' },
      items: [
        {
          recipeId: recipeA.id,
          scale: 1,
          addedAt: 2500,
          checkedShopKeys: ['unsalted butter'],
        },
      ],
    };

    // Untouched updatedAt: 0 grocery is never emitted in delta or index
    const legacyPeerIndex = buildIndex([recipeA], [mealWithInclude], ['hash1']);
    const zeroDelta = computeDelta([recipeA], [mealWithInclude], ['hash1'], legacyPeerIndex, {
      id: 'global',
      updatedAt: 0,
      recipes: [],
      manualItems: [],
    });
    expect(zeroDelta.grocery).toBeUndefined();

    // Legacy peer missing groceryUpdatedAt receives local grocery
    const toLegacyDelta = computeDelta(
      [recipeA],
      [mealWithInclude],
      ['hash1'],
      legacyPeerIndex,
      grocery,
    );
    expect(toLegacyDelta.grocery).toEqual(grocery);

    const samePeerIndex = buildIndex([recipeA], [mealWithInclude], ['hash1'], grocery);
    const noDelta = computeDelta(
      [recipeA],
      [mealWithInclude],
      ['hash1'],
      samePeerIndex,
      grocery,
    );
    expect(noDelta.grocery).toBeUndefined();

    const packed = await packArchive({
      recipes: [recipeA],
      meals: [mealWithInclude],
      images: [imgA],
      grocery,
    });
    const parsed = readArchive(packed);
    expect(parsed.grocery).toEqual(grocery);
    expect(parsed.meals[0].includeInGroceryList).toBe(true);
    expect(parsed.meals[0].serveDate).toBe('2026-11-26');
    expect(parsed.meals[0].plan).toEqual({ strategy: 'auto' });
    expect(parsed.meals[0].items[0].checkedShopKeys).toEqual(['unsalted butter']);

    // Legacy v1 archive without grocery still parses cleanly
    const legacy = readArchive(
      JSON.stringify({ version: 1, recipes: [recipeA], meals: [mealA], images: [] }),
    );
    expect(legacy.grocery).toBeUndefined();

    // Malformed sub-entries in grocery and meals are sanitized without dropping valid fields
    const sanitized = readArchive(
      JSON.stringify({
        version: 1,
        recipes: [],
        meals: [
          {
            ...mealWithInclude,
            includeInGroceryList: 'yes',
            items: [
              { recipeId: recipeA.id, scale: 2, addedAt: 10, checkedShopKeys: ['salt', 99] },
              { recipeId: 'bad-id', scale: 1, addedAt: 1 },
            ],
          },
        ],
        images: [],
        grocery: {
          id: 'global',
          updatedAt: 6000,
          recipes: [
            { recipeId: 'bad-id', scale: 1, addedAt: 1, checkedShopKeys: [] },
            { recipeId: recipeA.id, scale: -2, addedAt: 1, checkedShopKeys: [] },
            { recipeId: recipeA.id, scale: 2, addedAt: 10, checkedShopKeys: ['salt', 42] },
          ],
          manualItems: [
            { id: '', text: 'ignored', checked: false, addedAt: 1 },
            { id: 'ok', text: '  Sponges  ', checked: true, addedAt: 2 },
          ],
        },
      }),
    );
    expect(sanitized.meals[0].includeInGroceryList).toBeUndefined();
    expect(sanitized.meals[0].serveDate).toBe('2026-11-26');
    expect(sanitized.meals[0].plan).toEqual({ strategy: 'auto' });
    expect(sanitized.meals[0].items).toEqual([
      { recipeId: recipeA.id, scale: 2, addedAt: 10, checkedShopKeys: ['salt'] },
    ]);
    expect(sanitized.grocery?.recipes).toEqual([
      { recipeId: recipeA.id, scale: 2, addedAt: 10, checkedShopKeys: ['salt'] },
    ]);
    expect(sanitized.grocery?.manualItems).toEqual([
      { id: 'ok', text: 'Sponges', checked: true, addedAt: 2 },
    ]);
  });
```

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm test tests/integration/db.test.ts tests/unit/sync/archive.test.ts`
Expected: FAIL (missing `getGroceryList`, `putGroceryList`, `GroceryListRecord`, etc.)

- [ ] **Step 3: Implement types, IDB v4 schema, operations/maintenance split, RPC client, and sync/archive support**

1. Update `src/lib/types.ts` with the new interfaces and optional fields from Spec Section 2.1.
2. Update `src/lib/db/schema.ts`: bump `DB_VERSION = 4`, add `grocery: 'grocery'` to `STORES` and `SCHEMA`.
3. Create `src/lib/db/maintenance.ts` containing `MergeInput`, `mergeArchive` (merging `input.grocery` only when `input.grocery && input.grocery.updatedAt > 0` and `(!existing || input.grocery.updatedAt > existing.updatedAt)`, returning `groceryMerged: boolean`), and `pruneOrphanImages`.
4. Update `src/lib/db/operations.ts` to add `getGroceryList` and `putGroceryList`, and re-export `MergeInput`, `mergeArchive`, `pruneOrphanImages` from `./maintenance`.
5. Update `src/lib/db/client.ts` to bind `getGroceryList: bind('getGroceryList')` and `putGroceryList: bind('putGroceryList', true)`.
6. Update `src/lib/sync/archive.ts` with `sanitizeGroceryList` (requiring `updatedAt > 0` and positive finite `scale <= 20`), `sanitizeMeal` (spreading `...meal` to preserve `serveDate`, `serveTime`, `plan`, `deletedAt`; using `delete copy.includeInGroceryList` when non-boolean; explicitly constructing sanitized & deduplicated `MealRecipeEntry` objects with `scale <= 20` and string-only `checkedShopKeys` only when `Array.isArray`), and extend `buildIndex`, `computeDelta`, `packArchive`, and `readArchive`.
7. Update `src/lib/sync/session.svelte.ts` to load `grocery = await database.getGroceryList()` in `run(...)` and `exportRecipeBook()`, pass it to `buildIndex` / `computeDelta` / `packArchive`, and update `SyncDialog.svelte` summary to render `{#if syncState.summary.groceryMerged} · grocery list{/if}` **before** `" updated"`.

- [ ] **Step 4: Run tests & typecheck**

Run: `pnpm test tests/integration/db.test.ts tests/unit/sync/archive.test.ts && pnpm check`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/types.ts src/lib/db/ src/lib/sync/ src/components/sync/SyncDialog.svelte tests/integration/db.test.ts tests/unit/sync/archive.test.ts
git commit -m "feat(grocery): add global grocery schema, IDB v4 operations, and sync support"
```

---

### Task 2: Pure Grocery Domain Model & Partial-Check Aggregation (`src/lib/grocery/`)

**Files:**
- Create: `src/lib/grocery/model.ts`
- Create: `src/lib/grocery/aggregate.ts`
- Create: `src/lib/grocery/index.ts`
- Test: `tests/unit/grocery/model.test.ts`
- Test: `tests/unit/grocery/aggregate.test.ts`

**Interfaces:**
- Consumes: `aggregateIngredients` from `$lib/nlp/aggregate`, domain types from `$lib/types`
- Produces (`src/lib/grocery/index.ts`):
  - `EMPTY_GROCERY_LIST: GroceryListRecord`
  - `MANUAL_FILTER_ID = '__manual__'`
  - `GrocerySourceRef`, `GroceryContribution`, `LinkedShopItem`, `RecipeFilterOption`
  - `getIngredientKey(item: IngredientItem): string`
  - `getRecipeCanonicalKeys(recipe: RecipeRecord): Set<string>`
  - `getMealEntryCheckedKeys(meal: MealRecord, entry: MealRecipeEntry, recipe?: RecipeRecord): string[]`
  - `materializeMealCheckedKeys(meal: MealRecord, recipeMap: Map<string, RecipeRecord>): MealRecord`
  - `recomputeMealSummaryCheckedKeys(meal: MealRecord, recipeMap: Map<string, RecipeRecord>): string[]`
  - `applyMealShopToggle(meal: MealRecord, key: string, targetRecipeIds: ReadonlySet<string> | undefined, checked: boolean, recipeMap: Map<string, RecipeRecord>): MealRecord`
  - `applyMealShopReset(meal: MealRecord, targetRecipeIds: ReadonlySet<string> | undefined, recipeMap: Map<string, RecipeRecord>): MealRecord`
  - `buildMealContributions(meal: MealRecord, recipeMap: Map<string, RecipeRecord>): GroceryContribution[]`
  - `buildGlobalContributions(meals: readonly MealRecord[], grocery: GroceryListRecord, recipeMap: Map<string, RecipeRecord>): GroceryContribution[]`
  - `buildLinkedShopItems(contributions: readonly GroceryContribution[]): LinkedShopItem[]`
  - `buildRecipeFilterOptions(contributions: readonly GroceryContribution[], hasManualItems?: boolean): RecipeFilterOption[]`
  - `filterContributions(contributions: readonly GroceryContribution[], selectedIds: readonly string[]): GroceryContribution[]`
  - `shouldShowManualItems(selectedIds: readonly string[]): boolean`

- [ ] **Step 1: Write failing unit tests for model & partial-check aggregation**

Create `tests/unit/grocery/model.test.ts` covering:
- `getMealEntryCheckedKeys` legacy fallback (intersects `meal.checkedShopKeys` with recipe's canonical keys) vs explicit `entry.checkedShopKeys`.
- `materializeMealCheckedKeys` initializes legacy entries without copying keys into newly added entries.
- `applyMealShopToggle` updates only targeted recipe entries, **never adds a key to a recipe entry whose recipe does not contain that canonical key**, and recomputes `meal.checkedShopKeys` accurately.
- `applyMealShopReset` resets only filtered recipe entries (leaving unfiltered entries intact) and resets all when `targetRecipeIds` is undefined.

Create `tests/unit/grocery/aggregate.test.ts` covering:
- `buildLinkedShopItems` full unchecked, full checked, and partial-check cases:
  - Meal A (`1 cup butter`, checked) + Meal B (`2 cups butter`, unchecked) → `checked: false`, `partial: true`, `amountSummary: '2 cups'`, `sources: ['Pasta (Meal B)']`, `checkedSources: ['Sauce (Meal A)']`, `uncheckedRefs` contains only Meal B's ref.
  - Stable row order: checking or partially checking a key does not reorder rows.
  - Choice/alternative ingredient (`2 tbsp butter or 3 tbsp olive oil`) partial check recalculates remaining alternative quantities cleanly.
  - Duplicate recipe included both standalone (1×) and inside an included meal (2×) sums to 3× and responds cleanly to recipe filtering.
- `buildRecipeFilterOptions` deduplicates recipes across multiple meals/standalone, sorts alphabetically, and appends `{ value: '__manual__', label: 'Other' }` only when `hasManualItems === true`.
- `filterContributions` + `shouldShowManualItems` handle empty selection (show all), recipe-only selection (hide manual items), `'__manual__'`-only selection (no recipe contributions, show manual items), and mixed selection.

- [ ] **Step 2: Run unit tests to verify failure**

Run: `pnpm test tests/unit/grocery/`
Expected: FAIL (modules do not exist)

- [ ] **Step 3: Implement `src/lib/grocery/model.ts`, `src/lib/grocery/aggregate.ts`, and `src/lib/grocery/index.ts`**

Keep `model.ts` (`<= 200` LOC) and `aggregate.ts` (`<= 180` LOC) pure, deterministic, and side-effect-free.
Key details:
- In `applyMealShopToggle`: when `checked === true`, check `const recipe = recipeMap.get(entry.recipeId); if (!recipe || !getRecipeCanonicalKeys(recipe).has(key)) return entry;` before adding `key` so recipes not using that ingredient are never polluted.
- In `buildGlobalContributions`: standalone entries use `sourceLabel: recipe.name`; meal entries unconditionally use `sourceLabel: "${recipe.name} (${meal.name})"`.
- In `buildLinkedShopItems`: run `aggregateIngredients` on all contributions for base order, partition contributors per key into `checkedContribs` and `uncheckedContribs`, and for partial rows re-aggregate only `uncheckedContribs` filtered to `key === row.canonicalKey`.

- [ ] **Step 4: Run unit tests & typecheck**

Run: `pnpm test tests/unit/grocery/ && pnpm check`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/grocery/ tests/unit/grocery/
git commit -m "feat(grocery): add pure per-source checkmark model and partial-check aggregation"
```

---

### Task 3: Reactive Cookbook & Grocery Store Actions (`src/lib/state/`)

**Files:**
- Modify: `src/lib/state/cookbook.svelte.ts`
- Create: `src/lib/state/grocery.svelte.ts`
- Create: `src/lib/state/grocery-links.svelte.ts`
- Modify: `src/lib/state/routes.ts`
- Test: `tests/integration/grocery.test.ts`
- Test: `tests/unit/router.test.ts`

**Interfaces:**
- Consumes: `database` from `$lib/db/client`, helpers from `$lib/grocery`, `cookbook`, `ensureCookbookLoaded`, & `saveMeal` from `$lib/state/cookbook.svelte`
- Produces:
  - `cookbook.grocery: GroceryListRecord` (loaded in `loadCookbook()`, defaults to `EMPTY_GROCERY_LIST`) and `ensureCookbookLoaded(): Promise<void>` in `src/lib/state/cookbook.svelte.ts`
  - Route `{ name: 'grocery' }` for `/grocery` in `src/lib/state/routes.ts`
  - Core grocery store (`src/lib/state/grocery.svelte.ts`, also re-exporting linked actions):
    - `saveGrocery(next: GroceryListRecord): Promise<void>` (synchronous optimistic update when `cookbook.ready`, monotonic `updatedAt`, `cookbook.ready`-guarded orphan recipe pruning)
    - `getGroceryRecipeEntry(recipeId: string): GroceryRecipeEntry | undefined`
    - `isRecipeInGroceryList(recipeId: string): boolean`
    - `getIncludedMealsForRecipe(recipeId: string): MealRecord[]`
    - `addRecipeToGroceryList(recipeId: string, scale?: number, seedCheckedKeys?: string[]): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; when `recipeId` is already in `>= 1` included meal, starts with `checkedShopKeys: []` unless explicitly seeded; otherwise reads `readRecipeSession(recipeId)` to seed from `CookSessionRecord` and defaults `scale` to `session?.scale || 1`; ALWAYS deduplicates and intersects seeded keys with `getRecipeCanonicalKeys(recipe)`; awaits before snapshotting/mutating `cookbook.grocery` and re-checks membership)
    - `removeRecipeFromGroceryList(recipeId: string): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; reads `entry` synchronously, removes it synchronously via `saveGrocery(...)`, and queues `mirrorRecipeSession(recipeId, { scale: entry.scale, checkedShopKeys: [...entry.checkedShopKeys] })`, awaiting both promises)
    - `toggleRecipeInGroceryList(recipeId: string, scale?: number, seedCheckedKeys?: string[]): Promise<boolean>`
    - `setGroceryRecipeScale(recipeId: string, scale: number, options?: { mirrorSession?: boolean }): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; mirrors `scale` via `mirrorRecipeSession` by default; `RecipeView.handleScaleChange` passes `{ mirrorSession: false }`)
    - `setMealIncludedInGroceryList(mealId: string, included: boolean): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`)
    - `addManualGroceryItem(text: string): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; updates `cookbook.grocery` synchronously when ready before persisting)
    - `toggleManualGroceryItem(id: string): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`)
    - `removeManualGroceryItem(id: string): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`)
  - Linked checkmark & session queue module (`src/lib/state/grocery-links.svelte.ts`):
    - `readRecipeSession(recipeId: string): Promise<CookSessionRecord | undefined>` (chained onto the shared per-key session queue so reads see all queued mirrors/writes first)
    - `writeRecipeSession(record: CookSessionRecord): Promise<void>` (shared per-key serialized write queue used by both `RecipeView.persistSession()` and `mirrorRecipeSession`)
    - `mirrorRecipeSession(recipeId: string, patch: { scale?: number; checkedShopKeys?: string[] }): Promise<void>` (runs inside the same per-key queue, preserving `checkedIngredientIds` & `checkedGroupIds`)
    - `toggleLinkedShopItem(item: LinkedShopItem): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; groups writes per meal, mirrors standalone changes via `mirrorRecipeSession`)
    - `resetGlobalGroceryChecks(selectedFilterIds: readonly string[]): Promise<void>` (awaits `ensureCookbookLoaded()` if `!cookbook.ready`; explicitly branches on `isFiltered = selectedFilterIds.length > 0` so `['__manual__']` resets ONLY manual items and ZERO recipes/meals; skips `saveMeal`/`saveGrocery` on unchanged records; mirrors `checkedShopKeys: []` via `mirrorRecipeSession` only for standalone recipes actually cleared)
    - `getRecipeShopCheckedKeys(recipeId: string, localCheckedKeys: readonly string[]): { linked: boolean; checkedKeys: string[] }`
    - `toggleRecipeShopKey(recipeId: string, key: string, scale: number): Promise<string[]>` (computes current checked state directly from live `cookbook.grocery` / included `cookbook.meals`; mirrors via `mirrorRecipeSession` ONLY for standalone entries, never for meal-only linked entries)
    - `resetRecipeShopKeys(recipeId: string, scale: number): Promise<void>` (mirrors via `mirrorRecipeSession` ONLY for standalone entries)

- [ ] **Step 1: Write failing router & integration store tests**

Update `tests/unit/router.test.ts` to assert `parseLocation('/grocery')` returns `{ name: 'grocery' }`.

Create `tests/integration/grocery.test.ts` (mocking `$lib/db/client` with `$lib/db/operations` + `fake-indexeddb/auto`) testing:
1. Adding a standalone recipe without explicit `scale`/`seedCheckedKeys` seeds both `scale` and `checkedShopKeys` (intersected with recipe canonical keys) from existing `CookSessionRecord('recipe:${id}')` when NOT in any included meal, and starts with `checkedShopKeys: []` when already in an included meal (duplicate occurrence); explicit `seedCheckedKeys` with stale/removed ingredient keys are also intersected with `getRecipeCanonicalKeys(recipe)`; rapid concurrent calls to `addRecipeToGroceryList` for two recipes keep both; pre-load call before `loadCookbook()` resolves waits via `ensureCookbookLoaded()` and does NOT wipe existing persisted grocery items; `setGroceryRecipeScale` mirrors `scale` back to `CookSessionRecord`; removing copies `checkedShopKeys` + `scale` back to `CookSessionRecord` while preserving `checkedIngredientIds` and `checkedGroupIds`; concurrent `writeRecipeSession` + `mirrorRecipeSession` calls execute strictly in order without clobbering.
2. Monotonic `updatedAt`: mutations on `cookbook.grocery` and `saveMeal` always advance `updatedAt` past a future peer timestamp (`prev.updatedAt + 1`).
3. Toggling a meal's `includeInGroceryList` on/off; adding a new recipe to an already-included meal automatically adds its ingredients to global contributions (with `checkedShopKeys: []` while preserving existing recipes' checkmarks and recomputing legacy `meal.checkedShopKeys` on BOTH addition and removal).
4. Cross-view linked checkmarks:
   - Checking an item in Global checks it in included Meal AND Recipe Shop tab.
   - Checking an item in Meal checks it in Global (partial check if another included meal still needs it) and never pollutes recipes in the meal lacking that key.
   - `toggleRecipeShopKey` on both standalone and meal-only included recipe computes from live state (never stale) and updates Global & Meal; meal-only toggles do NOT pollute standalone `CookSessionRecord`.
   - `resetGlobalGroceryChecks(['__manual__'])` resets ONLY manual items while leaving ALL recipe/meal checkmarks and meal `updatedAt` untouched; `resetGlobalGroceryChecks([recipeA.id])` resets ONLY `recipeA` while leaving manual checkmarks and untouched meals' `updatedAt` intact, and mirrors `checkedShopKeys: []` to affected standalone `CookSessionRecord`s.
5. Manual items add, toggle, remove, and persist across `loadCookbook()`.
6. Deleting a recipe (`removeRecipe`) or included meal (`removeMeal`) immediately removes its contributions from global aggregation, and subsequent grocery writes prune deleted recipe IDs only when `cookbook.ready === true`.

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm test tests/unit/router.test.ts tests/integration/grocery.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `routes.ts`, `cookbook.svelte.ts` updates, and `grocery.svelte.ts`**

1. Add `{ name: 'grocery' }` route in `src/lib/state/routes.ts`.
2. Update `src/lib/state/cookbook.svelte.ts`:
   - Add `grocery: GroceryListRecord` initialized to `structuredClone(EMPTY_GROCERY_LIST)` on `cookbook`, and track only the *in-flight* `inFlightLoad: Promise<void> | undefined` (cleared in `finally` when matching the current promise) exposed via `ensureCookbookLoaded(): Promise<void>` (`if (cookbook.ready) return; return inFlightLoad ?? loadCookbook();`).
   - Load `database.getGroceryList()` in `loadCookbook()`, falling back to `structuredClone(EMPTY_GROCERY_LIST)`.
   - Use monotonic `updatedAt = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)` in `saveMeal`.
   - In `toggleRecipeInMeal`, materialize legacy meal entries before adding a new entry with `checkedShopKeys: []`, recompute `checkedShopKeys` via `recomputeMealSummaryCheckedKeys` on **both** addition and removal, and delegate persistence to `saveMeal(pruned)` (synchronous `cookbook.meals` update, monotonic `updatedAt`, no redundant `loadCookbook()` round-trip).
   - In `createMealWithRecipe`, initialize the created `MealRecipeEntry` with `checkedShopKeys: []`.
3. Implement `src/lib/state/grocery.svelte.ts` (`<= 230` LOC) and `src/lib/state/grocery-links.svelte.ts` (`<= 230` LOC):
   - `grocery.svelte.ts`: readiness guard (`if (!cookbook.ready) await ensureCookbookLoaded()`), synchronous optimistic `cookbook.grocery` updates when ready, monotonic `updatedAt`, `cookbook.ready`-guarded orphan recipe pruning on save, standalone recipe add/remove/scale (with canonical-key sanitization on all seeded keys), meal inclusion toggle, manual item CRUD, plus re-exports from `grocery-links.svelte.ts`.
   - `grocery-links.svelte.ts`: shared per-key serialized session queue (`readRecipeSession`, `writeRecipeSession`, `mirrorRecipeSession`), `toggleLinkedShopItem`, `resetGlobalGroceryChecks` (readiness-guarded, branching on `isFiltered`, skipping unchanged saves), and Recipe Shop linking (`getRecipeShopCheckedKeys`, `toggleRecipeShopKey`, `resetRecipeShopKeys`).

- [ ] **Step 4: Run all unit & integration tests + typecheck**

Run: `pnpm test && pnpm check`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/state/ tests/unit/router.test.ts tests/integration/grocery.test.ts
git commit -m "feat(grocery): add /grocery route and reactive linked grocery store actions"
```

---

### Task 4: Shared UI Primitives (`Icon`, `AppNav`, `ShopList`, `AddRecipesDialog`, `RecipeFilterPopover`)

**Files:**
- Modify: `src/components/ui/Icon.svelte`
- Modify: `src/components/ui/AppNav.svelte`
- Modify: `src/components/meal/AddRecipesDialog.svelte`
- Modify: `src/components/recipe/ShopList.svelte`
- Create: `src/components/grocery/RecipeFilterPopover.svelte`

**Interfaces:**
- Consumes: `RecipeFilterOption` from `$lib/grocery`, `AggregatedIngredient` from `$lib/types`
- Produces:
  - Icons `'cart-add'` and `'filter'` in `Icon.svelte`
  - Primary nav item `Groceries` (`/grocery`) in `AppNav.svelte`
  - `AddRecipesDialog` optional prop `title?: string` (defaults to `'Meal Recipes'`)
  - `ShopList` extended props:
    - `items: ReadonlyArray<AggregatedIngredient & { checkedSources?: string[] }>`
    - `barControls?: Snippet`
    - `emptyText?: string`
  - `RecipeFilterPopover` props:
    - `options: readonly RecipeFilterOption[]`
    - `selected: readonly string[]`
    - `onToggle: (value: string) => void`
    - `onClear: () => void`

- [ ] **Step 1: Add `'cart-add'` and `'filter'` to `Icon.svelte`**

Import `@material-symbols/svg-400/rounded/add_shopping_cart.svg?raw` and `@material-symbols/svg-400/rounded/filter_list.svg?raw`, add `'cart-add' | 'filter'` to `IconName`, and add them to `SVGS`.

- [ ] **Step 2: Add `Groceries` link to `AppNav.svelte` with desktop spine + `375px–820px` mobile fit**

Add `const isGrocery = $derived(router.route.name === 'grocery');` and the third nav link in `.nav-links`:
```svelte
<a
  href={href('/grocery')}
  class="nav-item"
  aria-current={isGrocery ? 'page' : undefined}
>
  <Icon name="cart" size={19} />
  <span>Groceries</span>
</a>
```
On desktop (`> 820px`), set `.spine-rail` to `grid-template-columns: minmax(0, 1fr) 12px`, tighten `.spine-core` inline padding to `0.2rem`, and set `.nav-item` (`padding: 0.45rem 0.1rem; font-size: 0.68rem; letter-spacing: 0.02em;`) so `"GROCERIES"` never clips or pushes `.spine-tri-stripe` even under fallback sans fonts. Add `@media (max-width: 620px)` rules tightening `.spine-core` (`padding: 0.25rem 0.5rem; gap: 0.35rem;`), `.brand` (`font-size: 1.65rem; min-inline-size: 2.25rem; padding: 0.2rem 0.1rem;`), `.nav-links` (`gap: 0.15rem;`), and `.nav-item` (`padding: 0.35rem 0.35rem; font-size: 0.72rem; letter-spacing: 0.02em; min-block-size: 2.75rem;`); update the existing `@media (max-width: 480px)` icon-hiding rule to `@media (max-width: 520px)`; and add `@media (max-width: 420px)` tightening (`.spine-core { padding-inline: 0.4rem; gap: 0.2rem; }`, `.brand { font-size: 1.5rem; }`, `.nav-item { padding-inline: 0.25rem; font-size: 0.7rem; }`) so all 3 links + Brand + Wake Lock + Sync fit cleanly across `375px`, `540px`, and `820px` with `0px` horizontal overflow even with fallback fonts.

- [ ] **Step 3: Add optional `title` prop to `AddRecipesDialog.svelte`**

Default `title = 'Meal Recipes'` and pass `{title}` to `<Dialog>`.

- [ ] **Step 4: Extend `ShopList.svelte` with `barControls`, `checkedSources`, partial-aware Reset, and `emptyText`**

- Update `ShopListItem` type: `AggregatedIngredient & { checkedSources?: string[] }`.
- Add `flex-wrap: wrap` to `.shop-bar` and render `{@render barControls?.()}` between title and `.reset-btn`.
- Update `hasAnyChecked` (for Reset `disabled` state): `items.some((i) => checkedSet.has(i.canonicalKey) || (i.checkedSources?.length ?? 0) > 0)` so Reset is enabled even when ONLY partially checked items exist!
- Guard `.sources` on `showSources && (item.sources.length > 0 || (item.checkedSources?.length ?? 0) > 0)`.
- Render partial checked sources cleanly with accessible text:
  ```svelte
  {#if item.checkedSources && item.checkedSources.length > 0}
    <span class="checked-sources">
      {#if item.sources.length > 0}{' · '}{/if}<span aria-hidden="true">✓ </span><span class="sr-only">purchased for </span>{item.checkedSources.join(' · ')}
    </span>
  {/if}
  ```
- Use `{emptyText}` (default `'No ingredients.'`) in empty state.

- [ ] **Step 5: Create `src/components/grocery/RecipeFilterPopover.svelte`**

Model on `EquipmentPopover.svelte`, strictly following `modern-web-guidance` `viewport-aware-dropdowns` and zero layout shift:
- Trigger button: `position: relative`, uses `.btn.btn-sm` (automatically `>= 2.75rem` on `(max-width: 719px), (pointer: coarse)` via `controls.css`), `popovertarget={popoverId}`, `popovertargetaction="toggle"`, `aria-expanded={open}` (NO `aria-haspopup`), explicit `style="anchor-name: {anchorName};"`, `<Icon name="filter" size={15} />`, `<span>Recipes</span>`, `.caret`, and out-of-flow count badge when `selected.length > 0`:
  ```css
  .rf-badge {
    position: absolute;
    inset-block-start: -0.4rem;
    inset-inline-end: -0.4rem;
    pointer-events: none;
    /* pill styling */
  }
  ```
  (Guarantees `0px` width/height change on the trigger button when selection toggles `0 → 1`!)
- Popover panel (`popover="auto"`, `style="position-anchor: {anchorName};"`):
  - Gate `inset: auto; margin: 0.35rem 0 0; position-area: block-end span-inline-end; position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;` inside `@supports (position-area: block-end)`.
  - Header row with `Recipes` heading + `"Clear"` button (`class="btn btn-ghost btn-sm"`, `disabled={selected.length === 0}`, `visibility: hidden` when disabled, `>= 2.75rem` on mobile/coarse pointers). On Clear click, call `onClear()` and move focus to the first checkbox in `.rf-list` (or `triggerEl`) so keyboard focus never drops to `document.body`.
  - Checklist `<div class="rf-list" role="group" aria-label="Filter by recipe">` with styled `<label class="rf-row"><input type="checkbox" ... /><span>{opt.label}</span></label>` items (`min-block-size: 2.5rem`, `>= 2.75rem` on mobile/coarse pointers).

- [ ] **Step 6: Verify line counts, typecheck, and tests**

Run: `wc -l src/components/ui/Icon.svelte src/components/ui/AppNav.svelte src/components/recipe/ShopList.svelte src/components/grocery/RecipeFilterPopover.svelte && pnpm check && pnpm test`
Expected: All files `<= 350` LOC; `check` and `test` PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/ui/Icon.svelte src/components/ui/AppNav.svelte src/components/meal/AddRecipesDialog.svelte src/components/recipe/ShopList.svelte src/components/grocery/RecipeFilterPopover.svelte
git commit -m "feat(grocery): add shared RecipeFilterPopover, Groceries nav, and ShopList slots"
```

---

### Task 5: Wire Recipe Inclusion & Linked Shop Tab (`RecipeHeroActions`, `RecipeView`) and Meal Toggle + Meal Recipe Filter (`MealsView`, `MealHeader`, `MealShopSection`, `MealDetailView`)

**Files:**
- Create: `src/components/recipe/RecipeHeroActions.svelte`
- Modify: `src/views/RecipeView.svelte`
- Modify: `src/components/meal/MealHeader.svelte`
- Create: `src/components/meal/MealShopSection.svelte`
- Modify: `src/views/MealDetailView.svelte`
- Modify: `src/views/MealsView.svelte`

**Interfaces:**
- Consumes: `grocery.svelte.ts` actions, `buildMealContributions`, `buildLinkedShopItems`, `buildRecipeFilterOptions`, `filterContributions`, `applyMealShopToggle`, `applyMealShopReset`, `materializeMealCheckedKeys`, `recomputeMealSummaryCheckedKeys` from `$lib/grocery`, `RecipeFilterPopover`
- Produces:
  - `RecipeHeroActions`: `{ recipe, scale, inGroceryList, onToggleGroceryList }`
  - `MealHeader` extended props: `includeInGroceryList?: boolean`, `onToggleGroceryList?: () => void`
  - `MealShopSection`: `{ meal, recipeMap, onToggleItem, onReset }`

- [ ] **Step 1: Create `RecipeHeroActions.svelte` and update `src/views/RecipeView.svelte`**

1. Extract `AddToMealPopover`, Grocery List toggle button, Favorite button, and Edit button into `src/components/recipe/RecipeHeroActions.svelte` (`<= 95` LOC) so `RecipeView.svelte` stays `<= 290` LOC.
   - Grocery List toggle uses `<Icon name={inGroceryList ? 'cart-filled' : 'cart-add'} size={18} />`, `aria-pressed={inGroceryList}`, `aria-label={inGroceryList ? 'Remove from grocery list' : 'Add to grocery list'}`, `title={inGroceryList ? 'In grocery list' : 'Add to grocery list'}`, `.grocery-active { color: var(--spine-gold-bright) !important; }`.
2. Update `src/views/RecipeView.svelte`:
   - `const standaloneEntry = $derived(embedded ? undefined : getGroceryRecipeEntry(recipeId));`
   - `const activeScale = $derived(controlledScale ?? standaloneEntry?.scale ?? scale);`
   - `const shopLink = $derived(embedded ? { linked: false, checkedKeys: checkedShopKeys } : getRecipeShopCheckedKeys(recipeId, checkedShopKeys));`
   - `const effectiveCheckedShopKeys = $derived(shopLink.checkedKeys);`
   - `const effectiveCheckedSet = $derived(new Set(effectiveCheckedShopKeys));`
   - `const hasShopProgress = $derived(shopItems.some((i) => effectiveCheckedSet.has(i.canonicalKey)));`
   - In the mount `$effect` that hydrates session state: call `readRecipeSession(recipeId)` whenever `!embedded && !sessionKeyOverride` (falling back to `database.getSession(key)` only for `meal:*` embedded overrides) so navigating from `/grocery` immediately after a remove/rescale/reset always observes the queued mirror write.
   - In `persistSession(scaleOverride?)`: write `checkedShopKeys: standaloneEntry ? [...standaloneEntry.checkedShopKeys] : [...checkedShopKeys]` and persist `recipe:*` keys via `writeRecipeSession(record)` (falling back to `database.putSession(record)` only for `embedded` meal session keys `meal:*`) so `persistSession` and `mirrorRecipeSession` never race.
   - In `handleScaleChange(next)`: when `!embedded && standaloneEntry`, also call `void setGroceryRecipeScale(recipeId, next, { mirrorSession: false })` (avoiding duplicate session writes alongside `persistSession(next)`).
   - In `handleToggleGroceryList()` (wired to `RecipeHeroActions.onToggleGroceryList`): if `standaloneEntry` is active (toggling OFF), synchronously set `scale = activeScale; checkedShopKeys = [...standaloneEntry.checkedShopKeys];` before calling `void toggleRecipeInGroceryList(recipe.id)` so removing a synced standalone entry never snaps UI back to stale local values or overwrites the copied-back IDB session. When toggling ON, pass `activeScale` and `(getIncludedMealsForRecipe(recipe.id).length > 0 ? undefined : checkedShopKeys)` (aligned with Spec §3.3 so `addRecipeToGroceryList` owns the meal-linked `[]` rule and canonical-key sanitization in one place).
   - On `ShopList` toggle: when `!embedded && shopLink.linked`, call `toggleRecipeShopKey(recipeId, key, activeScale)` and update `checkedShopKeys` ONLY when `standaloneEntry` is active; otherwise toggle local `checkedShopKeys` + `persistSession()`.
   - On `ShopList` / toolbar reset: when `!embedded && shopLink.linked`, call `resetRecipeShopKeys(recipeId, activeScale)` and clear local `checkedShopKeys` ONLY when `standaloneEntry` is active; otherwise clear `checkedShopKeys` + `persistSession()`.

- [ ] **Step 2: Update `src/components/meal/MealHeader.svelte`**

Add optional `includeInGroceryList = false` and `onToggleGroceryList?: () => void` props. Wrap the `Groceries` toggle button and `<MealDateTimeBar>` inside a new `.meal-controls` flex container:
```svelte
<div class="meal-controls">
  {#if onToggleGroceryList}
    <button
      type="button"
      class={['btn', 'btn-sm', 'grocery-toggle', includeInGroceryList && 'active']}
      aria-pressed={includeInGroceryList}
      aria-label="Include in global grocery list"
      title="Include in global grocery list"
      onclick={onToggleGroceryList}
    >
      <Icon name={includeInGroceryList ? 'cart-filled' : 'cart-add'} size={16} />
      <span>Groceries</span>
    </button>
  {/if}
  <MealDateTimeBar {serveDate} {serveTime} onChange={onDateTimeChange} />
</div>
```
Style `.meal-controls` (`display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; min-inline-size: 0;`, plus `inline-size: 100%` at `@media (max-width: 600px)`), `.grocery-toggle` (`min-block-size: 2.75rem`, consistent `1.5px` border), `.btn.grocery-toggle.active` (`background: var(--spine-bg); border-color: var(--spine-bg); color: var(--spine-ink);`), and high-specificity `.btn.grocery-toggle.active:hover:not(:disabled)` (`background: var(--spine-surface); border-color: var(--spine-bg); color: var(--spine-gold-bright);`).

- [ ] **Step 3: Create `src/components/meal/MealShopSection.svelte` and wire into `MealDetailView.svelte`**

`MealShopSection.svelte` (`<= 95` LOC):
- Holds `let selectedRecipeIds = $state<string[]>([]);`
- Derives `contributions = buildMealContributions(meal, recipeMap)`, `filterOptions = buildRecipeFilterOptions(contributions, false)`.
- Prunes stale IDs via `$effect` whenever `filterOptions` changes.
- Derives `filteredContributions = filterContributions(contributions, selectedRecipeIds)` and `linkedItems = buildLinkedShopItems(filteredContributions)`.
- Renders `<ShopList title="Grocery List" items={linkedItems} checkedKeys={linkedItems.filter((i) => i.checked).map((i) => i.canonicalKey)} showSources onToggle={(key) => { const item = linkedItems.find((i) => i.canonicalKey === key); if (item) onToggleItem(item); }} onReset={() => onReset(selectedRecipeIds)}>` with `barControls` rendering `<RecipeFilterPopover>` when `filterOptions.length > 0`.

Update `src/views/MealDetailView.svelte`:
- Pass `includeInGroceryList={Boolean(meal.includeInGroceryList)}` and `onToggleGroceryList={() => void setMealIncludedInGroceryList(meal.id, !meal.includeInGroceryList)}` to `MealHeader`.
- Replace inline `ShopList` in `mode === 'shop'` with `<MealShopSection>`:
  - `onToggleItem`: computes target recipe IDs from `(item.checked ? item.contributorRefs : item.uncheckedRefs).map((r) => r.recipeId)` and calls `mutateMeal((c) => applyMealShopToggle(c, item.canonicalKey, new Set(targetIds), !item.checked, recipeMap))`.
  - `onReset`: calls `mutateMeal((c) => applyMealShopReset(c, filterIds.length > 0 ? new Set(filterIds) : undefined, recipeMap))`.
- In `AddRecipesDialog`'s `onToggleRecipe`: materialize legacy entries via `materializeMealCheckedKeys(c, recipeMap)` before adding `{ recipeId, scale: 1, addedAt: Date.now(), checkedShopKeys: [] }`, and recompute `c.checkedShopKeys = recomputeMealSummaryCheckedKeys(c, recipeMap)` on **both** addition and removal.

- [ ] **Step 4: Add inclusion toggle to `src/views/MealsView.svelte`**

In each meal card's `.meal-actions`, add the labeled `Groceries` toggle button (`aria-pressed={Boolean(meal.includeInGroceryList)}`, `aria-label={`Include ${meal.name} in global grocery list`}`, `title="Include in global grocery list"`, `onclick={() => void setMealIncludedInGroceryList(meal.id, !meal.includeInGroceryList)}`) with `.btn.grocery-toggle`, `.btn.grocery-toggle.active`, and `.btn.grocery-toggle.active:hover:not(:disabled)` styling matching `MealHeader.svelte`.

- [ ] **Step 5: Verify line counts, typecheck, and tests**

Run: `wc -l src/components/recipe/RecipeHeroActions.svelte src/views/RecipeView.svelte src/views/MealDetailView.svelte src/views/MealsView.svelte src/components/meal/MealHeader.svelte src/components/meal/MealShopSection.svelte && pnpm check && pnpm test`
Expected: Every source file `<= 350` LOC; `check` and `test` PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/recipe/RecipeHeroActions.svelte src/views/RecipeView.svelte src/views/MealDetailView.svelte src/views/MealsView.svelte src/components/meal/MealHeader.svelte src/components/meal/MealShopSection.svelte
git commit -m "feat(grocery): wire recipe inclusion, meal grocery toggle, and meal recipe filter"
```

---

### Task 6: Global Grocery List Page (`GrocerySourcesPanel`, `ManualItemsSection`, `GroceryView`, `App.svelte`)

**Files:**
- Create: `src/components/grocery/GrocerySourcesPanel.svelte`
- Create: `src/components/grocery/ManualItemsSection.svelte`
- Create: `src/views/GroceryView.svelte`
- Modify: `src/App.svelte`

**Interfaces:**
- Consumes: `cookbook` from `$lib/state/cookbook.svelte`, all actions from `$lib/state/grocery.svelte`, `buildGlobalContributions`, `buildLinkedShopItems`, `buildRecipeFilterOptions`, `filterContributions`, `shouldShowManualItems`, `MANUAL_FILTER_ID` from `$lib/grocery`, `ShopList`, `RecipeFilterPopover`, `AddRecipesDialog`
- Produces:
  - `GrocerySourcesPanel`: included meals (persistent `"Meals"` multi-select `popover="auto"` whenever `cookbook.meals.length > 0` + chips with links & remove) and standalone recipes (links, iOS-safe inline scale multiplier `0.25–20` with `onblur` recovery, remove)
  - `ManualItemsSection`: quick-add form (`placeholder="Add item"`, `aria-label="Add grocery item"`) + checkable/removable manual item rows
  - `GroceryView`: top-level `/grocery` page mounted in `App.svelte`

- [ ] **Step 1: Create `src/components/grocery/GrocerySourcesPanel.svelte`**

Compact Band & Spine panel (`<= 270` LOC):
- Shown when `cookbook.meals.length > 0 || standaloneRecipes.length > 0`.
- **Meals row** (when `cookbook.meals.length > 0`):
  - Persistent `"Meals"` multi-select popover button (`class="btn btn-sm"`, `>= 2.75rem` on mobile/coarse pointers, `popovertarget`, `popovertargetaction="toggle"`, `aria-expanded={mealsOpen}`, NO `aria-haspopup`, anchored with `@supports (position-area: block-end)`) listing ALL `cookbook.meals` as checkboxes toggling `setMealIncludedInGroceryList(meal.id, !meal.includeInGroceryList)` — stays mounted even when all meals are included so focus is never dropped! Ensure each popover `<label>` row enforces `min-block-size: 2.75rem` on `(max-width: 719px), (pointer: coarse)`.
  - Chips for each included meal: `<a href={href(`/meal/${meal.id}?mode=shop`)}>{meal.name}</a>` + `<button type="button" class="btn btn-ghost btn-icon chip-remove" aria-label={`Remove ${meal.name} from grocery list`} title="Remove meal"><Icon name="close" size={14} /></button>`. Ensure both chip links and remove buttons meet `>= 2.75rem` (`44px`) touch targets on `(max-width: 719px), (pointer: coarse)`.
- **Recipes rows** (when `standaloneRecipes.length > 0`):
  - Each row shows `<a href={href(`/recipe/${recipe.id}?mode=shop`)}>{recipe.name}</a>` (`display: inline-flex; align-items: center;`, `min-block-size: 2.75rem` on `(max-width: 719px), (pointer: coarse)`), inline multiplier `<input type="number" min="0.25" max="20" step="0.25" class="scale-input tabular" aria-label={`Scale ${recipe.name}`} value={entry.scale} oninput={...} onchange={...} onblur={(e) => { (e.currentTarget as HTMLInputElement).value = String(entry.scale); }} />` + `×` (with `font-size: max(1rem, 0.88rem)` and `min-block-size: 2.75rem` on `(max-width: 719px), (pointer: coarse)`), and remove button (`class="btn btn-ghost btn-icon"`, `aria-label={`Remove ${recipe.name} from grocery list`}`, `>= 2.75rem` on mobile/coarse pointers).

- [ ] **Step 2: Create `src/components/grocery/ManualItemsSection.svelte`**

Compact Band & Spine component (`<= 175` LOC):
- Props: `items: readonly ManualGroceryItem[]`, `visible: boolean`, `disabled?: boolean`, `onAdd: (text: string) => void`, `onToggle: (id: string) => void`, `onRemove: (id: string) => void`.
- Quick-add `<form class="manual-form" onsubmit={handleAdd}>` with `<input type="text" class="field" placeholder="Add item" aria-label="Add grocery item" bind:value={draft} />` and `<button type="submit" class="btn btn-primary btn-icon" aria-label="Add item" disabled={disabled || !draft.trim()}><Icon name="plus" size={17} /></button>`.
- When `visible && items.length > 0`, renders `<ul class="manual-list" aria-label="Other items">` styled identically to `.shop-list` (bordered cream card, `min-block-size: 2.85rem` rows, custom checkbox, strikethrough when checked, right-aligned `btn-ghost btn-icon` remove button with `aria-label={`Remove ${item.text}`}`).

- [ ] **Step 3: Create `src/views/GroceryView.svelte` and mount in `src/App.svelte`**

`GroceryView.svelte` (`<= 240` LOC):
- Header: `<h1>Groceries</h1>` + `<button type="button" class="btn btn-primary" disabled={!cookbook.ready} onclick={() => (pickerOpen = true)}><Icon name="plus" size={16} /><span>Add Recipes</span></button>`.
- Renders `<GrocerySourcesPanel />`.
- Maintains `let selectedFilterIds = $state<string[]>([]);` and prunes stale IDs via `$effect` whenever `filterOptions` changes.
- Derives:
  - `allContributions = buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap)`
  - `filterOptions = buildRecipeFilterOptions(allContributions, cookbook.grocery.manualItems.length > 0)`
  - `filteredContributions = filterContributions(allContributions, selectedFilterIds)`
  - `linkedItems = buildLinkedShopItems(filteredContributions)`
  - `showManual = shouldShowManualItems(selectedFilterIds)`
  - `visibleManualItems = showManual ? cookbook.grocery.manualItems : []`
  - `hasResettableProgress = linkedItems.some((i) => i.checked || i.partial) || visibleManualItems.some((m) => m.checked)`
- Renders `.list-bar` (when `filterOptions.length > 0 || hasResettableProgress`) with `<RecipeFilterPopover>` (when `filterOptions.length > 0`) and Reset button (`disabled={!hasResettableProgress}`, `visibility: hidden` when disabled for zero layout shift, calls `resetGlobalGroceryChecks(selectedFilterIds)`).
- Renders `<ShopList showBar={false} ... />` ONLY when `linkedItems.length > 0`.
- Renders `<ManualItemsSection visible={showManual} disabled={!cookbook.ready} items={cookbook.grocery.manualItems} onAdd={handleAddManual} onToggle={(id) => void toggleManualGroceryItem(id)} onRemove={(id) => void removeManualGroceryItem(id)} />`, where `handleAddManual(text)` guards `if (!cookbook.ready || !text.trim()) return;`, calls `void addManualGroceryItem(text)` (which synchronously updates `cookbook.grocery`), and if `selectedFilterIds.length > 0 && !selectedFilterIds.includes(MANUAL_FILTER_ID)` appends `MANUAL_FILTER_ID` to `selectedFilterIds` so the new manual item is immediately visible.
- Empty state gated strictly on `cookbook.ready && linkedItems.length === 0 && visibleManualItems.length === 0`.
- Mounts `<AddRecipesDialog open={pickerOpen} title="Add Recipes" selectedIds={cookbook.grocery.recipes.map(r => r.recipeId)} onClose={() => (pickerOpen = false)} onToggleRecipe={(id) => void toggleRecipeInGroceryList(id)} />` (omitting `scale` and `seedCheckedKeys` so `addRecipeToGroceryList` automatically seeds from the recipe's existing session / linked meal state!).

Update `src/App.svelte`:
- Import `GroceryView` and add `{:else if router.route.name === 'grocery'}<GroceryView />`.

- [ ] **Step 4: Verify line counts, typecheck, and tests**

Run: `wc -l src/components/grocery/*.svelte src/views/GroceryView.svelte src/App.svelte && pnpm check && pnpm test`
Expected: All files `<= 350` LOC; `check` and `test` PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/grocery/ src/views/GroceryView.svelte src/App.svelte
git commit -m "feat(grocery): add Global Grocery List view with sources panel and manual items"
```

---

### Task 7: Playwright E2E Suite & Real-Browser Accessibility/Performance Verification

**Files:**
- Create: `tests/e2e/global-grocery.spec.ts`

- [ ] **Step 1: Write comprehensive Playwright E2E test (`tests/e2e/global-grocery.spec.ts`)**

Test end-to-end across desktop (`1280×860`) and mobile (`390×844` and `375×812`):
1. **Individual recipe inclusion, bidirectional scale sync & linked checkmarks**:
   - Seed 3 recipes (sharing `unsalted butter`) and 2 meals.
   - Navigate to Recipe 1, click `"Add to grocery list"` (verify `<= 0.5px` layout shift), scale to `2×`, navigate to `/grocery`, verify scaled butter appears.
   - Scale Recipe 1 to `3×` on `/grocery`, navigate to `/recipe/:id?mode=shop` → verify scale is `3×`.
   - Check off butter on `/grocery` → navigate back to Recipe 1 Shop tab → verify butter is checked!
2. **Meal toggle & automatic updates**:
   - On `/meals` (and `/meal/:id`), toggle Meal 1's `"Groceries"` button on (verify `<= 0.5px` layout shift).
   - Navigate to `/grocery`, verify Meal 1's recipes appear.
   - Add Recipe 3 to Meal 1 → return to `/grocery` → verify Recipe 3's ingredients automatically appeared without re-toggling!
3. **Partial-check remaining quantity, partial-only Reset & cross-view linking**:
   - Check off `unsalted butter` in Meal 1's Grocery List (leaving Recipe 1 standalone unchecked) → open `/grocery` → verify `unsalted butter` is **unchecked**, shows only the remaining unchecked quantity, and lists `✓` for the already-bought source; verify Reset button IS enabled on this partial-only state; click the checkbox to complete the row across both!
   - Also verify Reset works on Meal Grocery List when only partial checkmarks exist after clearing a recipe filter.
4. **Multi-select recipe filter on BOTH Meal Grocery List and Global Grocery List + Manual items**:
   - On Meal 1 Grocery List: open `RecipeFilterPopover`, select 1 recipe (verify trigger width shifts `<= 0.5px` on `0 → 1` badge!), verify only that recipe's ingredients and recalculated quantities appear; check an item while filtered → clear filter → verify only that recipe's share was checked.
   - On Global Grocery List: filter to 1 recipe, then add a manual item (`"Paper towels"`) → verify `'__manual__'` is auto-included so `"Paper towels"` appears immediately; filter to `"Other"` only → verify no stray `"No ingredients."` appears above manual items; test Escape closes popover and restores focus.
5. **Persistence, Mobile & Mid-Width Layout, Zero Layout Shift & Touch Targets**:
   - Reload `/grocery` → verify all inclusions, scales, manual items, and checkmarks persist.
   - Across `375×812`, `390×844`, `540×844`, and `1280×860`: verify zero horizontal overflow (`scrollWidth - innerWidth <= 1`), `AppNav` with 3 links (`Recipes`, `Meals`, `Groceries`) stays within viewport and spine rail without clipping (`>= 44px` height), touch targets `>= 44px`, and toggle buttons shift `<= 0.5px`.

- [ ] **Step 2: Run full test suite (unit + integration + E2E + production build)**

Run: `pnpm check && pnpm test && pnpm build && pnpm e2e:test`
Expected: All unit, integration, build, and Playwright E2E tests PASS.

- [ ] **Step 3: Real-browser Chrome DevTools MCP accessibility & performance audit**

Start preview server, inspect `/grocery`, `/meals`, `/meal/:id?mode=shop`, and `/recipe/:id?mode=shop` in Chrome DevTools MCP (desktop + mobile):
- Verify accessibility tree (`take_snapshot`), keyboard navigation & focus restoration (Tab, Escape on popovers), WCAG AA contrast, zero console errors, zero layout shift on toggles/filters, and snappy responsiveness.
- Fix any issues discovered and re-verify.

- [ ] **Step 4: Final line-count audit & commit**

Verify every modified/created non-test source file is `<= 350` LOC and commit `tests/e2e/global-grocery.spec.ts` plus any polish fixes.
