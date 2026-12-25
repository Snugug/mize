<script lang="ts">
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
    onCancel,
    onRetry,
    onDownloadModel,
    onUseFallback,
  }: Props = $props();
</script>

<section class="status-card" aria-live="polite">
  {#if view === 'scraping' || view === 'grouping'}
    <div class="spinner" aria-hidden="true"></div>
    <h2 class="status-title">
      {view === 'scraping' ? 'Reading page…' : 'Grouping recipe…'}
    </h2>
    <button type="button" class="btn btn-sm" onclick={onCancel}>Cancel</button>
  {:else if view === 'model-download'}
    <h2 class="status-title">
      {downloading ? 'Downloading AI model…' : 'AI model required'}
    </h2>
    {#if downloading}
      <div
        class="progress-track"
        role="progressbar"
        aria-label="AI model download progress"
        aria-valuenow={downloadPercent ?? undefined}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          class="progress-fill"
          style={`inline-size: ${downloadPercent ?? 12}%;`}
        ></div>
      </div>
      <p class="status-meta tabular">
        {downloadPercent !== null ? `${downloadPercent}%` : 'Preparing…'}
      </p>
      <button type="button" class="btn btn-sm" onclick={onCancel}>Cancel</button>
    {:else}
      <div class="status-actions">
        <button type="button" class="btn btn-primary" onclick={onDownloadModel}>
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
    <h2 class="status-title">Prompt API unavailable</h2>
    <p class="status-meta">
      Enable Chrome's on-device Prompt API (Gemini Nano) in Chrome 138+.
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
    <h2 class="status-title">Unsupported page</h2>
    <p class="status-meta">{errorMessage || 'Open a recipe webpage to clip.'}</p>
    <button type="button" class="btn btn-sm" onclick={onRetry}>Retry</button>
  {:else if view === 'not-a-recipe'}
    <Icon name="warning" size={24} />
    <h2 class="status-title">No recipe found</h2>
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
    <h2 class="status-title">Could not clip recipe</h2>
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

  .progress-track {
    inline-size: 100%;
    max-inline-size: 14rem;
    block-size: 0.5rem;
    background: var(--surface-subtle);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .progress-fill {
    block-size: 100%;
    background: var(--accent);
    transition: inline-size 160ms ease;
  }
</style>
