<script lang="ts">
  /**
   * Dedicated `.mizerecipe` file import pane (works offline with zero API key).
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    hasApiKey: boolean;
    keyPromptPrefix?: string;
    busy: boolean;
    onSelectFile: (file: File) => void;
    onSetupGemini: () => void;
  }

  const {
    hasApiKey,
    keyPromptPrefix = 'Link, scan, or text?',
    busy,
    onSelectFile,
    onSetupGemini,
  }: Props = $props();

  let dragging = $state(false);

  function handleChange(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) onSelectFile(file);
    input.value = '';
  }

  function handleDragOver(e: DragEvent): void {
    e.preventDefault();
    if (!busy) dragging = true;
  }

  function handleDrop(e: DragEvent): void {
    e.preventDefault();
    dragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (!busy && file) onSelectFile(file);
  }
</script>

<div class="file-pane">
  <label
    class={['file-drop', dragging && 'is-dragging', busy && 'is-disabled']}
    ondragover={handleDragOver}
    ondragleave={() => (dragging = false)}
    ondrop={handleDrop}
  >
    <Icon name="upload-file" size={24} />
    <span class="drop-title">.mizerecipe file</span>
    <input
      type="file"
      accept=".mizerecipe,.recipebook,application/json"
      disabled={busy}
      class="sr-only"
      onchange={handleChange}
    />
  </label>

  {#if !hasApiKey}
    <p class="gemini-link-line">
      {keyPromptPrefix}
      <button
        type="button"
        class="inline-setup-btn"
        disabled={busy}
        onclick={onSetupGemini}
      >
        Set up Gemini API key
      </button>
    </p>
  {/if}
</div>

<style>
  .file-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .file-drop {
    flex: 1 1 auto;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.45rem;
    min-block-size: 9rem;
    padding: var(--space-4);
    border: 1.5px dashed var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    cursor: pointer;
    text-align: center;
    transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
  }

  .drop-title {
    font-size: 0.94rem;
    font-weight: var(--font-body-bold-weight);
  }

  .file-drop:hover:not(.is-disabled),
  .file-drop.is-dragging {
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }

  .file-drop.is-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .file-drop:has(:focus-visible) {
    border-style: solid;
    border-color: var(--border-strong);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .gemini-link-line {
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  .inline-setup-btn {
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 0.18em;
    font-weight: var(--font-body-bold-weight);
  }

  .inline-setup-btn:hover:not(:disabled) {
    color: var(--accent-hover);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .inline-setup-btn {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
      padding-inline: 0.25rem;
    }
  }
</style>
