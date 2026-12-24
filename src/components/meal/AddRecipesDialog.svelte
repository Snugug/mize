<script lang="ts">
  import { cookbook } from '$lib/state/cookbook.svelte';
  import Dialog from '$components/ui/Dialog.svelte';

  interface Props {
    open: boolean;
    title?: string;
    selectedIds: string[];
    onClose: () => void;
    onToggleRecipe: (recipeId: string) => void;
  }

  const {
    open,
    title = 'Meal Recipes',
    selectedIds,
    onClose,
    onToggleRecipe,
  }: Props = $props();

  let filter = $state('');
  const selectedSet = $derived(new Set(selectedIds));
  const list = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    return cookbook.recipes.filter(
      (r) => !q || r.name.toLowerCase().includes(q),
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

  .list li:not(:last-child) {
    border-block-end: 1px solid var(--border);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.65rem 0.85rem;
    min-block-size: 2.75rem;
    cursor: pointer;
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
  }

  .empty {
    color: var(--ink-muted);
    text-align: center;
    padding: var(--space-4);
  }
</style>
