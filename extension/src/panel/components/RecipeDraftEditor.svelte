<script lang="ts">
  /**
   * Side panel recipe draft editor directly reusing Mize's RecipeMetaForm & GroupEditor
   * so fields, order, labels, colors, and photo controls match RecipeEditorView 1:1.
   */
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import type { Difficulty, RecipeGroup } from '$lib/types';
  import type { ExtensionDraft } from '../draft';

  interface Props {
    draft: ExtensionDraft;
    photoDisplayUrl: string | null;
    photoIndex: number;
    photoTotal: number;
    onPrevPhoto: () => void;
    onNextPhoto: () => void;
    onPhotoFile: (file: File) => void;
    onRemovePhoto: () => void;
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
    photoDisplayUrl,
    photoIndex,
    photoTotal,
    onPrevPhoto,
    onNextPhoto,
    onPhotoFile,
    onRemovePhoto,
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

<div class="editor">
  <RecipeMetaForm
    name={draft.name}
    source={draft.source}
    yieldInput={draft.yieldInput}
    difficulty={draft.difficulty}
    equipmentInput={draft.equipmentInput}
    previewUrl={photoDisplayUrl ?? undefined}
    {photoIndex}
    {photoTotal}
    {onPrevPhoto}
    {onNextPhoto}
    {onName}
    {onSource}
    {onYield}
    {onDifficulty}
    {onEquipment}
    {onPhotoFile}
    {onRemovePhoto}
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
  </div>

  <div class="bottom-bar">
    <button type="button" class="btn" onclick={onAddGroup}>
      <Icon name="plus" size={18} />
      <span>Add Step</span>
    </button>
  </div>
</div>

<style>
  .editor {
    --ctrl-h: 2.5rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    padding: 0.75rem;
  }

  @media (max-width: 719px), (hover: none) and (pointer: coarse) {
    .editor {
      --ctrl-h: 2.75rem;
    }
  }

  .groups-stack {
    display: grid;
    gap: var(--space-4);
  }

  .bottom-bar {
    display: flex;
    align-items: center;
  }
</style>
