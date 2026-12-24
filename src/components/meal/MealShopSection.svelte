<script lang="ts">
  /**
   * Meal Grocery List with header "Include in Groceries" toggle, shared multi-select
   * recipe filter, active filter chips, and per-recipe partial-check support.
   */
  import {
    buildLinkedShopItems,
    buildMealContributions,
    buildRecipeFilterOptions,
    filterContributions,
    type LinkedShopItem,
  } from '$lib/grocery';
  import type { MealRecord, RecipeRecord } from '$lib/types';
  import ActiveFilterChips, {
    type ActiveChip,
  } from '$components/grocery/ActiveFilterChips.svelte';
  import RecipeFilterPopover from '$components/grocery/RecipeFilterPopover.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';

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

  let selectedRecipeIds = $state<string[]>([]);

  const contributions = $derived(buildMealContributions(meal, recipeMap));
  const filterOptions = $derived(buildRecipeFilterOptions(contributions));

  $effect(() => {
    const valid = new Set(filterOptions.map((o) => o.value));
    const pruned = selectedRecipeIds.filter((id) => valid.has(id));
    if (pruned.length !== selectedRecipeIds.length) {
      selectedRecipeIds = pruned;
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
  const checkedKeys = $derived(
    linkedItems.filter((i) => i.checked).map((i) => i.canonicalKey),
  );

  function handleToggleFilter(id: string): void {
    selectedRecipeIds = selectedRecipeIds.includes(id)
      ? selectedRecipeIds.filter((v) => v !== id)
      : [...selectedRecipeIds, id];
  }

  function handleToggleRow(key: string): void {
    const item = linkedItems.find((i) => i.canonicalKey === key);
    if (item) onToggleItem(item);
  }
</script>

<ShopList
  title="Grocery List"
  items={linkedItems}
  {checkedKeys}
  showSources
  onToggle={handleToggleRow}
  onReset={() => onReset(selectedRecipeIds)}
>
  {#snippet barControls()}
    {#if filterOptions.length > 0}
      <RecipeFilterPopover
        label="Recipes"
        options={filterOptions}
        selected={selectedRecipeIds}
        onToggle={handleToggleFilter}
        onClear={() => (selectedRecipeIds = [])}
      />
    {/if}

    <label class="include-toggle">
      <input
        type="checkbox"
        checked={Boolean(meal.includeInGroceryList)}
        onchange={onToggleIncludeInGroceryList}
      />
      <span>Include in Groceries</span>
    </label>
  {/snippet}

  {#snippet belowBar()}
    <ActiveFilterChips
      chips={activeFilterChips}
      ariaLabel="Active recipe filters"
    />
  {/snippet}
</ShopList>

<style>
  .include-toggle {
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

  .include-toggle:hover,
  .include-toggle:has(input:checked) {
    color: var(--ink);
  }

  .include-toggle:hover input[type='checkbox']:not(:checked) {
    border-color: var(--accent);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .include-toggle {
      min-block-size: 2.75rem;
    }
  }
</style>
