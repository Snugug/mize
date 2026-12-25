<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { RecipeIconName } from '$components/ui/composite-icons';
  import type { PromptApiAvailability } from '../../ai/prompt-api';
  import type { PanelView } from '../controller.svelte';

  interface Props {
    view: PanelView;
    recipeIcon: RecipeIconName;
    availability: PromptApiAvailability;
    errorMessage: string;
    downloadPercent: number | null;
    downloading: boolean;
    hasStructuredFallback: boolean;
    onSelectIcon: (icon: RecipeIconName) => void;
    onStart: () => void;
    onCancel: () => void;
    onRetry: () => void;
    onDownloadModel: () => void;
    onUseFallback: () => void;
  }

  const {
    view,
    recipeIcon,
    availability,
    errorMessage,
    downloadPercent,
    downloading,
    hasStructuredFallback,
    onSelectIcon,
    onStart,
    onCancel,
    onRetry,
    onDownloadModel,
    onUseFallback,
  }: Props = $props();

  const ICON_CHOICES: ReadonlyArray<{ name: RecipeIconName; label: string }> = [
    { name: 'book-download', label: 'Book + Download icon' },
    { name: 'book-attach', label: 'Book + Attach File icon' },
    { name: 'book-clip', label: 'Book + Content Cut icon' },
    { name: 'book-bookmark-left', label: 'Book + Bookmark (top-left) icon' },
    { name: 'book-bookmark-right', label: 'Book + Bookmark (top-right) icon' },
  ];

  let statusHeadingEl = $state<HTMLHeadingElement | undefined>(undefined);

  async function focusStatusAfterAction(action: () => void): Promise<void> {
    action();
    await tick();
    statusHeadingEl?.focus();
  }
</script>

{#if view === 'idle'}
  <div class="idle-stage">
    <button type="button" class="btn btn-primary start-btn" onclick={onStart}>
      <Icon name={recipeIcon} size={22} />
      <span>Download Recipe</span>
    </button>

    <div class="icon-switcher" role="group" aria-label="Icon style">
      {#each ICON_CHOICES as choice (choice.name)}
        <button
          type="button"
          class={['icon-choice', recipeIcon === choice.name && 'is-active']}
          aria-pressed={recipeIcon === choice.name}
          aria-label={choice.label}
          title={choice.label}
          onclick={() => onSelectIcon(choice.name)}
        >
          <Icon name={choice.name} size={22} />
        </button>
      {/each}
    </div>
  </div>
{:else}
  <div class="status-stage">
    <section class="status-card" aria-live="polite">
      {#if view === 'scraping' || view === 'grouping'}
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
              {availability === 'downloading'
                ? 'Resume download'
                : 'Download model'}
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
            <button
              type="button"
              class="btn btn-primary"
              onclick={onUseFallback}
            >
              Import ungrouped
            </button>
          {/if}
          <button type="button" class="btn" onclick={onRetry}>Retry</button>
        </div>
      {:else if view === 'unsupported-page'}
        <Icon name={recipeIcon} size={24} />
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          Unsupported page
        </h2>
        <p class="status-meta">
          {errorMessage || 'Open a recipe webpage to download.'}
        </p>
        <button type="button" class="btn btn-sm" onclick={onRetry}>Retry</button>
      {:else if view === 'not-a-recipe'}
        <Icon name="warning" size={24} />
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
          <button type="button" class="btn btn-sm" onclick={onRetry}>
            Retry
          </button>
        </div>
      {:else}
        <Icon name="warning" size={24} />
        <h2 bind:this={statusHeadingEl} tabindex="-1" class="status-title">
          Could not download recipe
        </h2>
        <p class="status-meta">{errorMessage}</p>
        <button type="button" class="btn btn-primary btn-sm" onclick={onRetry}>
          Retry
        </button>
      {/if}
    </section>
  </div>
{/if}

<style>
  .idle-stage {
    position: relative;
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

  .icon-switcher {
    position: absolute;
    inset-block-end: 0.75rem;
    inset-inline: 0;
    margin-inline: auto;
    inline-size: fit-content;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.2rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .icon-choice {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink-muted);
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .icon-choice:hover {
    color: var(--accent);
    border-color: var(--accent);
  }

  .icon-choice.is-active {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-gold-bright);
  }

  .status-stage {
    flex: 1 1 auto;
    display: grid;
    place-items: center;
    padding: 1rem;
  }

  .status-card {
    inline-size: min(100%, 22rem);
    display: grid;
    justify-items: center;
    text-align: center;
    gap: 0.75rem;
    padding: 1.75rem 1rem;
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
