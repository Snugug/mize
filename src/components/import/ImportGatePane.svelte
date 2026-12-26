<script lang="ts">
  /**
   * Centered gate pane for ImportRecipeDialog: single-action Gemini API key prompt
   * or extension-aligned on-device AI model download step with zero vertical layout shift.
   */
  import { onMount, tick } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { PromptApiAvailability } from '$lib/ai/prompt-api';
  import '$styles/progress.css';

  interface Props {
    gate: 'key' | 'download';
    availability: PromptApiAvailability;
    downloading: boolean;
    otherDownloading: boolean;
    progress: number | null;
    error: string;
    errorWasNotAllowed: boolean;
    focusOnMount?: boolean;
    onDownload: () => void;
    onSetupKey: () => void;
  }

  const {
    gate,
    availability,
    downloading,
    otherDownloading,
    progress,
    error,
    errorWasNotAllowed,
    focusOnMount = false,
    onDownload,
    onSetupKey,
  }: Props = $props();

  let focusTargetEl = $state<HTMLElement | undefined>(undefined);

  const isRetry = $derived(Boolean(error) && !errorWasNotAllowed);
  const primaryLabel = $derived(
    otherDownloading
      ? 'Downloading…'
      : isRetry
        ? 'Retry'
        : availability === 'downloading'
          ? 'Resume download'
          : 'Download model',
  );

  onMount(() => {
    if (focusOnMount) focusTargetEl?.focus();
  });

  async function handleDownloadClick(): Promise<void> {
    // Call onDownload() synchronously BEFORE awaiting tick() to preserve Chrome's user gesture.
    onDownload();
    await tick();
    focusTargetEl?.focus();
  }
</script>

<div class="gate-pane">
  {#if gate === 'key'}
    <button
      bind:this={focusTargetEl}
      type="button"
      class="btn btn-primary key-action-btn"
      onclick={onSetupKey}
    >
      <Icon name="key" size={18} />
      <span>Set up Gemini API key</span>
    </button>
  {:else}
    <h2 bind:this={focusTargetEl} tabindex="-1" class="gate-title">
      {downloading ? 'Downloading AI model…' : 'AI model required'}
    </h2>

    <div class="gate-stage">
      {#if downloading}
        <progress
          class="progress-bar"
          max="1"
          value={progress ?? undefined}
          aria-label="AI model download progress"
        ></progress>
        <p class="gate-meta tabular">
          {progress !== null ? `${Math.round(progress * 100)}%` : 'Preparing…'}
        </p>
        <button type="button" class="btn" onclick={onSetupKey}>
          Use API key
        </button>
      {:else}
        <div class="gate-actions">
          <button
            type="button"
            class="btn btn-primary"
            disabled={otherDownloading}
            onclick={() => void handleDownloadClick()}
          >
            <Icon name={isRetry ? 'refresh' : 'download'} size={18} />
            <span>{primaryLabel}</span>
          </button>
          <button type="button" class="btn" onclick={onSetupKey}>
            Use API key
          </button>
        </div>
      {/if}
    </div>

    <div class="gate-error" role="alert">
      {#if error}
        <Icon name="warning" size={15} />
        <span>{error}</span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .gate-pane {
    flex: 1 1 auto;
    min-block-size: 0;
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    text-align: center;
    gap: 0.65rem;
    color: var(--ink-muted);
    overflow-y: auto;
  }

  .key-action-btn {
    min-block-size: 2.75rem;
    padding-inline: 1.15rem;
  }

  .gate-title {
    font-family: var(--font-body);
    font-weight: var(--font-body-bold-weight);
    font-size: 0.96rem;
    line-height: 1.5;
    font-variant-ligatures: common-ligatures contextual;
    font-variant-numeric: lining-nums tabular-nums ordinal;
    font-feature-settings: var(--font-body-features);
    color: var(--ink);
  }

  .gate-title:focus {
    outline: none;
    box-shadow: none;
  }

  .gate-stage {
    inline-size: min(100%, 19rem);
    min-block-size: 6.25rem;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 0.55rem;
  }

  .gate-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }

  .gate-meta {
    font-size: 0.86rem;
    line-height: 1.4;
    color: var(--ink-muted);
  }

  .tabular {
    font-variant-numeric: lining-nums tabular-nums;
    font-feature-settings: 'lnum' 1, 'tnum' 1;
  }

  .gate-error {
    inline-size: min(100%, 22rem);
    min-block-size: 2.75rem;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 0.35rem;
    font-size: 0.86rem;
    line-height: 1.4;
    color: var(--danger);
    font-weight: var(--font-body-bold-weight);
  }

  .gate-error :global(.icon) {
    margin-block-start: 0.12rem;
  }
</style>
