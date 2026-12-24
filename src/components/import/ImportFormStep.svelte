<script lang="ts">
  /**
   * Recipe import input step supporting a public URL, pasted text, and multi-photo upload/drop,
   * with live spinner/progress feedback and an unobtrusive bottom-left API key trigger.
   */
  import { onMount } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { ImportErrorCode } from '$lib/import/gemini';
  import type { PhotoPreview } from '$lib/import/input';
  import ImportPhotoPicker from './ImportPhotoPicker.svelte';

  interface Props {
    rawText: string;
    photos: PhotoPreview[];
    dishPhotoId?: string;
    hasExistingContent: boolean;
    busy: boolean;
    statusMessage: string;
    errorMessage: string;
    errorCode?: ImportErrorCode;
    onTextChange: (value: string) => void;
    onAddPhotos: (files: FileList | File[]) => void;
    onRemovePhoto: (id: string) => void;
    onToggleDishPhoto: (id: string) => void;
    onManageKey: () => void;
    onCancel: () => void;
    onSubmit: () => void;
  }

  const {
    rawText,
    photos,
    dishPhotoId,
    hasExistingContent,
    busy,
    statusMessage,
    errorMessage,
    errorCode,
    onTextChange,
    onAddPhotos,
    onRemovePhoto,
    onToggleDishPhoto,
    onManageKey,
    onCancel,
    onSubmit,
  }: Props = $props();

  let textareaEl = $state<HTMLTextAreaElement>();

  onMount(() => {
    textareaEl?.focus();
  });

  function handleFormSubmit(e: SubmitEvent): void {
    e.preventDefault();
    if (!busy) onSubmit();
  }
</script>

<form class="import-form" onsubmit={handleFormSubmit} novalidate>
  <div class="field-group">
    <label for="import-source-text" class="field-label">
      Recipe link or text
    </label>
    <textarea
      bind:this={textareaEl}
      id="import-source-text"
      name="recipeSource"
      class="field source-input"
      rows={5}
      placeholder="https://example.com/recipe or paste copied recipe text"
      disabled={busy}
      value={rawText}
      oninput={(e) => onTextChange(e.currentTarget.value)}
    ></textarea>
  </div>

  <ImportPhotoPicker
    {photos}
    {dishPhotoId}
    {busy}
    {onAddPhotos}
    {onRemovePhoto}
    {onToggleDishPhoto}
  />

  {#if hasExistingContent}
    <p class="overwrite-note">
      <Icon name="warning" size={15} />
      <span>Replaces current editor fields until you Save or Discard.</span>
    </p>
  {/if}

  <div
    class={['status-slot', errorMessage && 'is-error', busy && 'is-busy']}
    role={errorMessage ? 'alert' : 'status'}
    aria-live="polite"
  >
    {#if errorMessage}
      <Icon name="warning" size={15} />
      <span class="status-text">{errorMessage}</span>
      {#if errorCode === 'invalid_key'}
        <button
          type="button"
          class="inline-action"
          onclick={onManageKey}
        >
          Update key
        </button>
      {/if}
    {:else if busy}
      <span class="spinner spinner-accent" aria-hidden="true"></span>
      <span class="status-text">{statusMessage || 'Reading recipe…'}</span>
    {:else if statusMessage}
      <span class="status-text">{statusMessage}</span>
    {/if}
  </div>

  <div class={['progress-track', busy && 'is-active']} aria-hidden="true">
    <div class="progress-bar"></div>
  </div>

  <div class="form-actions">
    <button
      type="button"
      class="btn btn-ghost btn-icon key-corner-btn"
      title="Manage Gemini API key"
      aria-label="Manage Gemini API key"
      disabled={busy}
      onclick={onManageKey}
    >
      <Icon name="key" size={18} />
    </button>

    <div class="submit-actions">
      <button type="button" class="btn btn-ghost" onclick={onCancel}>
        Cancel
      </button>
      <button
        type="submit"
        class="btn btn-primary btn-import-submit"
        disabled={busy}
      >
        {#if busy}
          <span class="spinner spinner-light" aria-hidden="true"></span>
          <span>Importing…</span>
        {:else}
          <span>Import Recipe</span>
        {/if}
      </button>
    </div>
  </div>
</form>

<style>
  .import-form {
    display: grid;
    gap: var(--space-3);
  }

  .field-group {
    display: grid;
    gap: 0.35rem;
  }

  .field-label {
    font-weight: var(--font-body-bold-weight);
    font-size: 0.9rem;
  }

  .source-input {
    resize: vertical;
    min-block-size: 7rem;
    font-size: max(1rem, 1em);
  }

  .overwrite-note {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.45rem 0.65rem;
    background: var(--surface-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-size: 0.84rem;
    color: var(--ink);
  }

  .status-slot {
    min-block-size: 1.55rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  .status-slot.is-busy {
    color: var(--ink);
    font-weight: var(--font-body-bold-weight);
  }

  .status-slot.is-error {
    color: var(--danger);
    font-weight: var(--font-body-bold-weight);
  }

  .status-text {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .inline-action {
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--link);
    text-decoration: underline;
    font-weight: var(--font-body-bold-weight);
    font-size: 0.86rem;
  }

  .progress-track {
    position: relative;
    block-size: 3px;
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
    overflow: hidden;
    opacity: 0;
    transition: opacity 150ms ease;
  }

  .progress-track.is-active {
    opacity: 1;
  }

  .progress-bar {
    position: absolute;
    inset-block: 0;
    inline-size: 38%;
    background: var(--accent);
    transform: translateX(-100%);
  }

  .progress-track.is-active .progress-bar {
    animation: mize-import-sweep 1.25s ease-in-out infinite;
  }

  .spinner {
    display: inline-block;
    inline-size: 0.95rem;
    block-size: 0.95rem;
    border-radius: 50%;
    border: 2px solid transparent;
    flex-shrink: 0;
    animation: mize-spin 0.75s linear infinite;
  }

  .spinner-accent {
    border-color: var(--surface-subtle);
    border-top-color: var(--accent);
  }

  .spinner-light {
    border-color: rgb(255 251 245 / 0.35);
    border-top-color: var(--accent-ink);
  }

  .form-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding-block-start: var(--space-1);
  }

  .key-corner-btn {
    color: var(--ink-muted);
  }

  .submit-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .btn-import-submit {
    min-inline-size: 9.25rem;
  }

  @keyframes mize-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes mize-import-sweep {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(280%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
      border-color: currentColor;
      border-style: dotted;
    }

    .progress-track.is-active .progress-bar {
      animation: none;
      inline-size: 100%;
      transform: none;
    }
  }
</style>
