<script lang="ts">
  /**
   * Global Groceries filter & action bar: text search, Meals and Recipes multi-select filters,
   * Hide purchased (money / money-off toggle), and Clear list (trash).
   */
  import type { FilterOption } from '$lib/grocery';
  import RecipeFilterPopover from '$components/grocery/RecipeFilterPopover.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    query: string;
    mealOptions: readonly FilterOption[];
    recipeOptions: readonly FilterOption[];
    selectedMealIds: readonly string[];
    selectedRecipeIds: readonly string[];
    hidePurchased: boolean;
    onQuery: (next: string) => void;
    onToggleMeal: (id: string) => void;
    onClearMeals: () => void;
    onToggleRecipe: (id: string) => void;
    onClearRecipes: () => void;
    onToggleHidePurchased: (next: boolean) => void;
    onRequestClear: () => void;
  }

  const {
    query,
    mealOptions,
    recipeOptions,
    selectedMealIds,
    selectedRecipeIds,
    hidePurchased,
    onQuery,
    onToggleMeal,
    onClearMeals,
    onToggleRecipe,
    onClearRecipes,
    onToggleHidePurchased,
    onRequestClear,
  }: Props = $props();
</script>

<search class="list-bar">
  <label class="search">
    <Icon name="search" size={15} />
    <input
      id="grocery-search"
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
    <div class="filter-group">
      {#if mealOptions.length > 0}
        <RecipeFilterPopover
          label="Meals"
          icon="restaurant"
          options={mealOptions}
          selected={selectedMealIds}
          onToggle={onToggleMeal}
          onClear={onClearMeals}
        />
      {/if}

      {#if recipeOptions.length > 0}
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

    <div class="list-actions">
      <button
        type="button"
        class={['btn', 'btn-ghost', 'btn-icon', hidePurchased && 'hide-active']}
        aria-pressed={hidePurchased}
        aria-label={hidePurchased ? 'Show purchased items' : 'Hide purchased items'}
        title={hidePurchased ? 'Show purchased items' : 'Hide purchased items'}
        onclick={() => onToggleHidePurchased(!hidePurchased)}
      >
        <Icon name={hidePurchased ? 'money-off' : 'money'} size={18} />
      </button>

      <button
        type="button"
        class="btn btn-ghost btn-icon clear-list-btn"
        aria-label="Clear grocery list"
        title="Clear grocery list"
        onclick={onRequestClear}
      >
        <Icon name="trash" size={17} />
      </button>
    </div>
  </div>
</search>

<style>
  .list-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem 0.65rem;
  }

  .search {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 0.4rem;
    flex: 1 1 12rem;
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
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  .filter-group,
  .list-actions {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
  }

  .filter-group {
    gap: 0.4rem;
  }

  .list-actions {
    margin-inline-start: auto;
  }

  .hide-active {
    color: var(--accent);
  }

  .clear-list-btn:hover:not(:disabled) {
    border-color: var(--danger);
    color: var(--danger);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .search {
      flex-basis: 100%;
      min-block-size: 2.75rem;
    }
  }
</style>
