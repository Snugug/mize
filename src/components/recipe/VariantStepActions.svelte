<script lang="ts">
  /**
   * Header action group for a non-skipped base step inside a variant editor.
   * Keeps the edit (pencil) toggle visible in all states: unlocks when locked,
   * re-locks when unlocked and equivalent to base, and stays active-disabled
   * alongside Revert when modified from base.
   */
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    groupId: string;
    stepLabel: string;
    unlocked: boolean;
    modified: boolean;
    onToggleEdit: () => void;
    onRevert: () => void;
    onSkip: () => void;
  }

  const {
    groupId,
    stepLabel,
    unlocked,
    modified,
    onToggleEdit,
    onRevert,
    onSkip,
  }: Props = $props();

  const editAriaLabel = $derived(
    !unlocked
      ? `Customize ${stepLabel}`
      : modified
        ? `${stepLabel} customized`
        : `Lock ${stepLabel}`,
  );

  const editTitle = $derived(
    !unlocked
      ? 'Customize step'
      : modified
        ? 'Revert to base to lock'
        : 'Lock step',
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
      unlocked && 'is-editing',
    ]}
    data-customize-btn={groupId}
    aria-pressed={unlocked}
    disabled={modified}
    aria-label={editAriaLabel}
    title={editTitle}
    onclick={onToggleEdit}
  >
    <Icon name="edit" size={18} />
  </button>

  {#if modified}
    <button
      type="button"
      class="btn btn-ghost btn-icon variant-act-btn"
      aria-label={`Revert ${stepLabel} to base`}
      title="Revert to base step"
      onclick={onRevert}
    >
      <Icon name="reset" size={18} />
    </button>
  {:else}
    <button
      type="button"
      class="btn btn-ghost btn-icon variant-act-btn"
      aria-label={`Skip ${stepLabel}`}
      title="Skip step"
      onclick={onSkip}
    >
      <Icon name="eye-off" size={18} />
    </button>
  {/if}
</div>

<style>
  .variant-step-actions {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.25rem;
    min-inline-size: calc(var(--ctrl-h, 2.5rem) * 2 + 0.25rem);
    flex-shrink: 0;
  }

  .variant-act-btn {
    min-inline-size: var(--ctrl-h, 2.5rem);
    min-block-size: var(--ctrl-h, 2.5rem);
    color: var(--ink-muted);
  }

  .variant-act-btn.is-editing {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .variant-act-btn.is-editing:hover:not(:disabled) {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  .variant-act-btn.is-editing:disabled {
    opacity: 0.72;
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  @media (max-width: 520px) {
    .variant-step-actions {
      margin-inline-start: auto;
    }
  }
</style>
