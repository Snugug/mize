<script lang="ts">
  /**
   * Anchored native popover multi-select facet pill with out-of-flow count badge.
   */

  export interface EquipmentOption {
    value: string;
    label: string;
    disabled: boolean;
  }

  interface Props {
    options: readonly EquipmentOption[];
    selected: readonly string[];
    onToggle: (value: string) => void;
  }

  const { options, selected, onToggle }: Props = $props();

  const uid = $props.id();
  const popoverId = `eq-pop-${uid}`;
  const anchorName = `--eq-anchor-${uid}`;
  const selectedSet = $derived(new Set(selected));
</script>

<div class="dd">
  <button
    type="button"
    class="dd-btn"
    style={`anchor-name: ${anchorName};`}
    popovertarget={popoverId}
    popovertargetaction="toggle"
  >
    <span>Equipment</span>
    {#if selected.length > 0}
      <span class="dd-badge tabular">{selected.length}</span>
    {/if}
    <span class="caret" aria-hidden="true"></span>
  </button>

  <div
    id={popoverId}
    popover="auto"
    class="dd-panel"
    style={`position-anchor: ${anchorName};`}
  >
    <span class="panel-head">Equipment</span>
    <div class="panel-chips" role="group" aria-label="Filter by equipment">
      {#each options as opt (opt.value)}
        <label class="pop-chip">
          <input
            type="checkbox"
            class="sr-only"
            checked={selectedSet.has(opt.value)}
            disabled={opt.disabled && !selectedSet.has(opt.value)}
            onchange={() => onToggle(opt.value)}
          />
          <span>{opt.label}</span>
        </label>
      {/each}
    </div>
  </div>
</div>

<style>
  .dd {
    position: relative;
  }

  .dd-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    block-size: var(--tb-height, 2.25rem);
    padding: 0 0.75rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    white-space: nowrap;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .dd-btn:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .caret {
    inline-size: 0;
    block-size: 0;
    border-inline: 4px solid transparent;
    border-block-start: 5px solid currentColor;
    transition: transform 150ms ease;
  }

  .dd-badge {
    position: absolute;
    inset-block-start: -0.45rem;
    inset-inline-end: -0.45rem;
    min-inline-size: 1.15rem;
    block-size: 1.15rem;
    padding: 0 0.25rem;
    border-radius: 100vmax;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 0 2px var(--surface);
  }

  .dd:has(.dd-panel:popover-open) .dd-btn {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .dd:has(.dd-panel:popover-open) .dd-badge {
    background: var(--spine-gold);
    color: var(--spine-bg);
    box-shadow: 0 0 0 2px var(--spine-bg);
  }

  .dd:has(.dd-panel:popover-open) .caret {
    transform: rotate(180deg);
  }

  .dd-panel {
    position: fixed;
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-inline;
    margin: 0.45rem 0 0;
    inline-size: max-content;
    max-inline-size: min(22rem, calc(100vw - 1.5rem));
    padding: 0.75rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
  }

  .panel-head {
    display: block;
    margin-block-end: 0.5rem;
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--accent);
  }

  .panel-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .pop-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.3rem 0.65rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
  }

  .pop-chip:not(:has(input:checked)):not(:has(input:disabled)):hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .pop-chip:has(input:checked) {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .pop-chip:has(input:disabled) {
    opacity: 0.35;
    border-style: dashed;
    cursor: not-allowed;
  }

  .pop-chip:has(input:focus-visible) {
    outline: var(--focus-ring);
    outline-offset: 2px;
  }
</style>
