<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';

  export interface DishOption {
    recipeId: string;
    name: string;
    scale: number;
  }

  interface Props {
    items: DishOption[];
    selectedRecipeId?: string;
    onSelect: (recipeId: string) => void;
    onRemove: (recipeId: string) => void;
  }

  const { items, selectedRecipeId, onSelect, onRemove }: Props = $props();

  const uid = $props.id();
  const popoverId = `meal-dish-menu-${uid}`;
  let menuEl = $state<HTMLDivElement>();

  const activeIndex = $derived(
    Math.max(
      0,
      items.findIndex((i) => i.recipeId === selectedRecipeId),
    ),
  );

  const activeItem = $derived(items[activeIndex]);

  function step(delta: number): void {
    if (items.length < 2) return;
    const nextIdx = (activeIndex + delta + items.length) % items.length;
    onSelect(items[nextIdx].recipeId);
  }

  function pick(recipeId: string): void {
    onSelect(recipeId);
    menuEl?.hidePopover?.();
  }
</script>

{#if items.length > 1 && activeItem}
  <div class="dish-switcher" role="region" aria-label="Meal dishes">
    <button
      type="button"
      class="btn btn-ghost btn-icon"
      aria-label="Previous recipe"
      title="Previous recipe"
      onclick={() => step(-1)}
    >
      <Icon name="left" size={20} />
    </button>

    <button
      type="button"
      class="switcher-trigger"
      popovertarget={popoverId}
    >
      <span class="switcher-index tabular">
        {activeIndex + 1} / {items.length}
      </span>
      <span class="switcher-name">{activeItem.name}</span>
      <Icon name="down" size={18} />
    </button>

    <button
      type="button"
      class="btn btn-ghost btn-icon"
      aria-label="Next recipe"
      title="Next recipe"
      onclick={() => step(1)}
    >
      <Icon name="right" size={20} />
    </button>
  </div>

  <div
    bind:this={menuEl}
    id={popoverId}
    popover="auto"
    class="switcher-menu"
  >
    <ul class="menu-list">
      {#each items as item (item.recipeId)}
        <li class={['menu-item', selectedRecipeId === item.recipeId && 'current']}>
          <button
            type="button"
            class="menu-pick"
            aria-current={selectedRecipeId === item.recipeId ? 'true' : undefined}
            onclick={() => pick(item.recipeId)}
          >
            <span class="menu-name">{item.name}</span>
            <span class="menu-scale tabular">{item.scale}×</span>
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            aria-label={`Remove ${item.name}`}
            title="Remove from meal"
            onclick={() => onRemove(item.recipeId)}
          >
            <Icon name="close" size={16} />
          </button>
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .dish-switcher {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.35rem;
    padding-block-end: var(--space-3);
    border-block-end: 1px solid var(--border);
  }

  .switcher-trigger {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.65rem;
    min-block-size: 2.6rem;
    padding: 0.35rem 0.75rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
    font-size: 0.94rem;
    text-align: left;
  }

  .switcher-trigger:hover {
    background: var(--surface-hover);
  }

  .switcher-index {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--warm);
    white-space: nowrap;
  }

  .switcher-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .switcher-menu {
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    inline-size: min(26rem, calc(100vw - 2rem));
  }

  @supports (position-area: block-end) {
    .switcher-menu {
      inset: auto;
      margin: 0.35rem 0;
      position-area: block-end span-inline-end;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  .menu-list {
    list-style: none;
    margin: 0;
    padding: 0.25rem 0;
  }

  .menu-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.25rem;
    padding-inline: 0.35rem;
  }

  .menu-item:not(:last-child) {
    border-block-end: 1px solid var(--border);
  }

  .menu-pick {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-block-size: 2.75rem;
    padding: 0.45rem 0.55rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-weight: 600;
    text-align: left;
    min-inline-size: 0;
  }

  .menu-pick:hover {
    color: var(--accent);
  }

  .menu-item.current .menu-name {
    color: var(--accent);
  }

  .menu-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu-scale {
    font-size: 0.8rem;
    color: var(--ink-muted);
    flex-shrink: 0;
  }
</style>
