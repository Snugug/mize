<script lang="ts">
  /**
   * Global Groceries filter & action bar: Meals and Recipes multi-select filters,
   * Hide purchased (money / money-off toggle), and Clear list (trash).
   */
  import type { FilterOption } from '$lib/grocery';
  import RecipeFilterPopover from '$components/grocery/RecipeFilterPopover.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    mealOptions: readonly FilterOption[];
    recipeOptions: readonly FilterOption[];
    selectedMealIds: readonly string[];
    selectedRecipeIds: readonly string[];
    hidePurchased: boolean;
    onToggleMeal: (id: string) => void;
    onClearMeals: () => void;
    onToggleRecipe: (id: string) => void;
    onClearRecipes: () => void;
    onToggleHidePurchased: (next: boolean) => void;
    onRequestClear: () => void;
  }

  const {
    mealOptions,
    recipeOptions,
    selectedMealIds,
    selectedRecipeIds,
    hidePurchased,
    onToggleMeal,
    onClearMeals,
    onToggleRecipe,
    onClearRecipes,
    onToggleHidePurchased,
    onRequestClear,
  }: Props = $props();
</script>

<div class="list-bar">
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

<style>
  .list-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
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
</style>
