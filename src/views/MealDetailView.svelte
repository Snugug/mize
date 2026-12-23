<script lang="ts">
  import { aggregateIngredients } from '$lib/nlp';
  import {
    activateMeal,
    cookbook,
    notify,
    saveMeal,
  } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { MealRecord, RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import AddRecipesDialog from '$components/meal/AddRecipesDialog.svelte';
  import MealHeader from '$components/meal/MealHeader.svelte';
  import ShopList from '$components/recipe/ShopList.svelte';
  import RecipeView from '$views/RecipeView.svelte';

  interface Props {
    mealId: string;
    initialMode?: 'cook' | 'shop';
    initialRecipeId?: string;
  }

  const { mealId, initialMode = 'cook', initialRecipeId }: Props = $props();

  const meal = $derived<MealRecord | undefined>(
    cookbook.meals.find((m) => m.id === mealId),
  );

  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));

  const resolvedItems = $derived.by(() => {
    if (!meal) return [];
    return meal.items
      .map((entry) => {
        const recipe = recipeMap.get(entry.recipeId);
        return recipe ? { entry, recipe } : null;
      })
      .filter(
        (x): x is { entry: MealRecord['items'][number]; recipe: RecipeRecord } =>
          x !== null,
      );
  });

  let mode = $state<'cook' | 'shop'>('cook');
  let selectedRecipeId = $state<string | undefined>(undefined);
  let pickerOpen = $state(false);

  $effect(() => {
    mode = initialMode;
  });

  $effect(() => {
    if (
      initialRecipeId &&
      resolvedItems.some((i) => i.recipe.id === initialRecipeId)
    ) {
      selectedRecipeId = initialRecipeId;
      return;
    }
    if (
      !selectedRecipeId ||
      !resolvedItems.some((i) => i.recipe.id === selectedRecipeId)
    ) {
      selectedRecipeId = resolvedItems[0]?.recipe.id;
    }
  });

  const activeEntry = $derived(
    resolvedItems.find((i) => i.recipe.id === selectedRecipeId),
  );

  const combinedShopItems = $derived(
    aggregateIngredients(
      resolvedItems.map(({ entry, recipe }) => ({
        recipeName: recipe.name,
        scale: entry.scale,
        ingredients: recipe.groups.flatMap((g) => g.ingredients),
      })),
    ),
  );

  async function mutateMeal(updater: (copy: MealRecord) => void): Promise<void> {
    if (!meal) return;
    const copy: MealRecord = structuredClone($state.snapshot(meal));
    updater(copy);
    await saveMeal(copy);
  }

  function switchMode(next: 'cook' | 'shop'): void {
    mode = next;
    navigate(`/meal/${mealId}${next === 'shop' ? '?mode=shop' : ''}`);
  }
</script>

{#if meal}
  <section class="meal-view">
    <MealHeader
      name={meal.name}
      isActive={meal.isActive}
      {mode}
      recipeCount={resolvedItems.length}
      shopCount={combinedShopItems.length}
      onRename={(next) => mutateMeal((c) => (c.name = next))}
      onSetActive={async () => {
        await activateMeal(meal.id);
        notify(`${meal.name} set as Current Meal`);
      }}
      onOpenPicker={() => (pickerOpen = true)}
      onSwitchMode={switchMode}
    />

    {#if resolvedItems.length === 0}
      <div class="empty">
        <p>No recipes in this meal.</p>
        <button
          type="button"
          class="btn btn-primary"
          onclick={() => (pickerOpen = true)}
        >
          <Icon name="plus" size={16} />
          <span>Add Recipes</span>
        </button>
      </div>
    {:else if mode === 'cook'}
      <div role="tabpanel" aria-labelledby="meal-tab-cook" class="cook-panel">
        <div class="flipper" role="tablist" aria-label="Meal recipes">
          {#each resolvedItems as { entry, recipe } (recipe.id)}
            <button
              type="button"
              role="tab"
              class="flip-pill"
              aria-selected={selectedRecipeId === recipe.id}
              onclick={() => (selectedRecipeId = recipe.id)}
            >
              <span>{recipe.name}</span>
              <span
                class={['pill-scale', 'tabular', Math.abs(entry.scale - 1) <= 0.01 && 'unity']}
              >
                {entry.scale}×
              </span>
            </button>
          {/each}
        </div>

        {#if activeEntry}
          <div class="embedded-wrap">
            <RecipeView
              recipeId={activeEntry.recipe.id}
              embedded
              sessionKeyOverride={`meal:${meal.id}:${activeEntry.recipe.id}`}
              controlledScale={activeEntry.entry.scale}
              onControlledScaleChange={(next) =>
                mutateMeal((c) => {
                  c.items = c.items.map((i) =>
                    i.recipeId === activeEntry.recipe.id
                      ? { ...i, scale: next }
                      : i,
                  );
                })}
            />
          </div>
        {/if}
      </div>
    {:else}
      <div role="tabpanel" aria-labelledby="meal-tab-shop">
        <ShopList
          items={combinedShopItems}
          checkedKeys={meal.checkedShopKeys}
          showSources
          onToggle={(key) =>
            mutateMeal((c) => {
              c.checkedShopKeys = c.checkedShopKeys.includes(key)
                ? c.checkedShopKeys.filter((k) => k !== key)
                : [...c.checkedShopKeys, key];
            })}
          onReset={() => mutateMeal((c) => (c.checkedShopKeys = []))}
        />
      </div>
    {/if}
  </section>

  <AddRecipesDialog
    open={pickerOpen}
    selectedIds={meal.items.map((i) => i.recipeId)}
    onClose={() => (pickerOpen = false)}
    onToggleRecipe={(recipeId) =>
      mutateMeal((c) => {
        const exists = c.items.some((i) => i.recipeId === recipeId);
        c.items = exists
          ? c.items.filter((i) => i.recipeId !== recipeId)
          : [...c.items, { recipeId, scale: 1, addedAt: Date.now() }];
      })}
  />
{:else if cookbook.ready}
  <div class="empty">
    <h1>Meal not found</h1>
    <a href={href('/meals')} class="btn btn-primary">Meals</a>
  </div>
{/if}

<style>
  .meal-view {
    display: grid;
    gap: var(--space-4);
  }

  .cook-panel {
    display: grid;
    gap: var(--space-4);
  }

  .flipper {
    display: flex;
    gap: 0.45rem;
    overflow-x: auto;
    padding-block: 0.15rem;
    scroll-snap-type: inline proximity;
  }

  .flip-pill {
    flex: none;
    scroll-snap-align: start;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-block-size: 2.5rem;
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--ink-muted);
    font-weight: 600;
    font-size: 0.9rem;
  }

  .flip-pill[aria-selected='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: transparent;
  }

  .pill-scale {
    min-inline-size: 3ch;
    text-align: right;
    font-size: 0.78rem;
    opacity: 0.92;
  }

  .pill-scale.unity {
    opacity: 0.55;
  }

  .embedded-wrap {
    padding-block-start: 0.25rem;
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 3.5rem var(--space-4);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-lg);
    color: var(--ink-muted);
  }
</style>
