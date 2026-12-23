<script lang="ts">
  import { importRecipeText } from '$lib/nlp';
  import type { ImportedRecipeDraft } from '$lib/types';
  import Dialog from '$components/ui/Dialog.svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
    onImport: (draft: ImportedRecipeDraft) => void;
  }

  const { open, onClose, onImport }: Props = $props();

  let raw = $state('');

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    if (!raw.trim()) return;
    const draft = importRecipeText(raw);
    onImport(draft);
    raw = '';
    onClose();
  }
</script>

<Dialog {open} title="Quick Paste" {onClose} wide>
  {#snippet body()}
    <form class="paste-form" onsubmit={submit}>
      <label class="sr-only" for="quick-paste-input">
        Recipe text, Markdown table, or JSON-LD
      </label>
      <textarea
        id="quick-paste-input"
        class="field paste-area"
        rows="11"
        placeholder="Paste Markdown table, Schema.org JSON-LD, or recipe text..."
        bind:value={raw}
      ></textarea>

      <div class="paste-actions">
        <button type="button" class="btn" onclick={onClose}>Cancel</button>
        <button
          type="submit"
          class="btn btn-primary"
          disabled={!raw.trim()}
        >
          Parse into Editor
        </button>
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  .paste-form {
    display: grid;
    gap: var(--space-3);
  }

  .paste-area {
    font-family: var(--font-mono);
    font-size: 0.85rem;
    min-block-size: 14rem;
    resize: vertical;
  }

  .paste-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
