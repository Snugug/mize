<script lang="ts">
  /**
   * Recipe editor masthead with dynamic title wrapping and aligned Import/Discard/Save actions.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    headingText: string;
    hasActiveDraft: boolean;
    canSave: boolean;
    canImport: boolean;
    onImport: () => void;
    onExit: () => void;
  }

  const {
    headingText,
    hasActiveDraft,
    canSave,
    canImport,
    onImport,
    onExit,
  }: Props = $props();

  let actionsWidth = $state(0);

  function splitHeadingTail(text: string): [string, string] {
    const match = text.match(/^(.*[\s-])([^\s-]+)$/);
    return match ? [match[1], match[2]] : ['', text];
  }

  const headingParts = $derived(splitHeadingTail(headingText));
</script>

<header
  class="ed-head"
  style:--ed-actions-w={actionsWidth ? `${actionsWidth}px` : undefined}
>
  <h1 class="ed-title">
    {headingParts[0]}<span class="ed-tail"
      ><span class="ed-tail-word">{headingParts[1]}</span><span
        class="ed-reserve"
        aria-hidden="true"
      ></span></span
    >
  </h1>

  <div class="ed-actions" bind:offsetWidth={actionsWidth}>
    <button
      type="button"
      class="btn btn-ghost btn-import"
      title="Import recipe"
      aria-label="Import recipe"
      disabled={!canImport}
      onclick={onImport}
    >
      <Icon name="download" size={16} />
      <span class="import-label">Import</span>
    </button>

    <button
      type="button"
      class={['btn', 'btn-exit', hasActiveDraft ? 'btn-discard' : 'btn-ghost']}
      onclick={onExit}
    >
      {hasActiveDraft ? 'Discard' : 'Cancel'}
    </button>

    <button
      type="submit"
      class="btn btn-primary btn-save"
      disabled={!canSave}
    >
      Save
    </button>
  </div>
</header>

<style>
  .ed-head {
    --ed-title-size: clamp(1.55rem, 3vw, 2.25rem);
    --ed-btn-h: 1.85rem;
    --ed-actions-fallback: 14rem;
    position: relative;
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
    min-inline-size: 0;
  }

  /* Glue the last word to an inline reserve matching .ed-actions so upper lines
     flow full-width above the bottom-right buttons without empty button rows;
     1.36 line-height guarantees 1lh (>= 2.11rem) clears --ed-btn-h (1.85rem) at every width */
  .ed-title {
    font-size: var(--ed-title-size);
    line-height: 1.36;
    min-block-size: var(--ed-btn-h);
    text-wrap: wrap;
    overflow-wrap: break-word;
  }

  .ed-tail {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    vertical-align: baseline;
    max-inline-size: 100%;
  }

  .ed-tail-word {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .ed-reserve {
    display: inline-block;
    inline-size: calc(var(--ed-actions-w, var(--ed-actions-fallback)) + 0.65rem);
    flex: 0 0 auto;
  }

  .ed-reserve::before {
    content: '\00a0';
  }

  .ed-actions {
    position: absolute;
    inset-inline-end: 0;
    inset-block-end: var(--space-3);
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }

  /* Keep editor header buttons sleek visually (1.85rem) with >=44px expanded touch hit area */
  .ed-actions .btn {
    position: relative;
    min-block-size: var(--ed-btn-h);
    min-inline-size: auto;
    padding: 0.2rem 0.6rem;
    font-size: 0.84rem;
  }

  .ed-actions .btn::after {
    content: '';
    position: absolute;
    inset: -8px -4px;
  }

  .ed-actions .btn-import {
    padding-inline: 0.55rem;
  }

  .ed-actions .btn-exit {
    min-inline-size: 4.2rem;
  }

  .ed-actions .btn-save {
    padding-inline: 0.78rem;
  }

  .btn-discard {
    background: transparent;
    border-color: transparent;
    color: var(--danger);
  }

  .btn-discard:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }

  /* Compact icon-only Import button on narrow phones so short titles stay single-line */
  @media (max-width: 520px) {
    .ed-head {
      --ed-actions-fallback: 11rem;
    }

    .ed-actions .btn-import {
      padding-inline: 0.4rem;
    }

    .import-label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
