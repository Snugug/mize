<script lang="ts">
  /**
   * Compact single-select dropdown filter using native popover="auto",
   * CSS Anchor Positioning (viewport-aware-dropdowns), and WAI-ARIA listbox keyboard semantics.
   */
  import Icon, { type IconName } from '$components/ui/Icon.svelte';

  export interface FilterSelectOption {
    value: string;
    label: string;
    icon?: IconName;
    disabled?: boolean;
  }

  interface Props {
    label: string;
    options: readonly FilterSelectOption[];
    value: string;
    clearable?: boolean;
    clearLabel?: string;
    showActiveFill?: boolean;
    joinedEnd?: boolean;
    onPick: (next: string) => void;
  }

  const {
    label,
    options,
    value,
    clearable = true,
    clearLabel = 'Any',
    showActiveFill = true,
    joinedEnd = false,
    onPick,
  }: Props = $props();

  const uid = $props.id();
  const popoverId = `fs-pop-${uid}`;
  const listboxId = `fs-list-${uid}`;
  const anchorName = `--fs-anchor-${uid}`;

  let triggerEl = $state<HTMLButtonElement>();
  let popoverEl = $state<HTMLDivElement>();
  let listboxEl = $state<HTMLDivElement>();
  let open = $state(false);
  let focusTargetOnOpen = $state<'selected' | 'first' | 'last' | null>(null);

  const selectedOption = $derived(options.find((o) => o.value === value));
  const isActive = $derived(showActiveFill && value !== '');
  const buttonLabel = $derived(selectedOption?.label ?? label);
  const triggerAriaLabel = $derived(
    selectedOption ? `${label}: ${selectedOption.label}` : label,
  );

  function getEnabledOptions(): HTMLButtonElement[] {
    if (!listboxEl) return [];
    return [...listboxEl.querySelectorAll<HTMLButtonElement>('[role="option"]')].filter(
      (btn) => !btn.disabled,
    );
  }

  function focusOption(target: 'selected' | 'first' | 'last'): void {
    const items = getEnabledOptions();
    if (items.length === 0) return;
    if (target === 'first') {
      items[0].focus();
      return;
    }
    if (target === 'last') {
      items[items.length - 1].focus();
      return;
    }
    const active = items.find((el) => el.getAttribute('aria-selected') === 'true');
    (active ?? items[0]).focus();
  }

  function handleTriggerKeydown(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const target = e.key === 'ArrowUp' ? 'last' : 'selected';
      if (!open) {
        popoverEl?.showPopover();
      }
      focusOption(target);
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!open) focusTargetOnOpen = 'selected';
    }
  }

  function handleToggle(e: ToggleEvent): void {
    open = e.newState === 'open';
    if (open && focusTargetOnOpen) {
      const target = focusTargetOnOpen;
      focusTargetOnOpen = null;
      queueMicrotask(() => focusOption(target));
    } else if (!open) {
      focusTargetOnOpen = null;
    }
  }

  function handleListKeydown(e: KeyboardEvent): void {
    const items = getEnabledOptions();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(current + 1 + items.length) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(current - 1 + items.length) % items.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (e.key === 'Tab') {
      popoverEl?.hidePopover();
    }
  }

  function pick(next: string): void {
    onPick(clearable && value === next ? '' : next);
    popoverEl?.hidePopover();
    triggerEl?.focus();
  }
</script>

<div class="fs">
  <button
    bind:this={triggerEl}
    type="button"
    class={['fs-btn', isActive && 'active', joinedEnd && 'joined-end']}
    style={`anchor-name: ${anchorName};`}
    popovertarget={popoverId}
    popovertargetaction="toggle"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={listboxId}
    aria-label={triggerAriaLabel}
    onkeydown={handleTriggerKeydown}
  >
    {#if selectedOption?.icon}
      <Icon name={selectedOption.icon} size={14} />
    {/if}
    <span>{buttonLabel}</span>
    <span class="caret" aria-hidden="true"></span>
  </button>

  <div
    bind:this={popoverEl}
    id={popoverId}
    popover="auto"
    class="fs-panel"
    style={`position-anchor: ${anchorName};`}
    ontoggle={handleToggle}
  >
    <span class="panel-head">{label}</span>
    <div
      bind:this={listboxEl}
      id={listboxId}
      role="listbox"
      tabindex="-1"
      aria-label={label}
      class="fs-list"
      onkeydown={handleListKeydown}
    >
      {#if clearable}
        <button
          type="button"
          role="option"
          class="fs-opt"
          aria-selected={value === ''}
          onclick={() => pick('')}
        >
          <span>{clearLabel}</span>
        </button>
      {/if}

      {#each options as opt (opt.value)}
        <button
          type="button"
          role="option"
          class="fs-opt"
          aria-selected={value === opt.value}
          disabled={opt.disabled && value !== opt.value}
          onclick={() => pick(opt.value)}
        >
          {#if opt.icon}
            <Icon name={opt.icon} size={14} />
          {/if}
          <span>{opt.label}</span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .fs {
    position: relative;
  }

  .fs-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    block-size: var(--tb-height, 2.15rem);
    padding: 0 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    white-space: nowrap;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  @container filter-bar (inline-size < 25rem) {
    .fs-btn {
      gap: 0.25rem;
      padding: 0 0.45rem;
      font-size: 0.8rem;
    }
  }

  .fs-btn.joined-end {
    border-start-end-radius: 0;
    border-end-end-radius: 0;
    border-inline-end-color: var(--border);
  }

  .fs-btn:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .fs-btn.active,
  .fs:has(.fs-panel:popover-open) .fs-btn {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .caret {
    inline-size: 0;
    block-size: 0;
    border-inline: 3.5px solid transparent;
    border-block-start: 4.5px solid currentColor;
    transition: transform 150ms ease;
  }

  .fs:has(.fs-panel:popover-open) .caret {
    transform: rotate(180deg);
  }

  .fs-panel {
    inline-size: max-content;
    min-inline-size: 9.5rem;
    max-inline-size: min(16rem, calc(100vw - 1.5rem));
    padding: 0.45rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
  }

  @supports (position-area: block-end) {
    .fs-panel {
      position: fixed;
      inset: auto;
      margin: 0.35rem 0 0;
      position-area: block-end span-inline-end;
      position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    }
  }

  .panel-head {
    display: block;
    padding: 0.2rem 0.5rem 0.4rem;
    border-block-end: 1px solid var(--border);
    margin-block-end: 0.25rem;
    font-size: 0.7rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-muted);
  }

  .fs-list {
    display: grid;
    gap: 0.1rem;
  }

  .fs-opt {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    inline-size: 100%;
    min-block-size: 2.25rem;
    padding: 0.35rem 0.55rem;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink);
    font-size: 0.86rem;
    font-weight: var(--font-body-bold-weight);
    text-align: left;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .fs-opt::after {
    content: '';
    margin-inline-start: auto;
    min-inline-size: 0.9rem;
    text-align: right;
    color: var(--accent);
  }

  .fs-opt[aria-selected='true'] {
    color: var(--accent);
  }

  .fs-opt[aria-selected='true']::after {
    content: '✓' / '';
  }

  .fs-opt:hover:not(:disabled) {
    background: var(--surface-bright);
    color: var(--accent);
  }

  .fs-opt:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
</style>
