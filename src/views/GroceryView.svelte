<script lang="ts">
  /**
   * Top-level Global Grocery List page (/grocery): collects included meals, standalone recipes,
   * and parsed open-list extra ingredients with sticky Meal + Recipe + text filtering,
   * global Hide purchased, Reset purchased items, and Clear list.
   */
  import {
    buildGlobalContributions,
    buildLinkedShopItems,
    buildMealFilterOptions,
    buildRecipeFilterOptions,
    filterContributions,
    filterShopItemsByQuery,
  } from '$lib/grocery';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import {
    clearGroceryScopeFilters,
    groceryFilters,
    readGroceryScopeFilters,
    setHidePurchased,
    writeGroceryScopeFilters,
  } from '$lib/state/grocery-filters.svelte';
  import {
    addExtraGroceryIngredients,
    clearGlobalGroceryList,
    resetGlobalGroceryChecks,
    toggleLinkedShopItem,
  } from '$lib/state/grocery.svelte';
  import ActiveFilterChips, {
    type ActiveChip,
  } from '$components/grocery/ActiveFilterChips.svelte';
  import AddIngredientsDialog from '$components/grocery/AddIngredientsDialog.svelte';
  import GroceryToolbar from '$components/grocery/GroceryToolbar.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  const SCOPE_KEY = 'global';
  const initialFilters = readGroceryScopeFilters(SCOPE_KEY);

  let addDialogOpen = $state(false);
  let clearDialogOpen = $state(false);
  let searchQuery = $state(initialFilters.query);
  let selectedMealIds = $state<string[]>(initialFilters.mealIds);
  let selectedRecipeIds = $state<string[]>(initialFilters.recipeIds);

  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));
  const allContributions = $derived(
    buildGlobalContributions(cookbook.meals, cookbook.grocery, recipeMap),
  );
  const mealFilterOptions = $derived(buildMealFilterOptions(allContributions));
  const recipeFilterOptions = $derived(
    buildRecipeFilterOptions(allContributions),
  );

  function persistFilters(
    query: string,
    mealIds: string[],
    recipeIds: string[],
  ): void {
    writeGroceryScopeFilters(SCOPE_KEY, { query, mealIds, recipeIds });
  }

  function updateQuery(next: string): void {
    searchQuery = next;
    persistFilters(next, selectedMealIds, selectedRecipeIds);
  }

  function updateMeals(next: string[]): void {
    selectedMealIds = next;
    persistFilters(searchQuery, next, selectedRecipeIds);
  }

  function updateRecipes(next: string[]): void {
    selectedRecipeIds = next;
    persistFilters(searchQuery, selectedMealIds, next);
  }

  $effect(() => {
    if (!cookbook.ready) return;
    const validMeals = new Set(mealFilterOptions.map((o) => o.value));
    const nextMeals = selectedMealIds.filter((id) => validMeals.has(id));
    if (nextMeals.length !== selectedMealIds.length) {
      updateMeals(nextMeals);
    }
  });

  $effect(() => {
    if (!cookbook.ready) return;
    const validRecipes = new Set(recipeFilterOptions.map((o) => o.value));
    const nextRecipes = selectedRecipeIds.filter((id) => validRecipes.has(id));
    if (nextRecipes.length !== selectedRecipeIds.length) {
      updateRecipes(nextRecipes);
    }
  });

  const activeCriteria = $derived({
    mealIds: selectedMealIds,
    recipeIds: selectedRecipeIds,
  });

  const filteredContributions = $derived(
    filterContributions(allContributions, activeCriteria),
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

  const activeChips = $derived.by(() => {
    const chips: ActiveChip[] = [];
    for (const id of selectedMealIds) {
      const opt = mealFilterOptions.find((o) => o.value === id);
      if (opt) {
        chips.push({
          key: `meal:${id}`,
          label: opt.label,
          onRemove: () =>
            updateMeals(selectedMealIds.filter((v) => v !== id)),
        });
      }
    }
    for (const id of selectedRecipeIds) {
      const opt = recipeFilterOptions.find((o) => o.value === id);
      if (opt) {
        chips.push({
          key: `recipe:${id}`,
          label: opt.label,
          onRemove: () =>
            updateRecipes(selectedRecipeIds.filter((v) => v !== id)),
        });
      }
    }
    return chips;
  });

  function toggleId(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((v) => v !== id) : [...list, id];
  }

  function handleToggleIngredient(canonicalKey: string): void {
    const item = linkedItems.find((i) => i.canonicalKey === canonicalKey);
    if (item) void toggleLinkedShopItem(item);
  }

  async function handleConfirmClear(): Promise<void> {
    clearDialogOpen = false;
    searchQuery = '';
    selectedMealIds = [];
    selectedRecipeIds = [];
    clearGroceryScopeFilters(SCOPE_KEY);
    await clearGlobalGroceryList();
  }
</script>

<section class="grocery-page" aria-label="Groceries">
  <header class="head">
    <h1>Groceries</h1>

    <button
      type="button"
      class="btn btn-primary"
      disabled={!cookbook.ready}
      onclick={() => (addDialogOpen = true)}
    >
      <Icon name="plus" size={16} />
      <span>Add</span>
    </button>
  </header>

  {#if cookbook.ready}
    {#if allContributions.length > 0}
      <GroceryToolbar
        query={searchQuery}
        mealOptions={mealFilterOptions}
        recipeOptions={recipeFilterOptions}
        {selectedMealIds}
        {selectedRecipeIds}
        hidePurchased={groceryFilters.hidePurchased}
        {canResetPurchased}
        onQuery={updateQuery}
        onToggleMeal={(id) => updateMeals(toggleId(selectedMealIds, id))}
        onClearMeals={() => updateMeals([])}
        onToggleRecipe={(id) => updateRecipes(toggleId(selectedRecipeIds, id))}
        onClearRecipes={() => updateRecipes([])}
        onToggleHidePurchased={setHidePurchased}
        onResetPurchased={() => void resetGlobalGroceryChecks(activeCriteria)}
        onRequestClear={() => (clearDialogOpen = true)}
      />

      <ActiveFilterChips chips={activeChips} />

      {#if queryItems.length === 0}
        <div class="empty">
          <p>No matching ingredients.</p>
        </div>
      {:else if visibleItems.length === 0}
        <div class="empty">
          <p>All items purchased.</p>
        </div>
      {:else}
        <ShopList
          items={visibleItems}
          {checkedKeys}
          showBar={false}
          showSources
          onToggle={handleToggleIngredient}
          onReset={() => void resetGlobalGroceryChecks(activeCriteria)}
        />
      {/if}
    {:else}
      <div class="empty">
        <p>No groceries yet.</p>
      </div>
    {/if}
  {/if}
</section>

<AddIngredientsDialog
  open={addDialogOpen}
  onClose={() => (addDialogOpen = false)}
  onAdd={(text) => void addExtraGroceryIngredients(text)}
/>

<Dialog
  open={clearDialogOpen}
  title="Clear grocery list"
  onClose={() => (clearDialogOpen = false)}
>
  {#snippet body()}
    <div class="confirm-actions">
      <button type="button" class="btn" onclick={() => (clearDialogOpen = false)}>
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-danger"
        onclick={() => void handleConfirmClear()}
      >
        Clear List
      </button>
    </div>
  {/snippet}
</Dialog>

<style>
  .grocery-page {
    display: grid;
    gap: var(--space-4);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
  }

  .head h1 {
    font-size: clamp(1.8rem, 3.4vw, 2.5rem);
  }

  .empty {
    padding: 3rem 0;
    text-align: center;
    color: var(--ink-muted);
    border-block: 1px solid var(--border);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
