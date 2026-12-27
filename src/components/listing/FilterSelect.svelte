<script lang="ts">
  /**
   * Compact single-select dropdown filter using native popover="auto",
   * CSS Anchor Positioning (viewport-aware-dropdowns), WAI-ARIA listbox keyboard
   * semantics, and intrinsic CSS Grid width reservation for zero layout shift.
   */
  import Icon, { type IconName } from '$components/ui/Icon.svelte';
  import './filter-select.css';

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
    return [
      ...listboxEl.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ].filter((btn) => !btn.disabled);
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
    const active = items.find(
      (el) => el.getAttribute('aria-selected') === 'true',
    );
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
    <span class="fs-label-stack">
      <span class="fs-label-current">
        {#if selectedOption?.icon}
          <Icon name={selectedOption.icon} size={14} />
        {/if}
        <span>{buttonLabel}</span>
      </span>

      <span class="fs-label-sizer" aria-hidden="true">
        <span>{label}</span>
      </span>

      {#each options as opt (opt.value)}
        <span class="fs-label-sizer" aria-hidden="true">
          {#if opt.icon}
            <Icon name={opt.icon} size={14} />
          {/if}
          <span>{opt.label}</span>
        </span>
      {/each}
    </span>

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
