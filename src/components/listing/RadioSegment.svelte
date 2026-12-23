<script lang="ts">
  /**
   * Segmented pill of native radio inputs inspired by magicmonster.fun/equipment.
   * When `clearable` is true, clicking or pressing Space on the active option clears selection.
   */
  import Icon, { type IconName } from '$components/ui/Icon.svelte';

  export interface SegmentOption {
    value: string;
    label: string;
    icon?: IconName;
    disabled?: boolean;
  }

  interface Props {
    name: string;
    label: string;
    options: readonly SegmentOption[];
    value: string;
    clearable?: boolean;
    onPick: (next: string) => void;
  }

  const {
    name,
    label,
    options,
    value,
    clearable = true,
    onPick,
  }: Props = $props();

  function pick(optValue: string): void {
    onPick(clearable && value === optValue ? '' : optValue);
  }

  function handleKeyUp(
    e: KeyboardEvent & { currentTarget: HTMLInputElement },
  ): void {
    if (!clearable || e.key !== ' ' || !e.currentTarget.checked) return;
    e.preventDefault();
    onPick('');
  }
</script>

<div class="seg" role="radiogroup" aria-label={label}>
  {#each options as option (option.value)}
    <label class="seg-opt">
      <input
        type="radio"
        class="sr-only"
        {name}
        value={option.value}
        checked={value === option.value}
        disabled={option.disabled && value !== option.value}
        onclick={() => pick(option.value)}
        onkeyup={handleKeyUp}
      />
      {#if option.icon}
        <Icon name={option.icon} size={14} />
      {/if}
      <span>{option.label}</span>
    </label>
  {/each}
</div>

<style>
  .seg {
    display: inline-grid;
    grid-auto-flow: column;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--surface);
    block-size: var(--tb-height, 2.25rem);
  }

  .seg-opt {
    display: inline-grid;
    grid-auto-flow: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    padding: 0 0.65rem;
    block-size: 100%;
    cursor: pointer;
    color: var(--ink-muted);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .seg-opt + .seg-opt {
    border-inline-start: 1px solid var(--border);
  }

  .seg-opt:has(input:not(:checked)):not(:has(input:disabled)):hover {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .seg-opt:has(input:checked) {
    background: var(--spine-bg);
    color: var(--spine-ink);
  }

  .seg-opt:has(input:disabled) {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .seg-opt:has(input:focus-visible) {
    outline: var(--focus-ring);
    outline-offset: -2px;
  }
</style>
