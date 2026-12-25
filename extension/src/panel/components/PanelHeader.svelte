<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';
  import { DEFAULT_MIZE_ORIGIN } from '../../sync/settings';

  interface Props {
    host: string;
    busy: boolean;
    mizeOrigin: string;
    onRescrape: () => void;
    onSaveOrigin: (raw: string) => Promise<string>;
    onResetOrigin: () => Promise<string>;
  }

  const {
    host,
    busy,
    mizeOrigin,
    onRescrape,
    onSaveOrigin,
    onResetOrigin,
  }: Props = $props();

  let settingsOpen = $state(false);
  let originInput = $state('');
  let originError = $state('');

  function toggleSettings(): void {
    settingsOpen = !settingsOpen;
    if (settingsOpen) {
      originInput = mizeOrigin;
      originError = '';
    }
  }

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    originError = '';
    try {
      await onSaveOrigin(originInput);
      settingsOpen = false;
    } catch (err) {
      originError =
        err instanceof Error ? err.message : 'Enter a valid Mize URL.';
    }
  }

  async function handleReset(): Promise<void> {
    originError = '';
    originInput = await onResetOrigin();
  }
</script>

<header class="panel-header on-dark">
  <div class="header-row">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      <h1 class="wordmark">Mize</h1>
      {#if host}
        <span class="host-pill" title={host}>{host}</span>
      {/if}
    </div>

    <div class="header-actions">
      <button
        type="button"
        class="hdr-btn"
        disabled={busy}
        aria-label="Re-scrape current page"
        title="Re-scrape page"
        onclick={onRescrape}
      >
        <Icon name="refresh" size={18} />
      </button>
      <button
        type="button"
        class="hdr-btn"
        aria-expanded={settingsOpen}
        aria-controls="ext-settings-panel"
        aria-label="Sync settings"
        title="Sync settings"
        onclick={toggleSettings}
      >
        <Icon name="tune" size={18} />
      </button>
    </div>
  </div>

  {#if settingsOpen}
    <form
      id="ext-settings-panel"
      class="settings-popover"
      onsubmit={handleSubmit}
    >
      <label class="settings-label" for="mize-origin-input">Mize URL</label>
      <div class="settings-row">
        <input
          id="mize-origin-input"
          type="text"
          inputmode="url"
          class="settings-input"
          placeholder={DEFAULT_MIZE_ORIGIN}
          bind:value={originInput}
        />
        <button type="submit" class="settings-save">Save</button>
        <button
          type="button"
          class="settings-reset"
          disabled={originInput.trim() === DEFAULT_MIZE_ORIGIN}
          aria-label="Reset Mize URL"
          title="Reset to mize.place"
          onclick={handleReset}
        >
          <Icon name="reset" size={16} />
        </button>
      </div>
      <p class="settings-err" role="alert">{originError}</p>
    </form>
  {/if}
</header>

<style>
  .panel-header {
    position: relative;
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-block-end: 2px solid var(--spine-orange);
  }

  .header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.75rem;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-inline-size: 0;
    flex: 1 1 auto;
  }

  .brand-mark {
    inline-size: 0.75rem;
    block-size: 1.25rem;
    border-radius: 1px;
    background: linear-gradient(
      to bottom,
      var(--spine-gold) 0 33%,
      var(--spine-orange) 33% 66%,
      var(--accent) 66% 100%
    );
    flex-shrink: 0;
  }

  .wordmark {
    font-family: var(--font-wordmark);
    font-weight: var(--font-wordmark-weight);
    font-size: 1.05rem;
    line-height: 1.2;
    letter-spacing: 0.02em;
    flex-shrink: 0;
  }

  .host-pill {
    font-size: 0.75rem;
    color: var(--spine-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-inline-size: 0;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    flex-shrink: 0;
  }

  .hdr-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--spine-ink);
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .hdr-btn:hover:not(:disabled) {
    background: var(--spine-surface);
    border-color: var(--spine-gold);
    color: var(--spine-gold-bright);
  }

  .hdr-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  /* Overlay popover so toggling settings or validation messages never shift <main> */
  .settings-popover {
    position: absolute;
    inset-block-start: 100%;
    inset-inline: 0;
    z-index: 30;
    display: grid;
    gap: 0.35rem;
    padding: 0.65rem 0.75rem 0.55rem;
    background: var(--spine-surface);
    border-block-end: 2px solid var(--spine-orange);
    box-shadow: var(--shadow-md);
  }

  .settings-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--spine-muted);
  }

  .settings-row {
    display: flex;
    gap: 0.35rem;
  }

  .settings-input {
    flex: 1 1 0;
    min-inline-size: 0;
    block-size: 2.5rem;
    padding: 0 0.55rem;
    border: 1.5px solid var(--spine-border);
    border-radius: var(--radius-md);
    background: var(--spine-bg);
    color: var(--spine-ink);
    font-size: 0.85rem;
  }

  .settings-save,
  .settings-reset {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    block-size: 2.5rem;
    padding: 0 0.7rem;
    border: 1.5px solid var(--spine-gold);
    border-radius: var(--radius-md);
    background: var(--spine-gold);
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: var(--font-body-bold-weight);
    flex-shrink: 0;
  }

  .settings-reset {
    padding: 0;
    inline-size: 2.5rem;
    background: transparent;
    border-color: var(--spine-border);
    color: var(--spine-ink);
  }

  .settings-reset:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .settings-err {
    min-block-size: 1.15rem;
    font-size: 0.78rem;
    line-height: 1.15rem;
    color: #ffb8ac;
  }
</style>
