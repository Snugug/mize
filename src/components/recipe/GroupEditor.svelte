<script lang="ts">
  /**
   * Single step editor pairing ingredients and procedure with always-visible time inputs.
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

<section class="group-card" aria-label={`Step ${index + 1}`}>
  <header class="group-head">
    <span class="step-num tabular">{index + 1}</span>
    <input
      type="text"
      class="field title-input"
      placeholder="Title"
      aria-label={`Step ${index + 1} title`}
      value={group.title ?? ''}
      oninput={(e) =>
        onChange({
          ...group,
          title: (e.currentTarget as HTMLInputElement).value || undefined,
        })}
    />

    <div class="group-actions">
      <button
        type="button"
        class="btn btn-ghost btn-icon"
        disabled={index === 0}
        aria-label="Move step up"
        title="Move up"
        onclick={onMoveUp}
      >
        <Icon name="up" size={16} />
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-icon"
        disabled={index === total - 1}
        aria-label="Move step down"
        title="Move down"
        onclick={onMoveDown}
      >
        <Icon name="down" size={16} />
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-icon"
        disabled={total <= 1}
        aria-label="Remove step"
        title="Remove step"
        onclick={onRemove}
      >
        <Icon name="trash" size={16} />
      </button>
    </div>
  </header>

  <div class="group-grid">
    <div class="col">
      <label class="col-label" for={`ing-${group.id}`}>Ingredients</label>
      <textarea
        id={`ing-${group.id}`}
        class="field area"
        rows="4"
        placeholder="2 tbsp butter, melted"
        value={ingredientText}
        oninput={handleIngredientsInput}
      ></textarea>
    </div>

    <div class="col">
      <label class="col-label" for={`proc-${group.id}`}>Procedure</label>
      <textarea
        id={`proc-${group.id}`}
        class="field area"
        rows="4"
        placeholder="One step per line"
        value={group.procedure}
        oninput={handleProcedureInput}
      ></textarea>

      <GroupTimeControls
        times={group.times}
        onUpdate={(times) => onChange({ ...group, times })}
      />
    </div>
  </div>
</section>

<style>
  .group-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    padding: var(--space-4);
    display: grid;
    gap: var(--space-3);
  }

  .group-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .step-num {
    display: inline-grid;
    place-items: center;
    inline-size: 1.85rem;
    block-size: 1.85rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 0.85rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .title-input {
    flex: 1;
    min-inline-size: 0;
  }

  .group-actions {
    display: flex;
    align-items: center;
  }

  .group-grid {
    display: grid;
    gap: var(--space-3);
  }

  @media (min-width: 720px) {
    .group-grid {
      grid-template-columns: 2fr 3fr;
    }
  }

  .col {
    display: grid;
    gap: 0.45rem;
    align-content: start;
  }

  .col-label {
    font-size: 0.8rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }

  .area {
    resize: vertical;
    min-block-size: 6.5rem;
    line-height: 1.45;
  }
</style>
