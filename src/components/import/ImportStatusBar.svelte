<script lang="ts">
  /**
   * Reserved status/error slot with inline spinner and indeterminate progress bar.
   */
  import Icon from '$components/ui/Icon.svelte';
  import type { ImportErrorCode } from '$lib/import/gemini';

  interface Props {
    busy: boolean;
    hasApiKey: boolean;
    statusMessage: string;
    errorMessage: string;
    errorCode?: ImportErrorCode;
    onManageKey: () => void;
  }

  const {
    busy,
    hasApiKey,
    statusMessage,
    errorMessage,
    errorCode,
    onManageKey,
  }: Props = $props();

  const showSetupKeyAction = $derived(
    !hasApiKey &&
      (errorCode === 'quota_exceeded' ||
        errorCode === 'prompt_api_unavailable' ||
        errorCode === 'unsupported_image' ||
        errorCode === 'invalid_response'),
  );
</script>

<div
  class={['status-slot', errorMessage && 'is-error', busy && 'is-busy']}
  role={errorMessage ? 'alert' : 'status'}
  aria-live="polite"
>
  {#if errorMessage}
    <Icon name="warning" size={15} />
    <span class="status-text">{errorMessage}</span>
    {#if errorCode === 'invalid_key'}
      <button type="button" class="inline-action" onclick={onManageKey}>
        Update key
      </button>
    {:else if showSetupKeyAction}
      <button type="button" class="inline-action" onclick={onManageKey}>
        Set up key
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

<style>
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

  @media (max-width: 719px), (pointer: coarse) {
    .inline-action {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
      padding-inline: 0.35rem;
    }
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
