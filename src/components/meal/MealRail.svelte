<script lang="ts">
  /**
   * Split Rail (wide) / Collapsible <details> Menu (narrow) adapted from monsters-and-magic.
   * Uses --collapsed style queries so the meal name is never duplicated between
   * the collapsible <summary> (narrow) and plain heading (wide).
   */
  import { collapse } from '$lib/ui/collapse';
  import Icon from '$components/ui/Icon.svelte';
  import MealRailDishes, { type MealDishItem } from './MealRailDishes.svelte';

  interface Props {
    name: string;
    isActive: boolean;
    mode: 'cook' | 'shop';
    items: MealDishItem[];
    selectedRecipeId?: string;
    onRename: (next: string) => void;
    onToggleActive: () => void;
    onSelectRecipe: (recipeId: string) => void;
    onSelectShop: () => void;
    onOpenPicker: () => void;
    onRemoveRecipe: (recipeId: string) => void;
  }

  const {
    name,
    isActive,
    mode,
    items,
    selectedRecipeId,
    onRename,
    onToggleActive,
    onSelectRecipe,
    onSelectShop,
    onOpenPicker,
    onRemoveRecipe,
  }: Props = $props();

  let detailsEl = $state<HTMLDetailsElement>();
  let editing = $state(false);
  let draft = $state('');

  function startEdit(): void {
    draft = name;
    editing = true;
  }

  function commit(): void {
    editing = false;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== name) onRename(trimmed);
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

{#snippet renameForm()}
  <form
    class="rename-form"
    onsubmit={(e) => {
      e.preventDefault();
      commit();
    }}
  >
    <input
      type="text"
      class="field rename-input"
      aria-label="Meal name"
      bind:value={draft}
      onblur={commit}
    />
  </form>
{/snippet}

<nav class="rail-nav" aria-label={name}>
  <details bind:this={detailsEl} class="rail" {@attach collapse}>
    <summary class="rail-summary">
      <h1 class="rail-title-text">{name}</h1>
      <span class="chev" aria-hidden="true">
        <Icon name="right" size={19} />
      </span>
    </summary>

    <div class="rail-heading">
      {#if editing}
        {@render renameForm()}
      {:else}
        <h1 class="rail-title-text">{name}</h1>
      {/if}
    </div>

    <div class="rail-body">
      {#if editing}
        <div class="narrow-rename">
          {@render renameForm()}
        </div>
      {/if}

      <div class="rail-actions" role="toolbar" aria-label="Meal actions">
        <button
          type="button"
          class="btn btn-ghost btn-icon chef-btn"
          aria-pressed={isActive}
          aria-label="Active meal"
          title="Active meal"
          onclick={onToggleActive}
        >
          <Icon name={isActive ? 'chef-hat-filled' : 'chef-hat'} size={19} />
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-icon shop-btn"
          aria-pressed={mode === 'shop'}
          aria-label="Shop"
          title="Shop"
          onclick={handleSelectShop}
        >
          <Icon name="cart" size={19} />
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

        <button
          type="button"
          class="btn btn-ghost btn-icon"
          aria-label="Rename meal"
          title="Rename meal"
          onclick={startEdit}
        >
          <Icon name="edit" size={17} />
        </button>
      </div>

      <MealRailDishes
        {items}
        {selectedRecipeId}
        highlightSelection={mode === 'cook'}
        onSelect={handleSelectRecipe}
        onRemove={onRemoveRecipe}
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
  }

  .rail-summary {
    list-style: none;
    cursor: pointer;
    padding: 0.6rem 0.75rem;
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
    color: var(--ink-muted);
    transition: rotate 150ms ease;
  }

  .rail[open] > .rail-summary .chev {
    rotate: 90deg;
  }

  .rail-title-text {
    font-family: var(--font-serif);
    font-size: 1.2rem;
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink);
  }

  .rail-heading {
    margin-block-end: var(--space-2);
  }

  .rail-heading h1 {
    font-size: 1.3rem;
  }

  .rename-form {
    inline-size: 100%;
  }

  .rename-input {
    font-family: var(--font-serif);
    font-size: 1.15rem;
    font-weight: 650;
    padding: 0.25rem 0.45rem;
    min-block-size: 2.3rem;
  }

  .rail-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding-block: 0.25rem 0.55rem;
  }

  .chef-btn[aria-pressed='true'] {
    background: var(--warm-soft);
    color: var(--warm);
    border-color: var(--warm);
  }

  .shop-btn[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
  }

  /* Wide (side-by-side Split Rail): hide <summary>, show plain heading */
  @container style(--collapsed: 0) {
    .rail-nav {
      position: sticky;
      inset-block-start: calc(var(--nav-height) + var(--space-4));
      padding-inline-end: var(--space-4);
      border-inline-end: 1px solid var(--border);
    }

    .rail-summary,
    .narrow-rename {
      display: none;
    }

    .rail-heading {
      display: block;
    }

    .rail::details-content {
      content-visibility: visible;
    }
  }

  /* Narrow (collapsible <details>): show <summary>, hide duplicate plain heading */
  @container style(--collapsed: 1) {
    .rail-summary {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.5rem;
    }

    .rail-heading {
      display: none;
    }

    .rail-body {
      padding: 0.5rem 0.75rem 0.75rem;
      border: 1px solid var(--border);
      border-block-start: 0;
      border-end-start-radius: var(--radius-md);
      border-end-end-radius: var(--radius-md);
      background: var(--surface);
    }

    .narrow-rename {
      margin-block-end: 0.5rem;
    }
  }
</style>
