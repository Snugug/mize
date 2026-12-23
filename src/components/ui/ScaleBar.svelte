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
    <span class="divider" role="separator" aria-orientation="vertical"></span>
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
    align-items: stretch;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .scale-field {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0 0.55rem;
    min-block-size: 2.25rem;
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .scale-field:focus-within {
    background: var(--surface-subtle);
  }

  @media (max-width: 719px), (pointer: coarse) {
    .scale-field {
      min-block-size: 2.75rem;
    }
  }

  .scale-input {
    inline-size: 3.1rem;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-weight: 600;
    text-align: right;
  }

  .scale-input:focus-visible {
    outline: none;
  }

  .scale-bar:focus-within {
    outline: var(--focus-ring);
    outline-offset: 1px;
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
