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
              <progress
                class="step-progress"
                value={item.doneSteps}
                max={item.totalSteps}
                aria-hidden="true"
              ></progress>
              <span class="step-count">{item.doneSteps}/{item.totalSteps}</span>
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
    gap: 0.35rem;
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
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.76rem;
    color: var(--ink-faint);
  }

  .step-progress {
    appearance: none;
    inline-size: 100%;
    block-size: 0.35rem;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface-hover);
    overflow: hidden;
  }

  .step-progress::-webkit-progress-bar {
    background: var(--surface-hover);
    border-radius: var(--radius-pill);
  }

  .step-progress::-webkit-progress-value {
    background: var(--active-time);
    border-radius: var(--radius-pill);
    transition: inline-size 160ms ease;
  }

  .step-progress::-moz-progress-bar {
    background: var(--active-time);
    border-radius: var(--radius-pill);
  }

  .step-count {
    white-space: nowrap;
  }
</style>
