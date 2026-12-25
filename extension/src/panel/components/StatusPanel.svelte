<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { PromptApiAvailability } from '../../ai/prompt-api';
  import type { PanelView } from '../controller.svelte';

  interface Props {
    view: PanelView;
    availability: PromptApiAvailability;
    errorMessage: string;
    downloadPercent: number | null;
    downloading: boolean;
    hasStructuredFallback: boolean;
    onStart: () => void;
    onCancel: () => void;
    onRetry: () => void;
    onDownloadModel: () => void;
    onUseFallback: () => void;
  }

  const {
    view,
    availability,
    errorMessage,
    downloadPercent,
    downloading,
    hasStructuredFallback,
    onStart,
    onCancel,
    onRetry,
    onDownloadModel,
    onUseFallback,
  }: Props = $props();

  let statusHeadingEl = $state<HTMLHeadingElement | undefined>(undefined);

  const busyLabel = $derived(
    view === 'scraping' ? 'Reading page…' : 'Preparing recipe…',
  );

  async function focusStatusAfterAction(action: () => void): Promise<void> {
    action();
    await tick();
    statusHeadingEl?.focus();
  }
</script>

{#if view === 'idle'}
  <div class="status-stage">
    <button type="button" class="btn btn-primary start-btn" onclick={onStart}>
      <Icon name="book-bookmark" size={22} />
      <span>Download Recipe</span>
    </button>
  </div>
{:else}
  <div class="status-stage">
    <section class="status-body" aria-live="polite">
      {#if view === 'scraping' || view === 'grouping'}
        <progress class="loading-spinner" aria-label={busyLabel}></progress>
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          {busyLabel}
        </h2>
        <button
          type="button"
          class="btn btn-ghost status-stop"
          onclick={() => void focusStatusAfterAction(onCancel)}
        >
          <Icon name="close" size={18} />
          <span>Stop</span>
        </button>
      {:else if view === 'model-download'}
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          {downloading ? 'Downloading AI model…' : 'AI model required'}
        </h2>
        {#if downloading}
          <progress
            class="progress-bar"
            max="100"
            value={downloadPercent ?? undefined}
            aria-label="AI model download progress"
          ></progress>
          <p class="status-meta tabular">
            {downloadPercent !== null ? `${downloadPercent}%` : 'Preparing…'}
          </p>
          <button
            type="button"
            class="btn btn-ghost status-stop"
            onclick={() => void focusStatusAfterAction(onCancel)}
          >
            <Icon name="close" size={18} />
            <span>Stop</span>
          </button>
        {:else}
          <div class="status-actions">
            <button
              type="button"
              class="btn btn-primary"
              onclick={() => void focusStatusAfterAction(onDownloadModel)}
            >
              <Icon name="download" size={18} />
              <span>
                {availability === 'downloading'
                  ? 'Resume download'
                  : 'Download model'}
              </span>
            </button>
            {#if hasStructuredFallback}
              <button type="button" class="btn" onclick={onUseFallback}>
                Import ungrouped
              </button>
            {/if}
          </div>
        {/if}
      {:else if view === 'model-unavailable'}
        <span class="status-icon" aria-hidden="true">
          <Icon name="warning" size={26} />
        </span>
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          Prompt API unavailable
        </h2>
        <p class="status-meta">
          Enable Chrome's on-device Prompt API (Gemini Nano) in Chrome 148+.
        </p>
        <div class="status-actions">
          {#if hasStructuredFallback}
            <button
              type="button"
              class="btn btn-primary"
              onclick={onUseFallback}
            >
              Import ungrouped
            </button>
          {/if}
          <button type="button" class="btn" onclick={onRetry}>
            <Icon name="refresh" size={18} />
            <span>Retry</span>
          </button>
        </div>
      {:else if view === 'unsupported-page'}
        <span class="status-icon" aria-hidden="true">
          <Icon name="book-bookmark" size={26} />
        </span>
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          Unsupported page
        </h2>
        <p class="status-meta">
          {errorMessage || 'Open a recipe webpage to download.'}
        </p>
        <button type="button" class="btn" onclick={onRetry}>
          <Icon name="refresh" size={18} />
          <span>Retry</span>
        </button>
      {:else if view === 'not-a-recipe'}
        <span class="status-icon" aria-hidden="true">
          <Icon name="warning" size={26} />
        </span>
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          No recipe found
        </h2>
        <p class="status-meta">{errorMessage}</p>
        <div class="status-actions">
          {#if hasStructuredFallback}
            <button
              type="button"
              class="btn btn-primary"
              onclick={onUseFallback}
            >
              Import metadata
            </button>
          {/if}
          <button type="button" class="btn" onclick={onRetry}>
            <Icon name="refresh" size={18} />
            <span>Retry</span>
          </button>
        </div>
      {:else}
        <span class="status-icon" aria-hidden="true">
          <Icon name="warning" size={26} />
        </span>
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          Could not download recipe
        </h2>
        <p class="status-meta">{errorMessage}</p>
        <button type="button" class="btn btn-primary" onclick={onRetry}>
          <Icon name="refresh" size={18} />
          <span>Retry</span>
        </button>
      {/if}
    </section>
  </div>
{/if}

<style>
  .status-stage {
    flex: 1 1 auto;
    display: grid;
    place-items: center;
    padding: 1.5rem;
  }

  .start-btn {
    min-block-size: 3rem;
    padding: 0.65rem 1.25rem;
    gap: 0.55rem;
    font-size: 1rem;
  }

  .status-body {
    inline-size: min(100%, 19rem);
    display: grid;
    justify-items: center;
    text-align: center;
    gap: 0.85rem;
    color: var(--ink);
  }

  .status-icon {
    color: var(--ink-muted);
    display: inline-flex;
  }

  .status-title {
    font-size: 1.1rem;
  }

  .status-title:focus {
    outline: none;
  }

  .status-meta {
    font-size: 0.88rem;
    color: var(--ink-muted);
    max-inline-size: 28ch;
  }

  .status-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }

  .status-stop {
    padding-inline: 1rem;
    color: var(--ink-muted);
  }

  .status-stop:hover:not(:disabled) {
    background: var(--surface);
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
