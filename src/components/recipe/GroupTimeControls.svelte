<script lang="ts">
  /**
   * Always-visible compact Active / Inactive / Rest time inputs (zero toggle, zero layout shift).
   * Editing any field locks only that field; clearing it returns it to automatic prose parsing.
   */
  import { formatTimeSpanInput, parseTimeSpanInput } from '$lib/nlp';
  import type { GroupTimes } from '$lib/types';

  type TimeKind = 'active' | 'inactive' | 'rest';

  interface Props {
    times: GroupTimes;
    onUpdate: (next: GroupTimes) => void;
  }

  const { times, onUpdate }: Props = $props();

  let focused = $state<TimeKind | null>(null);
  let draftText = $state('');

  const FIELDS: Array<{ kind: TimeKind; label: string; placeholder: string }> = [
    { kind: 'active', label: 'Active', placeholder: '—' },
    { kind: 'inactive', label: 'Inactive', placeholder: '—' },
    { kind: 'rest', label: 'Rest', placeholder: '—' },
  ];

  function displayValue(kind: TimeKind): string {
    if (focused === kind) return draftText;
    return formatTimeSpanInput(times[kind]);
  }

  function handleFocus(kind: TimeKind): void {
    focused = kind;
    draftText = formatTimeSpanInput(times[kind]);
  }

  function commitValue(kind: TimeKind, rawVal: string): void {
    const trimmed = rawVal.trim();
    const prevManual = { ...(times.manualFields ?? {}) };
    if (times.manual && !times.manualFields) {
      if (times.active) prevManual.active = true;
      if (times.inactive) prevManual.inactive = true;
      if (times.rest) prevManual.rest = true;
    }

    const next: GroupTimes = {
      ...(times.active ? { active: times.active } : {}),
      ...(times.inactive ? { inactive: times.inactive } : {}),
      ...(times.rest ? { rest: times.rest } : {}),
    };

    if (!trimmed) {
      delete next[kind];
      delete prevManual[kind];
    } else {
      const parsed = parseTimeSpanInput(trimmed);
      if (!parsed) return;
      next[kind] = parsed;
      prevManual[kind] = true;
    }

    if (Object.values(prevManual).some(Boolean)) {
      next.manualFields = prevManual;
    }
    onUpdate(next);
  }

  function handleInput(kind: TimeKind, rawVal: string): void {
    draftText = rawVal;
    commitValue(kind, rawVal);
  }

  function handleBlur(kind: TimeKind): void {
    commitValue(kind, draftText);
    if (focused === kind) focused = null;
  }
</script>

<div class="time-fields" role="group" aria-label="Step times">
  {#each FIELDS as field (field.kind)}
    <label class="time-cell">
      <span class="time-label">{field.label}</span>
      <input
        type="text"
        class="time-input tabular"
        placeholder={field.placeholder}
        value={displayValue(field.kind)}
        onfocus={() => handleFocus(field.kind)}
        oninput={(e) =>
          handleInput(field.kind, (e.currentTarget as HTMLInputElement).value)}
        onblur={() => handleBlur(field.kind)}
      />
    </label>
  {/each}
</div>

<style>
  .time-fields {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.45rem;
  }

  .time-cell {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-block-size: 2.25rem;
    padding: 0 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .time-cell:focus-within {
    border-color: var(--ink);
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .time-label {
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--ink-muted);
    white-space: nowrap;
  }

  .time-input {
    flex: 1;
    min-inline-size: 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
    text-align: right;
  }

  .time-input:focus-visible {
    outline: none;
    box-shadow: none;
  }

  @media (max-width: 520px) {
    .time-cell {
      flex-direction: column;
      align-items: stretch;
      gap: 0.1rem;
      padding: 0.3rem 0.5rem;
    }

    .time-input {
      text-align: left;
    }
  }
</style>
