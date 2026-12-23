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

<header class="meal-head">
  <div class="meal-title-row">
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

    <div class="head-actions">
      <button
        type="button"
        class={['btn', 'btn-sm', isActive ? 'btn-warm' : 'btn-ghost']}
        aria-pressed={isActive}
        disabled={isActive}
        title="Quick-add recipes to this meal"
        onclick={onSetActive}
      >
        Active
      </button>

      <button type="button" class="btn btn-primary btn-sm" onclick={onOpenPicker}>
        <Icon name="plus" size={15} />
        <span>Recipes</span>
      </button>
    </div>
  </div>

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
      <span>Dishes ({recipeCount})</span>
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
  .meal-head {
    display: grid;
    gap: var(--space-2);
    border-block-end: 1px solid var(--border);
  }

  .meal-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .title-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.2rem 0.4rem;
    margin-inline-start: -0.4rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
    min-block-size: 2.6rem;
  }

  .title-btn:hover {
    background: var(--surface-subtle);
  }

  .title-btn h1 {
    font-size: clamp(1.4rem, 3vw, 1.9rem);
    line-height: 1.2;
  }

  .rename-form {
    flex: 1;
    max-inline-size: 24rem;
    margin-inline-start: -0.4rem;
  }

  .rename-input {
    font-family: var(--font-serif);
    font-size: clamp(1.4rem, 3vw, 1.9rem);
    font-weight: 650;
    line-height: 1.2;
    padding: 0.2rem 0.4rem;
    min-block-size: 2.6rem;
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
    min-block-size: 2.5rem;
    padding: 0.35rem 0.85rem;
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
    inset-block-end: 0;
    border-block-end: 2.5px solid var(--accent);
  }
</style>
