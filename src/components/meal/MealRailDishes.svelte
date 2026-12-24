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
    position: relative;
    inline-size: 100%;
    display: grid;
    gap: 0.35rem;
    padding: 0.65rem 0.55rem 0.65rem calc(0.6rem + 9px);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink-muted);
    text-align: left;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .rail-row::before {
    content: '';
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: 9px;
    background: linear-gradient(
      to right,
      var(--spine-gold) 0 33.333%,
      var(--spine-orange) 33.333% 66.666%,
      var(--spine-roast) 66.666% 100%
    );
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .rail-row:hover {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .rail-row:hover::before {
    opacity: 0.45;
  }

  .rail-row[aria-current='true'] {
    background: transparent;
    color: var(--ink);
  }

  .rail-row[aria-current='true']::before {
    opacity: 1;
  }

  .rail-row[aria-current='true']:hover {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .rail-row-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures discretionary-ligatures contextual;
    font-variant-numeric: diagonal-fractions ordinal;
    font-feature-settings: var(--font-title-features);
    font-size: 0.95rem;
    line-height: 1.25;
  }

  .rail-row[aria-current='true'] .rail-row-title {
    color: var(--ink);
  }

  .rail-row[aria-current='true']:hover .rail-row-title {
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
    background: rgb(36 21 11 / 0.14);
    overflow: hidden;
  }

  .step-progress::-webkit-progress-bar {
    background: rgb(36 21 11 / 0.14);
    border-radius: var(--radius-pill);
  }

  .step-progress::-webkit-progress-value {
    background: var(--accent);
    border-radius: var(--radius-pill);
    transition: inline-size 160ms ease;
  }

  .step-progress::-moz-progress-bar {
    background: var(--accent);
    border-radius: var(--radius-pill);
  }

  .step-count {
    white-space: nowrap;
    font-variant-numeric: lining-nums tabular-nums;
    font-feature-settings: 'lnum' 1, 'tnum' 1;
  }
</style>
