<script lang="ts">
  import { recipeEntryKey } from '$lib/recipe/variants';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import Dialog from '$components/ui/Dialog.svelte';

  interface Props {
    open: boolean;
    title?: string;
    selectedKeys: string[];
    onClose: () => void;
    onToggleRecipe: (recipeId: string, variantId?: string) => void;
  }

  const {
    open,
    title = 'Meal Recipes',
    selectedKeys,
    onClose,
    onToggleRecipe,
  }: Props = $props();

  let filter = $state('');
  const selectedSet = $derived(new Set(selectedKeys));
  const list = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    return cookbook.recipes.filter(
      (r) =>
        !q ||
        r.name.toLowerCase().includes(q) ||
        Boolean(r.variants?.some((v) => v.name.toLowerCase().includes(q))),
    );
  });
</script>

<Dialog {open} {title} {onClose}>
  {#snippet body()}
    <div class="picker">
      <input
        id="add-recipes-filter"
        name="recipeFilter"
        type="search"
        class="field"
        placeholder="Filter recipes"
        aria-label="Filter recipes"
        bind:value={filter}
      />

      {#if list.length === 0}
        <p class="empty">No recipes available.</p>
      {:else}
        <ul class="list">
          {#each list as recipe (recipe.id)}
            <li>
              <label class="row">
                <input
                  type="checkbox"
                  checked={selectedSet.has(recipe.id)}
                  onchange={() => onToggleRecipe(recipe.id)}
                />
                <span>{recipe.name}</span>
              </label>

              {#if recipe.variants?.length}
                <ul class="variant-sublist">
                  {#each recipe.variants as variant (variant.id)}
                    <li>
                      <label class="row row-variant">
                        <input
                          type="checkbox"
                          checked={selectedSet.has(
                            recipeEntryKey(recipe.id, variant.id),
                          )}
                          aria-label={`${recipe.name} — ${variant.name}`}
                          onchange={() => onToggleRecipe(recipe.id, variant.id)}
                        />
                        <span>{variant.name}</span>
                      </label>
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
    gap: 0.65rem;
    padding: 0.65rem 0.85rem;
    min-block-size: 2.75rem;
    cursor: pointer;
  }

  .row-variant {
    padding-inline-start: 2.15rem;
    min-block-size: 2.5rem;
    font-size: 0.92rem;
    color: var(--ink-muted);
  }

  .row:hover {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .row:hover input[type='checkbox']:not(:checked) {
    border-color: var(--accent);
  }

  input[type='checkbox'] {
    inline-size: 1.15rem;
    block-size: 1.15rem;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .empty {
    color: var(--ink-muted);
    text-align: center;
    padding: var(--space-4);
  }
</style>
