<script lang="ts">
  import { onDestroy } from 'svelte';
  import { getImageFileFromDataTransfer } from '$lib/media/image-transfer';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
  import { buildRecipeDetailUrl } from '$lib/state/recipe-view-helpers';
  import { navigate } from '$lib/state/router.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import GroupEditor from '$components/recipe/GroupEditor.svelte';
  import RecipeEditorHeader from '$components/recipe/RecipeEditorHeader.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';
  import VariantDialogs from '$components/recipe/VariantDialogs.svelte';
  import VariantEditorBar from '$components/recipe/VariantEditorBar.svelte';
  import VariantStepsEditor from '$components/recipe/VariantStepsEditor.svelte';
  import ImportRecipeDialog from '$components/import/ImportRecipeDialog.svelte';

  interface Props {
    recipeId?: string;
    initialVariantId?: string;
  }

  const { recipeId, initialVariantId }: Props = $props();

  const editor = new RecipeEditorController();
  let confirmingDelete = $state(false);
  let importOpen = $state(false);
  let addVariantOpen = $state(false);
  let variantSettingsOpen = $state(false);

  $effect(() => {
    void cookbook.ready;
    editor.load(recipeId, initialVariantId);
  });

  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') editor.flush();
  };
  const onPageHide = (): void => editor.flush();
  const onWindowPaste = (e: ClipboardEvent): void => {
    if (importOpen || e.defaultPrevented) return;
    const file = getImageFileFromDataTransfer(e.clipboardData);
    if (!file) return;
    const target = e.target;
    const inTextField = Boolean(
      target instanceof Element &&
        target.closest(
          'input[type="text"], input[type="url"], input[type="search"], textarea, [contenteditable="true"]',
        ),
    );
    const hasPlainText = Boolean(e.clipboardData?.getData('text/plain')?.trim());
    if (inTextField && hasPlainText) return;
    e.preventDefault();
    void editor.setPhotoFile(file);
  };

  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('paste', onWindowPaste);
  }

  onDestroy(() => {
    editor.flush();
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('paste', onWindowPaste);
    }
  });

  const previewUrl = $derived(
    editor.imageHash ? cookbook.imageUrls[editor.imageHash] : undefined,
  );

  const headingText = $derived(
    editor.name.trim() || (recipeId ? 'Edit Recipe' : 'New Recipe'),
  );

  const activeVariant = $derived(
    editor.activeVariantId
      ? editor.variants.find((v) => v.id === editor.activeVariantId)
      : undefined,
  );

  const existingEquipment = $derived.by(() => {
    const seen = new Map<string, string>();
    const add = (list?: readonly string[]) => {
      if (!list) return;
      for (const eq of list) {
        const key = eq.trim().toLowerCase();
        if (key && !seen.has(key)) seen.set(key, eq.trim());
      }
    };
    for (const r of cookbook.recipes) {
      add(r.equipment);
      for (const v of r.variants ?? []) add(v.equipment);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  });

  const canSave = $derived(
    Boolean(editor.name.trim()) &&
      !editor.saving &&
      (editor.hasActiveDraft || !recipeId),
  );

  async function handleExit(): Promise<void> {
    if (editor.hasActiveDraft) {
      await editor.discardDraft();
    }
    if (!recipeId) {
      navigate('/');
      return;
    }
    const saved = cookbook.recipes.find((r) => r.id === recipeId);
    const validVariantId =
      editor.activeVariantId &&
      saved?.variants?.some((v) => v.id === editor.activeVariantId)
        ? editor.activeVariantId
        : undefined;
    navigate(buildRecipeDetailUrl(recipeId, { variantId: validVariantId }));
  }

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const id = await editor.commitSave();
    if (!id) return;
    const validVariantId =
      editor.activeVariantId &&
      editor.variants.some((v) => v.id === editor.activeVariantId)
        ? editor.activeVariantId
        : undefined;
    navigate(buildRecipeDetailUrl(id, { variantId: validVariantId }));
  }

  async function handleDelete(): Promise<void> {
    if (await editor.deleteCurrent()) {
      navigate('/');
    }
  }
</script>

<form class="editor" onsubmit={handleSubmit}>
  <RecipeEditorHeader
    {headingText}
    hasActiveDraft={editor.hasActiveDraft}
    {canSave}
    canImport={editor.hydrated}
    onImport={() => (importOpen = true)}
    onExit={handleExit}
  />

  <RecipeMetaForm
    name={editor.name}
    source={editor.source}
    yieldInput={editor.yieldInput}
    difficulty={editor.difficulty}
    equipmentInput={editor.equipmentInput}
    {previewUrl}
    onName={(v) => {
      editor.name = v;
      editor.markDirty();
    }}
    onSource={(v) => {
      editor.source = v;
      editor.markDirty();
    }}
    onYield={(v) => {
      editor.yieldInput = v;
      editor.markDirty();
    }}
    onDifficulty={(v) => {
      editor.difficulty = v;
      editor.markDirty();
    }}
    onEquipment={(v) => {
      editor.equipmentInput = v;
      editor.markDirty();
    }}
    onPhotoFile={(file) => editor.setPhotoFile(file)}
    onRemovePhoto={() => {
      editor.imageHash = undefined;
      editor.markDirty();
    }}
  />

  <VariantEditorBar
    baseName={editor.name}
    variants={editor.variants}
    activeVariantId={editor.activeVariantId ?? null}
    onSelect={(id) => editor.selectVariant(id ?? undefined)}
    onOpenAdd={() => (addVariantOpen = true)}
    onOpenSettings={() => (variantSettingsOpen = true)}
  />

  {#key `${editor.revision}:${editor.activeVariantId ?? 'base'}`}
    {#if activeVariant}
      <VariantStepsEditor
        baseGroups={editor.groups}
        variant={activeVariant}
        revision={editor.revision}
        onCustomizeBase={(g) => editor.customizeBaseStep(activeVariant.id, g)}
        onUpdateOverride={(gid, next) =>
          editor.updateVariantOverride(activeVariant.id, gid, next)}
        onResetOverride={(gid) =>
          editor.resetVariantOverride(activeVariant.id, gid)}
        onSkipBase={(gid) => editor.skipBaseStep(activeVariant.id, gid)}
        onRestoreBase={(gid) => editor.restoreBaseStep(activeVariant.id, gid)}
        onInsertStep={(afterId) =>
          editor.insertVariantStep(activeVariant.id, afterId)}
        onUpdateInserted={(gid, next) =>
          editor.updateInsertedStep(activeVariant.id, gid, next)}
        onRemoveInserted={(gid) =>
          editor.removeInsertedStep(activeVariant.id, gid)}
      />
    {:else}
      <div class="groups-stack">
        {#each editor.groups as group, idx (group.id)}
          <GroupEditor
            {group}
            index={idx}
            total={editor.groups.length}
            syncKey={`${editor.revision}:base:${group.id}`}
            onChange={(next) => editor.updateGroup(idx, next)}
            onMoveUp={() => editor.moveGroup(idx, idx - 1)}
            onMoveDown={() => editor.moveGroup(idx, idx + 1)}
            onRemove={() => editor.removeGroup(idx)}
          />
        {/each}
      </div>
    {/if}
  {/key}

  <div class="bottom-bar">
    <button type="button" class="btn" onclick={() => editor.addStep()}>
      <Icon name="plus" size={18} />
      <span>Add Step</span>
    </button>

    {#if recipeId}
      <div class="danger-slot">
        {#if confirmingDelete}
          <button type="button" class="btn btn-danger btn-sm" onclick={handleDelete}>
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
    {/if}
  </div>
</form>

<!-- Rendered outside <form class="editor"> so modal forms are never nested -->
<VariantDialogs
  addOpen={addVariantOpen}
  settingsOpen={variantSettingsOpen}
  {activeVariant}
  onCloseAdd={() => (addVariantOpen = false)}
  onCloseSettings={() => (variantSettingsOpen = false)}
  onCreate={(name, equip) => editor.createVariant(name, equip)}
  onRename={(vid, name) => editor.renameVariant(vid, name)}
  onEquipment={(vid, equip) => editor.setVariantEquipment(vid, equip)}
  onDelete={(vid) => editor.deleteVariant(vid)}
/>

<ImportRecipeDialog
  open={importOpen}
  hasExistingContent={editor.hasContent()}
  {existingEquipment}
  onClose={() => (importOpen = false)}
  onImported={(fields, media) => {
    editor.applyImported(fields);
    if (media?.image) void editor.setPhotoRecord(media.image);
    else if (media?.file) void editor.setPhotoFile(media.file);
  }}
/>

<style>
  .editor {
    --ctrl-h: 2.5rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
  }

  @media (max-width: 719px), (hover: none) and (pointer: coarse) {
    .editor {
      --ctrl-h: 2.75rem;
    }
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

  .groups-stack {
    display: grid;
    gap: var(--space-4);
  }

  .bottom-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .danger-slot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-inline-size: 13rem;
    gap: 0.35rem;
  }
</style>
