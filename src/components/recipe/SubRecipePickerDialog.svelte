<script lang="ts">
  /**
   * Searchable Sub-Recipe & Variant picker dialog modeled on AddRecipesDialog.
   * Omits the current recipe and any ancestor that would create a circular reference.
   */
  import { detectCycle } from '$lib/recipe/sub-recipes';
  import { recipeEntryKey } from '$lib/recipe/variants';
  import type { RecipeRecord } from '$lib/types';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    open: boolean;
    parentRecipeId?: string;
    selectedKey?: string;
    recipes: readonly RecipeRecord[];
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onClose: () => void;
    onSelect: (recipeId: string, variantId?: string) => void;
  }

  const {
    open,
    parentRecipeId,
    selectedKey,
    recipes,
    recipeMap,
    onClose,
    onSelect,
  }: Props = $props();

  let filter = $state('');

  $effect(() => {
    if (open) filter = '';
  });

  const eligibleRecipes = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    return recipes.filter((r) => {
      if (parentRecipeId && detectCycle(parentRecipeId, r.id, recipeMap)) {
        return false;
      }
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        Boolean(r.variants?.some((v) => v.name.toLowerCase().includes(q)))
      );
    });
  });

  function choose(recipeId: string, variantId?: string): void {
    onSelect(recipeId, variantId);
    onClose();
  }
</script>

<Dialog {open} title="Select Sub-Recipe" {onClose}>
  {#snippet body()}
    <div class="picker">
      <input
        id="sub-recipe-filter"
        name="subRecipeFilter"
        type="search"
        class="field"
        placeholder="Filter recipes"
        aria-label="Filter recipes"
        bind:value={filter}
      />

      {#if eligibleRecipes.length === 0}
        <p class="empty">No matching recipes.</p>
      {:else}
        <ul class="list">
          {#each eligibleRecipes as recipe (recipe.id)}
            <li>
              <button
                type="button"
                class={['row', selectedKey === recipe.id && 'is-selected']}
                onclick={() => choose(recipe.id)}
              >
                <span class="row-name">{recipe.name}</span>
                {#if selectedKey === recipe.id}
                  <Icon name="check" size={16} />
                {/if}
              </button>

              {#if recipe.variants?.length}
                <ul class="variant-sublist">
                  {#each recipe.variants as variant (variant.id)}
                    <li>
                      <button
                        type="button"
                        class={[
                          'row',
                          'row-variant',
                          selectedKey === recipeEntryKey(recipe.id, variant.id) &&
                            'is-selected',
                        ]}
                        onclick={() => choose(recipe.id, variant.id)}
                      >
                        <span class="row-name">{variant.name}</span>
                        {#if selectedKey === recipeEntryKey(recipe.id, variant.id)}
                          <Icon name="check" size={16} />
                        {/if}
                      </button>
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/snippet}
</Dialog>

<style>
  .picker {
    display: grid;
    gap: var(--space-3);
  }

  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    max-block-size: 20rem;
    overflow-y: auto;
  }

  .list > li:not(:last-child) {
    border-block-end: 1px solid var(--border);
  }

  .variant-sublist {
    list-style: none;
    margin: 0;
    padding: 0;
    background: color-mix(in srgb, var(--surface-subtle) 45%, var(--surface));
    border-block-start: 1px dashed var(--border);
  }

  .variant-sublist li:not(:last-child) {
    border-block-end: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.65rem;
    inline-size: 100%;
    padding: 0.65rem 0.85rem;
    min-block-size: 2.75rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    text-align: left;
  }

  .row-variant {
    padding-inline-start: 2rem;
    min-block-size: 2.5rem;
    font-size: 0.92rem;
    color: var(--ink-muted);
  }

  .row:hover {
    background: var(--surface-bright);
    color: var(--ink);
  }

  .row.is-selected {
    background: var(--surface-subtle);
    color: var(--ink);
    font-weight: var(--font-body-bold-weight);
  }

  .empty {
    color: var(--ink-muted);
    text-align: center;
    padding: var(--space-4);
  }
</style>
