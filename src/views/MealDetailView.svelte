<script lang="ts">
  import {
    applyMealShopReset,
    applyMealShopToggle,
    materializeMealCheckedKeys,
    recomputeMealSummaryCheckedKeys,
    type LinkedShopItem,
  } from '$lib/grocery';
  import { splitProcedureLines } from '$lib/nlp';
  import { buildPrepPlan, pruneMealPlan } from '$lib/planner';
  import {
    setMealDateTime,
    setMealOverride,
  } from '$lib/planner/mutations';
  import { cookbook, saveMeal } from '$lib/state/cookbook.svelte';
  import { setMealIncludedInGroceryList } from '$lib/state/grocery.svelte';
  import {
    countValidDoneLines,
    MealSessionsController,
  } from '$lib/state/meal-sessions.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { MealRecord, RecipeRecord } from '$lib/types';
  import AddRecipesDialog from '$components/meal/AddRecipesDialog.svelte';
  import MealHeader from '$components/meal/MealHeader.svelte';
  import MealRail from '$components/meal/MealRail.svelte';
  import MealShopSection from '$components/meal/MealShopSection.svelte';
  import PrepPlanView from '$components/meal/PrepPlanView.svelte';
  import Icon from '$components/ui/Icon.svelte';
  import RecipeView from '$views/RecipeView.svelte';

  interface Props {
    mealId: string;
    initialMode?: 'cook' | 'shop' | 'plan';
    initialRecipeId?: string;
  }

  const { mealId, initialMode = 'cook', initialRecipeId }: Props = $props();

  const meal = $derived<MealRecord | undefined>(
    cookbook.meals.find((m) => m.id === mealId),
  );
  const recipeMap = $derived(new Map(cookbook.recipes.map((r) => [r.id, r])));
  const sessions = new MealSessionsController();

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

  const sessionLoadKey = $derived(
    `${meal?.id ?? ''}|${resolvedItems.map((i) => i.recipe.id).join(',')}`,
  );

  $effect(() => {
    const [mId, idList] = sessionLoadKey.split('|');
    const ids = idList ? idList.split(',').filter(Boolean) : [];
    void sessions.load(mId, ids);
  });

  const dishItems = $derived(
    resolvedItems.map(({ recipe }) => {
      const totalSteps = recipe.groups.reduce(
        (sum, g) => sum + splitProcedureLines(g.procedure).length,
        0,
      );
      return {
        recipeId: recipe.id,
        name: recipe.name,
        doneSteps: Math.min(
          countValidDoneLines(recipe, sessions.sessionsByRecipe[recipe.id]),
          totalSteps,
        ),
        totalSteps,
      };
    }),
  );

  let mode = $state<'cook' | 'shop' | 'plan'>('cook');
  let selectedRecipeId = $state<string | undefined>(undefined);
  let lastAppliedInitialRecipeId = $state<string | undefined>(undefined);
  let pickerOpen = $state(false);

  $effect(() => {
    mode = initialMode;
  });

  $effect(() => {
    if (
      initialRecipeId &&
      initialRecipeId !== lastAppliedInitialRecipeId &&
      resolvedItems.some((i) => i.recipe.id === initialRecipeId)
    ) {
      lastAppliedInitialRecipeId = initialRecipeId;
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

  const prepPlan = $derived(
    buildPrepPlan({
      items: resolvedItems.map(({ entry, recipe }) => ({
        recipe,
        scale: entry.scale,
      })),
      serveDate: meal?.serveDate,
      serveTime: meal?.serveTime,
      plan: meal?.plan,
    }),
  );

  async function mutateMeal(
    updater: (copy: MealRecord) => MealRecord | void,
  ): Promise<void> {
    if (!meal) return;
    const copy: MealRecord = structuredClone($state.snapshot(meal));
    const next = updater(copy) ?? copy;
    await saveMeal(next);
  }

  function selectRecipe(id: string): void {
    selectedRecipeId = id;
    if (mode !== 'cook') {
      mode = 'cook';
      navigate(`/meal/${mealId}`);
    }
  }

  function toggleMode(target: 'plan' | 'shop'): void {
    if (mode === target) {
      mode = 'cook';
      navigate(`/meal/${mealId}`);
      return;
    }
    mode = target;
    navigate(`/meal/${mealId}?mode=${target}`);
  }
</script>

{#if meal}
  <section class="meal-page">
    <MealHeader
      name={meal.name}
      serveDate={meal.serveDate}
      serveTime={meal.serveTime}
      onRename={(next) =>
        mutateMeal((c) => {
          c.name = next;
        })}
      onDateTimeChange={(patch) => mutateMeal((c) => setMealDateTime(c, patch))}
    />

    <div class="meal-shell">
      <MealRail
        name={meal.name}
        {mode}
        items={dishItems}
        {selectedRecipeId}
        onSelectRecipe={selectRecipe}
        onSelectPlan={() => toggleMode('plan')}
        onSelectShop={() => toggleMode('shop')}
        onOpenPicker={() => (pickerOpen = true)}
      />

      <div class="meal-stage">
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
        {:else if mode === 'plan'}
          <PrepPlanView
            plan={prepPlan}
            {recipeMap}
            sessionsByRecipe={sessions.sessionsByRecipe}
            serveDate={meal.serveDate}
            onSetOverride={(taskId, ov) =>
              mutateMeal((c) =>
                setMealOverride(c, recipeMap.get(taskId.split(':')[0]), taskId, ov),
              )}
            onToggleStepAll={(rid, grp, sc) =>
              sessions.toggleStepAll(meal.id, rid, grp, sc)}
            onToggleIngredient={(rid, ingId, sc) =>
              sessions.toggleIngredient(meal.id, rid, ingId, sc)}
            onToggleProcedureLine={(rid, key, sc) =>
              sessions.toggleProcedureLine(meal.id, rid, key, sc)}
            onOpenRecipe={selectRecipe}
          />
        {:else if mode === 'shop'}
          <MealShopSection
            {meal}
            {recipeMap}
            onToggleIncludeInGroceryList={() =>
              void setMealIncludedInGroceryList(
                meal.id,
                !meal.includeInGroceryList,
              )}
            onToggleItem={(item: LinkedShopItem) => {
              const targetRefs = item.checked
                ? item.contributorRefs
                : item.uncheckedRefs;
              const targetIds = new Set<string>();
              for (const ref of targetRefs) {
                if (ref.kind === 'meal-recipe') {
                  targetIds.add(ref.recipeId);
                }
              }
              void mutateMeal((c) =>
                applyMealShopToggle(
                  c,
                  item.canonicalKey,
                  targetIds,
                  !item.checked,
                  recipeMap,
                ),
              );
            }}
            onReset={(filterIds) =>
              void mutateMeal((c) =>
                applyMealShopReset(
                  c,
                  filterIds.length > 0 ? new Set(filterIds) : undefined,
                  recipeMap,
                ),
              )}
          />
        {:else if activeEntry}
          <RecipeView
            recipeId={activeEntry.recipe.id}
            syncRoute={false}
            embedded
            sessionKeyOverride={`meal:${meal.id}:${activeEntry.recipe.id}`}
            initialSession={sessions.sessionsByRecipe[activeEntry.recipe.id]}
            controlledScale={activeEntry.entry.scale}
            onControlledScaleChange={(next) =>
              mutateMeal((c) => {
                c.items = c.items.map((i) =>
                  i.recipeId === activeEntry.recipe.id
                    ? { ...i, scale: next }
                    : i,
                );
              })}
            onSessionChange={(rec) =>
              sessions.syncFromRecipeView(activeEntry.recipe.id, rec)}
          />
        {/if}
      </div>
    </div>
  </section>

  <AddRecipesDialog
    open={pickerOpen}
    selectedIds={meal.items.map((i) => i.recipeId)}
    onClose={() => (pickerOpen = false)}
    onToggleRecipe={(recipeId) =>
      mutateMeal((c) => {
        const materialized = materializeMealCheckedKeys(c, recipeMap);
        const exists = materialized.items.some((i) => i.recipeId === recipeId);
        materialized.items = exists
          ? materialized.items.filter((i) => i.recipeId !== recipeId)
          : [
              ...materialized.items,
              { recipeId, scale: 1, addedAt: Date.now(), checkedShopKeys: [] },
            ];
        const next = exists
          ? pruneMealPlan(materialized, cookbook.recipes)
          : materialized;
        next.checkedShopKeys = recomputeMealSummaryCheckedKeys(next, recipeMap);
        return next;
      })}
  />
{:else if cookbook.ready}
  <div class="empty">
    <h1>Meal not found</h1>
    <a href={href('/meals')} class="btn btn-primary">Meals</a>
  </div>
{/if}

<style>
  .meal-page {
    display: grid;
    gap: var(--space-5);
  }

  .meal-shell {
    --collapsed: 0;
    display: grid;
    grid-template-columns: 16.5rem minmax(0, 1fr);
    gap: var(--space-5);
    align-items: start;
  }

  @media (max-width: 899px) {
    .meal-shell {
      --collapsed: 1;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-4);
    }
  }

  .meal-stage {
    min-inline-size: 0;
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
