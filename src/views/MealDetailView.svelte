<script lang="ts">
  import { database } from '$lib/db/client';
  import { aggregateIngredients, splitProcedureLines } from '$lib/nlp';
  import { cookbook, saveMeal } from '$lib/state/cookbook.svelte';
  import { href, navigate } from '$lib/state/router.svelte';
  import type { MealRecord, RecipeRecord } from '$lib/types';
  import Icon from '$components/ui/Icon.svelte';
  import AddRecipesDialog from '$components/meal/AddRecipesDialog.svelte';
  import MealRail from '$components/meal/MealRail.svelte';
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

  let doneByRecipe = $state<Record<string, number>>({});

  $effect(() => {
    const mId = meal?.id;
    const ids = resolvedItems.map((i) => i.recipe.id);
    if (!mId || ids.length === 0) {
      doneByRecipe = {};
      return;
    }
    let cancelled = false;
    void Promise.all(
      ids.map(async (rid) => {
        const session = await database.getSession(`meal:${mId}:${rid}`);
        return [rid, session?.checkedGroupIds?.length ?? 0] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) doneByRecipe = Object.fromEntries(pairs);
    });
    return () => {
      cancelled = true;
    };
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
        doneSteps: Math.min(doneByRecipe[recipe.id] ?? 0, totalSteps),
        totalSteps,
      };
    }),
  );

  let mode = $state<'cook' | 'shop'>('cook');
  let selectedRecipeId = $state<string | undefined>(undefined);
  let pickerOpen = $state(false);
  let draftName = $state('');

  $effect(() => {
    draftName = meal?.name ?? '';
  });

  function commitRename(): void {
    if (!meal) return;
    const trimmed = draftName.trim();
    if (!trimmed) {
      draftName = meal.name;
      return;
    }
    if (trimmed !== meal.name) {
      void mutateMeal((c) => (c.name = trimmed));
    }
  }

  function handleNameKeydown(e: KeyboardEvent): void {
    if (e.isComposing || !meal) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      draftName = meal.name;
      (e.currentTarget as HTMLInputElement).blur();
    }
  }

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

  function selectRecipe(id: string): void {
    selectedRecipeId = id;
    if (mode !== 'cook') {
      mode = 'cook';
      navigate(`/meal/${mealId}`);
    }
  }

  function toggleShop(): void {
    if (mode === 'shop') {
      mode = 'cook';
      navigate(`/meal/${mealId}`);
      return;
    }
    mode = 'shop';
    navigate(`/meal/${mealId}?mode=shop`);
  }
</script>

{#if meal}
  <section class="meal-page">
    <header class="meal-head">
      <label class="sr-only" for="meal-name-input">Meal name</label>
      <input
        id="meal-name-input"
        name="mealName"
        type="text"
        class="meal-name-edit"
        aria-label="Meal name"
        enterkeyhint="done"
        bind:value={draftName}
        onblur={commitRename}
        onkeydown={handleNameKeydown}
      />
    </header>

    <div class="meal-shell">
      <MealRail
        name={meal.name}
        {mode}
        items={dishItems}
        {selectedRecipeId}
        onSelectRecipe={selectRecipe}
        onSelectShop={toggleShop}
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
        {:else if mode === 'cook' && activeEntry}
          <RecipeView
            recipeId={activeEntry.recipe.id}
            syncRoute={false}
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
            onStepsChange={(done) => {
              doneByRecipe = { ...doneByRecipe, [activeEntry.recipe.id]: done };
            }}
          />
        {:else}
          <div class="shop-stage">
            <h2 class="stage-title">Grocery List</h2>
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
      </div>
    </div>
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
  .meal-page {
    display: grid;
    gap: var(--space-5);
  }

  .meal-head {
    display: flex;
    align-items: center;
    padding-block-end: 0.65rem;
    border-block-end: 2px solid var(--border-strong);
  }

  .meal-name-edit {
    inline-size: 100%;
    min-block-size: 2.75rem;
    padding: 0.2rem 0.35rem;
    margin-inline-start: -0.35rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures discretionary-ligatures contextual;
    font-variant-numeric: diagonal-fractions ordinal;
    font-feature-settings: var(--font-title-features);
    font-size: clamp(1.6rem, 3vw, 2.25rem);
    line-height: 1.18;
    color: var(--ink);
    transition: border-color 120ms ease, background-color 120ms ease;
  }

  .meal-name-edit:focus {
    background: var(--surface);
    border-color: var(--border-strong);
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

  .shop-stage {
    display: grid;
    gap: var(--space-3);
  }

  .stage-title {
    font-family: var(--font-title);
    font-weight: var(--font-title-weight);
    font-synthesis-weight: none;
    font-size: clamp(1.35rem, 2.3vw, 1.65rem);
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
