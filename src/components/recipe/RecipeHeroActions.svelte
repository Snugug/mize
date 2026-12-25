<script lang="ts">
  /**
   * Action buttons rendered inside RecipeHero: Favorite, Add to Meal,
   * Add/Remove from Global Grocery List, Share, and Edit.
   */
  import { shareRecipeFile } from '$lib/recipe/share';
  import { hasDraft, updateRecipeMeta } from '$lib/state/cookbook.svelte';
  import { buildRecipeEditUrl } from '$lib/state/recipe-view-helpers';
  import { navigate } from '$lib/state/router.svelte';
  import type { RecipeRecord } from '$lib/types';
  import AddToMealPopover from '$components/recipe/AddToMealPopover.svelte';
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    recipe: RecipeRecord;
    scale: number;
    variantId?: string;
    excludedOptionalGroupIds?: readonly string[];
    inGroceryList: boolean;
    onToggleGroceryList: () => void;
  }

  const {
    recipe,
    scale,
    variantId,
    excludedOptionalGroupIds,
    inGroceryList,
    onToggleGroceryList,
  }: Props = $props();

  let sharing = $state(false);

  async function handleShare(): Promise<void> {
    if (sharing) return;
    sharing = true;
    try {
      await shareRecipeFile(recipe);
    } finally {
      sharing = false;
    }
  }
</script>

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

<AddToMealPopover
  recipeId={recipe.id}
  {scale}
  {variantId}
  {excludedOptionalGroupIds}
/>

<button
  type="button"
  class={['btn', 'btn-ghost', 'btn-icon', inGroceryList && 'grocery-active']}
  aria-pressed={inGroceryList}
  aria-label={inGroceryList ? 'Remove from grocery list' : 'Add to grocery list'}
  title={inGroceryList ? 'In grocery list' : 'Add to grocery list'}
  onclick={onToggleGroceryList}
>
  <Icon name={inGroceryList ? 'cart-filled' : 'cart-add'} size={18} />
</button>

<button
  type="button"
  class="btn btn-ghost btn-icon"
  aria-label="Share recipe"
  title="Share recipe"
  disabled={sharing}
  onclick={() => void handleShare()}
>
  <Icon name="share" size={18} />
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
  onclick={() => navigate(buildRecipeEditUrl(recipe.id, variantId))}
>
  <Icon name="edit" size={18} />
</button>

<style>
  .grocery-active,
  .draft-active {
    color: var(--spine-gold-bright) !important;
  }

  .fav-active {
    color: var(--favorite-dark) !important;
  }
</style>
