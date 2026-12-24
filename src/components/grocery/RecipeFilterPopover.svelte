<script lang="ts">
  /**
   * Shared multi-select filter popover (Meals or Recipes) for Meal and Global Grocery Lists.
   * Uses native popover="auto", @supports-gated CSS Anchor Positioning, and zero-shift trigger styling.
   */
  import type { FilterOption } from '$lib/grocery';
  import Icon, { type IconName } from '$components/ui/Icon.svelte';

  interface Props {
    label?: string;
    icon?: IconName;
    options: readonly FilterOption[];
    selected: readonly string[];
    onToggle: (value: string) => void;
    onClear: () => void;
  }

  const {
    label = 'Recipes',
    icon = 'filter',
    options,
    selected,
    onToggle,
    onClear,
  }: Props = $props();

  const uid = $props.id();
  const popoverId = `rf-pop-${uid}`;
  const anchorName = `--rf-anchor-${uid}`;
  const selectedSet = $derived(new Set(selected));

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement>();
  let listEl = $state<HTMLDivElement>();

  function handleClear(): void {
    onClear();
    const firstInput = listEl?.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    if (firstInput) firstInput.focus();
    else triggerEl?.focus();
  }
</script>

<div class="rf">
  <button
    bind:this={triggerEl}
    type="button"
    class={['btn', 'btn-sm', 'rf-btn', selected.length > 0 && 'has-selection']}
    style={`anchor-name: ${anchorName};`}
    popovertarget={popoverId}
    popovertargetaction="toggle"
    aria-expanded={open}
    aria-label={selected.length > 0
      ? `Filter ${label} (${selected.length} selected)`
      : `Filter ${label}`}
  >
    <Icon name={icon} size={15} />
    <span>{label}</span>
    <span class="caret" aria-hidden="true"></span>
  </button>

  <div
    id={popoverId}
    popover="auto"
    class="rf-panel"
    style={`position-anchor: ${anchorName};`}
    ontoggle={(e) => (open = e.newState === 'open')}
  >
    <div class="panel-head">
      <span class="panel-title">{label}</span>
      <button
        type="button"
        class="btn btn-ghost clear-btn"
        disabled={selected.length === 0}
        onclick={handleClear}
      >
        Clear
      </button>
    </div>

    <div
      bind:this={listEl}
      class="rf-list"
      role="group"
      aria-label={`Filter by ${label.toLowerCase()}`}
    >
      {#each options as opt (opt.value)}
        <label class="rf-row">
          <input
            type="checkbox"
            checked={selectedSet.has(opt.value)}
            onchange={() => onToggle(opt.value)}
          />
          <span class="rf-name">{opt.label}</span>
        </label>
      {/each}
    </div>
  </div>
</div>

<style>
  .rf {
    position: relative;
  }

  .rf-btn {
    gap: 0.35rem;
    padding-inline: 0.65rem;
  }

  .btn.rf-btn.has-selection,
  .rf:has(.rf-panel:popover-open) .btn.rf-btn {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .btn.rf-btn.has-selection:hover:not(:disabled),
  .rf:has(.rf-panel:popover-open) .btn.rf-btn:hover:not(:disabled) {
    background: var(--spine-surface);
    border-color: var(--spine-bg);
    color: var(--spine-gold-bright);
  }

  .caret {
    inline-size: 0;
    block-size: 0;
    border-inline: 3.5px solid transparent;
    border-block-start: 4.5px solid currentColor;
    transition: transform 150ms ease;
  }

  .rf:has(.rf-panel:popover-open) .caret {
    transform: rotate(180deg);
  }

  .rf-panel {
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    inline-size: min(19rem, calc(100dvw - 2rem));
  }

  @supports (position-area: block-end) {
    .rf-panel {
      position: fixed;
      inset: auto;
      margin: 0.35rem 0 0;
      position-area: block-end span-inline-end;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-block-size: 2.3rem;
    padding: 0.25rem 0.4rem 0.25rem 0.75rem;
    border-block-end: 1px solid var(--border);
  }

  .panel-title {
    font-size: 0.74rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-muted);
  }

  .clear-btn {
    min-block-size: 1.9rem;
    padding: 0.15rem 0.45rem;
    font-size: 0.8rem;
    color: var(--accent);
  }

  .clear-btn:disabled {
    visibility: hidden;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .clear-btn {
      min-block-size: 2.75rem;
    }
  }

  .rf-list {
    display: grid;
    padding: 0.25rem 0;
    max-block-size: 16rem;
    overflow-y: auto;
  }

  .rf-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-block-size: 2.5rem;
    padding: 0.35rem 0.75rem;
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .rf-row {
      min-block-size: 2.75rem;
    }
  }

  .rf-row:hover {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .rf-row:hover input[type='checkbox']:not(:checked) {
    border-color: var(--accent);
  }

  .rf-name {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.9rem;
    font-weight: var(--font-body-bold-weight);
  }
</style>
