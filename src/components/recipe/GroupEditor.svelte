<script lang="ts">
  /**
   * Framed cookbook step card pairing optional title, Optional checkbox,
   * ingredients, procedure, and Polaroid time strip.
   */
  import type { Snippet } from 'svelte';
  import { mergeParsedTimes, parseIngredientBlock } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';
  import GroupEditorHead from './GroupEditorHead.svelte';
  import GroupTimeControls from './GroupTimeControls.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    total: number;
    syncKey?: string;
    accent?: 'override' | 'inserted';
    disabled?: boolean;
    showReorder?: boolean;
    allowRemove?: boolean;
    headerExtra?: Snippet;
    onChange: (next: RecipeGroup) => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    onRemove?: () => void;
  }

  const {
    group,
    index,
    total,
    syncKey,
    accent,
    disabled = false,
    showReorder = true,
    allowRemove = false,
    headerExtra,
    onChange,
    onMoveUp,
    onMoveDown,
    onRemove,
  }: Props = $props();

  const effectiveSyncKey = $derived(syncKey ?? group.id);
  const rawIngredients = $derived(
    group.ingredients.map((i) => i.raw).join('\n'),
  );
  let ingredientText = $state('');
  let lastSyncKey = '';

  $effect(() => {
    if (effectiveSyncKey !== lastSyncKey) {
      lastSyncKey = effectiveSyncKey;
      ingredientText = rawIngredients;
    }
  });

  function handleIngredientsInput(e: Event): void {
    if (disabled) return;
    const val = (e.currentTarget as HTMLTextAreaElement).value;
    ingredientText = val;
    const ids = group.ingredients.map((i) => i.id);
    onChange({
      ...group,
      ingredients: parseIngredientBlock(val, ids),
    });
  }

  function handleProcedureInput(e: Event): void {
    if (disabled) return;
    const procedure = (e.currentTarget as HTMLTextAreaElement).value;
    const times = mergeParsedTimes(group.times, procedure);
    onChange({ ...group, procedure, times });
  }

  function handleToggleOptional(): void {
    if (disabled) return;
    const next: RecipeGroup = { ...group };
    if (next.optional) delete next.optional;
    else next.optional = true;
    onChange(next);
  }
</script>

<section
  class={[
    'step-card',
    disabled && 'is-disabled',
    accent === 'override' && 'accent-override',
    accent === 'inserted' && 'accent-inserted',
  ]}
  aria-label={`Step ${index + 1}`}
>
  <GroupEditorHead
    title={group.title}
    optional={Boolean(group.optional)}
    {index}
    {total}
    {disabled}
    {showReorder}
    {allowRemove}
    {headerExtra}
    onTitleChange={(title) => {
      if (!disabled) onChange({ ...group, title });
    }}
    onToggleOptional={handleToggleOptional}
    {onMoveUp}
    {onMoveDown}
    {onRemove}
  />

  <div class="step-card-body">
    <div class="card-col card-col-ing">
      <label class="col-label" for={`ing-${group.id}`}>Ingredients</label>
      <textarea
        id={`ing-${group.id}`}
        name={`step-${index + 1}-ingredients`}
        class="step-area"
        rows="4"
        placeholder="One ingredient per line"
        {disabled}
        value={disabled ? rawIngredients : ingredientText}
        oninput={handleIngredientsInput}
      ></textarea>
    </div>

    <div class="card-col">
      <label class="col-label" for={`proc-${group.id}`}>Procedure</label>
      <textarea
        id={`proc-${group.id}`}
        name={`step-${index + 1}-procedure`}
        class="step-area"
        rows="4"
        placeholder="One instruction per line"
        {disabled}
        value={group.procedure}
        oninput={handleProcedureInput}
      ></textarea>
    </div>
  </div>

  {#key effectiveSyncKey}
    <GroupTimeControls
      times={group.times}
      stepIndex={index}
      {disabled}
      onUpdate={(times) => {
        if (!disabled) onChange({ ...group, times });
      }}
    />
  {/key}
</section>

<style>
  .step-card {
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .step-card.is-disabled {
    border-style: dashed;
    border-color: var(--border);
    background: color-mix(in srgb, var(--surface) 74%, var(--bg));
  }

  .step-card.accent-override {
    box-shadow: inset 4px 0 0 var(--accent);
  }

  .step-card.accent-inserted {
    box-shadow: inset 4px 0 0 var(--active-time-soft);
  }

  .step-card-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  @media (min-width: 720px) {
    .step-card-body {
      grid-template-columns: 2fr 3fr;
    }
  }

  .card-col {
    display: grid;
    align-content: start;
    gap: 0.45rem;
    padding: var(--space-4);
    min-inline-size: 0;
  }

  .card-col-ing {
    position: relative;
  }

  .card-col-ing::after {
    content: '';
    position: absolute;
    inset-inline: var(--space-4);
    inset-block-end: 0;
    border-block-end: 1.5px dashed var(--border);
    pointer-events: none;
  }

  @media (min-width: 720px) {
    .card-col-ing {
      border-inline-end: 1px solid var(--border);
    }

    .card-col-ing::after {
      display: none;
    }
  }

  .col-label {
    font-size: 0.72rem;
    font-weight: var(--font-body-bold-weight);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-muted);
  }

  .step-area {
    inline-size: 100%;
    min-inline-size: 0;
    block-size: auto;
    field-sizing: content;
    min-block-size: 5.5lh;
    max-block-size: 18lh;
    padding: 0.55rem 0.7rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-size: max(1rem, 1em);
    line-height: 1.5;
    resize: vertical;
  }

  .step-area::placeholder {
    color: var(--ink-faint);
    opacity: 0.72;
  }

  .step-area:focus-visible {
    border-color: var(--border-strong);
  }

  .step-area:disabled {
    border-color: var(--border);
    background: color-mix(in srgb, var(--bg) 52%, var(--surface));
    color: var(--ink-muted);
    -webkit-text-fill-color: var(--ink-muted);
    opacity: 1;
    cursor: not-allowed;
  }
</style>
