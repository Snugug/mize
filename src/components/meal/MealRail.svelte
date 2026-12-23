<script lang="ts">
  /**
   * Split Rail (wide) / Collapsible <details> Menu (narrow) adapted from monsters-and-magic.
   * Uses --collapsed style queries with a direct inline editable meal name input placed
   * as a sibling of <details> (never nested inside <summary>) so the meal name is never
   * duplicated and can be edited directly at every viewport width with zero layout shift.
   */
  import { collapse } from '$lib/ui/collapse';
  import Icon from '$components/ui/Icon.svelte';
  import MealRailDishes, { type MealDishItem } from './MealRailDishes.svelte';

  interface Props {
    name: string;
    mode: 'cook' | 'shop';
    items: MealDishItem[];
    selectedRecipeId?: string;
    onRename: (next: string) => void;
    onSelectRecipe: (recipeId: string) => void;
    onSelectShop: () => void;
    onOpenPicker: () => void;
  }

  const {
    name,
    mode,
    items,
    selectedRecipeId,
    onRename,
    onSelectRecipe,
    onSelectShop,
    onOpenPicker,
  }: Props = $props();

  let detailsEl = $state<HTMLDetailsElement>();
  let draftName = $state('');

  $effect(() => {
    draftName = name;
  });

  function commitRename(): void {
    const trimmed = draftName.trim();
    if (!trimmed) {
      draftName = name;
      return;
    }
    if (trimmed !== name) {
      onRename(trimmed);
    }
  }

  function handleNameKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      draftName = name;
      (e.currentTarget as HTMLInputElement).blur();
    }
  }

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

  function handleSelectShop(): void {
    onSelectShop();
    collapseIfNarrow();
  }
</script>

<nav class="rail-nav" aria-label={name}>
  <div class="rail-frame">
    <input
      id="meal-name-input"
      name="mealName"
      type="text"
      class="rail-name-input"
      aria-label="Meal name"
      enterkeyhint="done"
      bind:value={draftName}
      onblur={commitRename}
      onkeydown={handleNameKeydown}
    />

    <details bind:this={detailsEl} class="rail" {@attach collapse}>
      <summary class="rail-summary" aria-label={`Toggle ${name} menu`}>
        <span class="chev" aria-hidden="true">
          <Icon name="right" size={19} />
        </span>
      </summary>

      <div class="rail-body">
        <div class="rail-actions" role="toolbar" aria-label="Meal actions">
          <button
            type="button"
            class="btn btn-ghost btn-icon shop-btn"
            aria-pressed={mode === 'shop'}
            aria-label="Shop"
            title="Shop"
            onclick={handleSelectShop}
          >
            <Icon name={mode === 'shop' ? 'cart-filled' : 'cart'} size={19} />
          </button>

          <button
            type="button"
            class="btn btn-ghost btn-icon"
            aria-label="Add recipes"
            title="Add recipes"
            onclick={onOpenPicker}
          >
            <Icon name="plus" size={19} />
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
  </div>
</nav>

<style>
  .rail-nav {
    min-inline-size: 0;
  }

  .rail-frame {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .rail-name-input {
    field-sizing: content;
    inline-size: auto;
    min-inline-size: 4ch;
    max-inline-size: 100%;
    justify-self: start;
    min-block-size: 3rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    font-family: var(--font-serif);
    font-size: max(1rem, 1.25rem);
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink);
    transition: border-color 120ms ease, background-color 120ms ease;
  }

  .rail-name-input:focus {
    background: var(--surface);
    border-color: var(--border-strong);
  }

  .rail-name-input:focus-visible {
    border-color: var(--focus);
    outline: var(--focus-ring);
    outline-offset: -1px;
  }

  .rail {
    display: block;
    min-inline-size: 0;
  }

  .rail-summary {
    list-style: none;
    cursor: pointer;
    min-block-size: 3rem;
    padding: 0.4rem 0.65rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .rail-summary::-webkit-details-marker {
    display: none;
  }

  .rail[open] > .rail-summary {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }

  .chev {
    display: inline-grid;
    place-items: center;
    inline-size: 2.25rem;
    block-size: 2.25rem;
    color: var(--ink-muted);
    transition: rotate 150ms ease;
  }

  .rail[open] > .rail-summary .chev {
    rotate: 90deg;
  }

  .rail-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-block: 0.35rem 0.65rem;
  }

  .shop-btn[aria-pressed='true'] {
    color: var(--accent);
  }

  /* Wide (side-by-side Split Rail): hide <summary>, show editable name input above menu */
  @container style(--collapsed: 0) {
    .rail-nav {
      position: sticky;
      inset-block-start: calc(var(--nav-height) + var(--space-4));
      padding-inline-end: var(--space-4);
      border-inline-end: 1px solid var(--border);
    }

    .rail-frame {
      gap: var(--space-1);
    }

    .rail-name-input {
      margin-inline-start: -0.5rem;
      max-inline-size: calc(100% + 0.5rem);
    }

    .rail-summary {
      display: none;
    }

    .rail::details-content {
      content-visibility: visible;
    }
  }

  /* Narrow (collapsible <details>): editable name sits cleanly beside the <summary> chevron */
  @container style(--collapsed: 1) {
    .rail-name-input {
      grid-area: 1 / 1;
      align-self: start;
      justify-self: start;
      z-index: 1;
      inline-size: auto;
      max-inline-size: calc(100% - 3rem);
      padding-inline: 0.75rem 0.5rem;
    }

    .rail {
      grid-area: 1 / 1;
    }

    .rail-summary {
      display: flex;
      align-items: center;
      justify-content: flex-end;
    }

    .rail-body {
      padding: 0.5rem 0.75rem 0.75rem;
      border: 1px solid var(--border);
      border-block-start: 0;
      border-end-start-radius: var(--radius-md);
      border-end-end-radius: var(--radius-md);
      background: var(--surface);
    }
  }
</style>
