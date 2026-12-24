<script lang="ts">
  /**
   * Framed cookbook step card pairing optional title, ingredients, procedure, and Polaroid time strip.
   */
  import { mergeParsedTimes, parseIngredientBlock } from '$lib/nlp';
  import type { RecipeGroup } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import GroupTimeControls from './GroupTimeControls.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    total: number;
    onChange: (next: RecipeGroup) => void;
    onMoveUp: () => void;
    onMoveDown: () => void;
    onRemove: () => void;
  }

  const {
    group,
    index,
    total,
    onChange,
    onMoveUp,
    onMoveDown,
    onRemove,
  }: Props = $props();

  let ingredientText = $state('');
  let lastGroupId = '';

  $effect(() => {
    if (group.id !== lastGroupId) {
      lastGroupId = group.id;
      ingredientText = group.ingredients.map((i) => i.raw).join('\n');
    }
  });

  function handleIngredientsInput(e: Event): void {
    const val = (e.currentTarget as HTMLTextAreaElement).value;
    ingredientText = val;
    const ids = group.ingredients.map((i) => i.id);
    onChange({
      ...group,
      ingredients: parseIngredientBlock(val, ids),
    });
  }

  function handleProcedureInput(e: Event): void {
    const procedure = (e.currentTarget as HTMLTextAreaElement).value;
    const times = mergeParsedTimes(group.times, procedure);
    onChange({ ...group, procedure, times });
  }
</script>

<section class="step-card" aria-label={`Step ${index + 1}`}>
  <header class="step-card-head">
    <input
      type="text"
      name={`step-${index + 1}-title`}
      class="step-title-input"
      placeholder="Step title (optional)"
      aria-label={`Step ${index + 1} title`}
      value={group.title ?? ''}
      oninput={(e) =>
        onChange({
          ...group,
          title: (e.currentTarget as HTMLInputElement).value || undefined,
        })}
    />

    {#if total > 1}
      <div class="step-controls" role="group" aria-label="Step actions">
        <button
          type="button"
          class="step-ctrl-btn"
          disabled={index === 0}
          aria-label="Move step up"
          title="Move up"
          onclick={onMoveUp}
        >
          <Icon name="arrow-up" size={18} />
        </button>
        <button
          type="button"
          class="step-ctrl-btn"
          disabled={index === total - 1}
          aria-label="Move step down"
          title="Move down"
          onclick={onMoveDown}
        >
          <Icon name="arrow-down" size={18} />
        </button>
        <button
          type="button"
          class="step-ctrl-btn ctrl-danger"
          aria-label="Remove step"
          title="Remove step"
          onclick={onRemove}
        >
          <Icon name="trash" size={18} />
        </button>
      </div>
    {/if}
  </header>

  <div class="step-card-body">
    <div class="card-col card-col-ing">
      <label class="col-label" for={`ing-${group.id}`}>Ingredients</label>
      <textarea
        id={`ing-${group.id}`}
        name={`step-${index + 1}-ingredients`}
        class="step-area"
        rows="4"
        placeholder="One ingredient per line"
        value={ingredientText}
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
        value={group.procedure}
        oninput={handleProcedureInput}
      ></textarea>
    </div>
  </div>

  <GroupTimeControls
    times={group.times}
    stepIndex={index}
    onUpdate={(times) => onChange({ ...group, times })}
  />
</section>

<style>
  .step-card {
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .step-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem var(--space-3);
    padding: 0.7rem var(--space-4);
    background: var(--surface);
    border-block-end: 1px solid var(--border);
  }

  .step-title-input {
    flex: 1 1 12rem;
    min-inline-size: 0;
    block-size: var(--ctrl-h, 2.5rem);
    padding: 0 0.7rem;
    border: 1.5px solid var(--ink-faint);
    border-radius: var(--radius-md);
    background: var(--surface-bright);
    color: var(--ink);
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: 1rem;
  }

  .step-title-input::placeholder {
    font-family: var(--font-body);
    font-weight: var(--font-body-weight);
    font-size: 0.94rem;
    color: var(--ink-faint);
  }

  .step-title-input:focus-visible {
    border-color: var(--border-strong);
  }

  .step-controls {
    display: inline-flex;
    align-items: stretch;
    block-size: var(--ctrl-h, 2.5rem);
    flex-shrink: 0;
  }

  .step-ctrl-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--ctrl-h, 2.5rem);
    block-size: 100%;
    padding: 0;
    border: 1.5px solid var(--ink-faint);
    border-radius: 0;
    background: var(--surface);
    color: var(--ink);
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .step-ctrl-btn + .step-ctrl-btn {
    margin-inline-start: -1.5px;
  }

  .step-ctrl-btn:first-child {
    border-start-start-radius: var(--radius-md);
    border-end-start-radius: var(--radius-md);
  }

  .step-ctrl-btn:last-child {
    border-start-end-radius: var(--radius-md);
    border-end-end-radius: var(--radius-md);
  }

  .step-ctrl-btn:hover:not(:disabled) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--accent);
    color: var(--accent);
  }

  .step-ctrl-btn.ctrl-danger:hover:not(:disabled) {
    z-index: 1;
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }

  .step-ctrl-btn:focus-visible {
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    box-shadow: 0 0 0 4px var(--surface);
  }

  .step-ctrl-btn:disabled {
    background: var(--surface);
    color: color-mix(in srgb, var(--ink-faint) 72%, var(--surface));
    cursor: not-allowed;
  }

  @media (max-width: 520px) {
    .step-title-input {
      flex: 1 0 100%;
    }

    .step-controls {
      margin-inline-start: auto;
    }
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
    border-block-end: 1px dashed var(--border);
  }

  @media (min-width: 720px) {
    .card-col-ing {
      border-block-end: 0;
      border-inline-end: 1px solid var(--border);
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
</style>
