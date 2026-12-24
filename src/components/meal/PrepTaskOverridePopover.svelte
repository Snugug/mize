<script lang="ts">
  /**
   * Anchored native popover for 1-tap day/window pinning, conflict shifting, reset, and dismiss.
   * Follows modern-web-guidance viewport-aware-dropdowns (plain button group, no role="menu").
   */
  import { formatShortDayChip } from '$lib/planner/datetime';
  import type { PrepTask } from '$lib/planner/types';
  import { DAY_ZERO_WINDOWS, WINDOW_PIN_MINUTES } from '$lib/planner/windows';
  import type { MealStepOverride } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    task: PrepTask;
    serveDate?: string;
    onSetOverride: (taskId: string, next: MealStepOverride | null) => void;
    onDismissSynthetic?: (taskId: string) => void;
  }

  const { task, serveDate, onSetOverride, onDismissSynthetic }: Props = $props();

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

  function closeAndRun(fn: () => void): void {
    popoverEl?.hidePopover?.();
    fn();
  }

  function pinDay(dayOffset: number): void {
    closeAndRun(() => onSetOverride(task.id, { dayOffset }));
  }

  function pinWindow(minutesBeforeServe: number): void {
    closeAndRun(() =>
      onSetOverride(task.id, { dayOffset: 0, minutesBeforeServe }),
    );
  }
</script>

<button
  type="button"
  class={['btn', 'btn-ghost', 'btn-icon', 'tune-btn', task.overridden && 'pinned']}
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
  {#if task.kind === 'synthetic'}
    <div class="pop-section">
      <span class="pop-head">Reminder</span>
      <button
        type="button"
        class="btn btn-sm btn-danger pop-full"
        onclick={() => closeAndRun(() => onDismissSynthetic?.(task.id))}
      >
        Dismiss
      </button>
    </div>
  {:else}
    <div class="pop-section">
      <span class="pop-head">Day</span>
      <div class="chip-grid" role="group" aria-label="Move to day">
        {#each dayChoices as d (d)}
          <button
            type="button"
            class="pop-chip tabular"
            aria-pressed={task.dayOffset === d}
            onclick={() => pinDay(d)}
          >
            {formatShortDayChip(d, serveDate)}
          </button>
        {/each}
      </div>
    </div>

    {#if task.dayOffset === 0}
      <div class="pop-section">
        <span class="pop-head">Window</span>
        <div class="chip-grid" role="group" aria-label="Pin time window">
          {#each DAY_ZERO_WINDOWS as win (win.key)}
            <button
              type="button"
              class="pop-chip tabular"
              aria-pressed={win.matches(task.startMinutesBeforeServe ?? 0)}
              onclick={() => pinWindow(WINDOW_PIN_MINUTES[win.key])}
            >
              {win.chipLabel}
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#if task.conflict?.suggestedMinutesBeforeServe !== undefined}
      <div class="pop-section">
        <button
          type="button"
          class="btn btn-sm btn-accent-soft pop-full"
          onclick={() => pinWindow(task.conflict!.suggestedMinutesBeforeServe!)}
        >
          Shift earlier
        </button>
      </div>
    {/if}

    {#if task.overridden}
      <div class="pop-section pop-footer">
        <button
          type="button"
          class="btn btn-sm pop-full"
          onclick={() => closeAndRun(() => onSetOverride(task.id, null))}
        >
          Reset step
        </button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .tune-btn {
    min-inline-size: 2.35rem;
    min-block-size: 2.35rem;
    color: var(--ink-muted);
  }

  .tune-btn.pinned {
    color: var(--accent);
  }

  .tune-pop {
    position: fixed;
    inset: auto;
    margin: 0.35rem 0 0;
    position-area: block-end span-inline-start;
    position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    inline-size: min(17.5rem, calc(100dvw - 1.5rem));
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
  }

  @supports not (position-area: block-end) {
    .tune-pop {
      inset: 0;
      margin: auto;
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

  .pop-footer {
    background: var(--surface-subtle);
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

  .pop-chip {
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

  .pop-chip:hover {
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .pop-chip[aria-pressed='true'] {
    background: var(--spine-bg);
    border-color: var(--spine-bg);
    color: var(--spine-ink);
  }

  .pop-full {
    inline-size: 100%;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .tune-btn {
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
    }

    .pop-chip {
      min-block-size: 2.5rem;
    }
  }
</style>
