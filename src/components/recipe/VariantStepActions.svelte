<script lang="ts">
  /**
   * Header action group for a non-skipped base step inside a variant editor:
   * 1. Tri-state icon button cycling locked (lock) -> unlocked (lock-open-right)
   *    -> customized (reset), always clickable with explicit accessible name
   *    and state description.
   * 2. Independent secondary Skip (eye-off) action available in every state.
   */
  import Icon, { type IconName } from '$components/ui/Icon.svelte';

  export type VariantStepEditState = 'locked' | 'unlocked' | 'modified';

  interface Props {
    groupId: string;
    stepLabel: string;
    state: VariantStepEditState;
    onCycleState: () => void;
    onSkip: () => void;
  }

  const { groupId, stepLabel, state, onCycleState, onSkip }: Props = $props();

  const descId = $derived(`step-state-desc-${groupId}`);

  const iconName = $derived<IconName>(
    state === 'locked'
      ? 'lock'
      : state === 'unlocked'
        ? 'lock-open-right'
        : 'reset',
  );

  const actionAriaLabel = $derived(
    state === 'locked'
      ? `Unlock ${stepLabel}`
      : state === 'unlocked'
        ? `Lock ${stepLabel}`
        : `Reset ${stepLabel} to base`,
  );

  const actionTitle = $derived(
    state === 'locked'
      ? 'Unlock step'
      : state === 'unlocked'
        ? 'Lock step'
        : 'Reset step to base',
  );

  const stateDescription = $derived(
    state === 'locked'
      ? 'Step is locked to base recipe'
      : state === 'unlocked'
        ? 'Step is unlocked and matches base recipe'
        : 'Step is customized from base recipe',
  );
</script>

<div class="variant-step-actions" role="group" aria-label="Step actions">
  <button
    type="button"
    class={[
      'btn',
      'btn-ghost',
      'btn-icon',
      'variant-act-btn',
      state === 'unlocked' && 'is-unlocked',
      state === 'modified' && 'is-modified',
    ]}
    data-step-state-btn={groupId}
    data-step-state={state}
    aria-label={actionAriaLabel}
    aria-describedby={descId}
    title={actionTitle}
    onclick={onCycleState}
  >
    <Icon name={iconName} size={18} />
  </button>
  <span id={descId} class="sr-only">{stateDescription}</span>

  <button
    type="button"
    class="btn btn-ghost btn-icon variant-act-btn"
    aria-label={`Skip ${stepLabel}`}
    title="Skip step"
    onclick={onSkip}
  >
    <Icon name="eye-off" size={18} />
  </button>
</div>

<style>
  .variant-step-actions {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.25rem;
    flex-shrink: 0;
  }

  .variant-act-btn {
    min-inline-size: var(--ctrl-h, 2.5rem);
    min-block-size: var(--ctrl-h, 2.5rem);
    color: var(--ink-muted);
  }

  .variant-act-btn.is-unlocked {
    color: var(--ink);
  }

  .variant-act-btn.is-modified {
    color: var(--accent);
  }

  @media (max-width: 520px) {
    .variant-step-actions {
      margin-inline-start: auto;
    }
  }
</style>
