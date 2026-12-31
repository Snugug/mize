<script lang="ts">
  /**
   * Shared confirmation modal built on native <dialog> (Dialog.svelte).
   * Used consistently across the app for destructive deletes, resets, clears,
   * disconnects, and draft replacement confirmations.
   */
  import Dialog from './Dialog.svelte';

  interface Props {
    open: boolean;
    title: string;
    message?: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
    busy?: boolean;
    onConfirm: () => void | Promise<void>;
    onCancel: () => void;
  }

  const {
    open,
    title,
    message,
    confirmLabel,
    cancelLabel = 'Cancel',
    danger = true,
    busy = false,
    onConfirm,
    onCancel,
  }: Props = $props();
</script>

<Dialog {open} {title} onClose={onCancel}>
  {#snippet body()}
    <div class="confirm-body">
      {#if message}
        <p class="confirm-message">{message}</p>
      {/if}

      <div class="confirm-actions">
        <!-- svelte-ignore a11y_autofocus -->
        <button
          type="button"
          class="btn"
          autofocus
          disabled={busy}
          onclick={onCancel}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          class={['btn', danger ? 'btn-danger' : 'btn-primary']}
          disabled={busy}
          onclick={() => void onConfirm()}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  {/snippet}
</Dialog>

<style>
  .confirm-body {
    display: grid;
    gap: var(--space-4);
    text-align: start;
  }

  .confirm-message {
    margin: 0;
    color: var(--ink);
    font-size: 0.95rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.5;
  }

  .confirm-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
