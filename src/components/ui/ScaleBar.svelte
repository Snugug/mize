<script lang="ts">
  import type { YieldSpec } from '$lib/types';

  interface Props {
    scale: number;
    yieldSpec?: YieldSpec;
    onChange: (next: number) => void;
    compact?: boolean;
  }

  const { scale, yieldSpec, onChange, compact = false }: Props = $props();

  const PRESETS = [0.5, 1, 1.5, 2, 3];

  function handleCustom(e: Event): void {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val) && val > 0 && val <= 20) {
      onChange(Math.round(val * 100) / 100);
    }
  }

  function handleTargetYield(e: Event): void {
    if (!yieldSpec || yieldSpec.min <= 0) return;
    const target = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(target) && target > 0) {
      const next = Math.round((target / yieldSpec.min) * 100) / 100;
      if (next > 0 && next <= 20) onChange(next);
    }
  }

  const currentTargetYield = $derived(
    yieldSpec ? Math.round(yieldSpec.min * scale * 10) / 10 : undefined,
  );
</script>

<div class={['scale-bar', compact && 'compact']} role="group" aria-label="Recipe scale">
  <div class="presets">
    {#each PRESETS as p}
      <button
        type="button"
        class="scale-btn tabular"
        aria-pressed={Math.abs(scale - p) < 0.01}
        onclick={() => onChange(p)}
      >
        {p}×
      </button>
    {/each}
  </div>

  {#if !compact}
    <label class="custom-wrap">
      <span class="sr-only">Custom multiplier</span>
      <input
        type="number"
        class="custom-input tabular"
        min="0.25"
        max="20"
        step="0.25"
        value={scale}
        onchange={handleCustom}
        aria-label="Scale multiplier"
      />
      <span class="suffix" aria-hidden="true">×</span>
    </label>

    {#if yieldSpec && currentTargetYield !== undefined}
      <label class="custom-wrap">
        <span class="sr-only">Target {yieldSpec.unit}</span>
        <input
          type="number"
          class="custom-input tabular"
          min="1"
          max="200"
          step="1"
          value={currentTargetYield}
          onchange={handleTargetYield}
          aria-label={`Target ${yieldSpec.unit}`}
        />
        <span class="suffix">{yieldSpec.unit}</span>
      </label>
    {/if}
  {/if}
</div>

<style>
  .scale-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
  }

  .presets {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-subtle);
  }

  .scale-btn {
    min-inline-size: 2.75rem;
    min-block-size: 2.4rem;
    padding: 0.25rem 0.5rem;
    border: 1px solid transparent;
    border-radius: calc(var(--radius-md) - 2px);
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.85rem;
    font-weight: 600;
    transition: background-color 120ms ease, color 120ms ease;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .scale-btn {
      min-block-size: 2.75rem;
    }
  }

  .scale-btn:hover {
    color: var(--ink);
  }

  .scale-btn[aria-pressed='true'] {
    background: var(--surface);
    color: var(--accent);
    border-color: var(--border);
    box-shadow: var(--shadow-sm);
  }

  .custom-wrap {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0 0.55rem;
    min-block-size: 2.35rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .custom-input {
    inline-size: 3.4rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-weight: 600;
    text-align: right;
  }

  .custom-input:focus-visible {
    outline: none;
  }

  .custom-wrap:focus-within {
    outline: var(--focus-ring);
    outline-offset: 1px;
  }

  .suffix {
    white-space: nowrap;
  }
</style>
