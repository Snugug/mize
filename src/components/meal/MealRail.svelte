<script lang="ts">
  /**
   * Band & Spine meal rail (wide) / collapsible <details> recipe menu (narrow).
   * Top action row houses Prep, Shop, and Add in a single 3-column grid where each
   * button adapts via its own inline-size container query: icon only, icon + short
   * label (Prep / Shop / Add), or icon + full label (Prep Plan / Grocery List / Add Recipe).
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
      <div class="rail-actions" role="group" aria-label="Meal actions">
        <button
          type="button"
          class="rail-action-btn"
          aria-pressed={mode === 'plan'}
          aria-label="Prep Plan"
          title="Prep Plan"
          onclick={handleSelectPlan}
        >
          <span class="btn-inner">
            <Icon
              name={mode === 'plan' ? 'checklist-filled' : 'checklist'}
              size={16}
            />
            <span class="lbl lbl-short" aria-hidden="true">Prep</span>
            <span class="lbl lbl-long" aria-hidden="true">Prep Plan</span>
          </span>
        </button>

        <button
          type="button"
          class="rail-action-btn"
          aria-pressed={mode === 'shop'}
          aria-label="Grocery List"
          title="Grocery List"
          onclick={handleSelectShop}
        >
          <span class="btn-inner">
            <Icon name={mode === 'shop' ? 'cart-filled' : 'cart'} size={16} />
            <span class="lbl lbl-short" aria-hidden="true">Shop</span>
            <span class="lbl lbl-long" aria-hidden="true">Grocery List</span>
          </span>
        </button>

        <button
          type="button"
          class="rail-action-btn"
          aria-label="Add Recipe"
          title="Add Recipe"
          onclick={onOpenPicker}
        >
          <span class="btn-inner">
            <Icon name="plus" size={17} />
            <span class="lbl lbl-short" aria-hidden="true">Add</span>
            <span class="lbl lbl-long" aria-hidden="true">Add Recipe</span>
          </span>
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
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .rail-action-btn {
    position: relative;
    container: rail-btn / inline-size;
    display: block;
    min-inline-size: 0;
    block-size: 2.75rem;
    inline-size: 100%;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
    overflow: hidden;
    transition: background-color 120ms ease, border-color 120ms ease,
      color 120ms ease;
  }

  .rail-action-btn::before {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block-start: 0;
    block-size: 4px;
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

  .btn-inner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    inline-size: 100%;
    block-size: 100%;
    padding: 0 0.3rem;
    font-size: 0.76rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    white-space: nowrap;
  }

  /* Size-aware label tiers measured on each button's own inline size */
  .lbl {
    display: none;
    line-height: 1;
    text-box: trim-both cap alphabetic;
  }

  @container rail-btn (inline-size >= 4.25rem) and (inline-size < 9.25rem) {
    .lbl-short {
      display: inline;
    }
  }

  @container rail-btn (inline-size >= 9.25rem) {
    .btn-inner {
      gap: 0.4rem;
      padding-inline: 0.5rem;
      font-size: 0.8rem;
      letter-spacing: 0.04em;
    }

    .lbl-long {
      display: inline;
    }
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
