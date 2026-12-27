<script lang="ts">
  /**
   * Native modal <dialog closedby="any"> using Mize's espresso left rail
   * (matching ImportModeRail / ImportRecipeDialog) to browse revisions,
   * view Recipe/CookTable diffs, and restore into the editor draft.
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
    revisions: readonly RecipeRevision[];
    hasActiveDraft: boolean;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onClose: () => void;
    onRestore: (revision: RecipeRevision, isCurrent: boolean) => void | Promise<void>;
  }

  const {
    open,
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
  let restoreBtn = $state<HTMLButtonElement>();
  let cancelConfirmBtn = $state<HTMLButtonElement>();

  let selectedIndex = $state(0);
  let confirmingRestore = $state(false);
  let restoring = $state(false);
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
      if (!el.open) showModalDialog(el);
    } else if (!open && el.open) {
      closeModalDialog(el);
    }
    wasOpen = open;
  });

  function handleClose(): void {
    if (el) el.returnValue = '';
    confirmingRestore = false;
    syncDialogCloseFocus();
    onClose();
  }

  function selectRevision(idx: number): void {
    selectedIndex = idx;
    confirmingRestore = false;
    const rev = revisions[idx];
    if (rev) {
      const d = formatRevisionDate(rev.savedAt);
      const versionNumber = revisions.length - idx;
      selectionAnnouncement = `Version ${versionNumber} of ${revisions.length}, saved ${d.full}.`;
    }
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
</script>

<dialog
  bind:this={el}
  aria-labelledby={titleId}
  closedby="any"
  class="hist-dlg"
  onclose={handleClose}
>
  <header class="hist-head">
    <h1 id={titleId} class="hist-title">Change History</h1>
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
    <nav class="hist-rail on-dark" aria-label="Saved versions">
      <ul class="rev-list">
        {#each timelineItems as item, idx (item.rev.id)}
          <li>
            <button
              type="button"
              class="rev-item"
              aria-current={idx === safeIndex ? 'true' : undefined}
              onclick={() => selectRevision(idx)}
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

    <section class="hist-detail" aria-label="Version changes">
      <div class="detail-scroll">
        {#if selectedItem}
          {#if selectedItem.rev.comment}
            <p class="detail-comment">{selectedItem.rev.comment}</p>
          {/if}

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
              onclick={() => void runRestore()}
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
