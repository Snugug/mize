<script lang="ts">
  import { cookbook, dismissToast } from '$lib/state/cookbook.svelte';
  import { applyUpdate, swState } from '$lib/pwa/sw.svelte';
  import Icon from './Icon.svelte';
</script>

<div class="toast-region" aria-live="polite" aria-atomic="false">
  {#if swState.needRefresh}
    <div class="toast toast-update" role="status">
      <span>Update ready</span>
      <button type="button" class="btn btn-primary btn-sm" onclick={applyUpdate}>
        Reload
      </button>
    </div>
  {/if}

  {#each cookbook.toasts as toast (toast.id)}
    <div class={['toast', toast.tone === 'error' && 'error']} role="status">
      <span>{toast.message}</span>
      <button
        type="button"
        class="btn btn-ghost btn-sm dismiss"
        aria-label="Dismiss"
        onclick={() => dismissToast(toast.id)}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  {/each}
</div>

<style>
  .toast-region {
    position: fixed;
    inset-block-end: calc(var(--nav-height) + env(safe-area-inset-bottom) + 0.75rem);
    inset-inline-end: 1rem;
    z-index: 40;
    display: grid;
    gap: 0.5rem;
    max-inline-size: min(92vw, 22rem);
    pointer-events: none;
  }

  @media (min-width: 720px) {
    .toast-region {
      inset-block-end: 1.25rem;
    }
  }

  .toast {
    pointer-events: auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.6rem 0.85rem;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    font-size: 0.9rem;
  }

  .toast.error {
    border-color: var(--danger);
    background: var(--danger-soft);
    color: var(--danger);
  }

  .dismiss {
    min-block-size: 1.75rem;
    padding: 0.2rem;
  }
</style>
