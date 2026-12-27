<script lang="ts">
  /**
   * Native modal <dialog closedby="any"> displaying a recipe's change history
   * timeline, semantic diffs, and draft-safe Restore confirmation.
   */
  import { tick } from 'svelte';
  import { formatRevisionDate } from '$lib/recipe/history';
  import { diffRecipeSnapshots } from '$lib/recipe/history-diff';
  import {
    closeModalDialog,
    showModalDialog,
    suppressPointerFocusIfNeeded,
    syncDialogCloseFocus,
  } from '$lib/ui/focus-modality';
  import type { RecipeRecord, RecipeRevision } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import RecipeRevisionDiff from './RecipeRevisionDiff.svelte';
  import './recipe-history-dialog.css';

  interface Props {
    open: boolean;
    recipeName: string;
    revisions: readonly RecipeRevision[];
    hasActiveDraft: boolean;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onClose: () => void;
    onRestore: (revision: RecipeRevision, isCurrent: boolean) => void | Promise<void>;
  }

  const {
    open,
    recipeName,
    revisions,
    hasActiveDraft,
    recipeMap,
    onClose,
    onRestore,
  }: Props = $props();

  const uid = $props.id();
  const titleId = `hist-title-${uid}`;
  const confirmMsgId = `hist-confirm-${uid}`;

  let el = $state<HTMLDialogElement>();
  let detailEl = $state<HTMLElement>();
  let restoreBtn = $state<HTMLButtonElement>();
  let cancelConfirmBtn = $state<HTMLButtonElement>();
  let backBtn = $state<HTMLButtonElement>();
  const railButtons: Array<HTMLButtonElement | undefined> = [];

  let selectedIndex = $state(0);
  let confirmingRestore = $state(false);
  let restoring = $state(false);
  let mobilePane = $state<'list' | 'detail'>('list');
  let selectionAnnouncement = $state('');
  let wasOpen = false;

  const safeIndex = $derived(
    Math.min(selectedIndex, Math.max(0, revisions.length - 1)),
  );
  const timelineItems = $derived(
    open
      ? revisions.map((rev, idx) => ({
          rev,
          date: formatRevisionDate(rev.savedAt),
          diff: diffRecipeSnapshots(
            revisions[idx + 1]?.snapshot,
            rev.snapshot,
            recipeMap,
          ),
        }))
      : [],
  );
  const selectedItem = $derived(timelineItems[safeIndex]);
  const canRestoreSelected = $derived(
    Boolean(selectedItem) && (safeIndex > 0 || hasActiveDraft),
  );

  $effect(() => {
    if (!el) return;
    if (open && !wasOpen) {
      selectedIndex = 0;
      confirmingRestore = false;
      restoring = false;
      selectionAnnouncement = '';
      mobilePane = revisions.length <= 1 ? 'detail' : 'list';
      railButtons.length = revisions.length;
      if (!el.open) showModalDialog(el);
    } else if (!open && el.open) {
      closeModalDialog(el);
    }
    wasOpen = open;
  });

  $effect(() => {
    if (!open || typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 719px)');
    const onChange = (e: MediaQueryListEvent): void => {
      if (e.matches) {
        if (
          revisions.length <= 1 ||
          confirmingRestore ||
          Boolean(detailEl?.contains(document.activeElement))
        ) {
          mobilePane = 'detail';
        }
      } else if (document.activeElement === backBtn) {
        const target = railButtons[safeIndex];
        target?.focus();
        suppressPointerFocusIfNeeded(target ?? null);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  });

  function handleClose(): void {
    if (el) el.returnValue = '';
    confirmingRestore = false;
    syncDialogCloseFocus();
    onClose();
  }

  async function selectRevision(idx: number): Promise<void> {
    selectedIndex = idx;
    confirmingRestore = false;
    const rev = revisions[idx];
    if (rev) {
      const d = formatRevisionDate(rev.savedAt);
      const versionNumber = revisions.length - idx;
      selectionAnnouncement = `Version ${versionNumber} of ${revisions.length}, saved ${d.full}.`;
    }
    if (
      revisions.length > 1 &&
      typeof window !== 'undefined' &&
      window.matchMedia('(max-width: 719px)').matches
    ) {
      mobilePane = 'detail';
      await tick();
      backBtn?.focus();
      suppressPointerFocusIfNeeded(backBtn ?? null);
    }
  }

  async function handleBackToList(): Promise<void> {
    confirmingRestore = false;
    mobilePane = 'list';
    await tick();
    const target = railButtons[safeIndex];
    target?.focus();
    suppressPointerFocusIfNeeded(target ?? null);
  }

  async function runRestore(): Promise<void> {
    if (!selectedItem || restoring) return;
    restoring = true;
    try {
      await onRestore(selectedItem.rev, safeIndex === 0);
    } finally {
      restoring = false;
      confirmingRestore = false;
    }
  }

  async function handleRestoreClick(): Promise<void> {
    if (!selectedItem || restoring) return;
    if (!hasActiveDraft) {
      await runRestore();
      return;
    }
    confirmingRestore = true;
    await tick();
    cancelConfirmBtn?.focus();
    suppressPointerFocusIfNeeded(cancelConfirmBtn ?? null);
  }

  async function handleCancelConfirm(): Promise<void> {
    if (restoring) return;
    confirmingRestore = false;
    await tick();
    restoreBtn?.focus();
    suppressPointerFocusIfNeeded(restoreBtn ?? null);
  }

  async function handleConfirmRestore(): Promise<void> {
    await runRestore();
  }
</script>

<dialog
  bind:this={el}
  aria-labelledby={titleId}
  closedby="any"
  class={['hist-dlg', mobilePane === 'detail' && 'mobile-detail']}
  onclose={handleClose}
>
  <header class="hist-head">
    <div class="hist-title-wrap">
      <h1 id={titleId} class="hist-title">Change History</h1>
      {#if recipeName.trim()}
        <span class="hist-sub">{recipeName.trim()}</span>
      {/if}
    </div>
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

  <div class="hist-body">
    <nav class="hist-rail" aria-label="Saved versions">
      <ul class="rev-list">
        {#each timelineItems as item, idx (item.rev.id)}
          <li>
            <button
              type="button"
              bind:this={railButtons[idx]}
              class={['rev-item', idx === safeIndex && 'selected']}
              aria-current={idx === safeIndex ? 'true' : undefined}
              onclick={() => void selectRevision(idx)}
            >
              <span class="rev-top">
                <time
                  class="rev-time tabular"
                  datetime={item.date.iso}
                  title={item.date.full}
                >
                  {item.date.primary}
                </time>
                {#if idx === 0}
                  <span class="sr-only">,&nbsp;</span>
                  <span class="current-badge">Current</span>
                {/if}
              </span>
              {#if item.rev.comment}
                <span class="sr-only">,&nbsp;</span>
                <span class="rev-comment">{item.rev.comment}</span>
              {/if}
              <span class="rev-cats">
                {#each item.diff.categories as cat (cat)}
                  <span class="sr-only">,&nbsp;</span>
                  <span class="cat-chip">{cat}</span>
                {/each}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    </nav>

    <section class="hist-detail" aria-label="Version changes" bind:this={detailEl}>
      {#if revisions.length > 1}
        <div class="mobile-back-bar">
          <button
            type="button"
            bind:this={backBtn}
            class="btn btn-ghost btn-sm"
            onclick={() => void handleBackToList()}
          >
            <Icon name="left" size={16} />
            Versions
          </button>
        </div>
      {/if}

      <div class="detail-scroll">
        {#if selectedItem}
          <header class="detail-head">
            <h2 class="detail-time tabular">
              <time datetime={selectedItem.date.iso}>{selectedItem.date.full}</time>
            </h2>
            {#if selectedItem.rev.comment}
              <p class="detail-comment">{selectedItem.rev.comment}</p>
            {/if}
          </header>

          <RecipeRevisionDiff
            revision={selectedItem.rev}
            diff={selectedItem.diff}
            {recipeMap}
          />
        {/if}
      </div>

      <p class="sr-only" role="status" aria-live="polite">
        {selectionAnnouncement}
      </p>

      <footer class="hist-foot">
        {#if !canRestoreSelected}
          <span class="current-status">Current version</span>
        {:else if confirmingRestore}
          <span id={confirmMsgId} class="confirm-msg">Replace draft?</span>
          <div class="foot-actions">
            <button
              type="button"
              class="btn btn-danger btn-sm"
              disabled={restoring}
              aria-describedby={confirmMsgId}
              onclick={() => void handleConfirmRestore()}
            >
              Replace
            </button>
            <button
              type="button"
              bind:this={cancelConfirmBtn}
              class="btn btn-ghost btn-sm"
              disabled={restoring}
              aria-describedby={confirmMsgId}
              onclick={() => void handleCancelConfirm()}
            >
              Cancel
            </button>
          </div>
        {:else}
          <button
            type="button"
            bind:this={restoreBtn}
            class="btn btn-primary btn-sm"
            disabled={restoring}
            onclick={() => void handleRestoreClick()}
          >
            Restore
          </button>
        {/if}
      </footer>
    </section>
  </div>
</dialog>
