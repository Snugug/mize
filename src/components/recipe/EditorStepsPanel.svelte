<script lang="ts">
  /**
   * Renders the active recipe editor step stack (Base or active Variant) using
   * unified StepInsertDivider hairlines (top, between steps, and bottom) plus
   * the recipe delete confirmation bar.
   */
  import type { RecipeGroup, RecipeRecord, RecipeVariant } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import StepEditorItem from './StepEditorItem.svelte';
  import StepInsertDivider from './StepInsertDivider.svelte';
  import VariantStepsEditor from './VariantStepsEditor.svelte';

  interface Props {
    recipeId?: string;
    groups: RecipeGroup[];
    activeVariant?: RecipeVariant;
    revision: number;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onUpdateGroup: (idx: number, next: RecipeGroup) => void;
    onMoveGroup: (from: number, to: number) => void;
    onRemoveGroup: (idx: number) => void;
    onInsertGroupAt: (index: number) => void;
    onCustomizeBase: (variantId: string, group: RecipeGroup) => void;
    onUpdateOverride: (variantId: string, gid: string, next: RecipeGroup) => void;
    onResetOverride: (variantId: string, gid: string) => void;
    onSkipBase: (variantId: string, gid: string) => void;
    onRestoreBase: (variantId: string, gid: string) => void;
    onInsertVariantStep: (variantId: string, afterId: string | null) => void;
    onUpdateInserted: (variantId: string, gid: string, next: RecipeGroup) => void;
    onRemoveInserted: (variantId: string, gid: string) => void;
    onRequestInsertBaseSubRecipe: (index: number) => void;
    onRequestInsertVariantSubRecipe: (
      variantId: string,
      afterId: string | null,
    ) => void;
    onRequestPickBase: (idx: number) => void;
    onRequestPickOverride: (variantId: string, baseGroupId: string) => void;
    onRequestPickInserted: (variantId: string, groupId: string) => void;
    onOpenSubRecipe: (recipeId: string, variantId?: string) => void;
    onDelete?: () => void;
  }

  const {
    recipeId,
    groups,
    activeVariant,
    revision,
    recipeMap,
    onUpdateGroup,
    onMoveGroup,
    onRemoveGroup,
    onInsertGroupAt,
    onCustomizeBase,
    onUpdateOverride,
    onResetOverride,
    onSkipBase,
    onRestoreBase,
    onInsertVariantStep,
    onUpdateInserted,
    onRemoveInserted,
    onRequestInsertBaseSubRecipe,
    onRequestInsertVariantSubRecipe,
    onRequestPickBase,
    onRequestPickOverride,
    onRequestPickInserted,
    onOpenSubRecipe,
    onDelete,
  }: Props = $props();

  let confirmingDelete = $state(false);
</script>

{#key `${revision}:${activeVariant?.id ?? 'base'}`}
  {#if activeVariant}
    <VariantStepsEditor
      baseGroups={groups}
      variant={activeVariant}
      {revision}
      {recipeMap}
      onCustomizeBase={(g) => onCustomizeBase(activeVariant.id, g)}
      onUpdateOverride={(gid, next) =>
        onUpdateOverride(activeVariant.id, gid, next)}
      onResetOverride={(gid) => onResetOverride(activeVariant.id, gid)}
      onSkipBase={(gid) => onSkipBase(activeVariant.id, gid)}
      onRestoreBase={(gid) => onRestoreBase(activeVariant.id, gid)}
      onInsertStep={(afterId) =>
        onInsertVariantStep(activeVariant.id, afterId)}
      onRequestInsertSubRecipe={(afterId) =>
        onRequestInsertVariantSubRecipe(activeVariant.id, afterId)}
      onUpdateInserted={(gid, next) =>
        onUpdateInserted(activeVariant.id, gid, next)}
      onRemoveInserted={(gid) => onRemoveInserted(activeVariant.id, gid)}
      onRequestPickOverride={(baseGroupId) =>
        onRequestPickOverride(activeVariant.id, baseGroupId)}
      onRequestPickInserted={(groupId) =>
        onRequestPickInserted(activeVariant.id, groupId)}
      {onOpenSubRecipe}
    />
  {:else}
    <div class="groups-stack">
      <StepInsertDivider
        onStep={() => onInsertGroupAt(0)}
        onSubRecipe={() => onRequestInsertBaseSubRecipe(0)}
      />

      {#each groups as group, idx (group.id)}
        <StepEditorItem
          {group}
          index={idx}
          total={groups.length}
          syncKey={`${revision}:base:${group.id}`}
          {recipeMap}
          onChange={(next) => onUpdateGroup(idx, next)}
          onMoveUp={() => onMoveGroup(idx, idx - 1)}
          onMoveDown={() => onMoveGroup(idx, idx + 1)}
          onRemove={() => onRemoveGroup(idx)}
          onRequestPickSubRecipe={() => onRequestPickBase(idx)}
          {onOpenSubRecipe}
        />

        {#if idx < groups.length - 1}
          <StepInsertDivider
            onStep={() => onInsertGroupAt(idx + 1)}
            onSubRecipe={() => onRequestInsertBaseSubRecipe(idx + 1)}
          />
        {/if}
      {/each}

      <StepInsertDivider
        mode="add"
        onStep={() => onInsertGroupAt(groups.length)}
        onSubRecipe={() => onRequestInsertBaseSubRecipe(groups.length)}
      />
    </div>
  {/if}
{/key}

{#if recipeId && onDelete}
  <div class="bottom-bar">
    <div class="danger-slot">
      {#if confirmingDelete}
        <button type="button" class="btn btn-danger btn-sm" onclick={onDelete}>
          Confirm Delete
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onclick={() => (confirmingDelete = false)}
        >
          Keep
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-discard btn-sm"
          onclick={() => (confirmingDelete = true)}
        >
          <Icon name="trash" size={16} />
          <span>Delete</span>
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .groups-stack {
    display: grid;
    gap: var(--space-3);
  }

  .bottom-bar {
    display: flex;
    justify-content: flex-end;
  }

  .danger-slot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-inline-size: 13rem;
    gap: 0.35rem;
  }

  .btn-discard {
    background: transparent;
    border-color: transparent;
    color: var(--danger);
  }

  .btn-discard:hover:not(:disabled) {
    background: var(--surface-bright);
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
