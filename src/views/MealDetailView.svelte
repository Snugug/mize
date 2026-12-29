<script lang="ts">
  import {
    applyMealShopReset,
    applyMealShopToggle,
    type LinkedShopItem,
  } from '$lib/grocery';
  import { buildMealPrepPlanWithSubRecipes } from '$lib/planner/sub-recipes';
  import {
    reorderMealWindowTasks,
    setMealDateTime,
    setMealOverride,
  } from '$lib/planner/mutations';
  import { parsePlanTaskId, recipeEntryKey } from '$lib/recipe/variants';
  import { cookbook, saveMeal } from '$lib/state/cookbook.svelte';
  import { setMealIncludedInGroceryList } from '$lib/state/grocery.svelte';
  import { buildRecipeDetailUrl } from '$lib/state/recipe-view-helpers';
  import {
    buildMealDishItems,
    collectTargetEntryKeys,
    resolveMealItems,
    setMealEntryExcludedOptionals,
    setMealEntryScale,
    toggleMealEntry,
  } from '$lib/state/meal-detail';
  import { MealSessionsController } from '$lib/state/meal-sessions.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { MealRecord } from '$lib/types';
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

  let batchShared = $state(true);
  const resolvedItems = $derived(resolveMealItems(meal, recipeMap));
  const subPlan = $derived(
    buildMealPrepPlanWithSubRecipes(meal, recipeMap, { batchShared }),
  );

  const sessionLoadKey = $derived(
    `${meal?.id ?? ''}|${cookbook.reloadVersion}|${[
      ...resolvedItems.map((i) => i.entryKey),
      ...subPlan.batchTrackKeys,
    ].join(',')}`,
  );

  $effect(() => {
    const [mId, , idList] = sessionLoadKey.split('|');
    const keys = idList ? idList.split(',').filter(Boolean) : [];
    void sessions.load(mId, keys);
  });

  const dishItems = $derived(
    buildMealDishItems(resolvedItems, sessions.sessionsByRecipe),
  );

  let mode = $state<'cook' | 'shop' | 'plan'>('cook');
  let selectedEntryKey = $state<string | undefined>(undefined);
  let lastAppliedInitialRecipeId = $state<string | undefined>(undefined);
  let pickerOpen = $state(false);

  $effect(() => {
    mode = initialMode;
  });

  $effect(() => {
    if (
      initialRecipeId &&
      initialRecipeId !== lastAppliedInitialRecipeId &&
      resolvedItems.some((i) => i.entryKey === initialRecipeId)
    ) {
      lastAppliedInitialRecipeId = initialRecipeId;
      selectedEntryKey = initialRecipeId;
      return;
    }
    if (
      !selectedEntryKey ||
      !resolvedItems.some((i) => i.entryKey === selectedEntryKey)
    ) {
      selectedEntryKey = resolvedItems[0]?.entryKey;
    }
  });

  const activeEntry = $derived(
    resolvedItems.find((i) => i.entryKey === selectedEntryKey),
  );

  const planSessionsByRecipe = $derived.by(() => {
    const out: Record<string, (typeof sessions.sessionsByRecipe)[string]> = {
      ...sessions.sessionsByRecipe,
    };
    for (const [trackKey, ownerKey] of Object.entries(
      subPlan.sessionOwnerByTrackKey,
    )) {
      if (sessions.sessionsByRecipe[ownerKey]) {
        out[trackKey] = sessions.sessionsByRecipe[ownerKey];
      }
    }
    return out;
  });

  function resolveSessionOwner(trackKey: string): string {
    return subPlan.sessionOwnerByTrackKey[trackKey] ?? trackKey;
  }

  function openPlanTarget(trackKey: string): void {
    const target = subPlan.openTargetByTrackKey[trackKey];
    if (target?.kind === 'recipe') {
      navigate(
        buildRecipeDetailUrl(target.recipeId, { variantId: target.variantId }),
      );
      return;
    }
    selectDish(target?.entryKey ?? trackKey);
  }

  async function mutateMeal(
    updater: (copy: MealRecord) => MealRecord | void,
  ): Promise<void> {
    if (!meal) return;
    const copy: MealRecord = structuredClone($state.snapshot(meal));
    const next = updater(copy) ?? copy;
    await saveMeal(next);
  }

  function selectDish(entryKey: string): void {
    selectedEntryKey = entryKey;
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
        selectedRecipeId={selectedEntryKey}
        onSelectRecipe={selectDish}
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
            plan={subPlan.plan}
            recipeMap={subPlan.resolvedRecipeMap}
            sessionsByRecipe={planSessionsByRecipe}
            serveDate={meal.serveDate}
            sharedBatches={subPlan.sharedBatches}
            {batchShared}
            prerequisitesByTaskId={subPlan.prerequisitesByTaskId}
            onToggleBatchShared={(next) => (batchShared = next)}
            onSetOverride={(taskId, ov) =>
              mutateMeal((c) =>
                setMealOverride(
                  c,
                  subPlan.resolvedRecipeMap.get(parsePlanTaskId(taskId).entryKey),
                  taskId,
                  ov,
                ),
              )}
            onReorderWindow={(windowTaskIds, taskId, direction) =>
              mutateMeal((c) =>
                reorderMealWindowTasks(
                  c,
                  windowTaskIds,
                  taskId,
                  direction,
                  subPlan.prerequisitesByTaskId,
                ),
              )}
            onToggleStepAll={(entryKey, grp, sc) =>
              sessions.toggleStepAll(
                meal.id,
                resolveSessionOwner(entryKey),
                grp,
                sc,
              )}
            onToggleIngredient={(entryKey, ingId, sc) =>
              sessions.toggleIngredient(
                meal.id,
                resolveSessionOwner(entryKey),
                ingId,
                sc,
              )}
            onToggleProcedureLine={(entryKey, key, sc) =>
              sessions.toggleProcedureLine(
                meal.id,
                resolveSessionOwner(entryKey),
                key,
                sc,
              )}
            onOpenRecipe={openPlanTarget}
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
              const targetKeys = collectTargetEntryKeys(item);
              void mutateMeal((c) =>
                applyMealShopToggle(
                  c,
                  item.canonicalKey,
                  targetKeys,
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
            recipeId={activeEntry.baseRecipe.id}
            variantId={activeEntry.entry.variantId}
            syncRoute={false}
            embedded
            sessionKeyOverride={`meal:${meal.id}:${activeEntry.entryKey}`}
            initialSession={sessions.sessionsByRecipe[activeEntry.entryKey]}
            controlledScale={activeEntry.entry.scale}
            onControlledScaleChange={(next) =>
              mutateMeal((c) =>
                setMealEntryScale(c, activeEntry.entryKey, next),
              )}
            controlledExcludedOptionalIds={activeEntry.entry
              .excludedOptionalGroupIds ?? []}
            onControlledExcludedOptionalChange={(next) =>
              mutateMeal((c) =>
                setMealEntryExcludedOptionals(
                  c,
                  activeEntry.entryKey,
                  next,
                  recipeMap,
                ),
              )}
            onSessionChange={(rec) =>
              sessions.syncFromRecipeView(activeEntry.entryKey, rec)}
          />
        {/if}
      </div>
    </div>
  </section>

  <AddRecipesDialog
    open={pickerOpen}
    selectedKeys={meal.items.map((i) => recipeEntryKey(i.recipeId, i.variantId))}
    onClose={() => (pickerOpen = false)}
    onToggleRecipe={(recipeId, variantId) =>
      mutateMeal((c) =>
        toggleMealEntry(c, recipeId, variantId, recipeMap, cookbook.recipes),
      )}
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
