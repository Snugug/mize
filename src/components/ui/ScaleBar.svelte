<script lang="ts">
  import type { YieldSpec } from '$lib/types';

  interface Props {
    scale: number;
    yieldSpec?: YieldSpec;
    disabled?: boolean;
    onChange: (next: number) => void;
  }

  const { scale, yieldSpec, disabled = false, onChange }: Props = $props();

  function handleMultiplier(e: Event): void {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val) && val > 0 && val <= 20) {
      const next = Math.round(val * 100) / 100;
      if (next !== scale) onChange(next);
    }
  }

  function handleTargetYield(e: Event): void {
    if (!yieldSpec || yieldSpec.min <= 0) return;
    const target = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(target) && target > 0) {
      const next = Math.round((target / yieldSpec.min) * 100) / 100;
      if (next > 0 && next <= 20 && next !== scale) onChange(next);
    }
  }

  const currentTargetYield = $derived(
    yieldSpec ? Math.round(yieldSpec.min * scale * 10) / 10 : undefined,
  );
</script>

<div class={['scale-bar', disabled && 'is-disabled']} role="group" aria-label="Recipe scale">
  <label class="scale-field">
    <span class="sr-only">Scale multiplier</span>
    <input
      type="number"
      inputmode="decimal"
      class="scale-input tabular"
      min="0.25"
      max="20"
      step="0.25"
      {disabled}
      value={scale}
      oninput={handleMultiplier}
      onchange={handleMultiplier}
      aria-label="Scale multiplier"
    />
    <span class="suffix" aria-hidden="true">×</span>
  </label>

  {#if yieldSpec && currentTargetYield !== undefined}
    <span class="divider" role="separator" aria-orientation="vertical"></span>
    <label class="scale-field">
      <span class="sr-only">Target {yieldSpec.unit}</span>
      <input
        type="number"
        inputmode="decimal"
        class="scale-input tabular"
        min="1"
        max="200"
        step="1"
        {disabled}
        value={currentTargetYield}
        oninput={handleTargetYield}
        onchange={handleTargetYield}
        aria-label={`Target ${yieldSpec.unit}`}
      />
      <span class="suffix">{yieldSpec.unit}</span>
    </label>
  {/if}
</div>

<style>
  .scale-bar {
    display: inline-flex;
    align-items: stretch;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .scale-bar.is-disabled {
    border-color: var(--border);
    background: color-mix(in srgb, var(--bg) 52%, var(--surface));
  }

  .scale-input:disabled {
    color: var(--ink-muted);
    cursor: not-allowed;
  }

  .scale-field {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0 0.55rem;
    min-block-size: 2.25rem;
    font-size: 0.86rem;
    color: var(--ink-muted);
  }

  @media (pointer: coarse) {
    .scale-field {
      min-block-size: 2.75rem;
    }
  }

  .scale-input {
    inline-size: 3.4rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-size: max(16px, 1rem);
    font-weight: var(--font-body-bold-weight);
    text-align: right;
  }

  .scale-input:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .scale-bar:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .divider {
    inline-size: 1px;
    border-inline-start: 1px solid var(--border);
    margin-block: 0.35rem;
  }

  .suffix {
    white-space: nowrap;
  }
</style>
