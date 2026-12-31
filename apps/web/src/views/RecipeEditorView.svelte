<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { getImageFileFromDataTransfer } from '$lib/media/image-transfer';
  import {
    consumePendingHandoffRecipe,
    handoffState,
  } from '$lib/platform/handoff-state.svelte';
  import {
    formatRevisionDate,
    formatShortRevisionDate,
    getDisplayHistory,
  } from '$lib/recipe/history';
  import { cookbook, ensureImageUrl } from '$lib/state/cookbook.svelte';
  import {
    applySubRecipeSelection,
    getPickerSelectedKey,
    type SubRecipePickerTarget,
  } from '$lib/state/recipe-editor-sub-recipes';
  import { RecipeEditorController } from '$lib/state/recipe-editor.svelte';
  import { buildRecipeDetailUrl } from '$lib/state/recipe-view-helpers';
  import { navigate } from '$lib/state/router.svelte';
  import type { RecipeRevision } from '$lib/types';
  import EditorStepsPanel from '$components/recipe/EditorStepsPanel.svelte';
  import RecipeEditorDialogs from '$components/recipe/RecipeEditorDialogs.svelte';
  import RecipeEditorHeader from '$components/recipe/RecipeEditorHeader.svelte';
  import RecipeMetaForm from '$components/recipe/RecipeMetaForm.svelte';
  import VariantEditorBar from '$components/recipe/VariantEditorBar.svelte';

  interface Props {
    recipeId?: string;
    initialVariantId?: string;
  }

  const { recipeId, initialVariantId }: Props = $props();

  const editor = new RecipeEditorController();
  let importOpen = $state(false);
  let addVariantOpen = $state(false);
  let variantSettingsOpen = $state(false);
  let historyOpen = $state(false);
  let pickerTarget = $state<SubRecipePickerTarget | null>(null);
  let saveComment = $state('');
  let restoreAnnouncement = $state('');

  $effect(() => {
    void cookbook.ready;
    editor.load(recipeId, initialVariantId);
  });

  $effect(() => {
    if (recipeId) return;
    const pending = handoffState.pendingImport;
    if (!pending) return;
    const consumed = consumePendingHandoffRecipe();
    if (!consumed) return;
    editor.applyImported(consumed.fields);
    if (consumed.image) {
      void editor.setPhotoRecord(consumed.image);
    } else if (consumed.dishFile) {
      void editor.setPhotoFile(consumed.dishFile);
    }
  });

  $effect(() => {
    void recipeId;
    saveComment = '';
    historyOpen = false;
    restoreAnnouncement = '';
  });

  $effect(() => {
    if (editor.imageHash) void ensureImageUrl(editor.imageHash);
  });

  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') editor.flush();
  };
  const onPageHide = (): void => editor.flush();
  const onWindowPaste = (e: ClipboardEvent): void => {
    if (
      importOpen ||
      historyOpen ||
      addVariantOpen ||
      variantSettingsOpen ||
      pickerTarget !== null ||
      e.defaultPrevented ||
      Boolean(document.querySelector('dialog:modal, .save-comment-pop:popover-open'))
    ) {
      return;
    }
    const target = e.target;
    const file = getImageFileFromDataTransfer(e.clipboardData);
    if (!file) return;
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

  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));
  const savedRecipe = $derived(recipeId ? recipeMap.get(recipeId) : undefined);
  const displayHistory = $derived(
    savedRecipe ? getDisplayHistory(savedRecipe) : [],
  );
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
  const pickerSelectedKey = $derived(
    getPickerSelectedKey(pickerTarget, editor.groups, editor.variants),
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
    editor.hydrated &&
      Boolean(editor.name.trim()) &&
      !editor.saving &&
      (editor.hasActiveDraft || !recipeId),
  );
  const canOpenHistory = $derived(
    Boolean(recipeId && savedRecipe && editor.hydrated && !editor.saving),
  );

  function handleSelectSubRecipe(
    targetRecipeId: string,
    targetVariantId?: string,
  ): void {
    applySubRecipeSelection(editor, pickerTarget, targetRecipeId, targetVariantId);
  }

  async function handleExit(): Promise<void> {
    saveComment = '';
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

  async function saveAndNavigate(comment?: string): Promise<boolean> {
    const id = await editor.commitSave(comment);
    if (!id) return false;
    saveComment = '';
    const validVariantId =
      editor.activeVariantId &&
      editor.variants.some((v) => v.id === editor.activeVariantId)
        ? editor.activeVariantId
        : undefined;
    navigate(buildRecipeDetailUrl(id, { variantId: validVariantId }));
    return true;
  }

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    await saveAndNavigate(saveComment);
  }

  async function handleRestoreRevision(
    rev: RecipeRevision,
    isCurrent: boolean,
  ): Promise<void> {
    const ok = await editor.restoreSnapshot(rev.snapshot);
    if (!ok) return;
    historyOpen = false;
    saveComment = isCurrent
      ? ''
      : `Restored from ${formatShortRevisionDate(rev.savedAt)}`;
    await tick();
    if (typeof requestAnimationFrame === 'function') {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    restoreAnnouncement = `Loaded version from ${formatRevisionDate(rev.savedAt).full} as unsaved draft.`;
  }

  let deleteConfirmOpen = $state(false);

  async function handleDelete(): Promise<void> {
    deleteConfirmOpen = false;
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
    saving={editor.saving}
    canImport={editor.hydrated}
    showHistory={Boolean(recipeId)}
    {canOpenHistory}
    {saveComment}
    onSaveCommentChange={(v) => (saveComment = v)}
    onSaveWithComment={() => saveAndNavigate(saveComment)}
    onOpenHistory={() => {
      restoreAnnouncement = '';
      historyOpen = true;
    }}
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
    onName={(v) => { editor.name = v; editor.markDirty(); }}
    onSource={(v) => { editor.source = v; editor.markDirty(); }}
    onYield={(v) => { editor.yieldInput = v; editor.markDirty(); }}
    onDifficulty={(v) => { editor.difficulty = v; editor.markDirty(); }}
    onEquipment={(v) => { editor.equipmentInput = v; editor.markDirty(); }}
    onPhotoFile={(file) => editor.setPhotoFile(file)}
    onRemovePhoto={() => { editor.imageHash = undefined; editor.markDirty(); }}
  />

  <VariantEditorBar
    baseName={editor.name}
    variants={editor.variants}
    activeVariantId={editor.activeVariantId ?? null}
    onSelect={(id) => editor.selectVariant(id ?? undefined)}
    onOpenAdd={() => (addVariantOpen = true)}
    onOpenSettings={() => (variantSettingsOpen = true)}
  />

  <EditorStepsPanel
    {recipeId}
    groups={editor.groups}
    {activeVariant}
    revision={editor.revision}
    {recipeMap}
    onUpdateGroup={(idx, next) => editor.updateGroup(idx, next)}
    onMoveGroup={(from, to) => editor.moveGroup(from, to)}
    onRemoveGroup={(idx) => editor.removeGroup(idx)}
    onInsertGroupAt={(index) => editor.insertGroupAt(index)}
    onCustomizeBase={(vid, g) => editor.customizeBaseStep(vid, g)}
    onUpdateOverride={(vid, gid, next) => editor.updateVariantOverride(vid, gid, next)}
    onResetOverride={(vid, gid) => editor.resetVariantOverride(vid, gid)}
    onSkipBase={(vid, gid) => editor.skipBaseStep(vid, gid)}
    onRestoreBase={(vid, gid) => editor.restoreBaseStep(vid, gid)}
    onInsertVariantStep={(vid, afterId) => editor.insertVariantStep(vid, afterId)}
    onUpdateInserted={(vid, gid, next) => editor.updateInsertedStep(vid, gid, next)}
    onRemoveInserted={(vid, gid) => editor.removeInsertedStep(vid, gid)}
    onRequestInsertBaseSubRecipe={(index) => (pickerTarget = { kind: 'insert-base', index })}
    onRequestInsertVariantSubRecipe={(variantId, afterGroupId) =>
      (pickerTarget = { kind: 'insert-variant', variantId, afterGroupId })}
    onRequestPickBase={(index) => (pickerTarget = { kind: 'base', index })}
    onRequestPickOverride={(variantId, baseGroupId) =>
      (pickerTarget = { kind: 'override', variantId, baseGroupId })}
    onRequestPickInserted={(variantId, groupId) =>
      (pickerTarget = { kind: 'inserted', variantId, groupId })}
    onOpenSubRecipe={(subId, subVarId) =>
      navigate(buildRecipeDetailUrl(subId, { variantId: subVarId }))}
    onDelete={recipeId ? () => (deleteConfirmOpen = true) : undefined}
  />
</form>

<p class="sr-only" role="status" aria-live="polite">{restoreAnnouncement}</p>

<RecipeEditorDialogs
  {recipeId}
  recipeName={editor.name}
  recipes={cookbook.recipes}
  {recipeMap}
  {pickerTarget}
  {pickerSelectedKey}
  {addVariantOpen}
  {variantSettingsOpen}
  {activeVariant}
  {importOpen}
  hasExistingContent={editor.hasContent()}
  {existingEquipment}
  {historyOpen}
  revisions={displayHistory}
  hasActiveDraft={editor.hasActiveDraft}
  {deleteConfirmOpen}
  onClosePicker={() => (pickerTarget = null)}
  onSelectSubRecipe={handleSelectSubRecipe}
  onCloseAddVariant={() => (addVariantOpen = false)}
  onCloseVariantSettings={() => (variantSettingsOpen = false)}
  onCreateVariant={(name, equip) => editor.createVariant(name, equip)}
  onRenameVariant={(vid, name) => editor.renameVariant(vid, name)}
  onVariantEquipment={(vid, equip) => editor.setVariantEquipment(vid, equip)}
  onDeleteVariant={(vid) => editor.deleteVariant(vid)}
  onCloseImport={() => (importOpen = false)}
  onImported={(fields, media) => {
    editor.applyImported(fields);
    if (media?.image) void editor.setPhotoRecord(media.image);
    else if (media?.file) void editor.setPhotoFile(media.file);
  }}
  onCloseHistory={() => (historyOpen = false)}
  onRestoreRevision={handleRestoreRevision}
  onCloseDeleteConfirm={() => (deleteConfirmOpen = false)}
  onConfirmDelete={handleDelete}
/>

<style>
  .editor {
    --ctrl-h: 2.5rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
  }

  @media (pointer: coarse) {
    .editor {
      --ctrl-h: 2.75rem;
    }
  }
</style>
