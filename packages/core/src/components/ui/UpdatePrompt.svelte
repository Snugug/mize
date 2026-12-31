<script lang="ts" module>
  import type { IconName } from './Icon.svelte';

  export interface ActionToastItem {
    id: string;
    message: string;
    actionLabel?: string;
    actionIcon?: IconName;
    actionDisabled?: boolean;
    regionLabel: string;
    dismissLabel: string;
    announcement: string;
    onAction?: () => void;
    onDismiss: () => void;
  }
</script>

<script lang="ts">
  /**
   * Stacked non-blocking Cream + Terracotta Band & Spine action toasts
   * (PWA update ready, Google Drive session expired, native share handoffs).
   * - Desktop (> 820px, left spine): stacked bottom-right Tri-Stripe Pills in top layer.
   * - Mobile (<= 820px, top bar): stacked slim Cream Docked Strips beneath the top bar.
   * Uses native popover="manual", @starting-style entry/exit motion, and ariaNotify().
   */
  import Icon from './Icon.svelte';

  interface Props {
    items: readonly ActionToastItem[];
  }

  const { items }: Props = $props();

  let el = $state<HTMLElement>();
  const announcedIds = new Set<string>();

  $effect(() => {
    if (!el) return;
    const currentIds = new Set(items.map((item) => item.id));
    for (const prev of announcedIds) {
      if (!currentIds.has(prev)) announcedIds.delete(prev);
    }

    if (items.length > 0) {
      if (!el.matches(':popover-open')) {
        el.showPopover();
      }
      const doc = document as Document & {
        ariaNotify?: (msg: string) => void;
      };
      for (const item of items) {
        if (!announcedIds.has(item.id)) {
          announcedIds.add(item.id);
          doc.ariaNotify?.(item.announcement);
        }
      }
    } else if (el.matches(':popover-open')) {
      el.hidePopover();
    }
  });

  function handleToastKeydown(e: KeyboardEvent, item: ActionToastItem): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      item.onDismiss();
    }
  }
</script>

<div
  bind:this={el}
  popover="manual"
  class="toast-stack"
  data-count={items.length}
>
  {#each items as item (item.id)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside
      class="update-prompt"
      role="region"
      aria-label={item.regionLabel}
      onkeydown={(e) => handleToastKeydown(e, item)}
    >
      <div class="update-stripe" aria-hidden="true">
        <span class="s1"></span>
        <span class="s2"></span>
        <span class="s3"></span>
      </div>

      <div class="update-body">
        <span class="update-label">{item.message}</span>
        <div class="update-actions">
          {#if item.actionLabel && item.onAction}
            <button
              type="button"
              class="update-reload"
              aria-disabled={item.actionDisabled ? 'true' : undefined}
              onclick={() => {
                if (!item.actionDisabled) item.onAction?.();
              }}
            >
              {#if item.actionIcon}
                <Icon name={item.actionIcon} size={14} />
              {/if}
              <span>{item.actionLabel}</span>
            </button>
          {/if}
          <button
            type="button"
            class="update-dismiss"
            title="Dismiss"
            aria-label={item.dismissLabel}
            onclick={item.onDismiss}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>
    </aside>
  {/each}
</div>

<style>
  .toast-stack {
    position: fixed;
    inset: auto;
    inset-block-end: 1.25rem;
    inset-inline-end: 1.5rem;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    overflow: visible;
    inline-size: auto;
    max-inline-size: calc(100dvw - var(--spine-width) - 3rem);
    display: none;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.5rem;
    opacity: 0;
    translate: 0 8px;
    transition:
      overlay 180ms cubic-bezier(0.22, 1, 0.36, 1),
      display 180ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 180ms cubic-bezier(0.22, 1, 0.36, 1),
      translate 180ms cubic-bezier(0.22, 1, 0.36, 1);
    transition-behavior: allow-discrete;
  }

  .toast-stack:popover-open {
    display: flex;
    opacity: 1;
    translate: 0 0;
  }

  @starting-style {
    .toast-stack:popover-open {
      opacity: 0;
      translate: 0 8px;
    }
  }

  .update-prompt {
    display: grid;
    grid-template-columns: 9px minmax(0, 1fr);
    background: var(--surface);
    color: var(--ink);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: 0 4px 12px rgb(36 21 11 / 0.16);
    overflow: clip;
    max-inline-size: 100%;
  }

  .update-stripe {
    display: grid;
    grid-template-columns: repeat(3, 3px);
    border-inline-end: 1px solid var(--border-strong);
  }

  .update-stripe .s1 {
    background: var(--spine-roast);
  }

  .update-stripe .s2 {
    background: var(--spine-orange);
  }

  .update-stripe .s3 {
    background: var(--spine-gold);
  }

  .update-body {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.85rem;
    padding: 0.35rem 0.45rem 0.35rem 0.85rem;
  }

  .update-label {
    font-size: 0.88rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
    color: var(--ink);
    white-space: nowrap;
  }

  .update-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    margin-inline-start: auto;
  }

  /* Compact visual button matching Mize's terracotta primary accent with 44px expanded hit area */
  .update-reload {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    min-block-size: 1.9rem;
    padding: 0 0.72rem 0 0.56rem;
    border: 1.5px solid var(--accent);
    border-radius: var(--radius-md);
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    white-space: nowrap;
    transition: background-color 120ms ease, border-color 120ms ease;
  }

  .update-reload::after {
    content: '';
    position: absolute;
    inset: -7px -4px;
  }

  .update-reload:hover:not([aria-disabled='true']) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }

  .update-reload[aria-disabled='true'] {
    opacity: 0.55;
    cursor: not-allowed;
  }

  /* Quiet ghost dismiss button with exact height match and 44px expanded hit area */
  .update-dismiss {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 1.9rem;
    min-block-size: 1.9rem;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink-muted);
    transition:
      background-color 120ms ease,
      border-color 120ms ease,
      color 120ms ease;
  }

  .update-dismiss::after {
    content: '';
    position: absolute;
    inset: -7px;
  }

  .update-dismiss:hover {
    background: var(--surface-bright);
    border-color: var(--border-strong);
    color: var(--ink);
  }

  /* Mobile (<= 820px, when top bar is active): stacked Cream Docked Strips beneath top tri-stripe */
  @media (max-width: 820px) {
    .toast-stack {
      inset-block-start: var(--mobile-nav-height);
      inset-block-end: auto;
      inset-inline: 0;
      inline-size: 100%;
      max-inline-size: none;
      align-items: stretch;
      gap: 0;
      translate: 0 -6px;
    }

    @starting-style {
      .toast-stack:popover-open {
        opacity: 0;
        translate: 0 -6px;
      }
    }

    .update-prompt {
      min-block-size: var(--update-strip-height);
      grid-template-columns: minmax(0, 1fr);
      border: 0;
      border-block-end: 1.5px solid var(--border-strong);
      border-radius: 0;
      box-shadow: none;
    }

    .update-stripe {
      display: none;
    }

    .update-body {
      padding: 0.35rem var(--space-3);
      gap: 0.4rem 0.6rem;
    }

    /* Align visual center of × directly beneath the 2.75rem Sync icon in .spine-core */
    .update-dismiss {
      margin-inline-end: 0.425rem;
    }
  }

  @media (pointer: coarse) {
    .update-reload {
      min-block-size: 2.75rem;
      padding: 0 0.9rem 0 0.75rem;
      font-size: 0.9rem;
    }

    .update-reload::after {
      content: none;
    }

    .update-dismiss {
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
    }

    .update-dismiss::after {
      content: none;
    }
  }

  @media (pointer: coarse) and (max-width: 820px) {
    .update-dismiss {
      margin-inline-end: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .toast-stack,
    .toast-stack:popover-open {
      translate: none;
    }

    @starting-style {
      .toast-stack:popover-open {
        translate: none;
      }
    }
  }
</style>
