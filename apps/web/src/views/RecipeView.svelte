<script lang="ts">
  import { aggregateIngredients } from '$lib/nlp';
  import { resolveRecipeWithSubRecipes } from '$lib/recipe/sub-recipes';
  import { recipeEntryKey } from '$lib/recipe/variants';
  import { cookbook } from '$lib/state/cookbook.svelte';
  import {
    getGroceryRecipeEntry,
    getRecipeShopCheckedKeys,
  } from '$lib/state/grocery.svelte';
  import { buildRecipeDetailUrl } from '$lib/state/recipe-view-helpers';
  import { RecipeViewSession } from '$lib/state/recipe-view-session.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { CookSessionRecord, RecipeRecord } from '$lib/types';
  import CookTable from '$components/recipe/CookTable.svelte';
  import RecipeHero from '$components/recipe/RecipeHero.svelte';
  import RecipeHeroActions from '$components/recipe/RecipeHeroActions.svelte';
  import RecipeShopSection from '$components/recipe/RecipeShopSection.svelte';
  import RecipeToolbar from '$components/recipe/RecipeToolbar.svelte';

  interface Props {
    recipeId: string;
    variantId?: string;
    initialMode?: 'cook' | 'shop';
    sessionKeyOverride?: string;
    initialSession?: CookSessionRecord;
    controlledScale?: number;
    onControlledScaleChange?: (next: number) => void;
    controlledExcludedOptionalIds?: readonly string[];
    onControlledExcludedOptionalChange?: (next: string[]) => void;
    onStepsChange?: (doneCount: number) => void;
    onSessionChange?: (session: CookSessionRecord) => void;
    syncRoute?: boolean;
    embedded?: boolean;
  }

  const {
    recipeId,
    variantId,
    initialMode = 'cook',
    sessionKeyOverride,
    initialSession,
    controlledScale,
    onControlledScaleChange,
    controlledExcludedOptionalIds,
    onControlledExcludedOptionalChange,
    onStepsChange,
    onSessionChange,
    syncRoute = true,
    embedded = false,
  }: Props = $props();

  const session = new RecipeViewSession();

  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));
  const baseRecipe = $derived<RecipeRecord | undefined>(
    recipeMap.get(recipeId),
  );
  const imageUrl = $derived(
    baseRecipe?.imageHash ? cookbook.imageUrls[baseRecipe.imageHash] : undefined,
  );
  const effectiveVariantId = $derived(
    variantId && baseRecipe?.variants?.some((v) => v.id === variantId)
      ? variantId
      : undefined,
  );
  const entryKey = $derived(recipeEntryKey(recipeId, effectiveVariantId));
  const sessionKey = $derived(sessionKeyOverride ?? `recipe:${entryKey}`);
  const isStandaloneSession = $derived(!embedded && !sessionKeyOverride);

  let mode = $state<'cook' | 'shop'>('cook');
  $effect(() => {
    mode = initialMode;
  });

  const standaloneEntry = $derived(
    embedded ? undefined : getGroceryRecipeEntry(recipeId, effectiveVariantId),
  );
  const activeScale = $derived(
    controlledScale ?? standaloneEntry?.scale ?? session.scale,
  );
  const activeExcludedOptionalIds = $derived(
    controlledExcludedOptionalIds ??
      (standaloneEntry
        ? (standaloneEntry.excludedOptionalGroupIds ?? [])
        : session.excludedOptionalGroupIds),
  );
  const resolved = $derived(
    baseRecipe
      ? resolveRecipeWithSubRecipes(baseRecipe, recipeMap, {
          variantId: effectiveVariantId,
          parentScale: activeScale,
          excludedOptionalGroupIds: activeExcludedOptionalIds,
        })
      : undefined,
  );

  const shopItems = $derived(
    resolved
      ? aggregateIngredients([
          {
            recipeName: resolved.displayName,
            scale: activeScale,
            ingredients: resolved.activeRecipe.groups.flatMap(
              (g) => g.ingredients,
            ),
          },
        ])
      : [],
  );

  const shopLink = $derived(
    embedded
      ? {
          linked: false,
          checkedKeys: session.checkedShopKeys,
          linkedKeys: new Set<string>(),
        }
      : getRecipeShopCheckedKeys(recipeId, session.checkedShopKeys, {
          variantId: effectiveVariantId,
          excludedOptionalGroupIds: activeExcludedOptionalIds,
        }),
  );

  $effect(() => {
    session.sync({
      sessionKey,
      entryKey,
      isStandaloneSession,
      initialSession,
      controlledScale: controlledScale !== undefined,
      controlledExcluded: controlledExcludedOptionalIds !== undefined,
      getCurrentSessionKey: () => sessionKey,
    });
  });

  function persist(
    scaleOverride?: number,
    excludedOverride?: readonly string[],
  ): void {
    session.persist({
      sessionKey,
      scale: scaleOverride ?? activeScale,
      checkedShopKeys: standaloneEntry
        ? standaloneEntry.checkedShopKeys
        : session.checkedShopKeys,
      excludedOptionalGroupIds: excludedOverride ?? activeExcludedOptionalIds,
      isStandaloneSession,
      onSessionChange,
      onStepsChange,
    });
  }

  function handleToggleIngredient(id: string): void {
    session.toggleIngredient(id);
    persist();
  }

  function handleToggleGroup(id: string): void {
    session.toggleGroup(id);
    persist();
  }

  function handleToggleOptionalGroup(groupId: string): void {
    session.toggleOptionalGroup(groupId, {
      recipeId,
      variantId: effectiveVariantId,
      embedded,
      standalone: Boolean(standaloneEntry),
      activeExcludedOptionalIds,
      onControlledExcludedOptionalChange,
      persist,
    });
  }

  function switchMode(next: 'cook' | 'shop'): void {
    mode = next;
    if (syncRoute) {
      navigate(
        buildRecipeDetailUrl(recipeId, {
          mode: next,
          variantId: effectiveVariantId,
        }),
      );
    }
  }
</script>

{#if baseRecipe && resolved}
  <article class="recipe-view">
    {#if !embedded}
      <RecipeHero
        recipe={resolved.activeRecipe}
        {imageUrl}
        scale={activeScale}
        variants={baseRecipe.variants ?? []}
        activeVariantId={effectiveVariantId}
        onSelectVariant={(vId) => {
          if (syncRoute) {
            navigate(buildRecipeDetailUrl(recipeId, { mode, variantId: vId }));
          }
        }}
      >
        {#snippet actions()}
          <RecipeHeroActions
            recipe={baseRecipe}
            scale={activeScale}
            variantId={effectiveVariantId}
            excludedOptionalGroupIds={activeExcludedOptionalIds}
            inGroceryList={Boolean(standaloneEntry)}
            onToggleGroceryList={() =>
              session.toggleGroceryList({
                recipeId: baseRecipe.id,
                variantId: effectiveVariantId,
                standaloneEntry,
                activeScale,
                activeExcludedOptionalIds,
              })}
          />
        {/snippet}
      </RecipeHero>
    {/if}

    <RecipeToolbar
      {embedded}
      {mode}
      scale={activeScale}
      yieldSpec={baseRecipe.yield}
      hasCookProgress={session.hasCookProgress}
      onModeChange={switchMode}
      onScaleChange={(next) =>
        session.changeScale(next, {
          recipeId,
          variantId: effectiveVariantId,
          embedded,
          standalone: Boolean(standaloneEntry),
          onControlledScaleChange,
          persist,
        })}
      onResetProgress={() => {
        session.resetCookProgress();
        persist();
      }}
    >
      {#snippet embeddedTitle()}
        <h2 class="embedded-title">
          <a
            href={href(
              buildRecipeDetailUrl(baseRecipe.id, {
                variantId: effectiveVariantId,
              }),
            )}
          >
            {resolved.displayName}
          </a>
        </h2>
      {/snippet}
    </RecipeToolbar>

    {#if mode === 'cook'}
      <div
        role={embedded ? undefined : 'tabpanel'}
        aria-labelledby={embedded ? undefined : 'tab-cook'}
      >
        <CookTable
          recipeName={resolved.displayName}
          groups={resolved.allGroups}
          blocks={resolved.allBlocks}
          hasSubRecipes={resolved.hasSubRecipes}
          scale={activeScale}
          checkedIngredientIds={session.checkedIngredientIds}
          checkedGroupIds={session.checkedGroupIds}
          excludedOptionalGroupIds={activeExcludedOptionalIds}
          onToggleIngredient={handleToggleIngredient}
          onToggleGroup={handleToggleGroup}
          onToggleOptionalGroup={handleToggleOptionalGroup}
          onOpenSubRecipe={(subId, subVarId) =>
            navigate(buildRecipeDetailUrl(subId, { variantId: subVarId }))}
        />
      </div>
    {:else}
      <div role="tabpanel" aria-labelledby="tab-shop">
        <RecipeShopSection
          recipeId={baseRecipe.id}
          scopeKey={`recipe:${entryKey}`}
          items={shopItems}
          checkedKeys={shopLink.checkedKeys}
          onToggle={(key) =>
            void session.toggleShopKey(key, {
              recipeId,
              variantId: effectiveVariantId,
              embedded,
              linked: shopLink.linked,
              linkedKeys: shopLink.linkedKeys,
              standalone: Boolean(standaloneEntry),
              activeScale,
              excludedOptionalGroupIds: activeExcludedOptionalIds,
              persist,
            })}
          onReset={() =>
            void session.resetShopKeys({
              recipeId,
              variantId: effectiveVariantId,
              embedded,
              linked: shopLink.linked,
              standalone: Boolean(standaloneEntry),
              activeScale,
              excludedOptionalGroupIds: activeExcludedOptionalIds,
              persist,
            })}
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
