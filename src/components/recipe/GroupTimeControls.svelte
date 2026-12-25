<script lang="ts">
  /**
   * Subtle Polaroid dark espresso Active / Inactive / Rest timing footer strip.
   * Editing any field locks only that field; clearing it returns it to automatic prose parsing.
   */
  import { formatTimeSpanInput, parseTimeSpanInput } from '$lib/nlp';
  import type { GroupTimes } from '$lib/types';

  type TimeKind = 'active' | 'inactive' | 'rest';

  interface Props {
    times: GroupTimes;
    stepIndex: number;
    disabled?: boolean;
    onUpdate: (next: GroupTimes) => void;
  }

  const { times, stepIndex, disabled = false, onUpdate }: Props = $props();

  let focused = $state<TimeKind | null>(null);
  let draftText = $state('');

  const FIELDS: ReadonlyArray<{ kind: TimeKind; label: string }> = [
    { kind: 'active', label: 'Active' },
    { kind: 'inactive', label: 'Inactive' },
    { kind: 'rest', label: 'Rest' },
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

<fieldset class={['step-spec-strip', 'on-dark', disabled && 'is-disabled']} {disabled}>
  <legend class="sr-only">Step {stepIndex + 1} times</legend>
  {#each FIELDS as field (field.kind)}
    <label class="spec-cell">
      <span class="spec-head">
        <span class={['spec-dot', field.kind]} aria-hidden="true"></span>
        <span class="spec-label">{field.label}</span>
      </span>
      <input
        type="text"
        name={`step-${stepIndex + 1}-${field.kind}`}
        class="spec-input tabular"
        placeholder="—"
        {disabled}
        value={displayValue(field.kind)}
        onfocus={() => handleFocus(field.kind)}
        oninput={(e) =>
          handleInput(field.kind, (e.currentTarget as HTMLInputElement).value)}
        onblur={() => handleBlur(field.kind)}
      />
    </label>
  {/each}
</fieldset>

<style>
  .step-spec-strip {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1px;
    background: color-mix(in srgb, var(--spine-muted) 48%, var(--spine-bg));
    border-block-start: 1.5px solid var(--border-strong);
  }

  .spec-cell {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 2.5rem;
    padding: 0.35rem var(--space-4);
    background: var(--spine-bg);
    color: var(--spine-ink);
    cursor: text;
    transition: background-color 120ms ease;
  }

  .spec-cell:hover {
    background: var(--spine-surface);
  }

  .step-spec-strip.is-disabled {
    border-block-start-color: var(--border);
  }

  .step-spec-strip.is-disabled .spec-cell,
  .step-spec-strip.is-disabled .spec-cell:hover {
    background: color-mix(in srgb, var(--spine-bg) 84%, var(--bg));
    cursor: not-allowed;
  }

  .step-spec-strip.is-disabled .spec-dot {
    opacity: 0.72;
  }

  .spec-cell:focus-within {
    background: var(--spine-surface);
    outline: 2px solid var(--spine-gold-bright);
    outline-offset: -2px;
  }

  .spec-head {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-shrink: 0;
  }

  .spec-dot {
    inline-size: 0.5rem;
    block-size: 0.5rem;
    border-radius: 1px;
    flex-shrink: 0;
  }

  .spec-dot.active {
    background: #7ab344;
  }

  .spec-dot.inactive {
    background: var(--spine-gold-bright);
  }

  .spec-dot.rest {
    background: #e86b58;
  }

  .spec-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--spine-muted);
    white-space: nowrap;
  }

  .spec-input {
    flex: 1;
    min-inline-size: 0;
    border: 0;
    border-block-end: 1.5px solid transparent;
    padding-block: 0.1rem;
    background: transparent;
    color: var(--spine-gold-bright);
    font-size: max(1rem, 0.94rem);
    font-weight: var(--font-body-bold-weight);
    text-align: right;
    transition: border-color 120ms ease;
  }

  .spec-input::placeholder {
    color: var(--spine-muted);
    opacity: 0.72;
  }

  .spec-cell:hover .spec-input:not(:disabled) {
    border-block-end-color: var(--spine-border);
  }

  .spec-input:disabled {
    color: var(--spine-muted);
    -webkit-text-fill-color: var(--spine-muted);
    opacity: 0.88;
    cursor: not-allowed;
  }

  .spec-input:focus-visible {
    outline: none;
    box-shadow: none;
    border-block-end-color: var(--spine-gold-bright);
  }

  @media (max-width: 600px) {
    .spec-cell {
      flex-direction: column;
      align-items: stretch;
      gap: 0.15rem;
      padding: 0.45rem 0.6rem;
      min-block-size: 3.4rem;
    }

    .spec-input {
      text-align: left;
      min-block-size: 1.65rem;
    }
  }
</style>
