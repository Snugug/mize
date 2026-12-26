<script lang="ts">
  /**
   * Collapsible Sub-Recipe step editor card:
   * - Real GroupEditorHead (optional custom title, Optional checkbox, reorder/remove or VariantStepActions)
   * - Searchable Sub-Recipe & Variant picker trigger (scales to any cookbook size)
   * - Real Mize ScaleBar (numeric multiplier + live target yield)
   * - Native <details>/<summary> for read-only step preview
   */
  import type { Snippet } from 'svelte';
  import {
    formatProcedureText,
    formatTotalTime,
    scaleIngredient,
    scaleYield,
    splitProcedureLines,
  } from '$lib/nlp';
  import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
  import type { RecipeGroup, RecipeRecord } from '$lib/types';
  import GroupEditorHead from './GroupEditorHead.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import ScaleBar from '$components/ui/ScaleBar.svelte';
  import './sub-step-editor.css';

  interface Props {
    group: RecipeGroup;
    index: number;
    total: number;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    disabled?: boolean;
    accent?: 'override' | 'inserted';
    showReorder?: boolean;
    allowRemove?: boolean;
    headerExtra?: Snippet;
    onChange: (next: RecipeGroup) => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    onRemove?: () => void;
    onRequestPick: () => void;
    onOpenSource: (recipeId: string, variantId?: string) => void;
  }

  const {
    group,
    index,
    total,
    recipeMap,
    disabled = false,
    accent,
    showReorder = true,
    allowRemove = false,
    headerExtra,
    onChange,
    onMoveUp,
    onMoveDown,
    onRemove,
    onRequestPick,
    onOpenSource,
  }: Props = $props();

  const ref = $derived(group.subRecipe!);
  const scale = $derived(ref.scale ?? 1);
  const target = $derived(recipeMap.get(ref.recipeId));
  const resolved = $derived(
    target
      ? resolveRecipeWithSubRecipes(target, recipeMap, {
          variantId: ref.variantId,
          parentScale: scale,
        })
      : undefined,
  );
  const resolvedSteps = $derived(
    resolved
      ? resolved.allBlocks.flatMap((b) =>
          b.kind === 'inline'
            ? [{ id: b.group.id, group: b.group, scale: b.effectiveScale }]
            : b.subSteps.map((s) => ({
                id: s.scopedId,
                group: s.group,
                scale: s.effectiveScale,
              })),
        )
      : [],
  );
  const totalTime = $derived(
    resolved ? formatTotalTime(resolved.activeRecipe.groups) : undefined,
  );
  const yieldText = $derived(
    resolved ? scaleYield(resolved.activeRecipe.yield, scale) : undefined,
  );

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
    'sub-ed-card',
    disabled && 'is-disabled',
    accent === 'override' && 'accent-override',
    accent === 'inserted' && 'accent-inserted',
  ]}
  aria-label={`Sub-recipe step ${index + 1}`}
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

  <div class="sub-ed-ref-bar">
    <div class="sub-ed-target-group">
      <button
        type="button"
        class="sub-ed-pick-btn"
        {disabled}
        aria-label="Choose sub-recipe"
        title="Choose sub-recipe"
        onclick={onRequestPick}
      >
        <span class="sub-ed-pick-name">
          {resolved?.displayName ?? 'Select sub-recipe…'}
        </span>
        <Icon name="search" size={16} />
      </button>

      {#if target && resolved}
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          aria-label={`Open ${resolved.displayName}`}
          title={`Open ${resolved.displayName}`}
          onclick={() => onOpenSource(target.id, ref.variantId)}
        >
          <Icon name="link" size={17} />
        </button>
      {/if}
    </div>

    {#if resolved}
      <div class="sub-ed-ref-controls">
        <ScaleBar
          {scale}
          yieldSpec={resolved.activeRecipe.yield}
          {disabled}
          onChange={(next) => {
            if (!disabled) {
              onChange({ ...group, subRecipe: { ...ref, scale: next } });
            }
          }}
        />
      </div>
    {/if}
  </div>

  {#if resolved && resolvedSteps.length > 0}
    <details class="sub-ed-details">
      <summary class="sub-ed-summary tabular">
        <span class="sub-ed-chev" aria-hidden="true">
          <Icon name="right" size={16} />
        </span>
        <span>
          {resolvedSteps.length}
          {resolvedSteps.length === 1 ? 'step' : 'steps'}
          {#if yieldText}· {yieldText}{/if}
          {#if totalTime}· {totalTime}{/if}
        </span>
      </summary>

      <div class="sub-ed-preview">
        {#each resolvedSteps as step (step.id)}
          <div class="sub-ed-step">
            {#if resolvedSteps.length > 1 && step.group.title}
              <div class="sub-ed-step-title">{step.group.title}</div>
            {/if}
            <div class="sub-ed-cols">
              <div class="sub-ed-col sub-ed-col-ing">
                <ul class="sub-ed-list">
                  {#each step.group.ingredients as ing (ing.id)}
                    <li>{scaleIngredient(ing, step.scale).fullText}</li>
                  {/each}
                </ul>
              </div>
              <div class="sub-ed-col">
                <ul class="sub-ed-list">
                  {#each splitProcedureLines(step.group.procedure) as line, i (`${step.id}:${i}`)}
                    <li>{formatProcedureText(line)}</li>
                  {/each}
                </ul>
              </div>
            </div>
          </div>
        {/each}
      </div>
    </details>
  {/if}
</section>
