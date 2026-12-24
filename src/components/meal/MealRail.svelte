<script lang="ts">
  /**
   * Band & Spine meal rail (wide) / collapsible <details> recipe menu (narrow).
   * Keeps the exact Band & Spine rail layout (Grocery List button + dish progress
   * list + Add recipes control) and collapses cleanly on narrow viewports via
   * --collapsed style queries.
   */
  import { collapse } from '$lib/ui/collapse';
  import Icon from '$components/ui/Icon.svelte';
  import MealRailDishes, { type MealDishItem } from './MealRailDishes.svelte';

  interface Props {
    name: string;
    mode: 'cook' | 'shop' | 'plan';
    items: MealDishItem[];
    selectedRecipeId?: string;
    onSelectRecipe: (recipeId: string) => void;
    onSelectPlan: () => void;
    onSelectShop: () => void;
    onOpenPicker: () => void;
  }

  const {
    name,
    mode,
    items,
    selectedRecipeId,
    onSelectRecipe,
    onSelectPlan,
    onSelectShop,
    onOpenPicker,
  }: Props = $props();

  let detailsEl = $state<HTMLDetailsElement>();

  function collapseIfNarrow(): void {
    if (!detailsEl) return;
    const isCollapsed =
      getComputedStyle(detailsEl).getPropertyValue('--collapsed').trim() === '1';
    if (isCollapsed) detailsEl.open = false;
  }

  function handleSelectRecipe(id: string): void {
    onSelectRecipe(id);
    collapseIfNarrow();
  }

  function handleSelectPlan(): void {
    onSelectPlan();
    collapseIfNarrow();
  }

  function handleSelectShop(): void {
    onSelectShop();
    collapseIfNarrow();
  }
</script>

<nav class="rail-nav" aria-label={`${name} recipes`}>
  <details bind:this={detailsEl} class="rail" {@attach collapse}>
    <summary class="rail-summary">
      <span class="summary-text">
        <span class="summary-title">Recipes</span>
        <span class="summary-count tabular">{items.length}</span>
      </span>
      <span class="chev" aria-hidden="true">
        <Icon name="right" size={19} />
      </span>
    </summary>

    <div class="rail-body">
      <div class="rail-actions" role="toolbar" aria-label="Meal actions">
        <div class="rail-actions-top">
          <button
            type="button"
            class="rail-action-btn"
            aria-pressed={mode === 'plan'}
            onclick={handleSelectPlan}
          >
            <Icon name={mode === 'plan' ? 'checklist-filled' : 'checklist'} size={17} />
            <span>Prep Plan</span>
          </button>

          <button
            type="button"
            class="add-btn"
            aria-label="Add recipes"
            title="Add recipes"
            onclick={onOpenPicker}
          >
            <Icon name="plus" size={18} />
          </button>
        </div>

        <button
          type="button"
          class="rail-action-btn"
          aria-pressed={mode === 'shop'}
          onclick={handleSelectShop}
        >
          <Icon name={mode === 'shop' ? 'cart-filled' : 'cart'} size={17} />
          <span>Grocery List</span>
        </button>
      </div>

      <MealRailDishes
        {items}
        {selectedRecipeId}
        highlightSelection={mode === 'cook'}
        onSelect={handleSelectRecipe}
      />
    </div>
  </details>
</nav>

<style>
  .rail-nav {
    min-inline-size: 0;
  }

  .rail {
    display: block;
    min-inline-size: 0;
  }

  .rail-summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-block-size: 3rem;
    padding: 0.55rem 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
  }

  .rail-summary::-webkit-details-marker {
    display: none;
  }

  .rail[open] > .rail-summary {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }

  .summary-text {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.6rem;
    min-inline-size: 0;
  }

  .summary-title {
    font-weight: var(--font-body-bold-weight);
    color: var(--ink);
  }

  .summary-count {
    font-size: 0.8rem;
    color: var(--ink-muted);
  }

  .chev {
    display: inline-grid;
    place-items: center;
    inline-size: 2rem;
    block-size: 2rem;
    color: var(--ink-muted);
    flex-shrink: 0;
    transition: rotate 150ms ease;
  }

  .rail[open] > .rail-summary .chev {
    rotate: 90deg;
  }

  .rail-body {
    display: grid;
    gap: 0.75rem;
  }

  .rail-actions {
    display: grid;
    gap: 0.4rem;
  }

  .rail-actions-top {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.4rem;
  }

  .rail-action-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    min-block-size: 2.75rem;
    inline-size: 100%;
    padding: 0.35rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    transition: background-color 120ms ease, border-color 120ms ease,
      color 120ms ease;
  }

  .rail-action-btn::before {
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

  .rail-action-btn:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .rail-action-btn:hover::before {
    opacity: 0.45;
  }

  .rail-action-btn[aria-pressed='true'] {
    background: transparent;
    border-color: var(--border-strong);
    color: var(--ink);
  }

  .rail-action-btn[aria-pressed='true']:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .rail-action-btn[aria-pressed='true']::before {
    opacity: 1;
  }

  .add-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2.75rem;
    min-block-size: 2.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease,
      color 120ms ease;
  }

  .add-btn:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  /* Wide: Band & Spine boxed rail */
  @container style(--collapsed: 0) {
    .rail-nav {
      position: sticky;
      inset-block-start: var(--space-4);
      padding: 1rem;
      background: var(--surface);
      border: 1.5px solid var(--border-strong);
      border-radius: var(--radius-md);
    }

    .rail-summary {
      display: none;
    }

    .rail::details-content {
      content-visibility: visible;
    }
  }

  /* Narrow: collapsible <details> panel */
  @container style(--collapsed: 1) {
    .rail-body {
      padding: 0.75rem;
      border: 1.5px solid var(--border-strong);
      border-block-start: 0;
      border-end-start-radius: var(--radius-md);
      border-end-end-radius: var(--radius-md);
      background: var(--surface);
    }
  }
</style>
