<script lang="ts">
  /**
   * Anchored native popover for 1-tap day/window overrides, conflict shifting, and reset.
   * Follows modern-web-guidance viewport-aware-dropdowns (plain button group, no role="menu").
   */
  import { formatShortDayChip } from '$lib/planner/datetime';
  import type { PrepTask } from '$lib/planner/types';
  import { dayZeroWindowChoices } from '$lib/planner/windows';
  import type { MealStepOverride } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    task: PrepTask;
    serveDate?: string;
    canMoveUp?: boolean;
    canMoveDown?: boolean;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onMoveOrder?: (direction: 'up' | 'down') => void;
  }

  const {
    task,
    serveDate,
    canMoveUp = false,
    canMoveDown = false,
    onSetOverride,
    onMoveOrder,
  }: Props = $props();

  const uid = $props.id();
  const popoverId = `task-pop-${uid}`;
  const anchorName = `--task-anchor-${uid}`;
  let popoverEl = $state<HTMLDivElement>();
  let open = $state(false);

  const dayChoices = $derived.by(() => {
    const earliest = Math.max(-5, Math.min(-3, task.allowedDayRange[0], task.dayOffset));
    const list: number[] = [];
    for (let d = earliest; d <= 0; d += 1) list.push(d);
    return list;
  });

  const windowChoices = $derived(
    dayZeroWindowChoices(task.startMinutesBeforeServe ?? 0),
  );

  function closeAndRun(fn: () => void): void {
    popoverEl?.hidePopover?.();
    fn();
  }

  function moveToDay(dayOffset: number): void {
    closeAndRun(() => onSetOverride(task.id, { dayOffset }));
  }

  function moveToWindow(minutesBeforeServe: number): void {
    closeAndRun(() =>
      onSetOverride(task.id, { dayOffset: 0, minutesBeforeServe }),
    );
  }

  function moveOrder(direction: 'up' | 'down'): void {
    if (!onMoveOrder) return;
    closeAndRun(() => onMoveOrder(direction));
  }
</script>

<button
  type="button"
  class="btn btn-ghost btn-icon tune-btn"
  style={`anchor-name: ${anchorName};`}
  popovertarget={popoverId}
  popovertargetaction="toggle"
  aria-expanded={open}
  aria-label={`Adjust timing for ${task.recipeName}: ${task.title}`}
  title="Adjust timing"
  data-task-tune={task.id}
>
  <Icon name="tune" size={17} />
</button>

<div
  bind:this={popoverEl}
  id={popoverId}
  popover="auto"
  class="tune-pop"
  style={`position-anchor: ${anchorName};`}
  ontoggle={(e) => (open = e.newState === 'open')}
>
  <div class="pop-section">
    <span class="pop-head">Day</span>
    <div class="chip-grid" role="group" aria-label="Move to day">
      {#each dayChoices as d (d)}
        <button
          type="button"
          class="pop-chip tabular"
          aria-pressed={task.dayOffset === d}
          onclick={() => moveToDay(d)}
        >
          {formatShortDayChip(d, serveDate)}
        </button>
      {/each}
    </div>
  </div>

  {#if task.dayOffset === 0}
    <div class="pop-section">
      <span class="pop-head">Window</span>
      <div class="chip-grid" role="group" aria-label="Move to time window">
        {#each windowChoices as win (win.key)}
          <button
            type="button"
            class="pop-chip tabular"
            aria-pressed={win.matches(task.startMinutesBeforeServe ?? 0)}
            onclick={() => moveToWindow(win.pinMinutes)}
          >
            {win.chipLabel}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if onMoveOrder && (canMoveUp || canMoveDown)}
    <div class="pop-section">
      <span class="pop-head">Order</span>
      <div class="order-row" role="group" aria-label="Reorder in list">
        <button
          type="button"
          class="pop-chip order-btn"
          disabled={!canMoveUp}
          onclick={() => moveOrder('up')}
        >
          <Icon name="arrow-up" size={15} />
          <span>Move up</span>
        </button>
        <button
          type="button"
          class="pop-chip order-btn"
          disabled={!canMoveDown}
          onclick={() => moveOrder('down')}
        >
          <Icon name="arrow-down" size={15} />
          <span>Move down</span>
        </button>
      </div>
    </div>
  {/if}

  {#if task.conflict?.suggestedMinutesBeforeServe !== undefined}
    <div class="pop-section">
      <button
        type="button"
        class="btn btn-sm btn-accent-soft pop-full"
        onclick={() => moveToWindow(task.conflict!.suggestedMinutesBeforeServe!)}
      >
        Shift earlier
      </button>
    </div>
  {/if}
</div>

<style>
  .tune-btn {
    min-inline-size: 2.35rem;
    min-block-size: 2.35rem;
    color: var(--ink-muted);
  }

  .tune-pop {
    inline-size: min(17.5rem, calc(100dvw - 1.5rem));
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    overflow: clip;
  }

  @supports (position-area: block-end) {
    .tune-pop {
      position: fixed;
      inset: auto;
      margin: 0.35rem 0 0;
      position-area: block-end span-inline-start;
      position-try-fallbacks:
        flip-inline,
        flip-block,
        flip-block flip-inline,
        block-end span-all,
        block-start span-all;
    }
  }

  .pop-section {
    display: grid;
    gap: 0.4rem;
    padding: 0.65rem 0.75rem;
  }

  .pop-section + .pop-section {
    border-block-start: 1px solid var(--border);
  }

  .pop-head {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-muted);
  }

  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .order-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.35rem;
  }

  .order-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
  }

  .pop-chip {
    position: relative;
    overflow: hidden;
    min-block-size: 2.1rem;
    padding: 0.25rem 0.55rem;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.8rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1.2;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .pop-chip::before {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block-start: 0;
    block-size: 4px;
    background: var(--tri-stripe);
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .pop-chip:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .pop-chip:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .pop-chip[aria-pressed='true'] {
    background: var(--surface);
    border-color: var(--border-strong);
    color: var(--ink);
  }

  .pop-chip[aria-pressed='true']::before {
    opacity: 1;
  }

  .pop-chip[aria-pressed='true']:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .pop-full {
    inline-size: 100%;
  }

  @media (pointer: coarse) {
    .tune-btn {
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
    }

    .pop-chip {
      min-block-size: 2.5rem;
    }
  }
</style>
