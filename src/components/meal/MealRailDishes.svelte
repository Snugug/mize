<script lang="ts">
  export interface MealDishItem {
    recipeId: string;
    name: string;
    doneSteps: number;
    totalSteps: number;
  }

  interface Props {
    items: MealDishItem[];
    selectedRecipeId?: string;
    highlightSelection: boolean;
    onSelect: (recipeId: string) => void;
  }

  const {
    items,
    selectedRecipeId,
    highlightSelection,
    onSelect,
  }: Props = $props();
</script>

{#if items.length > 0}
  <ul class="rail-list">
    {#each items as item (item.recipeId)}
      <li class="rail-item">
        <button
          type="button"
          class="rail-row"
          aria-current={highlightSelection && selectedRecipeId === item.recipeId
            ? 'true'
            : undefined}
          onclick={() => onSelect(item.recipeId)}
        >
          <span class="rail-row-title">{item.name}</span>
          {#if item.totalSteps > 0}
            <span class="rail-row-meta tabular">
              {item.doneSteps}/{item.totalSteps}
            </span>
          {/if}
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .rail-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border-block-start: 1px solid var(--border);
  }

  .rail-item {
    border-block-end: 1px solid var(--border);
  }

  .rail-row {
    inline-size: 100%;
    display: grid;
    gap: 0.25rem;
    padding: 0.65rem 0.5rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink-muted);
    text-align: left;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .rail-row:hover {
    background: var(--surface);
    color: var(--ink);
  }

  .rail-row[aria-current='true'] {
    background: var(--surface);
    color: var(--ink);
  }

  .rail-row-title {
    font-size: 0.9rem;
    font-weight: 600;
    line-height: 1.3;
  }

  .rail-row[aria-current='true'] .rail-row-title {
    color: var(--accent);
  }

  .rail-row-meta {
    justify-self: end;
    font-size: 0.76rem;
    color: var(--ink-faint);
  }
</style>
