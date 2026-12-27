<script lang="ts">
  /**
   * Shared Grocery List toolbar used by Global, Meal, and Recipe grocery lists:
   * text filter, optional Meals/Recipes multi-select popovers, Hide purchased toggle,
   * Reset purchased items, and optional Global Clear list button. Uses container-aware
   * intrinsic flexbox so control clusters wrap progressively instead of breaking all at once.
   */
  import type { FilterOption } from '$lib/grocery';
  import RecipeFilterPopover from '$components/grocery/RecipeFilterPopover.svelte';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    query: string;
    mealOptions?: readonly FilterOption[];
    recipeOptions?: readonly FilterOption[];
    selectedMealIds?: readonly string[];
    selectedRecipeIds?: readonly string[];
    hidePurchased: boolean;
    canResetPurchased: boolean;
    onQuery: (next: string) => void;
    onToggleMeal?: (id: string) => void;
    onClearMeals?: () => void;
    onToggleRecipe?: (id: string) => void;
    onClearRecipes?: () => void;
    onToggleHidePurchased: (next: boolean) => void;
    onResetPurchased: () => void;
    onRequestClear?: () => void;
  }

  const {
    query,
    mealOptions = [],
    recipeOptions = [],
    selectedMealIds = [],
    selectedRecipeIds = [],
    hidePurchased,
    canResetPurchased,
    onQuery,
    onToggleMeal,
    onClearMeals,
    onToggleRecipe,
    onClearRecipes,
    onToggleHidePurchased,
    onResetPurchased,
    onRequestClear,
  }: Props = $props();

  const uid = $props.id();
  let resetDialogOpen = $state(false);
  const hasMealFilter = $derived(
    mealOptions.length > 0 && Boolean(onToggleMeal) && Boolean(onClearMeals),
  );
  const hasRecipeFilter = $derived(
    recipeOptions.length > 0 && Boolean(onToggleRecipe) && Boolean(onClearRecipes),
  );
  const hasScopeFilters = $derived(
    selectedMealIds.length > 0 || selectedRecipeIds.length > 0,
  );
  const resetMessage = $derived(
    hasScopeFilters
      ? 'Uncheck all purchased items matching your active filters?'
      : 'Uncheck all purchased items in this grocery list?',
  );

  function handleConfirmReset(): void {
    resetDialogOpen = false;
    onResetPurchased();
  }
</script>

<search class="list-bar-wrap" aria-label="Filter grocery list">
  <div class="list-bar">
    <label class="search">
      <Icon name="search" size={15} />
      <input
        id={`grocery-search-${uid}`}
        name="grocerySearch"
        type="search"
        value={query}
        placeholder="Filter"
        autocomplete="off"
        aria-label="Filter groceries"
        oninput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <div class="bar-controls">
      {#if hasMealFilter || hasRecipeFilter}
        <div class="filter-group" role="group" aria-label="Filter by source">
          {#if hasMealFilter && onToggleMeal && onClearMeals}
            <RecipeFilterPopover
              label="Meals"
              icon="restaurant"
              options={mealOptions}
              selected={selectedMealIds}
              onToggle={onToggleMeal}
              onClear={onClearMeals}
            />
          {/if}

          {#if hasRecipeFilter && onToggleRecipe && onClearRecipes}
            <RecipeFilterPopover
              label="Recipes"
              icon="filter"
              options={recipeOptions}
              selected={selectedRecipeIds}
              onToggle={onToggleRecipe}
              onClear={onClearRecipes}
            />
          {/if}
        </div>
      {/if}

      <div class="list-actions" role="group" aria-label="List actions">
        <button
          type="button"
          class="btn btn-ghost btn-icon toggle-btn"
          aria-pressed={hidePurchased}
          aria-label="Hide purchased items"
          title="Hide purchased items"
          onclick={() => onToggleHidePurchased(!hidePurchased)}
        >
          <Icon name={hidePurchased ? 'money-off' : 'money'} size={18} />
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-icon"
          aria-label="Reset purchased items"
          title="Reset purchased items"
          disabled={!canResetPurchased}
          onclick={() => (resetDialogOpen = true)}
        >
          <Icon name="reset" size={17} />
        </button>

        {#if onRequestClear}
          <button
            type="button"
            class="btn btn-ghost btn-icon clear-list-btn"
            aria-label="Clear grocery list"
            title="Clear grocery list"
            onclick={onRequestClear}
          >
            <Icon name="trash" size={17} />
          </button>
        {/if}
      </div>
    </div>
  </div>
</search>

<ConfirmDialog
  open={resetDialogOpen}
  title="Reset purchased items"
  message={resetMessage}
  confirmLabel="Reset"
  onConfirm={handleConfirmReset}
  onCancel={() => (resetDialogOpen = false)}
/>

<style>
  .list-bar-wrap {
    container: grocery-bar / inline-size;
    display: block;
    min-inline-size: 0;
  }

  .list-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: safe center;
    gap: 0.45rem 0.6rem;
    min-inline-size: 0;
  }

  .search {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 0.4rem;
    flex: 999 1 11rem;
    min-inline-size: 0;
    min-block-size: 2.2rem;
    padding-inline: 0.65rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink-muted);
  }

  .search:focus-within {
    border-color: var(--ink);
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }

  .search input {
    min-inline-size: 0;
    inline-size: 100%;
    border: 0;
    outline: 0;
    box-shadow: none;
    background: transparent;
    color: var(--ink);
    font-size: max(1rem, 0.9rem);
  }

  .search input::placeholder {
    color: var(--ink-muted);
  }

  .bar-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: safe center;
    gap: 0.4rem 0.6rem;
    flex: 1 0 auto;
    max-inline-size: 100%;
    min-inline-size: 0;
  }

  .filter-group {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    flex: 0 1 auto;
    min-inline-size: 0;
  }

  .list-actions {
    display: inline-flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 0.25rem;
    flex: 0 0 auto;
    margin-inline-start: auto;
  }

  .toggle-btn[aria-pressed='true'] {
    color: var(--accent);
  }

  @media (hover: hover) {
    .clear-list-btn:hover:not(:disabled) {
      border-color: var(--danger);
      color: var(--danger);
    }
  }

  @media (forced-colors: active) {
    .toggle-btn[aria-pressed='true'] {
      color: Highlight;
    }
  }

  @container grocery-bar (inline-size < 24rem) {
    .list-bar {
      column-gap: 0.35rem;
    }

    .bar-controls {
      column-gap: 0.35rem;
    }

    .filter-group {
      gap: 0.3rem;
    }

    .list-actions {
      gap: 0.1rem;
    }

    .filter-group :global(.rf-btn) {
      padding-inline: 0.5rem;
      gap: 0.25rem;
    }
  }

  @media (pointer: coarse) {
    .search {
      min-block-size: 2.75rem;
    }
  }
</style>
