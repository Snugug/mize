/**
 * Reactive Svelte 5 state for incoming native Share Sheet / Open-In handoffs
 * (scraped pages, URLs, text, images, and `.mizerecipe`/`.recipebook` files).
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import type {
  CookSessionRecord,
  GroceryListRecord,
  ImageRecord,
  MealRecord,
  RecipeRecord,
} from '$lib/types';

export interface PendingHandoffRecipe {
  token: string;
  fields: ImportedRecipeFields;
  dishFile?: File;
  image?: ImageRecord;
}

export interface PendingHandoffArchive {
  token: string;
  filename: string;
  archive: {
    recipes: RecipeRecord[];
    meals: MealRecord[];
    images: ImageRecord[];
    grocery?: GroceryListRecord;
    sessions: CookSessionRecord[];
  };
  counts: {
    recipes: number;
    deletedRecipes: number;
    meals: number;
    deletedMeals: number;
    images: number;
    hasGrocery: boolean;
    sessions: number;
  };
}

export const handoffState = $state<{
  busy: boolean;
  stageLabel: string;
  notice: string;
  error: string;
  pendingImport: PendingHandoffRecipe | null;
  pendingArchiveImport: PendingHandoffArchive | null;
}>({
  busy: false,
  stageLabel: '',
  notice: '',
  error: '',
  pendingImport: null,
  pendingArchiveImport: null,
});

export function consumePendingHandoffRecipe(): PendingHandoffRecipe | null {
  const item = handoffState.pendingImport;
  if (!item) return null;
  handoffState.pendingImport = null;
  return item;
}

export function dismissPendingHandoffArchive(): void {
  handoffState.pendingArchiveImport = null;
}

export function clearHandoffMessage(): void {
  handoffState.notice = '';
  handoffState.error = '';
}

export function _resetHandoffStateForTests(): void {
  handoffState.busy = false;
  handoffState.stageLabel = '';
  handoffState.notice = '';
  handoffState.error = '';
  handoffState.pendingImport = null;
  handoffState.pendingArchiveImport = null;
}
