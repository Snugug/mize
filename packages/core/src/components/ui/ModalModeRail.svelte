<script lang="ts" module>
  import type { IconName } from './Icon.svelte';

  export interface ModalRailItem<Id extends string = string> {
    id: Id;
    label: string;
    icon: IconName;
    unavailable?: boolean;
    unavailableTitle?: string;
  }
</script>

<script lang="ts" generics="T extends string">
  /**
   * Shared Mize espresso left mode rail (collapsing to a horizontal top rail on narrow screens)
   * used by tabbed modals (ImportRecipeDialog, SyncDialog). Shares footer padding & button
   * height custom properties with modal-shell.css so dividers align flush.
   */
  import Icon from './Icon.svelte';

  interface Props {
    items: ReadonlyArray<ModalRailItem<T>>;
    activeId: T;
    ariaLabel: string;
    disabled?: boolean;
    footerItem?: ModalRailItem<T>;
    idPrefix?: string;
    onSelect: (id: T) => void;
  }

  const {
    items,
    activeId,
    ariaLabel,
    disabled = false,
    footerItem,
    idPrefix = 'modal-rail',
    onSelect,
  }: Props = $props();

  let tablistEl = $state<HTMLDivElement>();

  function handleTabKeydown(e: KeyboardEvent, index: number): void {
    if (disabled || items.length < 2) return;
    let nextIndex = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      nextIndex = (index + 1) % items.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + items.length) % items.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = items.length - 1;
    }
    if (nextIndex < 0) return;
    e.preventDefault();
    const nextItem = items[nextIndex];
    onSelect(nextItem.id);
    const tabs = tablistEl?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIndex]?.focus();
  }
</script>

<nav class="mode-rail on-dark" aria-label={ariaLabel}>
  <div bind:this={tablistEl} class="rail-modes" role="tablist">
    {#each items as item, idx (item.id)}
      <button
        type="button"
        role="tab"
        id={`${idPrefix}-tab-${item.id}`}
        class={['rail-btn', item.unavailable && 'is-unavailable']}
        aria-selected={activeId === item.id}
        title={item.unavailable ? item.unavailableTitle : undefined}
        tabindex={activeId === item.id || !items.some((i) => i.id === activeId) ? 0 : -1}
        {disabled}
        onclick={() => onSelect(item.id)}
        onkeydown={(e) => handleTabKeydown(e, idx)}
      >
        <Icon name={item.icon} size={18} />
        <span>{item.label}</span>
      </button>
    {/each}
  </div>

  {#if footerItem}
    <div class="rail-foot">
      <button
        type="button"
        class="rail-btn rail-foot-btn"
        aria-current={activeId === footerItem.id ? 'page' : undefined}
        title={footerItem.label}
        {disabled}
        onclick={() => onSelect(footerItem.id)}
      >
        <Icon name={footerItem.icon} size={16} />
        <span class="rail-foot-label">{footerItem.label}</span>
      </button>
    </div>
  {/if}
</nav>

<style>
  .mode-rail {
    display: flex;
    flex-direction: column;
    padding: var(--space-3) 0.5rem 0;
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-inline-end: 3px solid var(--spine-orange);
  }

  .rail-modes {
    display: grid;
    gap: 0.25rem;
  }

  .rail-foot {
    margin-block-start: auto;
    margin-inline: -0.5rem;
    padding: var(--modal-foot-pad-y, 0.45rem) 0.5rem;
    border-block-start: 1px solid var(--spine-border);
  }

  .rail-btn {
    inline-size: 100%;
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-block-size: 2.35rem;
    padding: 0.3rem 0.6rem;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--spine-muted);
    font-size: 0.85rem;
    font-weight: var(--font-body-bold-weight);
    text-align: left;
    transition:
      color 120ms ease,
      background-color 120ms ease,
      border-color 120ms ease;
  }

  .rail-foot-btn {
    min-block-size: var(--modal-foot-btn-h, 2.1rem);
    block-size: var(--modal-foot-btn-h, 2.1rem);
    padding: 0 0.6rem;
    font-size: 0.83rem;
  }

  .rail-btn:hover:not(:disabled) {
    color: var(--spine-ink);
    background: var(--spine-surface);
  }

  .rail-btn[aria-selected='true'],
  .rail-btn[aria-current='page'] {
    background: var(--spine-surface);
    border-color: var(--spine-gold);
    color: var(--spine-gold-bright);
  }

  .rail-btn.is-unavailable {
    opacity: 0.6;
  }

  .rail-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  @media (pointer: coarse) {
    .rail-btn {
      min-block-size: 2.75rem;
    }

    .rail-foot-btn {
      block-size: auto;
    }
  }

  @media (max-width: 600px) {
    .mode-rail {
      min-inline-size: 0;
      flex-direction: row;
      align-items: center;
      padding: 0.4rem 0.5rem;
      border-inline-end: 0;
      border-block-end: 2px solid var(--spine-orange);
    }

    .rail-modes {
      min-inline-size: 0;
      display: flex;
      gap: 0.2rem;
      flex: 1 1 auto;
      padding: 4px;
      margin: -4px 0 -4px -4px;
      overflow-x: auto;
    }

    .rail-foot {
      flex-shrink: 0;
      margin-block-start: 0;
      margin-inline: 0;
      padding: 0 0 0 0.35rem;
      border-block-start: 0;
      border-inline-start: 1px solid var(--spine-border);
    }

    .rail-btn {
      inline-size: auto;
      flex-shrink: 0;
      padding: 0.3rem 0.45rem;
      gap: 0.3rem;
      font-size: 0.82rem;
    }

    .rail-foot .rail-btn {
      min-inline-size: 2.75rem;
      justify-content: center;
      padding: 0.3rem;
    }

    .rail-foot-label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
