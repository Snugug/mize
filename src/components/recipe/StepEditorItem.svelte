<script lang="ts">
  /**
   * Renders either SubRecipeStepEditor (when group.subRecipe is set) or GroupEditor.
   * Shared by Base steps and VariantStepsEditor so both stay 100% consistent.
   */
  import type { Snippet } from 'svelte';
  import type { RecipeGroup, RecipeRecord } from '$lib/types';
  import GroupEditor from './GroupEditor.svelte';
  import SubRecipeStepEditor from './SubRecipeStepEditor.svelte';

  interface Props {
    group: RecipeGroup;
    index: number;
    total: number;
    syncKey: string;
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
    onRequestPickSubRecipe: () => void;
    onOpenSubRecipe: (recipeId: string, variantId?: string) => void;
  }

  const {
    group,
    index,
    total,
    syncKey,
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
    onRequestPickSubRecipe,
    onOpenSubRecipe,
  }: Props = $props();
</script>

{#if group.subRecipe}
  <SubRecipeStepEditor
    {group}
    {index}
    {total}
    {recipeMap}
    {disabled}
    {accent}
    {showReorder}
    {allowRemove}
    {headerExtra}
    {onChange}
    {onMoveUp}
    {onMoveDown}
    {onRemove}
    onRequestPick={onRequestPickSubRecipe}
    onOpenSource={onOpenSubRecipe}
  />
{:else}
  <GroupEditor
    {group}
    {index}
    {total}
    {syncKey}
    {disabled}
    {accent}
    {showReorder}
    {allowRemove}
    {headerExtra}
    {onChange}
    {onMoveUp}
    {onMoveDown}
    {onRemove}
  />
{/if}
