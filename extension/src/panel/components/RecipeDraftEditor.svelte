<script lang="ts">
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { Difficulty, RecipeGroup } from '$lib/types';
  import type { ExtensionDraft } from '../draft';
  import DishPhotoPicker from './DishPhotoPicker.svelte';
  import RecipeMetaEditor from './RecipeMetaEditor.svelte';

  interface Props {
    draft: ExtensionDraft;
    photoPreviewUrl: string | null;
    photoLoading: boolean;
    photoRemoved: boolean;
    photoIndex: number;
    photoTotal: number;
    onPrevPhoto: () => void;
    onNextPhoto: () => void;
    onTogglePhotoRemove: () => void;
    onName: (v: string) => void;
    onYield: (v: string) => void;
    onDifficulty: (v: Difficulty) => void;
    onEquipment: (v: string) => void;
    onSource: (v: string) => void;
    onUpdateGroup: (index: number, next: RecipeGroup) => void;
    onMoveGroup: (index: number, delta: -1 | 1) => void;
    onRemoveGroup: (index: number) => void;
    onAddGroup: () => void;
  }

  const {
    draft,
    photoPreviewUrl,
    photoLoading,
    photoRemoved,
    photoIndex,
    photoTotal,
    onPrevPhoto,
    onNextPhoto,
    onTogglePhotoRemove,
    onName,
    onYield,
    onDifficulty,
    onEquipment,
    onSource,
    onUpdateGroup,
    onMoveGroup,
    onRemoveGroup,
    onAddGroup,
  }: Props = $props();
</script>

<div class="editor-stack">
  <DishPhotoPicker
    previewUrl={photoPreviewUrl}
    loading={photoLoading}
    removed={photoRemoved}
    index={photoIndex}
    total={photoTotal}
    recipeName={draft.name}
    onPrev={onPrevPhoto}
    onNext={onNextPhoto}
    onToggleRemove={onTogglePhotoRemove}
  />

  <RecipeMetaEditor
    name={draft.name}
    yieldInput={draft.yieldInput}
    difficulty={draft.difficulty}
    equipmentInput={draft.equipmentInput}
    source={draft.source}
    {onName}
    {onYield}
    {onDifficulty}
    {onEquipment}
    {onSource}
  />

  <div class="groups-stack">
    {#each draft.groups as group, i (group.id)}
      <GroupEditor
        {group}
        index={i}
        total={draft.groups.length}
        onChange={(next) => onUpdateGroup(i, next)}
        onMoveUp={() => onMoveGroup(i, -1)}
        onMoveDown={() => onMoveGroup(i, 1)}
        onRemove={() => onRemoveGroup(i)}
      />
    {/each}

    <button type="button" class="btn add-group-btn" onclick={onAddGroup}>
      <Icon name="plus" size={18} />
      <span>Add step</span>
    </button>
  </div>
</div>

<style>
  .editor-stack {
    display: grid;
    gap: 0.75rem;
    padding: 0.75rem;
  }

  .groups-stack {
    display: grid;
    gap: 0.75rem;
  }

  .add-group-btn {
    inline-size: 100%;
    border-style: dashed;
  }
</style>
