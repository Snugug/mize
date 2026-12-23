/**
 * Core domain types for recipes, meals, cook sessions, images, and sync archives.
 */

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface YieldSpec {
  min: number;
  max?: number;
  unit: string;
}

export interface AmountRange {
  min: number;
  max?: number;
}

export interface IngredientItem {
  id: string;
  raw: string;
  amount?: AmountRange;
  unit?: string;
  name: string;
  prep?: string;
  canonicalKey: string;
  scalable: boolean;
  alternatives?: IngredientItem[];
}

export interface TimeSpan {
  minMinutes: number;
  maxMinutes?: number;
}

export interface GroupTimes {
  active?: TimeSpan;
  inactive?: TimeSpan;
  rest?: TimeSpan;
  manual?: boolean;
  manualFields?: {
    active?: boolean;
    inactive?: boolean;
    rest?: boolean;
  };
}

export interface MakeAheadSpec {
  daysAhead?: number;
  note?: string;
}

export interface RecipeGroup {
  id: string;
  title?: string;
  ingredients: IngredientItem[];
  procedure: string;
  times: GroupTimes;
  makeAhead?: MakeAheadSpec;
}

export interface RecipeRecord {
  id: string;
  updatedAt: number;
  deletedAt?: number;
  name: string;
  source: string;
  yield: YieldSpec;
  difficulty: Difficulty;
  equipment: string[];
  imageHash?: string;
  rating: number;
  favorite: boolean;
  groups: RecipeGroup[];
}

export interface MealRecipeEntry {
  recipeId: string;
  scale: number;
  addedAt: number;
}

export interface MealRecord {
  id: string;
  updatedAt: number;
  deletedAt?: number;
  name: string;
  isActive: boolean;
  items: MealRecipeEntry[];
  checkedShopKeys: string[];
}

export interface CookSessionRecord {
  key: string;
  scale: number;
  checkedIngredientIds: string[];
  checkedGroupIds: string[];
  checkedShopKeys: string[];
  updatedAt: number;
}

export interface RecipeDraftRecord {
  key: string;
  recipeId?: string;
  updatedAt: number;
  name: string;
  source: string;
  yieldInput: string;
  difficulty: Difficulty;
  equipmentInput: string;
  imageHash?: string;
  rating: number;
  favorite: boolean;
  groups: RecipeGroup[];
}

export interface ImageRecord {
  hash: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
}

export interface SerializedImageRecord {
  hash: string;
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
}

export interface ScaledIngredientDisplay {
  item: IngredientItem;
  quantityText: string;
  nameText: string;
  prepText?: string;
  fullText: string;
  alternatives?: ScaledIngredientDisplay[];
}

export interface AggregatedSegment {
  amount?: AmountRange;
  unit?: string;
  text: string;
}

export interface AggregatedAlternative {
  amountSummary: string;
  displayName: string;
}

export interface AggregatedIngredient {
  canonicalKey: string;
  displayName: string;
  segments: AggregatedSegment[];
  amountSummary: string;
  notes: string[];
  sources: string[];
  alternatives?: AggregatedAlternative[];
}

export interface SyncIndex {
  version: 1;
  recipes: Record<string, number>;
  meals: Record<string, number>;
  images: string[];
}

export interface ArchivePayload {
  version: 1;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: SerializedImageRecord[];
}

export interface MergeSummary {
  recipesMerged: number;
  mealsMerged: number;
  imagesMerged: number;
}

export interface ImportedRecipeDraft {
  name: string;
  source: string;
  yield: YieldSpec;
  difficulty: Difficulty;
  equipment: string[];
  groups: RecipeGroup[];
}
