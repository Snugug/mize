<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    name: string;
    isActive: boolean;
    mode: 'cook' | 'shop';
    recipeCount: number;
    shopCount: number;
    onRename: (next: string) => void;
    onSetActive: () => void;
    onOpenPicker: () => void;
    onSwitchMode: (next: 'cook' | 'shop') => void;
  }

  const {
    name,
    isActive,
    mode,
    recipeCount,
    shopCount,
    onRename,
    onSetActive,
    onOpenPicker,
    onSwitchMode,
  }: Props = $props();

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
</script>

<div class="top-row">
  <a href="#/meals" class="btn btn-ghost btn-sm">
    <Icon name="back" size={16} />
    <span>Meals</span>
  </a>

  <div class="top-actions">
    {#if !isActive}
      <button type="button" class="btn btn-sm" onclick={onSetActive}>
        Set Current
      </button>
    {:else}
      <span class="chip chip-warm">Current Meal</span>
    {/if}

    <button type="button" class="btn btn-primary btn-sm" onclick={onOpenPicker}>
      <Icon name="plus" size={15} />
      <span>Recipes</span>
    </button>
  </div>
</div>

<header class="meal-head">
  {#if editing}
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
  {:else}
    <button type="button" class="title-btn" title="Rename meal" onclick={startEdit}>
      <h1>{name}</h1>
      <Icon name="edit" size={16} />
    </button>
  {/if}

  <div class="tablist" role="tablist" aria-label="Meal view mode">
    <button
      type="button"
      role="tab"
      id="meal-tab-cook"
      class="tab"
      aria-selected={mode === 'cook'}
      onclick={() => onSwitchMode('cook')}
    >
      <Icon name="utensils" size={16} />
      <span>Cook ({recipeCount})</span>
    </button>
    <button
      type="button"
      role="tab"
      id="meal-tab-shop"
      class="tab"
      aria-selected={mode === 'shop'}
      onclick={() => onSwitchMode('shop')}
    >
      <Icon name="cart" size={16} />
      <span>Shop ({shopCount})</span>
    </button>
  </div>
</header>

<style>
  .top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .top-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .meal-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding-block-end: 0.5rem;
    border-block-end: 1px solid var(--border);
  }

  .title-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.4rem;
    margin-inline-start: -0.4rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
  }

  .title-btn:hover {
    background: var(--surface-subtle);
  }

  .title-btn h1 {
    font-size: clamp(1.45rem, 3vw, 2rem);
  }

  .rename-form {
    flex: 1;
    max-inline-size: 24rem;
  }

  .rename-input {
    font-family: var(--font-serif);
    font-size: 1.35rem;
    font-weight: 650;
  }

  .tablist {
    display: inline-flex;
    gap: 0.25rem;
  }

  .tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: 2.6rem;
    padding: 0.4rem 0.85rem;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-weight: 600;
  }

  .tab[aria-selected='true'] {
    color: var(--accent);
  }

  .tab[aria-selected='true']::after {
    content: '';
    position: absolute;
    inset-inline: 0.3rem;
    inset-block-end: -0.55rem;
    border-block-end: 3px solid var(--accent);
  }
</style>
