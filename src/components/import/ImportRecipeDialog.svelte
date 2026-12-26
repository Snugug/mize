<script lang="ts">
  /**
   * Fixed-size modal with Mize's left espresso mode rail separating File, Link, Scan, Text,
   * and Gemini API Key setup into distinct minimal panes, with on-device Prompt API
   * progressive enhancement for Scan and Text.
   */
  import { onDestroy, untrack } from 'svelte';
  import Dialog from '$components/ui/Dialog.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import {
    ImportDialogController,
    type ImportedMedia,
  } from '$lib/import/dialog-controller.svelte';
  import type { ImportedRecipeFields } from '$lib/import/schema';
  import GeminiKeyStep from './GeminiKeyStep.svelte';
  import ImportFileStep from './ImportFileStep.svelte';
  import ImportGatePane from './ImportGatePane.svelte';
  import ImportModeRail from './ImportModeRail.svelte';
  import ImportScanPane from './ImportScanPane.svelte';
  import ImportStatusBar from './ImportStatusBar.svelte';
  import ImportTextPane from './ImportTextPane.svelte';
  import ImportUrlPane from './ImportUrlPane.svelte';

  interface Props {
    open: boolean;
    hasExistingContent: boolean;
    existingEquipment?: string[];
    onClose: () => void;
    onImported: (fields: ImportedRecipeFields, media?: ImportedMedia) => void;
  }

  const {
    open,
    hasExistingContent,
    existingEquipment = [],
    onClose,
    onImported,
  }: Props = $props();

  const ctrl = new ImportDialogController();

  $effect(() => {
    const isOpen = open;
    untrack(() => ctrl.syncOpen(isOpen));
  });

  onDestroy(() => {
    ctrl.destroy();
  });

  function handleDialogClose(): void {
    ctrl.abort();
    if (open) onClose();
  }

  function handleDialogPaste(e: ClipboardEvent): void {
    if (!ctrl.ready || ctrl.busy || !ctrl.canSubmitActiveMode) return;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length === 0) return;
    if (ctrl.mode === 'scan') {
      e.preventDefault();
      ctrl.addScanPages(files);
    } else if (ctrl.mode === 'text') {
      e.preventDefault();
      ctrl.setDishPhoto(files[0]);
    }
  }

  function handleMainSubmit(e: SubmitEvent): void {
    e.preventDefault();
    if (!ctrl.busy && ctrl.canSubmitActiveMode) {
      void ctrl.runImport(onImported, onClose, existingEquipment);
    }
  }
</script>

<Dialog {open} title="Import Recipe" onClose={handleDialogClose} wide>
  {#snippet body()}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="import-shell" onpaste={handleDialogPaste}>
      <ImportModeRail
        mode={ctrl.mode}
        busy={ctrl.busy}
        onSelect={(m) => ctrl.setMode(m)}
      />

      <div class="import-main">
        <p class="sr-only" role="status" aria-live="polite">
          {ctrl.model.statusAnnouncement}
        </p>

        {#if !ctrl.ready}
          <div class="pane-scroll pane-center">
            <p class="muted" role="status">Loading…</p>
          </div>
        {:else if ctrl.mode === 'key'}
          <div class="pane-scroll">
            <GeminiKeyStep
              keyStatus={ctrl.keys.status}
              notice={ctrl.keys.notice}
              saving={ctrl.keys.saving}
              onSave={(key, remember) => ctrl.saveKey(key, remember)}
              onForget={() => ctrl.keys.forget()}
            />
          </div>
        {:else if ctrl.activeGate !== 'none'}
          <ImportGatePane
            gate={ctrl.activeGate}
            availability={ctrl.activePromptAvailability}
            downloading={ctrl.isDownloadingActiveMode}
            otherDownloading={ctrl.isOtherModalityDownloading}
            progress={ctrl.model.downloadProgress}
            error={ctrl.model.downloadError}
            errorWasNotAllowed={ctrl.model.downloadErrorWasNotAllowed}
            focusOnMount={ctrl.focusGateOnMount}
            onDownload={() => void ctrl.startModelDownload()}
            onSetupKey={() => ctrl.setMode('key')}
          />
        {:else}
          <form
            id="import-active-form"
            class="pane-scroll"
            onsubmit={handleMainSubmit}
            novalidate
          >
            {#if ctrl.mode === 'file'}
              <ImportFileStep
                hasApiKey={ctrl.keys.hasKey}
                keyPromptPrefix={ctrl.filePromptPrefix}
                busy={ctrl.busy}
                onSelectFile={(f) => ctrl.importFile(f, onImported, onClose)}
                onSetupGemini={() => ctrl.setMode('key')}
              />
            {:else if ctrl.mode === 'url'}
              <ImportUrlPane
                value={ctrl.urlInput}
                busy={ctrl.busy}
                onChange={(v) => {
                  ctrl.urlInput = v;
                  if (ctrl.errorMessage) ctrl.errorMessage = '';
                }}
              />
            {:else if ctrl.mode === 'scan'}
              <ImportScanPane
                pages={ctrl.media.scanPages}
                dishPhoto={ctrl.media.dishPhoto}
                busy={ctrl.busy}
                focusOnMount={ctrl.focusScanOnMount}
                onAddPages={(f) => ctrl.addScanPages(f)}
                onRemovePage={(id) => ctrl.media.removeScanPage(id)}
                onSetDishPhoto={(f) => ctrl.setDishPhoto(f)}
                onClearDishPhoto={() => ctrl.media.clearDishPhoto()}
              />
            {:else}
              <ImportTextPane
                value={ctrl.recipeText}
                dishPhoto={ctrl.media.dishPhoto}
                busy={ctrl.busy}
                onChange={(v) => {
                  ctrl.recipeText = v;
                  if (ctrl.errorMessage) ctrl.errorMessage = '';
                }}
                onSetDishPhoto={(f) => ctrl.setDishPhoto(f)}
                onClearDishPhoto={() => ctrl.media.clearDishPhoto()}
              />
            {/if}

            {#if hasExistingContent}
              <p class="overwrite-note">
                <Icon name="warning" size={14} />
                <span>Replaces current draft</span>
              </p>
            {/if}

            <ImportStatusBar
              busy={ctrl.busy}
              hasApiKey={ctrl.keys.hasKey}
              statusMessage={ctrl.statusMessage}
              errorMessage={ctrl.errorMessage}
              errorCode={ctrl.errorCode}
              onManageKey={() => ctrl.setMode('key')}
            />
          </form>
        {/if}

        <footer class="modal-footer">
          <button type="button" class="btn btn-ghost" onclick={handleDialogClose}>
            Cancel
          </button>

          {#if ctrl.mode === 'key'}
            <button
              type="submit"
              form="gemini-key-form"
              class="btn btn-primary btn-submit"
              disabled={ctrl.keys.saving}
            >
              {ctrl.keys.saving ? 'Saving…' : 'Save Key'}
            </button>
          {:else if ctrl.canSubmitActiveMode}
            <button
              type="submit"
              form="import-active-form"
              class="btn btn-primary btn-submit"
              disabled={ctrl.busy}
            >
              {#if ctrl.busy}
                <span class="spinner-light" aria-hidden="true"></span>
                <span>Importing…</span>
              {:else}
                <span>Import</span>
              {/if}
            </button>
          {/if}
        </footer>
      </div>
    </div>
  {/snippet}
</Dialog>

<style>
  .import-shell {
    margin: calc(var(--space-4) * -1);
    block-size: min(28.5rem, 72dvh);
    display: grid;
    grid-template-columns: 8.75rem minmax(0, 1fr);
    overflow: hidden;
  }

  .import-main {
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface);
  }

  .pane-scroll {
    flex: 1 1 auto;
    min-block-size: 0;
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    overflow-y: auto;
  }

  .pane-center {
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 0.65rem;
    color: var(--ink-muted);
  }

  .muted {
    color: var(--ink-muted);
  }

  .overwrite-note {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    align-self: start;
    padding: 0.25rem 0.55rem;
    background: var(--surface-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-size: 0.8rem;
    color: var(--ink);
  }

  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border-block-start: 1px solid var(--border);
    flex-shrink: 0;
  }

  .btn-submit {
    min-inline-size: 7.5rem;
  }

  .spinner-light {
    display: inline-block;
    inline-size: 0.9rem;
    block-size: 0.9rem;
    border-radius: 50%;
    border: 2px solid rgb(255 251 245 / 0.35);
    border-top-color: var(--accent-ink);
    flex-shrink: 0;
    animation: mize-btn-spin 0.75s linear infinite;
  }

  @keyframes mize-btn-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner-light {
      animation: none;
      border-color: currentColor;
      border-style: dotted;
    }
  }

  @media (max-width: 600px) {
    .import-shell {
      block-size: min(31rem, 76dvh);
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
  }
</style>
