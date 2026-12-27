/**
 * Race-safe reactive CookSessionRecord state holder for RecipeView.
 * Synchronously clears stale state when switching variants or meal dishes,
 * and guards async IndexedDB loads with a monotonic sequence counter.
 */
import { cookbook } from '$lib/state/cookbook.svelte';
import {
  setGroceryRecipeExcludedOptional,
  setGroceryRecipeScale,
} from '$lib/state/grocery.svelte';
import {
  buildCookSessionRecord,
  loadRecipeViewSession,
  persistRecipeViewSession,
  resetViewShopKeys,
  toggleStandaloneGroceryEntry,
  toggleStringInList,
  toggleViewShopKey,
} from '$lib/state/recipe-view-helpers';
import type { CookSessionRecord, GroceryRecipeEntry } from '$lib/types';

export class RecipeViewSession {
  scale = $state(1);
  checkedIngredientIds = $state<string[]>([]);
  checkedGroupIds = $state<string[]>([]);
  checkedShopKeys = $state<string[]>([]);
  excludedOptionalGroupIds = $state<string[]>([]);

  private loadedSessionKey = '';
  private loadSeq = 0;
  private lastUpdatedAt = 0;

  get hasCookProgress(): boolean {
    return (
      this.checkedIngredientIds.length > 0 || this.checkedGroupIds.length > 0
    );
  }

  private apply(
    saved: CookSessionRecord | undefined,
    controlledScale: boolean,
    controlledExcluded: boolean,
  ): void {
    this.lastUpdatedAt = saved?.updatedAt ?? 0;
    if (!controlledScale) this.scale = saved?.scale || 1;
    this.checkedIngredientIds = [...(saved?.checkedIngredientIds ?? [])];
    this.checkedGroupIds = [...(saved?.checkedGroupIds ?? [])];
    this.checkedShopKeys = [...(saved?.checkedShopKeys ?? [])];
    if (!controlledExcluded) {
      this.excludedOptionalGroupIds = [
        ...(saved?.excludedOptionalGroupIds ?? []),
      ];
    }
  }

  sync(params: {
    sessionKey: string;
    entryKey: string;
    isStandaloneSession: boolean;
    initialSession?: CookSessionRecord;
    controlledScale: boolean;
    controlledExcluded: boolean;
    getCurrentSessionKey: () => string;
  }): void {
    void cookbook.reloadVersion;
    const { sessionKey, initialSession, controlledScale, controlledExcluded } =
      params;

    if (initialSession && initialSession.key === sessionKey) {
      this.loadSeq += 1;
      this.loadedSessionKey = sessionKey;
      this.apply(initialSession, controlledScale, controlledExcluded);
      return;
    }

    if (this.loadedSessionKey !== sessionKey) {
      this.loadedSessionKey = '';
      this.apply(undefined, controlledScale, controlledExcluded);
    }

    const seq = ++this.loadSeq;
    void loadRecipeViewSession({
      sessionKey,
      entryKey: params.entryKey,
      isStandaloneSession: params.isStandaloneSession,
    }).then((saved) => {
      if (params.getCurrentSessionKey() !== sessionKey || seq !== this.loadSeq) {
        return;
      }
      this.loadedSessionKey = sessionKey;
      if (saved) this.apply(saved, controlledScale, controlledExcluded);
    });
  }

  persist(params: {
    sessionKey: string;
    scale: number;
    checkedShopKeys: readonly string[];
    excludedOptionalGroupIds: readonly string[];
    isStandaloneSession: boolean;
    onSessionChange?: (session: CookSessionRecord) => void;
    onStepsChange?: (doneCount: number) => void;
  }): void {
    this.loadSeq += 1;
    this.loadedSessionKey = params.sessionKey;
    const nextUpdatedAt = Math.max(Date.now(), this.lastUpdatedAt + 1);
    this.lastUpdatedAt = nextUpdatedAt;
    const record = buildCookSessionRecord({
      key: params.sessionKey,
      scale: params.scale,
      checkedIngredientIds: this.checkedIngredientIds,
      checkedGroupIds: this.checkedGroupIds,
      checkedShopKeys: params.checkedShopKeys,
      excludedOptionalGroupIds: params.excludedOptionalGroupIds,
      updatedAt: nextUpdatedAt,
    });
    persistRecipeViewSession(record, {
      isStandaloneSession: params.isStandaloneSession,
      onSessionChange: params.onSessionChange,
      onStepsChange: params.onStepsChange,
    });
  }

  toggleIngredient(id: string): void {
    this.checkedIngredientIds = toggleStringInList(
      this.checkedIngredientIds,
      id,
    );
  }

  toggleGroup(id: string): void {
    this.checkedGroupIds = toggleStringInList(this.checkedGroupIds, id);
  }

  resetCookProgress(): void {
    this.checkedIngredientIds = [];
    this.checkedGroupIds = [];
  }

  changeScale(
    next: number,
    ctx: {
      recipeId: string;
      variantId?: string;
      embedded: boolean;
      standalone: boolean;
      onControlledScaleChange?: (next: number) => void;
      persist: (scaleOverride?: number) => void;
    },
  ): void {
    if (ctx.onControlledScaleChange) ctx.onControlledScaleChange(next);
    else this.scale = next;
    if (!ctx.embedded && ctx.standalone) {
      void setGroceryRecipeScale(ctx.recipeId, next, {
        variantId: ctx.variantId,
        mirrorSession: false,
      });
    }
    ctx.persist(next);
  }

  toggleOptionalGroup(
    groupId: string,
    ctx: {
      recipeId: string;
      variantId?: string;
      embedded: boolean;
      standalone: boolean;
      activeExcludedOptionalIds: readonly string[];
      onControlledExcludedOptionalChange?: (next: string[]) => void;
      persist: (scaleOverride?: number, excludedOverride?: readonly string[]) => void;
    },
  ): void {
    const next = toggleStringInList(ctx.activeExcludedOptionalIds, groupId);
    if (ctx.onControlledExcludedOptionalChange) {
      ctx.onControlledExcludedOptionalChange(next);
    } else {
      this.excludedOptionalGroupIds = next;
    }
    if (!ctx.embedded && ctx.standalone) {
      void setGroceryRecipeExcludedOptional(ctx.recipeId, next, {
        variantId: ctx.variantId,
        mirrorSession: false,
      });
    }
    ctx.persist(undefined, next);
  }

  toggleGroceryList(ctx: {
    recipeId: string;
    variantId?: string;
    standaloneEntry?: GroceryRecipeEntry;
    activeScale: number;
    activeExcludedOptionalIds: readonly string[];
  }): void {
    toggleStandaloneGroceryEntry({
      ...ctx,
      checkedShopKeys: this.checkedShopKeys,
      onDisconnect: (p) => {
        this.scale = p.scale;
        this.checkedShopKeys = p.checkedShopKeys;
        this.excludedOptionalGroupIds = p.excludedOptionalGroupIds;
      },
    });
  }

  toggleShopKey(
    key: string,
    ctx: {
      recipeId: string;
      variantId?: string;
      embedded: boolean;
      linked: boolean;
      linkedKeys: ReadonlySet<string>;
      standalone: boolean;
      activeScale: number;
      excludedOptionalGroupIds: readonly string[];
      persist: () => void;
    },
  ): Promise<void> {
    const seq = this.loadSeq;
    return toggleViewShopKey({
      ...ctx,
      key,
      localCheckedKeys: this.checkedShopKeys,
      setLocalCheckedKeys: (next) => {
        if (this.loadSeq === seq) this.checkedShopKeys = next;
      },
      persistLocal: () => {
        if (this.loadSeq === seq) ctx.persist();
      },
    });
  }

  resetShopKeys(ctx: {
    recipeId: string;
    variantId?: string;
    embedded: boolean;
    linked: boolean;
    standalone: boolean;
    activeScale: number;
    excludedOptionalGroupIds: readonly string[];
    persist: () => void;
  }): Promise<void> {
    const seq = this.loadSeq;
    return resetViewShopKeys({
      ...ctx,
      localCheckedCount: this.checkedShopKeys.length,
      clearLocalCheckedKeys: () => {
        if (this.loadSeq === seq) this.checkedShopKeys = [];
      },
      persistLocal: () => {
        if (this.loadSeq === seq) ctx.persist();
      },
    });
  }
}
