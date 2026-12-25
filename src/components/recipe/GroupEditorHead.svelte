<script lang="ts">
  /**
   * Step editor card header pairing optional step title input, flat Optional checkbox,
   * optional extra action slot (e.g. Revert override), and reorder/remove controls.
   */
  import type { Snippet } from 'svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    title?: string;
    optional?: boolean;
    index: number;
    total: number;
    disabled?: boolean;
    showReorder?: boolean;
    allowRemove?: boolean;
    headerExtra?: Snippet;
    onTitleChange: (next?: string) => void;
    onToggleOptional: () => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    onRemove?: () => void;
  }

  const {
    title,
    optional = false,
    index,
    total,
    disabled = false,
    showReorder = true,
    allowRemove = false,
    headerExtra,
    onTitleChange,
    onToggleOptional,
    onMoveUp,
    onMoveDown,
    onRemove,
  }: Props = $props();

  const canReorder = $derived(showReorder && total > 1);
  const canRemove = $derived(canReorder || allowRemove);
</script>

<header class={['step-card-head', disabled && 'is-disabled']}>
  <input
    type="text"
    name={`step-${index + 1}-title`}
    class="step-title-input"
    placeholder="Step title (optional)"
    aria-label={`Step ${index + 1} title`}
    {disabled}
    value={title ?? ''}
    oninput={(e) =>
      onTitleChange((e.currentTarget as HTMLInputElement).value || undefined)}
  />

  <label class={['ed-opt-check', disabled && 'is-disabled']}>
    <input
      type="checkbox"
      {disabled}
      checked={optional}
      onchange={onToggleOptional}
    />
    <span>Optional</span>
  </label>

  {#if headerExtra}
    {@render headerExtra()}
  {/if}

  {#if canReorder || canRemove}
    <div class="step-controls" role="group" aria-label="Step actions">
      {#if canReorder}
        <button
          type="button"
          class="step-ctrl-btn"
          disabled={index === 0}
          aria-label="Move step up"
          title="Move up"
          onclick={onMoveUp}
        >
          <Icon name="arrow-up" size={18} />
        </button>
        <button
          type="button"
          class="step-ctrl-btn"
          disabled={index === total - 1}
          aria-label="Move step down"
          title="Move down"
          onclick={onMoveDown}
        >
          <Icon name="arrow-down" size={18} />
        </button>
      {/if}
      {#if canRemove}
        <button
          type="button"
          class="step-ctrl-btn ctrl-danger"
          aria-label="Remove step"
          title="Remove step"
          onclick={onRemove}
        >
          <Icon name="trash" size={18} />
        </button>
      {/if}
    </div>
  {/if}
</header>

<style>
  .step-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem var(--space-3);
    padding: 0.7rem var(--space-4);
    background: var(--surface);
    border-block-end: 1px solid var(--border);
  }

  .step-card-head.is-disabled {
    background: transparent;
    border-block-end-style: dashed;
  }

  .step-title-input {
    flex: 1 1 12rem;
    min-inline-size: 0;
    block-size: var(--ctrl-h, 2.5rem);
    padding: 0 0.7rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1rem;
  }

  .step-title-input::placeholder {
    font-family: var(--font-body);
    font-weight: var(--font-body-weight);
    font-size: 0.94rem;
    color: var(--ink-faint);
  }

  .step-title-input:focus-visible {
    border-color: var(--border-strong);
  }

  .step-title-input:disabled {
    border-color: var(--border);
    background: color-mix(in srgb, var(--bg) 52%, var(--surface));
    color: var(--ink-muted);
    -webkit-text-fill-color: var(--ink-muted);
    opacity: 1;
    cursor: not-allowed;
  }

  .ed-opt-check {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: var(--ctrl-h, 2.5rem);
    padding: 0 0.4rem;
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
    color: var(--ink-muted);
    cursor: pointer;
    flex-shrink: 0;
  }

  .ed-opt-check:has(input:checked) {
    color: var(--accent);
  }

  .ed-opt-check.is-disabled {
    color: var(--ink-faint);
    cursor: not-allowed;
  }

  .ed-opt-check.is-disabled:has(input:checked) {
    color: var(--ink-muted);
  }

  .ed-opt-check input:disabled {
    border-color: var(--border);
    background: color-mix(in srgb, var(--bg) 52%, var(--surface));
    cursor: not-allowed;
  }

  .ed-opt-check input:disabled:checked {
    border-color: color-mix(in srgb, var(--accent) 58%, var(--surface));
    background: color-mix(in srgb, var(--accent) 58%, var(--surface));
  }

  .step-controls {
    display: inline-flex;
    align-items: stretch;
    block-size: var(--ctrl-h, 2.5rem);
    flex-shrink: 0;
  }

  .step-ctrl-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--ctrl-h, 2.5rem);
    block-size: 100%;
    padding: 0;
    border: 1.5px solid var(--ink-faint);
    border-radius: 0;
    background: var(--surface);
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .step-ctrl-btn + .step-ctrl-btn {
    margin-inline-start: -1.5px;
  }

  .step-ctrl-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .step-ctrl-btn:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .step-ctrl-btn:hover:not(:disabled) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .step-ctrl-btn.ctrl-danger:hover:not(:disabled) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }

  .step-ctrl-btn:focus-visible {
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .step-ctrl-btn:disabled {
    background: var(--surface);
    color: color-mix(in srgb, var(--ink-faint) 72%, var(--surface));
    cursor: not-allowed;
  }

  @media (max-width: 520px) {
    .step-title-input {
      flex: 1 0 100%;
    }

    .step-controls {
      margin-inline-start: auto;
    }
  }
</style>
