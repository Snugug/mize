<script lang="ts">
  /**
   * Modal dialog shell orchestrating Gemini API key setup and URL/text/photo recipe import.
   */
  import { onDestroy } from 'svelte';
  import Dialog from '$components/ui/Dialog.svelte';
  import { ImportDialogController } from '$lib/import/dialog-controller.svelte';
  import type { ImportedRecipeFields } from '$lib/import/schema';
  import GeminiKeyStep from './GeminiKeyStep.svelte';
  import ImportFormStep from './ImportFormStep.svelte';

  interface Props {
    open: boolean;
    hasExistingContent: boolean;
    existingEquipment?: string[];
    onClose: () => void;
    onImported: (fields: ImportedRecipeFields, dishPhoto?: File) => void;
  }

  const {
    open,
    hasExistingContent,
    existingEquipment = [],
    onClose,
    onImported,
  }: Props = $props();

  const ctrl = new ImportDialogController();

  const dialogTitle = $derived(
    ctrl.step === 'key' ? 'Connect Gemini' : 'Import Recipe',
  );

  $effect(() => {
    ctrl.syncOpen(open);
  });

  onDestroy(() => {
    ctrl.destroy();
  });

  function handleDialogClose(): void {
    ctrl.abort();
    if (open) onClose();
  }

  function handleDialogPaste(e: ClipboardEvent): void {
    if (ctrl.step !== 'import' || ctrl.busy) return;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length === 0) return;
    e.preventDefault();
    ctrl.addPhotos(files);
  }
</script>

<Dialog {open} title={dialogTitle} onClose={handleDialogClose} wide>
  {#snippet body()}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="import-dialog-content" onpaste={handleDialogPaste}>
      {#if !ctrl.ready}
        <p class="loading-slot" role="status">Loading…</p>
      {:else if ctrl.step === 'key'}
        <GeminiKeyStep
          keyStatus={ctrl.keyStatus}
          notice={ctrl.keyNotice}
          saving={ctrl.savingKey}
          onSave={(key, remember) => ctrl.saveKey(key, remember)}
          onForget={() => ctrl.forgetKey()}
          onBack={ctrl.keyStatus !== 'none'
            ? () => (ctrl.step = 'import')
            : undefined}
        />
      {:else}
        <ImportFormStep
          rawText={ctrl.rawText}
          photos={ctrl.photos}
          dishPhotoId={ctrl.dishPhotoId}
          {hasExistingContent}
          busy={ctrl.busy}
          statusMessage={ctrl.statusMessage}
          errorMessage={ctrl.errorMessage}
          errorCode={ctrl.errorCode}
          onTextChange={(v) => {
            ctrl.rawText = v;
            if (ctrl.errorMessage) {
              ctrl.errorMessage = '';
              ctrl.errorCode = undefined;
            }
          }}
          onAddPhotos={(files) => ctrl.addPhotos(files)}
          onRemovePhoto={(id) => ctrl.removePhoto(id)}
          onToggleDishPhoto={(id) => ctrl.toggleDishPhoto(id)}
          onManageKey={() => {
            ctrl.keyNotice = '';
            ctrl.step = 'key';
          }}
          onCancel={handleDialogClose}
          onSubmit={() => ctrl.runImport(onImported, onClose, existingEquipment)}
        />
      {/if}
    </div>
  {/snippet}
</Dialog>

<style>
  .import-dialog-content {
    display: grid;
  }

  .loading-slot {
    min-block-size: 12rem;
    display: grid;
    place-content: center;
    color: var(--ink-muted);
  }
</style>
