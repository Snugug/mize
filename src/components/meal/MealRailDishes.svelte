<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';

  export interface MealDishItem {
    recipeId: string;
    name: string;
  }

  interface Props {
    items: MealDishItem[];
    selectedRecipeId?: string;
    highlightSelection: boolean;
    onSelect: (recipeId: string) => void;
    onRemove: (recipeId: string) => void;
  }

  const {
    items,
    selectedRecipeId,
    highlightSelection,
    onSelect,
    onRemove,
  }: Props = $props();
</script>

{#if items.length > 0}
  <ul class="dish-list">
    {#each items as item (item.recipeId)}
      <li class="dish-item">
        <button
          type="button"
          class="dish-btn"
          aria-current={highlightSelection && selectedRecipeId === item.recipeId
            ? 'true'
            : undefined}
          onclick={() => onSelect(item.recipeId)}
        >
          {item.name}
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-icon dish-rm"
          aria-label={`Remove ${item.name}`}
          title="Remove"
          onclick={() => onRemove(item.recipeId)}
        >
          <Icon name="close" size={15} />
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .dish-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border-block-start: 1px solid var(--border);
  }

  .dish-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.15rem;
    border-block-end: 1px solid var(--border);
  }

  .dish-btn {
    padding: 0.6rem 0.45rem;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.92rem;
    font-weight: 600;
    line-height: 1.3;
    text-align: left;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .dish-btn:hover {
    background: var(--surface);
    color: var(--ink);
  }

  .dish-btn[aria-current='true'] {
    color: var(--accent);
    background: var(--surface);
  }

  .dish-rm {
    min-inline-size: 2rem;
    min-block-size: 2rem;
    color: var(--ink-faint);
  }

  .dish-rm:hover {
    color: var(--ink);
  }
</style>
