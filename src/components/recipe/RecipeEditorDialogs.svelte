<script lang="ts">
  /**
   * Modal dialogs rendered outside <form class="editor"> so modal forms are
   * never nested inside the recipe form.
   */
  import type { ImportedRecipeFields } from '$lib/import/schema';
  import type { SubRecipePickerTarget } from '$lib/state/recipe-editor-sub-recipes';
  import type {
    ImageRecord,
    RecipeRecord,
    RecipeRevision,
    RecipeVariant,
  } from '$lib/types';
  import ImportRecipeDialog from '$components/import/ImportRecipeDialog.svelte';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import RecipeHistoryDialog from './RecipeHistoryDialog.svelte';
  import SubRecipePickerDialog from './SubRecipePickerDialog.svelte';
  import VariantDialogs from './VariantDialogs.svelte';

  interface Props {
    recipeId?: string;
    recipeName?: string;
    recipes: readonly RecipeRecord[];
    recipeMap: ReadonlyMap<string, RecipeRecord>;
    pickerTarget: SubRecipePickerTarget | null;
    pickerSelectedKey?: string;
    addVariantOpen: boolean;
    variantSettingsOpen: boolean;
    activeVariant?: RecipeVariant;
    importOpen: boolean;
    hasExistingContent: boolean;
    existingEquipment: string[];
    historyOpen: boolean;
    revisions: readonly RecipeRevision[];
    hasActiveDraft: boolean;
    deleteConfirmOpen: boolean;
    onClosePicker: () => void;
    onSelectSubRecipe: (recipeId: string, variantId?: string) => void;
    onCloseAddVariant: () => void;
    onCloseVariantSettings: () => void;
    onCreateVariant: (name: string, equipmentInput?: string) => void;
    onRenameVariant: (variantId: string, name: string) => void;
    onVariantEquipment: (variantId: string, equipmentInput: string) => void;
    onDeleteVariant: (variantId: string) => void;
    onCloseImport: () => void;
    onImported: (
      fields: ImportedRecipeFields,
      media?: { image?: ImageRecord; file?: File },
    ) => void;
    onCloseHistory: () => void;
    onRestoreRevision: (
      revision: RecipeRevision,
      isCurrent: boolean,
    ) => void | Promise<void>;
    onCloseDeleteConfirm: () => void;
    onConfirmDelete: () => void | Promise<void>;
  }

  const {
    recipeId,
    recipeName = '',
    recipes,
    recipeMap,
    pickerTarget,
    pickerSelectedKey,
    addVariantOpen,
    variantSettingsOpen,
    activeVariant,
    importOpen,
    hasExistingContent,
    existingEquipment,
    historyOpen,
    revisions,
    hasActiveDraft,
    deleteConfirmOpen,
    onClosePicker,
    onSelectSubRecipe,
    onCloseAddVariant,
    onCloseVariantSettings,
    onCreateVariant,
    onRenameVariant,
    onVariantEquipment,
    onDeleteVariant,
    onCloseImport,
    onImported,
    onCloseHistory,
    onRestoreRevision,
    onCloseDeleteConfirm,
    onConfirmDelete,
  }: Props = $props();

  const deleteMessage = $derived(
    recipeName.trim()
      ? `Delete “${recipeName.trim()}” and its saved history? This cannot be undone.`
      : 'Delete this recipe and its saved history? This cannot be undone.',
  );
</script>

<SubRecipePickerDialog
  open={pickerTarget !== null}
  parentRecipeId={recipeId}
  selectedKey={pickerSelectedKey}
  {recipes}
  {recipeMap}
  onClose={onClosePicker}
  onSelect={onSelectSubRecipe}
/>

<VariantDialogs
  addOpen={addVariantOpen}
  settingsOpen={variantSettingsOpen}
  {activeVariant}
  onCloseAdd={onCloseAddVariant}
  onCloseSettings={onCloseVariantSettings}
  onCreate={onCreateVariant}
  onRename={onRenameVariant}
  onEquipment={onVariantEquipment}
  onDelete={onDeleteVariant}
/>

<ImportRecipeDialog
  open={importOpen}
  {hasExistingContent}
  {existingEquipment}
  onClose={onCloseImport}
  {onImported}
/>

<RecipeHistoryDialog
  open={historyOpen}
  {revisions}
  {hasActiveDraft}
  {recipeMap}
  onClose={onCloseHistory}
  onRestore={onRestoreRevision}
/>

<ConfirmDialog
  open={deleteConfirmOpen}
  title="Delete recipe"
  message={deleteMessage}
  confirmLabel="Delete Recipe"
  onConfirm={onConfirmDelete}
  onCancel={onCloseDeleteConfirm}
/>
