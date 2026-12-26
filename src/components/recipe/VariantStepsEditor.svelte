<script lang="ts">
  /**
   * Step stack rendered in RecipeEditorView when editing an active variant:
   * open-but-disabled inherited base step editors (with edit/lock & skip/revert actions),
   * compact skipped base step cards (with restore action), inserted variant-only step
   * editors, and centered Step/Sub-Recipe insert hairlines (top, between, and bottom).
   */
  import { tick } from 'svelte';
  import { isOverrideEquivalentToBase } from '$lib/state/recipe-editor-variants';
  import type { RecipeGroup, RecipeRecord, RecipeVariant } from '$lib/types';
  import InheritedGroupCard from './InheritedGroupCard.svelte';
  import StepEditorItem from './StepEditorItem.svelte';
  import StepInsertDivider from './StepInsertDivider.svelte';
  import VariantStepActions, {
    type VariantStepEditState,
  } from './VariantStepActions.svelte';

  interface Props {
    baseGroups: RecipeGroup[];
    variant: RecipeVariant;
    revision: number;
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    onCustomizeBase: (baseGroup: RecipeGroup) => void;
    onUpdateOverride: (baseGroupId: string, next: RecipeGroup) => void;
    onResetOverride: (baseGroupId: string) => void;
    onSkipBase: (baseGroupId: string) => void;
    onRestoreBase: (baseGroupId: string) => void;
    onInsertStep: (afterGroupId: string | null) => void;
    onRequestInsertSubRecipe: (afterGroupId: string | null) => void;
    onUpdateInserted: (groupId: string, next: RecipeGroup) => void;
    onRemoveInserted: (groupId: string) => void;
    onRequestPickOverride: (baseGroupId: string) => void;
    onRequestPickInserted: (groupId: string) => void;
    onOpenSubRecipe: (recipeId: string, variantId?: string) => void;
  }

  const {
    baseGroups,
    variant,
    revision,
    recipeMap,
    onCustomizeBase,
    onUpdateOverride,
    onResetOverride,
    onSkipBase,
    onRestoreBase,
    onInsertStep,
    onRequestInsertSubRecipe,
    onUpdateInserted,
    onRemoveInserted,
    onRequestPickOverride,
    onRequestPickInserted,
    onOpenSubRecipe,
  }: Props = $props();

  let liveStatus = $state('');

  const skippedSet = $derived(new Set(variant.skippedGroupIds));
  const knownBaseIds = $derived(new Set(baseGroups.map((g) => g.id)));
  const lastBaseId = $derived(baseGroups.at(-1)?.id ?? null);

  const leadingInserted = $derived(
    variant.insertedGroups.filter((ins) => ins.afterGroupId === null),
  );

  const orphanedInserted = $derived(
    variant.insertedGroups.filter(
      (ins) => ins.afterGroupId !== null && !knownBaseIds.has(ins.afterGroupId),
    ),
  );

  function insertedAfter(baseGroupId: string) {
    return variant.insertedGroups.filter(
      (ins) => ins.afterGroupId === baseGroupId,
    );
  }

  function baseSlotIndex(baseGroupId: string, fallback: number): number {
    return slotIndexMap.get(`base:${baseGroupId}`) ?? fallback;
  }

  function isBaseOverridden(baseGroupId: string): boolean {
    return (
      !skippedSet.has(baseGroupId) &&
      Object.hasOwn(variant.overrides, baseGroupId)
    );
  }

  function baseStepState(baseGroup: RecipeGroup): VariantStepEditState {
    if (!isBaseOverridden(baseGroup.id)) return 'locked';
    return isOverrideEquivalentToBase(
      variant.overrides[baseGroup.id],
      baseGroup,
    )
      ? 'unlocked'
      : 'modified';
  }

  function effectiveBaseGroup(baseGroup: RecipeGroup): RecipeGroup {
    return isBaseOverridden(baseGroup.id)
      ? { id: baseGroup.id, ...variant.overrides[baseGroup.id] }
      : baseGroup;
  }

  function baseStepLabel(baseGroup: RecipeGroup, fallback: number): string {
    return (
      effectiveBaseGroup(baseGroup).title?.trim() ||
      `Step ${baseSlotIndex(baseGroup.id, fallback) + 1}`
    );
  }

  function announce(message: string): void {
    liveStatus = '';
    queueMicrotask(() => {
      liveStatus = message;
    });
  }

  function handleCycleStepState(baseGroup: RecipeGroup, fallback: number): void {
    const label = baseStepLabel(baseGroup, fallback);
    const current = baseStepState(baseGroup);
    if (current === 'locked') {
      onCustomizeBase(baseGroup);
      announce(`${label} unlocked for editing`);
    } else if (current === 'unlocked') {
      onResetOverride(baseGroup.id);
      announce(`${label} locked to base recipe`);
    } else {
      onResetOverride(baseGroup.id);
      announce(`${label} reset to base recipe and locked`);
    }
  }

  async function handleSkip(baseGroup: RecipeGroup, fallback: number): Promise<void> {
    const label = baseStepLabel(baseGroup, fallback);
    onSkipBase(baseGroup.id);
    announce(`${label} skipped`);
    await tick();
    document
      .querySelector<HTMLButtonElement>(
        `[data-restore-btn="${CSS.escape(baseGroup.id)}"]`,
      )
      ?.focus({ preventScroll: true });
  }

  async function handleRestore(baseGroup: RecipeGroup, fallback: number): Promise<void> {
    const label = baseStepLabel(baseGroup, fallback);
    onRestoreBase(baseGroup.id);
    announce(`${label} restored`);
    await tick();
    document
      .querySelector<HTMLButtonElement>(
        `[data-step-state-btn="${CSS.escape(baseGroup.id)}"]`,
      )
      ?.focus({ preventScroll: true });
  }

  const slotIndexMap = $derived.by(() => {
    const map = new Map<string, number>();
    let n = 0;
    for (const ins of leadingInserted) map.set(`ins:${ins.group.id}`, n++);
    for (const bg of baseGroups) {
      map.set(`base:${bg.id}`, n++);
      for (const ins of variant.insertedGroups) {
        if (ins.afterGroupId === bg.id) map.set(`ins:${ins.group.id}`, n++);
      }
    }
    for (const ins of orphanedInserted) map.set(`ins:${ins.group.id}`, n++);
    return map;
  });
</script>

<div class="variant-steps">
  <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
    {liveStatus}
  </div>

  <StepInsertDivider
    onStep={() => onInsertStep(null)}
    onSubRecipe={() => onRequestInsertSubRecipe(null)}
  />

  {#each leadingInserted as ins (ins.group.id)}
    <StepEditorItem
      group={ins.group}
      index={slotIndexMap.get(`ins:${ins.group.id}`) ?? 0}
      total={1}
      syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
      {recipeMap}
      accent="inserted"
      showReorder={false}
      allowRemove
      onChange={(next) => onUpdateInserted(ins.group.id, next)}
      onRemove={() => onRemoveInserted(ins.group.id)}
      onRequestPickSubRecipe={() => onRequestPickInserted(ins.group.id)}
      {onOpenSubRecipe}
    />
  {/each}

  {#each baseGroups as baseGroup, idx (baseGroup.id)}
    {#if skippedSet.has(baseGroup.id)}
      <InheritedGroupCard
        group={baseGroup}
        index={baseSlotIndex(baseGroup.id, idx)}
        onRestore={() => handleRestore(baseGroup, idx)}
      />
    {:else}
      <StepEditorItem
        group={effectiveBaseGroup(baseGroup)}
        index={baseSlotIndex(baseGroup.id, idx)}
        total={baseGroups.length}
        syncKey={`${revision}:${variant.id}:${isBaseOverridden(baseGroup.id) ? 'ov' : 'inh'}:${baseGroup.id}`}
        {recipeMap}
        accent={isBaseOverridden(baseGroup.id) ? 'override' : undefined}
        disabled={!isBaseOverridden(baseGroup.id)}
        showReorder={false}
        allowRemove={false}
        onChange={(next) => {
          if (isBaseOverridden(baseGroup.id)) {
            onUpdateOverride(baseGroup.id, next);
          }
        }}
        onRequestPickSubRecipe={() => onRequestPickOverride(baseGroup.id)}
        {onOpenSubRecipe}
      >
        {#snippet headerExtra()}
          <VariantStepActions
            groupId={baseGroup.id}
            stepLabel={baseStepLabel(baseGroup, idx)}
            state={baseStepState(baseGroup)}
            onCycleState={() => handleCycleStepState(baseGroup, idx)}
            onSkip={() => handleSkip(baseGroup, idx)}
          />
        {/snippet}
      </StepEditorItem>
    {/if}

    {#each insertedAfter(baseGroup.id) as ins (ins.group.id)}
      <StepEditorItem
        group={ins.group}
        index={slotIndexMap.get(`ins:${ins.group.id}`) ?? idx + 1}
        total={1}
        syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
        {recipeMap}
        accent="inserted"
        showReorder={false}
        allowRemove
        onChange={(next) => onUpdateInserted(ins.group.id, next)}
        onRemove={() => onRemoveInserted(ins.group.id)}
        onRequestPickSubRecipe={() => onRequestPickInserted(ins.group.id)}
        {onOpenSubRecipe}
      />
    {/each}

    {#if idx < baseGroups.length - 1}
      <StepInsertDivider
        onStep={() => onInsertStep(baseGroup.id)}
        onSubRecipe={() => onRequestInsertSubRecipe(baseGroup.id)}
      />
    {/if}
  {/each}

  {#each orphanedInserted as ins (ins.group.id)}
    <StepEditorItem
      group={ins.group}
      index={slotIndexMap.get(`ins:${ins.group.id}`) ?? baseGroups.length}
      total={1}
      syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
      {recipeMap}
      accent="inserted"
      showReorder={false}
      allowRemove
      onChange={(next) => onUpdateInserted(ins.group.id, next)}
      onRemove={() => onRemoveInserted(ins.group.id)}
      onRequestPickSubRecipe={() => onRequestPickInserted(ins.group.id)}
      {onOpenSubRecipe}
    />
  {/each}

  <StepInsertDivider
    mode="add"
    onStep={() => onInsertStep(lastBaseId)}
    onSubRecipe={() => onRequestInsertSubRecipe(lastBaseId)}
  />
</div>

<style>
  .variant-steps {
    display: grid;
    gap: var(--space-3);
  }
</style>
