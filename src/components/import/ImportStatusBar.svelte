<script lang="ts">
  /**
   * Compact inline footer status indicator & overlaid alert banner so status/errors
   * cause zero layout shift and zero dead vertical whitespace inside import panes.
   */
  import Icon from '$components/ui/Icon.svelte';
  import type { ImportErrorCode } from '$lib/import/gemini';

  interface Props {
    busy: boolean;
    hasApiKey: boolean;
    hasExistingContent?: boolean;
    statusMessage: string;
    errorMessage: string;
    errorCode?: ImportErrorCode;
    onManageKey: () => void;
  }

  const {
    busy,
    hasApiKey,
    hasExistingContent = false,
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

<div class="footer-status">
  {#if busy}
    <div class="status-inline is-busy" role="status" aria-live="polite">
      <span class="spinner spinner-accent" aria-hidden="true"></span>
      <span class="status-text">{statusMessage || 'Reading recipe…'}</span>
    </div>
  {:else if statusMessage}
    <div class="status-inline" role="status" aria-live="polite">
      <span class="status-text">{statusMessage}</span>
    </div>
  {:else if hasExistingContent}
    <div class="status-inline" role="status">
      <Icon name="warning" size={14} />
      <span class="status-text">Replaces current draft</span>
    </div>
  {:else}
    <div class="status-inline" role="status" aria-live="polite"></div>
  {/if}
</div>

{#if errorMessage}
  <div class="error-toast" role="alert" aria-live="assertive">
    <Icon name="warning" size={15} />
    <span class="error-text">{errorMessage}</span>
    {#if errorCode === 'invalid_key'}
      <button type="button" class="inline-action" onclick={onManageKey}>
        Update key
      </button>
    {:else if showSetupKeyAction}
      <button type="button" class="inline-action" onclick={onManageKey}>
        Set up key
      </button>
    {/if}
  </div>
{/if}

<div class={['progress-track', busy && 'is-active']} aria-hidden="true">
  <div class="progress-bar"></div>
</div>

<style>
  .footer-status {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .status-inline {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-inline-size: 0;
    font-size: 0.8rem;
    color: var(--ink-muted);
  }

  .status-inline.is-busy {
    color: var(--ink);
    font-weight: var(--font-body-bold-weight);
  }

  .status-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .error-toast {
    position: absolute;
    inset-block-end: calc(100% + 0.5rem);
    inset-inline: var(--space-3);
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    padding: 0.45rem 0.65rem;
    border: 1px solid var(--danger);
    border-radius: var(--radius-md);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    box-shadow: var(--shadow-sm);
  }

  .error-text {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .inline-action {
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--danger);
    text-decoration: underline;
    font-weight: var(--font-body-bold-weight);
    font-size: 0.82rem;
    cursor: pointer;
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
    position: absolute;
    inset-block-start: -1px;
    inset-inline: 0;
    block-size: 2.5px;
    background: transparent;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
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
    inline-size: 0.85rem;
    block-size: 0.85rem;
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
