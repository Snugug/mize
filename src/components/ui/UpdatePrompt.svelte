<script lang="ts">
  /**
   * Non-blocking Cream + Terracotta Band & Spine action toast.
   * Used for PWA updates ("Update ready" -> Reload) and Google Drive reauth
   * ("Drive session expired" -> Reconnect).
   * - Desktop (> 820px, left spine): bottom-right Tri-Stripe Pill in top layer.
   * - Mobile (<= 820px, top bar): slim Cream Docked Strip directly beneath the top bar.
   * Uses native popover="manual", @starting-style entry/exit motion, and ariaNotify().
   */
  import Icon, { type IconName } from './Icon.svelte';

  interface Props {
    open: boolean;
    message?: string;
    actionLabel?: string;
    actionIcon?: IconName;
    actionDisabled?: boolean;
    regionLabel?: string;
    dismissLabel?: string;
    announcement?: string;
    onReload?: () => void;
    onAction?: () => void;
    onDismiss: () => void;
  }

  const {
    open,
    message = 'Update ready',
    actionLabel = 'Reload',
    actionIcon = 'refresh',
    actionDisabled = false,
    regionLabel = 'App update',
    dismissLabel = 'Dismiss update notification',
    announcement = 'Update ready. Actions available.',
    onReload,
    onAction,
    onDismiss,
  }: Props = $props();

  let el = $state<HTMLElement>();
  let announced = false;

  function handleAction(): void {
    if (actionDisabled) return;
    (onAction ?? onReload)?.();
  }

  $effect(() => {
    if (!el) return;
    if (open) {
      if (!el.matches(':popover-open')) {
        el.showPopover();
      }
      if (!announced) {
        announced = true;
        const doc = document as Document & {
          ariaNotify?: (msg: string) => void;
        };
        doc.ariaNotify?.(announcement);
      }
    } else {
      if (el.matches(':popover-open')) {
        el.hidePopover();
      }
      announced = false;
    }
  });

  $effect(() => {
    if (!el || !open) return;
    const node = el;
    const onKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDismiss();
      }
    };
    node.addEventListener('keydown', onKeydown);
    return () => node.removeEventListener('keydown', onKeydown);
  });
</script>

<aside
  bind:this={el}
  popover="manual"
  class="update-prompt"
  role="region"
  aria-label={regionLabel}
>
  <div class="update-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="update-body">
    <span class="update-label">{message}</span>
    <div class="update-actions">
      <button
        type="button"
        class="update-reload"
        aria-disabled={actionDisabled ? 'true' : undefined}
        onclick={handleAction}
      >
        <Icon name={actionIcon} size={14} />
        <span>{actionLabel}</span>
      </button>
      <button
        type="button"
        class="update-dismiss"
        title="Dismiss"
        aria-label={dismissLabel}
        onclick={onDismiss}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  </div>
</aside>

<style>
  .update-prompt {
    position: fixed;
    inset: auto;
    inset-block-end: 1.25rem;
    inset-inline-end: 1.5rem;
    margin: 0;
    padding: 0;
    inline-size: auto;
    max-inline-size: calc(100dvw - var(--spine-width) - 3rem);
    display: none;
    grid-template-columns: 9px minmax(0, 1fr);
    background: var(--surface);
    color: var(--ink);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: 0 4px 12px rgb(36 21 11 / 0.16);
    overflow: clip;
    opacity: 0;
    translate: 0 8px;
    transition:
      overlay 180ms cubic-bezier(0.22, 1, 0.36, 1),
      display 180ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 180ms cubic-bezier(0.22, 1, 0.36, 1),
      translate 180ms cubic-bezier(0.22, 1, 0.36, 1);
    transition-behavior: allow-discrete;
  }

  .update-prompt:popover-open {
    display: grid;
    opacity: 1;
    translate: 0 0;
  }

  @starting-style {
    .update-prompt:popover-open {
      opacity: 0;
      translate: 0 8px;
    }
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
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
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

  /* Mobile (<= 820px, when top bar is active): Cream Docked Strip beneath top tri-stripe */
  @media (max-width: 820px) {
    .update-prompt {
      inset-block-start: var(--mobile-nav-height);
      inset-block-end: auto;
      inset-inline: 0;
      inline-size: 100%;
      max-inline-size: none;
      min-block-size: var(--update-strip-height);
      grid-template-columns: minmax(0, 1fr);
      border: 0;
      border-block-end: 1.5px solid var(--border-strong);
      border-radius: 0;
      box-shadow: none;
      translate: 0 -6px;
    }

    @starting-style {
      .update-prompt:popover-open {
        opacity: 0;
        translate: 0 -6px;
      }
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

  @media (prefers-reduced-motion: reduce) {
    .update-prompt,
    .update-prompt:popover-open {
      translate: none;
    }

    @starting-style {
      .update-prompt:popover-open {
        translate: none;
      }
    }
  }
</style>
