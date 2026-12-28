<script lang="ts">
  /**
   * Split primary Save button ([ Save | Comment ]) with an anchor-positioned
   * native popover="auto" optional change-note field (modern-web-guidance:
   * viewport-aware-dropdowns).
   */
  import { MAX_REVISION_COMMENT_LENGTH } from '$lib/recipe/history';
  import { suppressPointerFocusIfNeeded } from '$lib/ui/focus-modality';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    canSave: boolean;
    saving: boolean;
    comment: string;
    onCommentChange: (value: string) => void;
    onSaveWithComment: () => Promise<boolean>;
  }

  const {
    canSave,
    saving,
    comment,
    onCommentChange,
    onSaveWithComment,
  }: Props = $props();

  const uid = $props.id();
  const popoverId = `save-note-pop-${uid}`;
  const inputId = `save-note-input-${uid}`;
  const anchorName = `--save-note-anchor-${uid}`;

  let popoverEl = $state<HTMLDivElement>();
  let inputEl = $state<HTMLTextAreaElement>();
  let popoverOpen = $state(false);
  let limitAnnouncement = $state('');

  const hasDraftedComment = $derived(comment.trim().length > 0);
  const showCharCount = $derived(comment.length >= 400);

  $effect(() => {
    if (
      !canSave &&
      !saving &&
      typeof popoverEl?.hidePopover === 'function' &&
      popoverEl.matches(':popover-open')
    ) {
      popoverEl.hidePopover();
    }
  });

  $effect(() => {
    if (comment.length >= MAX_REVISION_COMMENT_LENGTH) {
      limitAnnouncement = `${MAX_REVISION_COMMENT_LENGTH} character limit reached.`;
    } else if (comment.length >= 450) {
      limitAnnouncement = '50 or fewer characters remaining.';
    } else {
      limitAnnouncement = '';
    }
  });

  function handleToggle(e: ToggleEvent): void {
    const isOpen = e.newState === 'open';
    popoverOpen = isOpen;
    if (isOpen && inputEl) {
      inputEl.focus({ preventScroll: true });
      const len = inputEl.value.length;
      inputEl.setSelectionRange(len, len);
    } else if (!isOpen) {
      suppressPointerFocusIfNeeded(document.activeElement);
    }
  }

  async function submitWithComment(): Promise<void> {
    if (!canSave) return;
    const ok = await onSaveWithComment();
    if (ok) {
      if (
        typeof popoverEl?.hidePopover === 'function' &&
        popoverEl.matches(':popover-open')
      ) {
        popoverEl.hidePopover();
      }
    } else {
      inputEl?.focus({ preventScroll: true });
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void submitWithComment();
    }
  }

  function handleClear(): void {
    onCommentChange('');
    inputEl?.focus({ preventScroll: true });
  }
</script>

<div class="split-save">
  <button
    type="submit"
    class="btn btn-primary btn-save split-save-main"
    disabled={!canSave}
  >
    Save
  </button>

  <button
    type="button"
    class="btn btn-primary split-save-comment"
    style:anchor-name={anchorName}
    popovertarget={popoverId}
    aria-expanded={popoverOpen}
    disabled={!canSave}
    aria-label={hasDraftedComment
      ? 'Change note (drafted)'
      : 'Add change note'}
    title={hasDraftedComment ? 'Edit change note' : 'Add change note'}
  >
    <Icon name="comment" size={16} />
    {#if hasDraftedComment}
      <span class="comment-dot" aria-hidden="true"></span>
    {/if}
  </button>

  <div
    id={popoverId}
    popover="auto"
    class="save-comment-pop"
    style:position-anchor={anchorName}
    bind:this={popoverEl}
    ontoggle={handleToggle}
  >
    <label for={inputId} class="sr-only">Change note</label>
    <textarea
      id={inputId}
      bind:this={inputEl}
      class="field comment-input"
      rows="2"
      maxlength={MAX_REVISION_COMMENT_LENGTH}
      placeholder="What changed?"
      value={comment}
      oninput={(e) => onCommentChange(e.currentTarget.value)}
      onkeydown={handleKeydown}
    ></textarea>

    <div class="comment-foot">
      <span class="char-slot tabular">
        <span
          class={['char-count', showCharCount && 'visible']}
          aria-hidden="true"
        >
          {comment.length}/{MAX_REVISION_COMMENT_LENGTH}
        </span>
        <span class="sr-only" aria-live="polite">{limitAnnouncement}</span>
      </span>

      <div class="comment-actions">
        <button
          type="button"
          class="btn btn-ghost btn-sm clear-btn"
          disabled={!comment.length}
          aria-hidden={!comment.length || undefined}
          onclick={handleClear}
        >
          Clear
        </button>

        <button
          type="button"
          class="btn btn-primary btn-sm"
          disabled={!canSave}
          onclick={() => void submitWithComment()}
        >
          Save with note
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .split-save {
    display: inline-flex;
    align-items: stretch;
  }

  .split-save > .btn {
    position: relative;
    min-block-size: var(--ed-btn-h, 1.85rem);
    min-inline-size: auto;
    padding: 0.2rem 0.6rem;
    font-size: 0.84rem;
  }

  .split-save > .btn:focus-visible {
    z-index: 2;
  }

  .split-save > .split-save-main {
    padding-inline: 0.78rem;
    border-inline-end: 0;
    border-radius: var(--radius-md) 0 0 var(--radius-md);
  }

  .split-save > .split-save-comment {
    padding-inline: 0.5rem;
    border-inline-start: 0;
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
  }

  .split-save > .split-save-comment::before {
    content: '';
    position: absolute;
    inset-inline-start: 0;
    inset-block: 5px;
    inline-size: 1px;
    background: color-mix(in srgb, var(--accent-ink) 65%, transparent);
    pointer-events: none;
  }

  .split-save > .split-save-comment:hover:not(:disabled) .comment-dot {
    box-shadow: 0 0 0 1.5px var(--accent-hover);
  }

  .comment-dot {
    position: absolute;
    inset-block-start: 2px;
    inset-inline-end: 2px;
    inline-size: 6px;
    block-size: 6px;
    border-radius: 50%;
    background: var(--accent-ink);
    box-shadow: 0 0 0 1.5px var(--accent);
    pointer-events: none;
  }

  .split-save > .split-save-main::after {
    content: '';
    position: absolute;
    inset: -8px 0 -8px -4px;
  }

  .split-save > .split-save-comment::after {
    content: '';
    position: absolute;
    inset: -8px -4px -8px 0;
  }

  @media (max-width: 560px) {
    .split-save > .split-save-main {
      padding-inline: 0.6rem;
    }

    .split-save > .split-save-comment {
      padding-inline: 0.4rem;
    }
  }

  @media (pointer: coarse) {
    .split-save > .btn {
      min-block-size: var(--ed-btn-h, 2.75rem);
      padding: 0.35rem 0.75rem;
      font-size: 0.9rem;
    }

    .split-save > .split-save-main {
      padding-inline: 0.9rem;
    }

    .split-save > .split-save-comment {
      min-inline-size: var(--ed-btn-h, 2.75rem);
      padding-inline: 0.65rem;
    }

    .split-save > .split-save-main::after,
    .split-save > .split-save-comment::after {
      content: none;
    }
  }

  @media (pointer: coarse) and (max-width: 560px) {
    .split-save > .split-save-main {
      padding-inline: 0.72rem;
    }

    .split-save > .split-save-comment {
      padding-inline: 0.55rem;
    }
  }

  .save-comment-pop {
    padding: var(--space-3);
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    inline-size: min(20rem, calc(100dvw - 1.5rem));
  }

  @supports (position-area: block-end) {
    .save-comment-pop {
      inset: auto;
      margin: 0.4rem 0 0;
      position-area: block-end span-inline-start;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  @supports not (position-area: block-end) {
    .save-comment-pop {
      margin: calc(var(--mobile-nav-height) + 1rem) auto auto;
    }
  }

  .comment-input {
    display: block;
    inline-size: 100%;
    min-block-size: 3.75rem;
    resize: vertical;
    font-size: max(16px, 1rem);
    line-height: 1.4;
  }

  .comment-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    margin-block-start: var(--space-2);
  }

  .char-slot {
    min-block-size: 1.2em;
    font-size: 0.76rem;
    color: var(--ink-muted);
  }

  .char-count {
    visibility: hidden;
  }

  .char-count.visible {
    visibility: visible;
  }

  .comment-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  .clear-btn:disabled {
    visibility: hidden;
  }
</style>
