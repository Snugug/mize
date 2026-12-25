<script lang="ts">
  /**
   * Recipe Shop View grocery list with shared GroceryToolbar (text filter,
   * global Hide purchased, Reset purchased items) and sticky per-recipe search filter.
   */
  import { filterShopItemsByQuery, sortShopItems } from '$lib/grocery';
  import {
    groceryFilters,
    readGroceryScopeFilters,
    setHidePurchased,
    writeGroceryScopeFilters,
  } from '$lib/state/grocery-filters.svelte';
  import type { AggregatedIngredient } from '$lib/types';
  import GroceryToolbar from '$components/grocery/GroceryToolbar.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';

  interface Props {
    recipeId: string;
    scopeKey?: string;
    items: readonly AggregatedIngredient[];
    checkedKeys: string[];
    onToggle: (canonicalKey: string) => void;
    onReset: () => void;
  }

  const {
    recipeId,
    scopeKey: scopeKeyProp,
    items,
    checkedKeys,
    onToggle,
    onReset,
  }: Props = $props();

  const scopeKey = $derived(scopeKeyProp ?? `recipe:${recipeId}`);
  let searchQuery = $state('');

  $effect(() => {
    const saved = readGroceryScopeFilters(scopeKey);
    searchQuery = saved.query;
  });

  function updateQuery(next: string): void {
    searchQuery = next;
    writeGroceryScopeFilters(scopeKey, {
      query: next,
      mealIds: [],
      recipeIds: [],
    });
  }

  const sortedItems = $derived(sortShopItems(items));
  const checkedSet = $derived(new Set(checkedKeys));
  const queryItems = $derived(filterShopItemsByQuery(sortedItems, searchQuery));
  const visibleItems = $derived(
    groceryFilters.hidePurchased
      ? queryItems.filter((i) => !checkedSet.has(i.canonicalKey))
      : queryItems,
  );
  const canResetPurchased = $derived(
    sortedItems.some((i) => checkedSet.has(i.canonicalKey)),
  );
</script>

<div class="recipe-shop">
  {#if sortedItems.length > 0}
    <GroceryToolbar
      query={searchQuery}
      hidePurchased={groceryFilters.hidePurchased}
      {canResetPurchased}
      onQuery={updateQuery}
      onToggleHidePurchased={setHidePurchased}
      onResetPurchased={onReset}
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
        {onToggle}
        {onReset}
      />
    {/if}
  {:else}
    <p class="empty">No ingredients.</p>
  {/if}
</div>

<style>
  .recipe-shop {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .empty {
    padding: var(--space-5) 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }
</style>
