<script lang="ts">
  /**
   * Global Groceries filter & view bar: Meals and Recipes multi-select filters,
   * quiet Hide purchased checkbox, and Reset purchased icon button.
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
    hasResettableProgress: boolean;
    onToggleMeal: (id: string) => void;
    onClearMeals: () => void;
    onToggleRecipe: (id: string) => void;
    onClearRecipes: () => void;
    onToggleHidePurchased: (next: boolean) => void;
    onReset: () => void;
  }

  const {
    mealOptions,
    recipeOptions,
    selectedMealIds,
    selectedRecipeIds,
    hidePurchased,
    hasResettableProgress,
    onToggleMeal,
    onClearMeals,
    onToggleRecipe,
    onClearRecipes,
    onToggleHidePurchased,
    onReset,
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
    <label class="hide-toggle">
      <input
        type="checkbox"
        checked={hidePurchased}
        onchange={(e) =>
          onToggleHidePurchased((e.currentTarget as HTMLInputElement).checked)}
      />
      <span>Hide purchased</span>
    </label>

    <button
      type="button"
      class="btn btn-ghost btn-icon reset-btn"
      aria-label="Reset purchased items"
      title="Reset purchased items"
      disabled={!hasResettableProgress}
      onclick={onReset}
    >
      <Icon name="reset" size={17} />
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
    gap: 0.45rem;
  }

  .list-actions {
    margin-inline-start: auto;
  }

  .hide-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: 2.2rem;
    padding: 0 0.25rem;
    border-radius: var(--radius-md);
    color: var(--ink-muted);
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
    white-space: nowrap;
    cursor: pointer;
    transition: color 120ms ease;
  }

  .hide-toggle:hover,
  .hide-toggle:has(input:checked) {
    color: var(--ink);
  }

  .hide-toggle:hover input[type='checkbox']:not(:checked) {
    border-color: var(--accent);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .hide-toggle {
      min-block-size: 2.75rem;
    }
  }

  .reset-btn:disabled {
    visibility: hidden;
  }
</style>
