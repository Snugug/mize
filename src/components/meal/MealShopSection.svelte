<script lang="ts">
  /**
   * Meal Grocery List with shared GroceryToolbar (text filter, Recipes multi-select,
   * Include in groceries icon toggle, global Hide purchased, Reset purchased items),
   * sticky per-meal filters, active filter chips, and per-recipe partial-check support.
   */
  import {
    buildLinkedShopItems,
    buildMealContributions,
    buildRecipeFilterOptions,
    filterContributions,
    filterShopItemsByQuery,
    type LinkedShopItem,
  } from '$lib/grocery';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import {
    groceryFilters,
    readGroceryScopeFilters,
    setHidePurchased,
    writeGroceryScopeFilters,
  } from '$lib/state/grocery-filters.svelte';
  import type { MealRecord, RecipeRecord } from '$lib/types';
  import ActiveFilterChips, {
    type ActiveChip,
  } from '$components/grocery/ActiveFilterChips.svelte';
  import GroceryToolbar from '$components/grocery/GroceryToolbar.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    meal: MealRecord;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onToggleIncludeInGroceryList: () => void;
    onToggleItem: (item: LinkedShopItem) => void;
    onReset: (selectedRecipeIds: string[]) => void;
  }

  const {
    meal,
    recipeMap,
    onToggleIncludeInGroceryList,
    onToggleItem,
    onReset,
  }: Props = $props();

  const scopeKey = $derived(`meal:${meal.id}`);

  let searchQuery = $state('');
  let selectedRecipeIds = $state<string[]>([]);

  $effect(() => {
    const saved = readGroceryScopeFilters(scopeKey);
    searchQuery = saved.query;
    selectedRecipeIds = saved.recipeIds;
  });

  const contributions = $derived(buildMealContributions(meal, recipeMap));
  const filterOptions = $derived(buildRecipeFilterOptions(contributions));

  function persistFilters(query: string, recipeIds: string[]): void {
    writeGroceryScopeFilters(scopeKey, { query, mealIds: [], recipeIds });
  }

  function updateQuery(next: string): void {
    searchQuery = next;
    persistFilters(next, selectedRecipeIds);
  }

  function updateSelectedRecipes(next: string[]): void {
    selectedRecipeIds = next;
    persistFilters(searchQuery, next);
  }

  $effect(() => {
    if (!cookbook.ready) return;
    const valid = new Set(filterOptions.map((o) => o.value));
    const pruned = selectedRecipeIds.filter((id) => valid.has(id));
    if (pruned.length !== selectedRecipeIds.length) {
      updateSelectedRecipes(pruned);
    }
  });

  const activeFilterChips = $derived<ActiveChip[]>(
    selectedRecipeIds
      .map((id) => filterOptions.find((o) => o.value === id))
      .filter((o): o is NonNullable<typeof o> => Boolean(o))
      .map((opt) => ({
        key: opt.value,
        label: opt.label,
        onRemove: () => handleToggleFilter(opt.value),
      })),
  );

  const filteredContributions = $derived(
    filterContributions(contributions, { recipeIds: selectedRecipeIds }),
  );
  const linkedItems = $derived(buildLinkedShopItems(filteredContributions));
  const queryItems = $derived(filterShopItemsByQuery(linkedItems, searchQuery));
  const visibleItems = $derived(
    groceryFilters.hidePurchased
      ? queryItems.filter((i) => !i.checked)
      : queryItems,
  );
  const checkedKeys = $derived(
    visibleItems.filter((i) => i.checked).map((i) => i.canonicalKey),
  );
  const canResetPurchased = $derived(
    linkedItems.some((i) => i.checked || i.partial),
  );

  function handleToggleFilter(id: string): void {
    const next = selectedRecipeIds.includes(id)
      ? selectedRecipeIds.filter((v) => v !== id)
      : [...selectedRecipeIds, id];
    updateSelectedRecipes(next);
  }

  function handleToggleRow(key: string): void {
    const item = linkedItems.find((i) => i.canonicalKey === key);
    if (item) onToggleItem(item);
  }
</script>

<section class="meal-shop" aria-label="Meal grocery list">
  <header class="shop-head">
    <h2 class="shop-title">Grocery List</h2>

    <button
      type="button"
      class="btn btn-ghost btn-icon include-btn"
      aria-pressed={Boolean(meal.includeInGroceryList)}
      aria-label="Include in groceries"
      title="Include in groceries"
      onclick={onToggleIncludeInGroceryList}
    >
      <Icon name={meal.includeInGroceryList ? 'cart-checkout' : 'cart-off'} size={19} />
    </button>
  </header>

  {#if contributions.length > 0}
    <GroceryToolbar
      query={searchQuery}
      recipeOptions={filterOptions}
      {selectedRecipeIds}
      hidePurchased={groceryFilters.hidePurchased}
      {canResetPurchased}
      onQuery={updateQuery}
      onToggleRecipe={handleToggleFilter}
      onClearRecipes={() => updateSelectedRecipes([])}
      onToggleHidePurchased={setHidePurchased}
      onResetPurchased={() => onReset(selectedRecipeIds)}
    />

    <ActiveFilterChips
      chips={activeFilterChips}
      ariaLabel="Active recipe filters"
    />

    {#if queryItems.length === 0}
      <p class="empty">No matching ingredients.</p>
    {:else if visibleItems.length === 0}
      <p class="empty">All items purchased.</p>
    {:else}
      <ShopList
        items={visibleItems}
        {checkedKeys}
        showBar={false}
        showSources
        onToggle={handleToggleRow}
        onReset={() => onReset(selectedRecipeIds)}
      />
    {/if}
  {:else}
    <p class="empty">No ingredients.</p>
  {/if}
</section>

<style>
  .meal-shop {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .shop-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .shop-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
  }

  .include-btn {
    color: var(--ink-muted);
  }

  .include-btn[aria-pressed='true'] {
    color: var(--active-time-soft);
  }

  @media (hover: hover) {
    .include-btn:hover:not(:disabled) {
      border-color: var(--active-time-soft);
      color: var(--active-time-soft);
    }
  }

  @media (forced-colors: active) {
    .include-btn[aria-pressed='true'] {
      color: Highlight;
    }
  }

  .empty {
    padding: var(--space-5) 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }
</style>
