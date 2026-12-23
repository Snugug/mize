<script lang="ts">
  import {
    formatTimeSpan,
    formatTimeSpanInput,
    parseTimeSpanInput,
  } from '$lib/nlp';
  import type { GroupTimes } from '$lib/types';

  interface Props {
    times: GroupTimes;
    onUpdate: (next: GroupTimes) => void;
    onResetAuto: () => void;
  }

  const { times, onUpdate, onResetAuto }: Props = $props();
  let editing = $state(false);

  function setTimeField(
    kind: 'active' | 'inactive' | 'rest',
    rawVal: string,
  ): void {
    const next: GroupTimes = { ...times, manual: true };
    const parsed = parseTimeSpanInput(rawVal);
    if (parsed) {
      next[kind] = parsed;
    } else {
      delete next[kind];
    }
    onUpdate(next);
  }
</script>

<div class="times-row">
  <button
    type="button"
    class="time-toggle"
    aria-expanded={editing}
    onclick={() => (editing = !editing)}
  >
    {#if times.active}
      <span class="chip chip-accent tabular">
        Active {formatTimeSpan(times.active)}
      </span>
    {/if}
    {#if times.inactive}
      <span class="chip tabular">
        Inactive {formatTimeSpan(times.inactive)}
      </span>
    {/if}
    {#if times.rest}
      <span class="chip chip-warm tabular">
        Rest {formatTimeSpan(times.rest)}
      </span>
    {/if}
    {#if !times.active && !times.inactive && !times.rest}
      <span class="chip">Set times</span>
    {/if}
  </button>

  {#if times.manual}
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      onclick={() => {
        editing = false;
        onResetAuto();
      }}
    >
      Auto
    </button>
  {/if}
</div>

{#if editing}
  <div class="manual-times">
    <label class="mini-field">
      <span>Active (min)</span>
      <input
        type="text"
        inputmode="text"
        class="field tabular"
        placeholder="15 or 10–15"
        value={formatTimeSpanInput(times.active)}
        onchange={(e) =>
          setTimeField('active', (e.currentTarget as HTMLInputElement).value)}
      />
    </label>
    <label class="mini-field">
      <span>Inactive (min)</span>
      <input
        type="text"
        inputmode="text"
        class="field tabular"
        placeholder="30 or 50–60"
        value={formatTimeSpanInput(times.inactive)}
        onchange={(e) =>
          setTimeField('inactive', (e.currentTarget as HTMLInputElement).value)}
      />
    </label>
    <label class="mini-field">
      <span>Rest (min)</span>
      <input
        type="text"
        inputmode="text"
        class="field tabular"
        placeholder="10 or 10–15"
        value={formatTimeSpanInput(times.rest)}
        onchange={(e) =>
          setTimeField('rest', (e.currentTarget as HTMLInputElement).value)}
      />
    </label>
  </div>
{/if}

<style>
  .times-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .time-toggle {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0;
    border: 0;
    background: transparent;
  }

  .manual-times {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .mini-field {
    display: grid;
    gap: 0.25rem;
    font-size: 0.78rem;
    color: var(--ink-muted);
  }
</style>
