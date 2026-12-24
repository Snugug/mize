<script lang="ts">
  /**
   * Compact optional serve date & time controls for the meal header.
   * Fixed-width icon-prefixed inputs prevent iOS Safari zoom and empty-to-filled resize shifts.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    serveDate?: string;
    serveTime?: string;
    onChange: (patch: { serveDate?: string; serveTime?: string }) => void;
  }

  const { serveDate, serveTime, onChange }: Props = $props();

  let dateInputEl = $state<HTMLInputElement>();
  const hasValue = $derived(Boolean(serveDate || serveTime));

  function handleClear(): void {
    onChange({ serveDate: '', serveTime: '' });
    dateInputEl?.focus();
  }
</script>

<div class="dt-bar" role="group" aria-label="Meal date and time">
  <label class={['dt-field', 'dt-date', serveDate && 'filled']}>
    <span class="dt-icon" aria-hidden="true">
      <Icon name="calendar" size={16} />
    </span>
    <span class="sr-only">Serve date</span>
    <input
      bind:this={dateInputEl}
      type="date"
      name="serveDate"
      class="dt-input tabular"
      aria-label="Serve date"
      value={serveDate ?? ''}
      onchange={(e) =>
        onChange({ serveDate: (e.currentTarget as HTMLInputElement).value })}
    />
  </label>

  <label class={['dt-field', 'dt-time', serveTime && 'filled']}>
    <span class="dt-icon" aria-hidden="true">
      <Icon name="schedule" size={16} />
    </span>
    <span class="sr-only">Serve time</span>
    <input
      type="time"
      name="serveTime"
      class="dt-input tabular"
      aria-label="Serve time"
      value={serveTime ?? ''}
      onchange={(e) =>
        onChange({ serveTime: (e.currentTarget as HTMLInputElement).value })}
    />
  </label>

  <button
    type="button"
    class="btn btn-ghost btn-icon dt-clear"
    aria-label="Clear date and time"
    title="Clear date and time"
    disabled={!hasValue}
    onclick={handleClear}
  >
    <Icon name="close" size={16} />
  </button>
</div>

<style>
  .dt-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }

  .dt-field {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-block-size: 2.75rem;
    padding: 0 0.55rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink-muted);
    transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
  }

  .dt-field.filled {
    border-color: var(--border-strong);
    color: var(--ink);
  }

  .dt-field:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
  }

  .dt-field:focus-within {
    background: var(--surface-bright);
    border-color: var(--border-strong);
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }

  .dt-date {
    inline-size: 11.5rem;
  }

  .dt-time {
    inline-size: 9.75rem;
  }

  .dt-icon {
    display: inline-flex;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .dt-field.filled .dt-icon {
    color: var(--accent);
  }

  .dt-input {
    flex: 1;
    min-inline-size: 0;
    inline-size: 100%;
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    font-size: max(1rem, 0.88rem);
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
  }

  .dt-input:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .dt-clear:disabled {
    visibility: hidden;
  }

  @media (max-width: 600px) {
    .dt-bar {
      inline-size: 100%;
    }

    .dt-date {
      flex: 1 1 9.5rem;
    }

    .dt-time {
      flex: 1 1 7.25rem;
    }
  }
</style>
