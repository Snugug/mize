<script lang="ts">
  /**
   * Native modal <dialog closedby="any"> following modern-web-guidance: dialog.
   * No manual role="dialog", aria-modal, focus trap, or JS light-dismiss fallback.
   */
  import type { Snippet } from 'svelte';
  import {
    closeModalDialog,
    showModalDialog,
    syncDialogCloseFocus,
  } from '$lib/ui/focus-modality';
  import Icon from './Icon.svelte';

  interface Props {
    open: boolean;
    title: string;
    onClose: () => void;
    body: Snippet;
    wide?: boolean;
  }

  const { open, title, onClose, body, wide = false }: Props = $props();
  const titleId = `dlg-${crypto.randomUUID().slice(0, 8)}`;

  let el = $state<HTMLDialogElement>();

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      showModalDialog(el);
    } else if (!open && el.open) {
      closeModalDialog(el);
    }
  });

  function handleClose(): void {
    if (el) el.returnValue = '';
    syncDialogCloseFocus();
    onClose();
  }
</script>

<dialog
  bind:this={el}
  aria-labelledby={titleId}
  closedby="any"
  class={[wide && 'wide']}
  onclose={handleClose}
>
  <header class="dlg-head">
    <h1 id={titleId} class="dlg-title">{title}</h1>
    <button
      type="button"
      class="btn btn-ghost btn-icon"
      aria-label="Close"
      title="Close"
      onclick={() => {
        if (el) closeModalDialog(el);
      }}
    >
      <Icon name="close" />
    </button>
  </header>
  <div class="dlg-body">
    {@render body()}
  </div>
</dialog>

<style>
  dialog {
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--ink);
    text-align: start;
    box-shadow: var(--shadow-md);
    inline-size: min(92dvw, 30rem);
    max-block-size: min(88dvh, 44rem);
    overflow: hidden;
  }

  dialog.wide {
    inline-size: min(94dvw, 42rem);
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  .dlg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border-block-end: 1px solid var(--border);
  }

  .dlg-title {
    font-size: 1.2rem;
  }

  .dlg-body {
    padding: var(--space-4);
    overflow-y: auto;
  }
</style>
