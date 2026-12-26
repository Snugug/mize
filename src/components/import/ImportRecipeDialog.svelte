<script lang="ts">
  /**
   * Fixed-size modal with Mize's left espresso mode rail separating File, Link, Scan, Text,
   * and Gemini API Key setup into distinct minimal panes, with on-device Prompt API
   * progressive enhancement for Scan and Text.
   */
  import { onDestroy, untrack } from 'svelte';
  import Dialog from '$components/ui/Dialog.svelte';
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
    if (ctrl.mode !== 'scan') return;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length === 0) return;
    e.preventDefault();
    ctrl.addScanPages(files);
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
                busy={ctrl.busy}
                onSelectFile={(f) => ctrl.importFile(f, onImported, onClose)}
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
                busy={ctrl.busy}
                focusOnMount={ctrl.focusScanOnMount}
                onAddPages={(f) => ctrl.addScanPages(f)}
                onRemovePage={(id) => ctrl.media.removeScanPage(id)}
              />
            {:else}
              <ImportTextPane
                value={ctrl.recipeText}
                busy={ctrl.busy}
                onChange={(v) => {
                  ctrl.recipeText = v;
                  if (ctrl.errorMessage) ctrl.errorMessage = '';
                }}
              />
            {/if}
          </form>
        {/if}

        <footer class="modal-footer">
          <ImportStatusBar
            busy={ctrl.busy}
            hasApiKey={ctrl.keys.hasKey}
            hasExistingContent={hasExistingContent &&
              ctrl.mode !== 'key' &&
              ctrl.activeGate === 'none'}
            statusMessage={ctrl.statusMessage}
            errorMessage={ctrl.errorMessage}
            errorCode={ctrl.errorCode}
            onManageKey={() => ctrl.setMode('key')}
          />

          <div class="footer-actions">
            <button
              type="button"
              class="btn btn-ghost btn-foot"
              onclick={handleDialogClose}
            >
              Cancel
            </button>

            {#if ctrl.mode === 'key'}
              <button
                type="submit"
                form="gemini-key-form"
                class="btn btn-primary btn-foot btn-submit"
                disabled={ctrl.keys.saving}
              >
                {ctrl.keys.saving ? 'Saving…' : 'Save Key'}
              </button>
            {:else if ctrl.canSubmitActiveMode}
              <button
                type="submit"
                form="import-active-form"
                class="btn btn-primary btn-foot btn-submit"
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
          </div>
        </footer>
      </div>
    </div>
  {/snippet}
</Dialog>

<style>
  .import-shell {
    --import-foot-pad-y: 0.45rem;
    --import-foot-btn-h: 2.1rem;

    margin: calc(var(--space-4) * -1);
    block-size: min(25.5rem, 72dvh);
    display: grid;
    grid-template-columns: 8.5rem minmax(0, 1fr);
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
    padding: var(--space-3) var(--space-4);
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

  .modal-footer {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--import-foot-pad-y) var(--space-4);
    border-block-start: 1px solid var(--border);
    flex-shrink: 0;
  }

  .footer-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .btn-foot {
    min-block-size: var(--import-foot-btn-h);
    block-size: var(--import-foot-btn-h);
    padding: 0 0.75rem;
    font-size: 0.83rem;
  }

  .btn-submit {
    min-inline-size: 5.5rem;
  }

  .spinner-light {
    display: inline-block;
    inline-size: 0.8rem;
    block-size: 0.8rem;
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

  @media (max-width: 719px), (pointer: coarse) {
    .import-shell {
      --import-foot-btn-h: 2.75rem;
    }
  }

  @media (max-width: 600px) {
    .import-shell {
      block-size: min(21.5rem, 76dvh);
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }

    .pane-scroll {
      padding: var(--space-3);
    }

    .modal-footer {
      padding: var(--import-foot-pad-y) var(--space-3);
    }
  }
</style>
