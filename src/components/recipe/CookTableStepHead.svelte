<script lang="ts">
  /**
   * Step header row for CookTableRow with optional-step flat checkbox toggle and time badges.
   */
  import { formatTimeSpan } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';

  interface Props {
    group: RecipeGroup;
    index: number;
    hasTimes: boolean;
    excluded: boolean;
    allDone: boolean;
    isLast?: boolean;
    onToggleOptional?: () => void;
  }

  const {
    group,
    index,
    hasTimes,
    excluded,
    allDone,
    isLast = false,
    onToggleOptional,
  }: Props = $props();

  const stepDisplayTitle = $derived(
    group.title?.trim() || `Step ${index + 1}`,
  );
</script>

<tr
  class={[
    'step-head-row',
    excluded && 'is-excluded',
    allDone && !excluded && 'is-done',
    isLast && 'is-last',
  ]}
>
  <th scope="colgroup" colspan="2">
    <div class="step-head-inner">
      <div class="step-head-left">
        {#if group.optional && onToggleOptional}
          <label
            class="opt-check-label"
            title={excluded ? 'Include optional step' : 'Skip optional step'}
          >
            <input
              type="checkbox"
              checked={!excluded}
              aria-label={`Include optional step ${stepDisplayTitle}`}
              onchange={onToggleOptional}
            />
            <span class="step-label">{stepDisplayTitle}</span>
          </label>
        {:else if group.title?.trim()}
          <span class="step-label">{group.title.trim()}</span>
        {:else}
          <span class={['step-label', !group.optional && 'sr-only']}>
            Step {index + 1}
          </span>
        {/if}
      </div>

      {#if hasTimes && !excluded}
        <div class="step-times">
          {#if group.times.active}
            <span class="time-item time-active tabular">
              <strong>Active</strong> {formatTimeSpan(group.times.active)}
            </span>
          {/if}
          {#if group.times.inactive}
            <span class="time-item time-inactive tabular">
              <strong>Inactive</strong> {formatTimeSpan(group.times.inactive)}
            </span>
          {/if}
          {#if group.times.rest}
            <span class="time-item time-rest tabular">
              <strong>Rest</strong> {formatTimeSpan(group.times.rest)}
            </span>
          {/if}
        </div>
      {/if}
    </div>
  </th>
</tr>

<style>
  .step-head-row th {
    padding: 0.6rem var(--space-4);
    text-align: left;
    background: color-mix(in srgb, var(--surface-subtle) 65%, var(--surface));
    color: var(--ink);
    border-block-end: 1px solid var(--border);
    font-weight: var(--font-body-bold-weight);
  }

  .step-head-row.is-excluded th {
    background: color-mix(in srgb, var(--surface-subtle) 35%, var(--surface));
  }

  .step-head-row.is-excluded.is-last th {
    border-block-end: 0;
  }

  .step-head-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .step-head-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .opt-check-label {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    cursor: pointer;
  }

  .opt-check-label input[type='checkbox'] {
    inline-size: 1.1rem;
    block-size: 1.1rem;
    margin: 0;
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .step-label {
    font-family: var(--font-title);
    font-size: 1rem;
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures discretionary-ligatures contextual;
    font-variant-numeric: diagonal-fractions ordinal;
    font-feature-settings: var(--font-title-features);
    color: var(--ink);
  }

  .step-head-row.is-excluded .step-label {
    color: var(--ink-muted);
    text-decoration: line-through;
  }

  .step-head-row.is-done .step-label {
    color: var(--ink-faint);
    text-decoration: line-through;
  }

  .step-times {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.35rem;
    margin-inline-start: auto;
  }

  @container (width < 600px) {
    .step-head-row,
    .step-head-row th {
      display: block;
    }

    .step-head-row.is-excluded th {
      border-block-end: 0;
    }

    .opt-check-label input[type='checkbox'] {
      inline-size: 1.25rem;
      block-size: 1.25rem;
    }
  }
</style>
