<script lang="ts">
  /**
   * Recipe editor masthead with dynamic desktop title wrapping, responsive
   * mobile stacked action row (>= 44px touch targets), History access,
   * Import, Cancel/Discard, and the SplitSaveButton.
   */
  import Icon from '$components/ui/Icon.svelte';
  import SplitSaveButton from './SplitSaveButton.svelte';

  interface Props {
    headingText: string;
    hasActiveDraft: boolean;
    canSave: boolean;
    saving: boolean;
    canImport: boolean;
    showHistory: boolean;
    canOpenHistory: boolean;
    saveComment: string;
    onSaveCommentChange: (value: string) => void;
    onSaveWithComment: () => Promise<boolean>;
    onOpenHistory: () => void;
    onImport: () => void;
    onExit: () => void;
  }

  const {
    headingText,
    hasActiveDraft,
    canSave,
    saving,
    canImport,
    showHistory,
    canOpenHistory,
    saveComment,
    onSaveCommentChange,
    onSaveWithComment,
    onOpenHistory,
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
  style:--ed-actions-fallback={showHistory ? '20rem' : '14.5rem'}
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
    {#if showHistory}
      <button
        type="button"
        class="btn btn-ghost btn-history"
        title="Change history"
        aria-label="Change history"
        disabled={!canOpenHistory}
        onclick={onOpenHistory}
      >
        <Icon name="history" size={16} />
        <span class="history-label">History</span>
      </button>
    {/if}

    <button
      type="button"
      class="btn btn-ghost btn-import"
      title="Import recipe"
      aria-label="Import recipe"
      disabled={!canImport}
      onclick={onImport}
    >
      <Icon name="upload" size={16} />
      <span class="import-label">Import</span>
    </button>

    <button
      type="button"
      class={['btn', 'btn-exit', hasActiveDraft ? 'btn-discard' : 'btn-ghost']}
      onclick={onExit}
    >
      {hasActiveDraft ? 'Discard' : 'Cancel'}
    </button>

    <SplitSaveButton
      {canSave}
      {saving}
      comment={saveComment}
      onCommentChange={onSaveCommentChange}
      {onSaveWithComment}
    />
  </div>
</header>

<style>
  .ed-head {
    --ed-title-size: clamp(1.55rem, 3vw, 2.25rem);
    --ed-btn-h: 1.85rem;
    --ed-actions-fallback: 20rem;
    position: relative;
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
    min-inline-size: 0;
  }

  /* Glue the last word to an inline reserve matching .ed-actions on desktop (> 600px)
     so upper lines flow full-width above the bottom-right buttons;
     1.36 line-height guarantees 1lh (>= 2.11rem) clears --ed-btn-h (1.85rem) */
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
    gap: 0.5rem;
  }

  .ed-actions > .btn {
    position: relative;
    min-block-size: var(--ed-btn-h);
    min-inline-size: auto;
    padding: 0.2rem 0.6rem;
    font-size: 0.84rem;
  }

  @media (min-width: 601px) {
    .ed-actions > .btn::after {
      content: '';
      position: absolute;
      inset: -8px -4px;
    }
  }

  .ed-actions .btn-history,
  .ed-actions .btn-import {
    padding-inline: 0.55rem;
  }

  .ed-actions .btn-exit {
    min-inline-size: 4.2rem;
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

  @media (max-width: 719px) {
    .ed-actions .btn-history {
      padding-inline: 0.45rem;
    }

    .history-label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  /* Mobile (<= 600px): full-width title above clean right-aligned >= 44px touch action row */
  @media (max-width: 600px) {
    .ed-reserve {
      display: none;
    }

    .ed-actions {
      position: static;
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-block-start: var(--space-2);
    }

    .ed-actions > .btn {
      min-block-size: 2.75rem;
      padding: 0.45rem 0.75rem;
      font-size: 0.9rem;
    }

    .ed-actions .btn-history,
    .ed-actions .btn-import {
      min-inline-size: 2.75rem;
      padding-inline: 0.55rem;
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

  @media (max-width: 360px) {
    .ed-actions {
      gap: 0.375rem;
    }

    .ed-actions .btn-exit {
      min-inline-size: 4.3rem;
      padding-inline: 0.5rem;
    }
  }
</style>
