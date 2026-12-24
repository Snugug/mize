<script lang="ts">
  import { database } from '$lib/db/client';
  import { aggregateIngredients } from '$lib/nlp';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import {
    getGroceryRecipeEntry,
    getIncludedMealsForRecipe,
    getRecipeShopCheckedKeys,
    readRecipeSession,
    resetRecipeShopKeys,
    setGroceryRecipeScale,
    toggleRecipeInGroceryList,
    toggleRecipeShopKey,
    writeRecipeSession,
  } from '$lib/state/grocery.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { CookSessionRecord, RecipeRecord } from '$lib/types';
  import CookTable from '$components/recipe/CookTable.svelte';
  import RecipeHero from '$components/recipe/RecipeHero.svelte';
  import RecipeHeroActions from '$components/recipe/RecipeHeroActions.svelte';
  import RecipeToolbar from '$components/recipe/RecipeToolbar.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';

  interface Props {
    recipeId: string;
    initialMode?: 'cook' | 'shop';
    sessionKeyOverride?: string;
    initialSession?: CookSessionRecord;
    controlledScale?: number;
    onControlledScaleChange?: (next: number) => void;
    onStepsChange?: (doneCount: number) => void;
    onSessionChange?: (session: CookSessionRecord) => void;
    syncRoute?: boolean;
    embedded?: boolean;
  }

  const {
    recipeId,
    initialMode = 'cook',
    sessionKeyOverride,
    initialSession,
    controlledScale,
    onControlledScaleChange,
    onStepsChange,
    onSessionChange,
    syncRoute = true,
    embedded = false,
  }: Props = $props();

  const recipe = $derived<RecipeRecord | undefined>(
    cookbook.recipes.find((r) => r.id === recipeId),
  );
  const imageUrl = $derived(
    recipe?.imageHash ? cookbook.imageUrls[recipe.imageHash] : undefined,
  );

  let mode = $state<'cook' | 'shop'>('cook');
  $effect(() => {
    mode = initialMode;
  });

  let scale = $state(1);
  let checkedIngredientIds = $state<string[]>([]);
  let checkedGroupIds = $state<string[]>([]);
  let checkedShopKeys = $state<string[]>([]);

  const standaloneEntry = $derived(
    embedded ? undefined : getGroceryRecipeEntry(recipeId),
  );
  const activeScale = $derived(
    controlledScale ?? standaloneEntry?.scale ?? scale,
  );
  const sessionKey = $derived(sessionKeyOverride ?? `recipe:${recipeId}`);
  const hasCookProgress = $derived(
    checkedIngredientIds.length > 0 || checkedGroupIds.length > 0,
  );

  const shopItems = $derived(
    recipe
      ? aggregateIngredients([
          {
            recipeName: recipe.name,
            scale: activeScale,
            ingredients: recipe.groups.flatMap((g) => g.ingredients),
          },
        ])
      : [],
  );

  const shopLink = $derived(
    embedded
      ? { linked: false, checkedKeys: checkedShopKeys }
      : getRecipeShopCheckedKeys(recipeId, checkedShopKeys),
  );
  const effectiveCheckedShopKeys = $derived(shopLink.checkedKeys);
  const effectiveCheckedSet = $derived(new Set(effectiveCheckedShopKeys));
  const hasShopProgress = $derived(
    shopItems.some((i) => effectiveCheckedSet.has(i.canonicalKey)),
  );

  $effect(() => {
    const key = sessionKey;
    const rid = recipeId;
    const isStandaloneSession = !embedded && !sessionKeyOverride;
    if (initialSession && initialSession.key === key) {
      if (controlledScale === undefined) scale = initialSession.scale || 1;
      checkedIngredientIds = [...initialSession.checkedIngredientIds];
      checkedGroupIds = [...initialSession.checkedGroupIds];
      checkedShopKeys = [...initialSession.checkedShopKeys];
      return;
    }
    const loader = isStandaloneSession
      ? readRecipeSession(rid)
      : database.getSession(key);
    void loader.then((saved) => {
      if (key !== sessionKey) return;
      if (saved) {
        if (controlledScale === undefined) scale = saved.scale || 1;
        checkedIngredientIds = saved.checkedIngredientIds ?? [];
        checkedGroupIds = saved.checkedGroupIds ?? [];
        checkedShopKeys = saved.checkedShopKeys ?? [];
      } else {
        if (controlledScale === undefined) scale = 1;
        checkedIngredientIds = [];
        checkedGroupIds = [];
        checkedShopKeys = [];
      }
    });
  });

  function persistSession(scaleOverride?: number): void {
    const record: CookSessionRecord = {
      key: sessionKey,
      scale: scaleOverride ?? activeScale,
      checkedIngredientIds: [...checkedIngredientIds],
      checkedGroupIds: [...checkedGroupIds],
      checkedShopKeys: standaloneEntry
        ? [...standaloneEntry.checkedShopKeys]
        : [...checkedShopKeys],
      updatedAt: Date.now(),
    };
    onSessionChange?.(record);
    if (!embedded && !sessionKeyOverride) {
      void writeRecipeSession(record);
    } else {
      void database.putSession(record);
    }
    onStepsChange?.(checkedGroupIds.length);
  }

  function handleScaleChange(next: number): void {
    if (onControlledScaleChange) onControlledScaleChange(next);
    else scale = next;
    if (!embedded && standaloneEntry) {
      void setGroceryRecipeScale(recipeId, next, { mirrorSession: false });
    }
    persistSession(next);
  }

  function toggleItem(list: string[], value: string): string[] {
    return list.includes(value)
      ? list.filter((v) => v !== value)
      : [...list, value];
  }

  function handleToggleGroceryList(): void {
    if (!recipe) return;
    if (standaloneEntry) {
      // Preserve synced scale & checkmarks locally before disconnecting standalone entry
      scale = activeScale;
      checkedShopKeys = [...standaloneEntry.checkedShopKeys];
      void toggleRecipeInGroceryList(recipe.id);
      return;
    }
    const seed =
      getIncludedMealsForRecipe(recipe.id).length > 0
        ? undefined
        : checkedShopKeys;
    void toggleRecipeInGroceryList(recipe.id, activeScale, seed);
  }

  async function handleShopToggle(key: string): Promise<void> {
    if (!embedded && shopLink.linked) {
      const next = await toggleRecipeShopKey(recipeId, key, activeScale);
      if (standaloneEntry) checkedShopKeys = next;
      return;
    }
    checkedShopKeys = toggleItem(checkedShopKeys, key);
    persistSession();
  }

  async function handleShopReset(): Promise<void> {
    if (!embedded && shopLink.linked) {
      await resetRecipeShopKeys(recipeId, activeScale);
      if (standaloneEntry) checkedShopKeys = [];
      return;
    }
    checkedShopKeys = [];
    persistSession();
  }

  function switchMode(next: 'cook' | 'shop'): void {
    mode = next;
    if (syncRoute) {
      navigate(`/recipe/${recipeId}${next === 'shop' ? '?mode=shop' : ''}`);
    }
  }
</script>

{#if recipe}
  <article class="recipe-view">
    {#if !embedded}
      <RecipeHero {recipe} {imageUrl} scale={activeScale}>
        {#snippet actions()}
          <RecipeHeroActions
            {recipe}
            scale={activeScale}
            inGroceryList={Boolean(standaloneEntry)}
            onToggleGroceryList={handleToggleGroceryList}
          />
        {/snippet}
      </RecipeHero>
    {/if}

    <RecipeToolbar
      {embedded}
      {mode}
      scale={activeScale}
      yieldSpec={recipe.yield}
      {hasCookProgress}
      {hasShopProgress}
      onModeChange={switchMode}
      onScaleChange={handleScaleChange}
      onResetProgress={() => {
        checkedIngredientIds = [];
        checkedGroupIds = [];
        persistSession();
      }}
      onResetShop={() => void handleShopReset()}
    >
      {#snippet embeddedTitle()}
        <h2 class="embedded-title">
          <a href={href(`/recipe/${recipe.id}`)}>{recipe.name}</a>
        </h2>
      {/snippet}
    </RecipeToolbar>

    {#if mode === 'cook'}
      <div
        role={embedded ? undefined : 'tabpanel'}
        aria-labelledby={embedded ? undefined : 'tab-cook'}
      >
        <CookTable
          recipeName={recipe.name}
          groups={recipe.groups}
          scale={activeScale}
          {checkedIngredientIds}
          {checkedGroupIds}
          onToggleIngredient={(id) => {
            checkedIngredientIds = toggleItem(checkedIngredientIds, id);
            persistSession();
          }}
          onToggleGroup={(id) => {
            checkedGroupIds = toggleItem(checkedGroupIds, id);
            persistSession();
          }}
        />
      </div>
    {:else}
      <div role="tabpanel" aria-labelledby="tab-shop">
        <ShopList
          items={shopItems}
          checkedKeys={effectiveCheckedShopKeys}
          showBar={false}
          onToggle={(key) => void handleShopToggle(key)}
          onReset={() => void handleShopReset()}
        />
      </div>
    {/if}
  </article>
{:else if cookbook.ready}
  <div class="missing">
    <h1>Recipe not found</h1>
    <a href={href('/')} class="btn btn-primary">Recipes</a>
  </div>
{/if}

<style>
  .recipe-view {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
  }

  .embedded-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
  }

  .embedded-title a {
    color: var(--ink);
    text-decoration: none;
  }

  .embedded-title a:hover {
    color: var(--accent);
  }

  .missing {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 4rem var(--space-4);
  }
</style>
