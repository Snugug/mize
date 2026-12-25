<script lang="ts">
  /**
   * Step stack rendered in RecipeEditorView when editing an active variant:
   * open-but-disabled inherited base step editors (with edit/skip actions),
   * compact skipped base step cards (with restore action), customized base step
   * editors (with revert action), inserted variant-only step editors, and slim
   * + Insert Step hairlines.
   */
  import { tick } from 'svelte';
  import type { RecipeGroup, RecipeVariant } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import GroupEditor from './GroupEditor.svelte';
  import InheritedGroupCard from './InheritedGroupCard.svelte';

  interface Props {
    baseGroups: RecipeGroup[];
    variant: RecipeVariant;
    revision: number;
    onCustomizeBase: (baseGroup: RecipeGroup) => void;
    onUpdateOverride: (baseGroupId: string, next: RecipeGroup) => void;
    onResetOverride: (baseGroupId: string) => void;
    onSkipBase: (baseGroupId: string) => void;
    onRestoreBase: (baseGroupId: string) => void;
    onInsertStep: (afterGroupId: string | null) => void;
    onUpdateInserted: (groupId: string, next: RecipeGroup) => void;
    onRemoveInserted: (groupId: string) => void;
  }

  const {
    baseGroups,
    variant,
    revision,
    onCustomizeBase,
    onUpdateOverride,
    onResetOverride,
    onSkipBase,
    onRestoreBase,
    onInsertStep,
    onUpdateInserted,
    onRemoveInserted,
  }: Props = $props();

  const skippedSet = $derived(new Set(variant.skippedGroupIds));
  const knownBaseIds = $derived(new Set(baseGroups.map((g) => g.id)));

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

  async function handleCustomize(baseGroup: RecipeGroup): Promise<void> {
    onCustomizeBase(baseGroup);
    await tick();
    document
      .getElementById(`ing-${baseGroup.id}`)
      ?.focus({ preventScroll: true });
  }

  async function handleResetOverride(baseGroupId: string): Promise<void> {
    onResetOverride(baseGroupId);
    await tick();
    document
      .querySelector<HTMLButtonElement>(
        `[data-customize-btn="${CSS.escape(baseGroupId)}"]`,
      )
      ?.focus({ preventScroll: true });
  }

  async function handleSkip(baseGroupId: string): Promise<void> {
    onSkipBase(baseGroupId);
    await tick();
    document
      .querySelector<HTMLButtonElement>(
        `[data-restore-btn="${CSS.escape(baseGroupId)}"]`,
      )
      ?.focus({ preventScroll: true });
  }

  async function handleRestore(baseGroupId: string): Promise<void> {
    onRestoreBase(baseGroupId);
    await tick();
    document
      .querySelector<HTMLButtonElement>(
        `[data-customize-btn="${CSS.escape(baseGroupId)}"]`,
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
  <div class="insert-divider">
    <button
      type="button"
      class="insert-btn"
      onclick={() => onInsertStep(null)}
    >
      <Icon name="plus" size={14} />
      <span>Insert Step</span>
    </button>
  </div>

  {#each leadingInserted as ins (ins.group.id)}
    <GroupEditor
      group={ins.group}
      index={slotIndexMap.get(`ins:${ins.group.id}`) ?? 0}
      total={1}
      syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
      accent="inserted"
      showReorder={false}
      allowRemove
      onChange={(next) => onUpdateInserted(ins.group.id, next)}
      onRemove={() => onRemoveInserted(ins.group.id)}
    />
  {/each}

  {#each baseGroups as baseGroup, idx (baseGroup.id)}
    {#if skippedSet.has(baseGroup.id)}
      <InheritedGroupCard
        group={baseGroup}
        index={baseSlotIndex(baseGroup.id, idx)}
        onRestore={() => handleRestore(baseGroup.id)}
      />
    {:else}
      <GroupEditor
        group={effectiveBaseGroup(baseGroup)}
        index={baseSlotIndex(baseGroup.id, idx)}
        total={baseGroups.length}
        syncKey={`${revision}:${variant.id}:${isBaseOverridden(baseGroup.id) ? 'ov' : 'inh'}:${baseGroup.id}`}
        accent={isBaseOverridden(baseGroup.id) ? 'override' : undefined}
        disabled={!isBaseOverridden(baseGroup.id)}
        showReorder={false}
        allowRemove={false}
        onChange={(next) => {
          if (isBaseOverridden(baseGroup.id)) {
            onUpdateOverride(baseGroup.id, next);
          }
        }}
      >
        {#snippet headerExtra()}
          <div class="variant-step-actions" role="group" aria-label="Step actions">
            {#if isBaseOverridden(baseGroup.id)}
              <button
                type="button"
                class="btn btn-ghost btn-icon variant-act-btn"
                aria-label={`Revert ${baseStepLabel(baseGroup, idx)} to base`}
                title="Revert to base step"
                onclick={() => handleResetOverride(baseGroup.id)}
              >
                <Icon name="reset" size={18} />
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-ghost btn-icon variant-act-btn"
                data-customize-btn={baseGroup.id}
                aria-label={`Customize ${baseStepLabel(baseGroup, idx)}`}
                title="Customize step"
                onclick={() => handleCustomize(baseGroup)}
              >
                <Icon name="edit" size={18} />
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-icon variant-act-btn"
                aria-label={`Skip ${baseStepLabel(baseGroup, idx)}`}
                title="Skip step"
                onclick={() => handleSkip(baseGroup.id)}
              >
                <Icon name="eye-off" size={18} />
              </button>
            {/if}
          </div>
        {/snippet}
      </GroupEditor>
    {/if}

    {#each insertedAfter(baseGroup.id) as ins (ins.group.id)}
      <GroupEditor
        group={ins.group}
        index={slotIndexMap.get(`ins:${ins.group.id}`) ?? idx + 1}
        total={1}
        syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
        accent="inserted"
        showReorder={false}
        allowRemove
        onChange={(next) => onUpdateInserted(ins.group.id, next)}
        onRemove={() => onRemoveInserted(ins.group.id)}
      />
    {/each}

    {#if idx < baseGroups.length - 1}
      <div class="insert-divider">
        <button
          type="button"
          class="insert-btn"
          onclick={() => onInsertStep(baseGroup.id)}
        >
          <Icon name="plus" size={14} />
          <span>Insert Step</span>
        </button>
      </div>
    {/if}
  {/each}

  {#each orphanedInserted as ins (ins.group.id)}
    <GroupEditor
      group={ins.group}
      index={slotIndexMap.get(`ins:${ins.group.id}`) ?? baseGroups.length}
      total={1}
      syncKey={`${revision}:${variant.id}:ins:${ins.group.id}`}
      accent="inserted"
      showReorder={false}
      allowRemove
      onChange={(next) => onUpdateInserted(ins.group.id, next)}
      onRemove={() => onRemoveInserted(ins.group.id)}
    />
  {/each}
</div>

<style>
  .variant-steps {
    display: grid;
    gap: var(--space-3);
  }

  .insert-divider {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .insert-divider::before,
  .insert-divider::after {
    content: '';
    flex: 1;
    border-block-start: 1px dashed var(--border);
  }

  .insert-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-block-size: 1.9rem;
    padding: 0.15rem 0.65rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.78rem;
    font-weight: var(--font-body-bold-weight);
    line-height: 1;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .insert-btn:hover {
    background: var(--surface-bright);
    border-style: solid;
    border-color: var(--accent);
    color: var(--accent);
  }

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

  @media (max-width: 520px) {
    .variant-step-actions {
      margin-inline-start: auto;
    }
  }
</style>
