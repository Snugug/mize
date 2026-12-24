<script lang="ts">
  import { database } from '$lib/db/client';
  import { aggregateIngredients } from '$lib/nlp';
  import {
    cookbook,
    hasDraft,
    updateRecipeMeta,
  } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { CookSessionRecord, RecipeRecord } from '$lib/types';
  import AddToMealPopover from '$components/recipe/AddToMealPopover.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import CookTable from '$components/recipe/CookTable.svelte';
  import RecipeHero from '$components/recipe/RecipeHero.svelte';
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

  const activeScale = $derived(controlledScale ?? scale);
  const sessionKey = $derived(sessionKeyOverride ?? `recipe:${recipeId}`);
  const hasCookProgress = $derived(
    checkedIngredientIds.length > 0 || checkedGroupIds.length > 0,
  );

  $effect(() => {
    const key = sessionKey;
    if (initialSession && initialSession.key === key) {
      if (controlledScale === undefined) scale = initialSession.scale || 1;
      checkedIngredientIds = [...initialSession.checkedIngredientIds];
      checkedGroupIds = [...initialSession.checkedGroupIds];
      checkedShopKeys = [...initialSession.checkedShopKeys];
      return;
    }
    void database.getSession(key).then((saved) => {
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
      checkedShopKeys: [...checkedShopKeys],
      updatedAt: Date.now(),
    };
    onSessionChange?.(record);
    void database.putSession(record);
    onStepsChange?.(checkedGroupIds.length);
  }

  function handleScaleChange(next: number): void {
    if (onControlledScaleChange) onControlledScaleChange(next);
    else scale = next;
    persistSession(next);
  }

  function toggleItem(list: string[], value: string): string[] {
    return list.includes(value)
      ? list.filter((v) => v !== value)
      : [...list, value];
  }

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
          <AddToMealPopover recipeId={recipe.id} scale={activeScale} />

          <button
            type="button"
            class={['btn', 'btn-ghost', 'btn-icon', recipe.favorite && 'fav-active']}
            aria-pressed={recipe.favorite}
            aria-label="Favorite"
            title="Favorite"
            onclick={() => updateRecipeMeta(recipe.id, { favorite: !recipe.favorite })}
          >
            <Icon name={recipe.favorite ? 'heart-filled' : 'heart'} size={18} />
          </button>

          <button
            type="button"
            class={[
              'btn',
              'btn-ghost',
              'btn-icon',
              hasDraft(`recipe:${recipe.id}`) && 'draft-active',
            ]}
            aria-label={hasDraft(`recipe:${recipe.id}`) ? 'Edit Draft' : 'Edit'}
            title={hasDraft(`recipe:${recipe.id}`) ? 'Edit Draft' : 'Edit'}
            onclick={() => navigate(`/recipe/${recipe.id}/edit`)}
          >
            <Icon name="edit" size={18} />
          </button>
        {/snippet}
      </RecipeHero>
    {/if}

    <RecipeToolbar
      {embedded}
      {mode}
      scale={activeScale}
      yieldSpec={recipe.yield}
      {hasCookProgress}
      hasShopProgress={checkedShopKeys.length > 0}
      onModeChange={switchMode}
      onScaleChange={handleScaleChange}
      onResetProgress={() => {
        checkedIngredientIds = [];
        checkedGroupIds = [];
        persistSession();
      }}
      onResetShop={() => {
        checkedShopKeys = [];
        persistSession();
      }}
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
          checkedKeys={checkedShopKeys}
          showBar={false}
          onToggle={(key) => {
            checkedShopKeys = toggleItem(checkedShopKeys, key);
            persistSession();
          }}
          onReset={() => {
            checkedShopKeys = [];
            persistSession();
          }}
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

  .fav-active {
    color: var(--favorite-dark) !important;
  }

  .draft-active {
    color: var(--spine-gold-bright) !important;
  }

  .missing {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 4rem var(--space-4);
  }
</style>
