<script lang="ts">
  import { database } from '$lib/db/client';
  import { aggregateIngredients } from '$lib/nlp';
  import {
    cookbook,
    hasDraft,
    isInActiveMeal,
    notify,
    toggleRecipeInActiveMeal,
    updateRecipeMeta,
  } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { CookSessionRecord, RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import ScaleBar from '$components/ui/ScaleBar.svelte';
  import CookTable from '$components/recipe/CookTable.svelte';
  import RecipeHero from '$components/recipe/RecipeHero.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';

  interface Props {
    recipeId: string;
    initialMode?: 'cook' | 'shop';
    sessionKeyOverride?: string;
    controlledScale?: number;
    onControlledScaleChange?: (next: number) => void;
    embedded?: boolean;
  }

  const {
    recipeId,
    initialMode = 'cook',
    sessionKeyOverride,
    controlledScale,
    onControlledScaleChange,
    embedded = false,
  }: Props = $props();

  const recipe = $derived<RecipeRecord | undefined>(
    cookbook.recipes.find((r) => r.id === recipeId),
  );
  const imageUrl = $derived(
    recipe?.imageHash ? cookbook.imageUrls[recipe.imageHash] : undefined,
  );
  const inMeal = $derived(isInActiveMeal(recipeId));

  let mode = $state<'cook' | 'shop'>('cook');
  $effect(() => {
    mode = embedded ? 'cook' : initialMode;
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

  function persistSession(): void {
    const record: CookSessionRecord = {
      key: sessionKey,
      scale: activeScale,
      checkedIngredientIds: [...checkedIngredientIds],
      checkedGroupIds: [...checkedGroupIds],
      checkedShopKeys: [...checkedShopKeys],
      updatedAt: Date.now(),
    };
    void database.putSession(record);
  }

  function handleScaleChange(next: number): void {
    if (onControlledScaleChange) onControlledScaleChange(next);
    else scale = next;
    persistSession();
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
    if (!embedded) {
      navigate(`/recipe/${recipeId}${next === 'shop' ? '?mode=shop' : ''}`);
    }
  }
</script>

{#if recipe}
  <article class="recipe-view">
    <RecipeHero {recipe} {imageUrl} scale={activeScale} {embedded}>
      {#snippet actions()}
        <button
          type="button"
          class={['btn', 'btn-sm', inMeal && 'btn-warm']}
          aria-pressed={inMeal}
          title={inMeal ? 'Remove from Current Meal' : 'Add to Current Meal'}
          onclick={async () => {
            const added = await toggleRecipeInActiveMeal(recipe.id, activeScale);
            notify(added ? 'Added to Current Meal' : 'Removed from Current Meal');
          }}
        >
          <Icon name={inMeal ? 'check' : 'plus'} size={15} />
          <span>Meal</span>
        </button>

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
          class={['btn', 'btn-sm', hasDraft(`recipe:${recipe.id}`) && 'btn-warm']}
          onclick={() => navigate(`/recipe/${recipe.id}/edit`)}
        >
          <Icon name="edit" size={15} />
          <span>{hasDraft(`recipe:${recipe.id}`) ? 'Edit Draft' : 'Edit'}</span>
        </button>
      {/snippet}
    </RecipeHero>

    <div class="toolbar">
      {#if !embedded}
        <div class="tablist" role="tablist" aria-label="Recipe mode">
          <button
            type="button"
            role="tab"
            id="tab-cook"
            class="tab"
            aria-selected={mode === 'cook'}
            onclick={() => switchMode('cook')}
          >
            <Icon name="utensils" size={16} />
            <span>Cook</span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-shop"
            class="tab"
            aria-selected={mode === 'shop'}
            onclick={() => switchMode('shop')}
          >
            <Icon name="cart" size={16} />
            <span>Shop</span>
          </button>
        </div>
      {/if}

      <div class="toolbar-controls">
        {#if mode === 'cook' || embedded}
          <button
            type="button"
            class="btn btn-ghost btn-icon reset-btn"
            aria-label="Reset checked steps"
            title="Reset checked steps"
            disabled={!hasCookProgress}
            onclick={() => {
              checkedIngredientIds = [];
              checkedGroupIds = [];
              persistSession();
            }}
          >
            <Icon name="reset" size={17} />
          </button>
        {/if}

        <ScaleBar
          scale={activeScale}
          yieldSpec={recipe.yield}
          onChange={handleScaleChange}
        />
      </div>
    </div>

    {#if mode === 'cook' || embedded}
      <div role="tabpanel" aria-labelledby={embedded ? undefined : 'tab-cook'}>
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
    gap: var(--space-3);
  }

  .fav-active {
    color: var(--warm);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding-block-end: 0.35rem;
    border-block-end: 1px solid var(--border);
  }

  .toolbar-controls {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-inline-start: auto;
  }

  .reset-btn:disabled {
    visibility: hidden;
  }

  .tablist {
    display: inline-flex;
    gap: 0.25rem;
  }

  .tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-block-size: 2.5rem;
    padding: 0.35rem 0.85rem;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-weight: 600;
    font-size: 0.94rem;
  }

  .tab[aria-selected='true'] {
    color: var(--accent);
  }

  .tab[aria-selected='true']::after {
    content: '';
    position: absolute;
    inset-inline: 0.3rem;
    inset-block-end: -0.4rem;
    border-block-end: 3px solid var(--accent);
  }

  .missing {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 4rem var(--space-4);
  }
</style>
