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

export interface SubRecipeRef {
  recipeId: string;
  variantId?: string;
  /** Batch multiplier applied to the referenced recipe (default 1). */
  scale?: number;
}

export interface RecipeGroup {
  id: string;
  title?: string;
  ingredients: IngredientItem[];
  procedure: string;
  times: GroupTimes;
  makeAhead?: MakeAheadSpec;
  optional?: boolean;
  /** When set, this step references another recipe (or variant) instead of inline content. */
  subRecipe?: SubRecipeRef;
}

/**
 * Complete-step replacement for a base RecipeGroup (preserving baseGroup.id).
 * Complete replacement (rather than field-by-field merge) ensures clearing
 * title, makeAhead, or optional survives JSON serialization without resurrecting
 * base values.
 */
export type RecipeVariantStepOverride = Omit<RecipeGroup, 'id'>;

export interface RecipeVariantInsertedStep {
  /** Base group ID to insert after, or null to insert before the first base step. */
  afterGroupId: string | null;
  group: RecipeGroup;
}

export interface RecipeVariant {
  /** Strict safe ID matching /^[a-z0-9-]+$/i (no colons); generated via crypto.randomUUID(). */
  id: string;
  name: string;
  /** Extra equipment merged (case-insensitively deduped) with base recipe equipment. */
  equipment?: string[];
  /** Per-base-step full replacements keyed by base RecipeGroup.id. */
  overrides: Record<string, RecipeVariantStepOverride>;
  /** Base RecipeGroup.ids force-skipped by this variant (omitted entirely, even if optional). */
  skippedGroupIds: string[];
  /** Additional steps inserted relative to base step anchors. */
  insertedGroups: RecipeVariantInsertedStep[];
}

export interface RecipeSnapshot {
  name: string;
  source: string;
  yield: YieldSpec;
  difficulty: Difficulty;
  equipment: string[];
  imageHash?: string;
  groups: RecipeGroup[];
  variants?: RecipeVariant[];
}

export interface RecipeRevision {
  /** Safe ID matching /^[a-z0-9-]+$/i (<= 128 chars): UUID v4 or deterministic baseline ID. */
  id: string;
  /** Epoch milliseconds when this revision was saved. */
  savedAt: number;
  /** Optional trimmed save comment (omitted when empty; max 500 chars). */
  comment?: string;
  /** Full editable recipe content at the time of save. */
  snapshot: RecipeSnapshot;
}

export interface RecipeRecord {
  id: string;
  updatedAt: number;
  /** Last content edit timestamp used for "Recent" sort (excludes favorite/rating toggles). */
  editedAt?: number;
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
  variants?: RecipeVariant[];
  history?: RecipeRevision[];
}

export interface MealRecipeEntry {
  recipeId: string;
  variantId?: string;
  scale: number;
  addedAt: number;
  checkedShopKeys?: string[];
  excludedOptionalGroupIds?: string[];
}

export type PrepStrategy = 'auto' | 'conservative';

export interface MealStepOverride {
  /** Pinned day offset relative to serve day: 0 = Day of, -1 = Day before, -2 = 2 days before. */
  dayOffset?: number;
  /** Pinned Day-of start offset in minutes before serve (e.g. 120 = 2 hr before). */
  minutesBeforeServe?: number;
  /** Manual display order within the step's current day/window list (0-based). */
  order?: number;
  /** Suppresses a synthetic reminder task (e.g. auto-generated reheat step). */
  dismissed?: boolean;
}

export interface MealPlanConfig {
  strategy?: PrepStrategy;
  overrides?: Record<string, MealStepOverride>;
  checkedSyntheticIds?: string[];
}

export interface MealRecord {
  id: string;
  updatedAt: number;
  deletedAt?: number;
  name: string;
  serveDate?: string;
  serveTime?: string;
  items: MealRecipeEntry[];
  checkedShopKeys: string[];
  includeInGroceryList?: boolean;
  plan?: MealPlanConfig;
}

export interface GroceryRecipeEntry {
  recipeId: string;
  variantId?: string;
  scale: number;
  addedAt: number;
  checkedShopKeys: string[];
  excludedOptionalGroupIds?: string[];
}

export interface ManualGroceryItem {
  id: string;
  text: string;
  checked: boolean;
  addedAt: number;
}

export interface GroceryListRecord {
  id: 'global';
  updatedAt: number;
  recipes: GroceryRecipeEntry[];
  extraIngredients?: IngredientItem[];
  extraCheckedShopKeys?: string[];
  manualItems: ManualGroceryItem[];
}

export interface CookSessionRecord {
  key: string;
  scale: number;
  checkedIngredientIds: string[];
  checkedGroupIds: string[];
  checkedShopKeys: string[];
  excludedOptionalGroupIds?: string[];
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
  variants?: RecipeVariant[];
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
  mode?: 'push';
  recipes: Record<string, number>;
  recipeHistory?: Record<string, string>;
  meals: Record<string, number>;
  images: string[];
  groceryUpdatedAt?: number;
  sessions?: Record<string, number>;
}

export interface ArchivePayload {
  version: 1;
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: SerializedImageRecord[];
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
}

export interface MergeSummary {
  recipesMerged: number;
  mealsMerged: number;
  imagesMerged: number;
  groceryMerged?: boolean;
  sessionsMerged?: number;
}
