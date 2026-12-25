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

  async function focusStatusAfterAction(action: () => void): Promise<void> {
    action();
    await tick();
    statusHeadingEl?.focus();
  }
</script>

<section class="status-card" aria-live="polite">
  {#if view === 'idle'}
    <Icon name="book" size={26} />
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      Clip recipe
    </h2>
    <button
      type="button"
      class="btn btn-primary"
      onclick={() => void focusStatusAfterAction(onStart)}
    >
      Start
    </button>
  {:else if view === 'scraping' || view === 'grouping'}
    <div class="spinner" aria-hidden="true"></div>
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      {view === 'scraping' ? 'Reading page…' : 'Grouping recipe…'}
    </h2>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => void focusStatusAfterAction(onCancel)}
    >
      Stop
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
        class="btn btn-sm"
        onclick={() => void focusStatusAfterAction(onCancel)}
      >
        Stop
      </button>
    {:else}
      <div class="status-actions">
        <button
          type="button"
          class="btn btn-primary"
          onclick={() => void focusStatusAfterAction(onDownloadModel)}
        >
          {availability === 'downloading' ? 'Resume download' : 'Download model'}
        </button>
        {#if hasStructuredFallback}
          <button type="button" class="btn" onclick={onUseFallback}>
            Import ungrouped
          </button>
        {/if}
      </div>
    {/if}
  {:else if view === 'model-unavailable'}
    <Icon name="warning" size={24} />
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      Prompt API unavailable
    </h2>
    <p class="status-meta">
      Enable Chrome's on-device Prompt API (Gemini Nano) in Chrome 148+.
    </p>
    <div class="status-actions">
      {#if hasStructuredFallback}
        <button type="button" class="btn btn-primary" onclick={onUseFallback}>
          Import ungrouped
        </button>
      {/if}
      <button type="button" class="btn" onclick={onRetry}>Retry</button>
    </div>
  {:else if view === 'unsupported-page'}
    <Icon name="book" size={24} />
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      Unsupported page
    </h2>
    <p class="status-meta">{errorMessage || 'Open a recipe webpage to clip.'}</p>
    <button type="button" class="btn btn-sm" onclick={onRetry}>Retry</button>
  {:else if view === 'not-a-recipe'}
    <Icon name="warning" size={24} />
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      No recipe found
    </h2>
    <p class="status-meta">{errorMessage}</p>
    <div class="status-actions">
      {#if hasStructuredFallback}
        <button type="button" class="btn btn-primary" onclick={onUseFallback}>
          Import metadata
        </button>
      {/if}
      <button type="button" class="btn btn-sm" onclick={onRetry}>Retry</button>
    </div>
  {:else}
    <Icon name="warning" size={24} />
    <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
      Could not clip recipe
    </h2>
    <p class="status-meta">{errorMessage}</p>
    <button type="button" class="btn btn-primary btn-sm" onclick={onRetry}>
      Retry
    </button>
  {/if}
</section>

<style>
  .status-card {
    display: grid;
    justify-items: center;
    text-align: center;
    gap: 0.75rem;
    padding: 1.75rem 1rem;
    margin: 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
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

  .spinner {
    inline-size: 1.75rem;
    block-size: 1.75rem;
    border: 2.5px solid var(--border);
    border-block-start-color: var(--accent);
    border-radius: 50%;
    animation: spin 800ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .progress-bar {
    appearance: none;
    inline-size: 100%;
    max-inline-size: 14rem;
    block-size: 0.55rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
    overflow: hidden;
  }

  .progress-bar::-webkit-progress-bar {
    background: var(--surface-subtle);
  }

  .progress-bar::-webkit-progress-value {
    background: var(--accent);
    transition: inline-size 160ms ease;
  }

  .progress-bar::-moz-progress-bar {
    background: var(--accent);
  }
</style>
