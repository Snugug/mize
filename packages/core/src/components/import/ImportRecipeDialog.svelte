<script lang="ts">
  /**
   * Fixed-size modal with Mize's left espresso mode rail separating File, Link, Scan, Text,
   * and Gemini API Key setup into distinct minimal panes, with on-device Prompt API
   * progressive enhancement for Scan and Text.
   */
  import { onDestroy, untrack } from 'svelte';
  import '$components/ui/modal-shell.css';
  import Dialog from '$components/ui/Dialog.svelte';
  import {
    ImportDialogController,
    type ImportedMedia,
  } from '$lib/import/dialog-controller.svelte';
  import type { ImportedRecipeFields } from '$lib/import/schema';
  import { FEATURE_BYOK_GEMINI } from '$lib/platform/features';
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
    <div class="modal-rail-shell" onpaste={handleDialogPaste}>
      <ImportModeRail
        mode={ctrl.mode}
        busy={ctrl.busy}
        unavailableModes={ctrl.unavailableModes}
        onSelect={(m) => ctrl.setMode(m)}
      />

      <div class="modal-rail-main">
        <p class="sr-only" role="status" aria-live="polite">
          {ctrl.model.statusAnnouncement}
        </p>

        {#if !ctrl.ready}
          <div class="modal-pane-scroll modal-pane-center">
            <p class="muted" role="status">Loading…</p>
          </div>
        {:else if FEATURE_BYOK_GEMINI && ctrl.mode === 'key'}
          <div class="modal-pane-scroll">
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
            class="modal-pane-scroll"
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
                nativeScannerAvailable={ctrl.nativeScannerAvailable}
                onScanNative={() =>
                  void ctrl.scanWithNativeScanner(
                    onImported,
                    onClose,
                    existingEquipment,
                  )}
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

          <div class="modal-footer-actions">
            <button
              type="button"
              class="btn btn-ghost btn-foot"
              onclick={handleDialogClose}
            >
              Cancel
            </button>

            {#if FEATURE_BYOK_GEMINI && ctrl.mode === 'key'}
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
                {ctrl.busy ? 'Importing…' : 'Import'}
              </button>
            {/if}
          </div>
        </footer>
      </div>
    </div>
  {/snippet}
</Dialog>

<style>
  .muted {
    color: var(--ink-muted);
  }

  .btn-submit {
    min-inline-size: 5.5rem;
  }
</style>
