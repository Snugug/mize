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
  import MealDishSwitcher from '$components/meal/MealDishSwitcher.svelte';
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

  const dishOptions = $derived(
    resolvedItems.map(({ entry, recipe }) => ({
      recipeId: recipe.id,
      name: recipe.name,
      scale: entry.scale,
    })),
  );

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
      onToggleActive={async () => {
        await activateMeal(meal.isActive ? null : meal.id);
        notify(meal.isActive ? `${meal.name} inactive` : `${meal.name} active`);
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
        <MealDishSwitcher
          items={dishOptions}
          {selectedRecipeId}
          onSelect={(id) => (selectedRecipeId = id)}
          onRemove={(id) =>
            mutateMeal((c) => {
              c.items = c.items.filter((i) => i.recipeId !== id);
            })}
        />

        {#if activeEntry}
          <RecipeView
            recipeId={activeEntry.recipe.id}
            syncRoute={false}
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

  .empty {
    display: grid;
    justify-items: center;
    gap: var(--space-3);
    padding: 3.5rem 0;
    border-block: 1px solid var(--border);
    color: var(--ink-muted);
  }
</style>
