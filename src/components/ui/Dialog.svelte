<script lang="ts">
  /**
   * Native modal <dialog> following modern-web-guidance: dialog.
   * No manual role="dialog", aria-modal, or focus trap; Safari light-dismiss fallback included.
   */
  import type { Snippet } from 'svelte';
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
  let pressedOutside = false;

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  });

  function isOutside(e: PointerEvent): boolean {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  }

  function handlePointerDown(e: PointerEvent): void {
    pressedOutside = isOutside(e);
  }

  function handlePointerUp(e: PointerEvent): void {
    if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
      el?.close();
    }
    pressedOutside = false;
  }

  function handleClose(): void {
    if (el) el.returnValue = '';
    onClose();
  }
</script>

<dialog
  bind:this={el}
  aria-labelledby={titleId}
  closedby="any"
  class={[wide && 'wide']}
  onclose={handleClose}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerUp}
>
  <header class="dlg-head">
    <h1 id={titleId} class="dlg-title">{title}</h1>
    <button
      type="button"
      class="btn btn-ghost btn-icon"
      aria-label="Close"
      title="Close"
      onclick={() => el?.close()}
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
