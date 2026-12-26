<script lang="ts">
  /**
   * Mize espresso left mode rail (collapsing to a horizontal top rail on narrow phones)
   * separating File, Link, Scan, Text, and Gemini API Key setup.
   * Shares exact footer padding & button height tokens with ImportRecipeDialog so the
   * sidebar footer divider aligns flush with the main footer divider.
   */
  import Icon, { type IconName } from '$components/ui/Icon.svelte';
  import type { ImportMode } from '$lib/import/dialog-controller.svelte';

  interface Props {
    mode: ImportMode;
    busy: boolean;
    onSelect: (mode: ImportMode) => void;
  }

  const { mode, busy, onSelect }: Props = $props();

  const RAIL_MODES: ReadonlyArray<{
    id: Exclude<ImportMode, 'key'>;
    label: string;
    icon: IconName;
  }> = [
    { id: 'file', label: 'File', icon: 'upload-file' },
    { id: 'url', label: 'Link', icon: 'url' },
    { id: 'scan', label: 'Scan', icon: 'scan' },
    { id: 'text', label: 'Text', icon: 'notes' },
  ];
</script>

<nav class="mode-rail on-dark" aria-label="Import source">
  <div class="rail-modes" role="tablist">
    {#each RAIL_MODES as item (item.id)}
      <button
        type="button"
        role="tab"
        class="rail-btn"
        aria-selected={mode === item.id}
        disabled={busy}
        onclick={() => onSelect(item.id)}
      >
        <Icon name={item.icon} size={18} />
        <span>{item.label}</span>
      </button>
    {/each}
  </div>

  <div class="rail-foot">
    <button
      type="button"
      class="rail-btn rail-foot-btn"
      aria-current={mode === 'key' ? 'page' : undefined}
      title="API Key"
      disabled={busy}
      onclick={() => onSelect('key')}
    >
      <Icon name="key" size={16} />
      <span class="rail-key-label">API Key</span>
    </button>
  </div>
</nav>

<style>
  .mode-rail {
    display: flex;
    flex-direction: column;
    padding: var(--space-3) 0.5rem 0;
    background: var(--spine-bg);
    color: var(--spine-ink);
    border-inline-end: 3px solid var(--spine-orange);
  }

  .rail-modes {
    display: grid;
    gap: 0.25rem;
  }

  .rail-foot {
    margin-block-start: auto;
    margin-inline: -0.5rem;
    padding: var(--import-foot-pad-y, 0.45rem) 0.5rem;
    border-block-start: 1px solid var(--spine-border);
  }

  .rail-btn {
    inline-size: 100%;
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-block-size: 2.35rem;
    padding: 0.3rem 0.6rem;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--spine-muted);
    font-size: 0.85rem;
    font-weight: var(--font-body-bold-weight);
    text-align: left;
    transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease;
  }

  .rail-foot-btn {
    min-block-size: var(--import-foot-btn-h, 2.1rem);
    block-size: var(--import-foot-btn-h, 2.1rem);
    padding: 0 0.6rem;
    font-size: 0.83rem;
  }

  .rail-btn:hover:not(:disabled) {
    color: var(--spine-ink);
    background: var(--spine-surface);
  }

  .rail-btn[aria-selected='true'],
  .rail-btn[aria-current='page'] {
    background: var(--spine-surface);
    border-color: var(--spine-gold);
    color: var(--spine-gold-bright);
  }

  .rail-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .rail-btn {
      min-block-size: 2.75rem;
    }

    .rail-foot-btn {
      block-size: auto;
    }
  }

  @media (max-width: 600px) {
    .mode-rail {
      min-inline-size: 0;
      flex-direction: row;
      align-items: center;
      padding: 0.4rem 0.5rem;
      border-inline-end: 0;
      border-block-end: 2px solid var(--spine-orange);
    }

    .rail-modes {
      min-inline-size: 0;
      display: flex;
      gap: 0.2rem;
      flex: 1 1 auto;
      padding: 4px;
      margin: -4px 0 -4px -4px;
      overflow-x: auto;
    }

    .rail-foot {
      flex-shrink: 0;
      margin-block-start: 0;
      margin-inline: 0;
      padding: 0 0 0 0.35rem;
      border-block-start: 0;
      border-inline-start: 1px solid var(--spine-border);
    }

    .rail-btn {
      inline-size: auto;
      flex-shrink: 0;
      padding: 0.3rem 0.45rem;
      gap: 0.3rem;
      font-size: 0.82rem;
    }

    .rail-foot .rail-btn {
      min-inline-size: 2.75rem;
      justify-content: center;
      padding: 0.3rem;
    }

    .rail-key-label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
