<script lang="ts">
  import type { YieldSpec } from '$lib/types';

  interface Props {
    scale: number;
    yieldSpec?: YieldSpec;
    onChange: (next: number) => void;
  }

  const { scale, yieldSpec, onChange }: Props = $props();

  function handleMultiplier(e: Event): void {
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

<div class="scale-bar" role="group" aria-label="Recipe scale">
  <label class="scale-field">
    <span class="sr-only">Scale multiplier</span>
    <input
      type="number"
      class="scale-input tabular"
      min="0.25"
      max="20"
      step="0.25"
      value={scale}
      oninput={handleMultiplier}
      onchange={handleMultiplier}
      aria-label="Scale multiplier"
    />
    <span class="suffix" aria-hidden="true">×</span>
  </label>

  {#if yieldSpec && currentTargetYield !== undefined}
    <span class="sep" aria-hidden="true">/</span>
    <label class="scale-field">
      <span class="sr-only">Target {yieldSpec.unit}</span>
      <input
        type="number"
        class="scale-input tabular"
        min="1"
        max="200"
        step="1"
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
    align-items: baseline;
    gap: 0.55rem;
  }

  .scale-field {
    display: inline-flex;
    align-items: baseline;
    gap: 0.25rem;
    min-block-size: 2.2rem;
    font-size: 0.88rem;
    color: var(--ink-muted);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .scale-field {
      min-block-size: 2.75rem;
      align-items: center;
    }
  }

  .scale-input {
    inline-size: 3.1rem;
    padding: 0.2rem 0.15rem;
    border: 0;
    border-block-end: 1px solid var(--border-strong);
    border-radius: 0;
    background: transparent;
    color: var(--ink);
    font-weight: 650;
    text-align: right;
    transition: border-color 120ms ease;
  }

  .scale-input:hover {
    border-block-end-color: var(--ink-muted);
  }

  .scale-input:focus-visible {
    outline: none;
    border-block-end-color: var(--focus);
    box-shadow: 0 1px 0 0 var(--focus);
  }

  .sep {
    color: var(--ink-faint);
    font-size: 0.85rem;
  }

  .suffix {
    white-space: nowrap;
  }
</style>
