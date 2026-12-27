<script lang="ts">
  import { onDestroy, onMount, type Component } from 'svelte';
  import {
    applyUpdate,
    dismissUpdate,
    initServiceWorker,
    swState,
  } from '$lib/pwa/sw.svelte';
  import { initStorageProtection } from '$lib/pwa/storage.svelte';
  import { attachWakeLockVisibility } from '$lib/pwa/wakelock.svelte';
  import { loadCookbook } from '$lib/state/cookbook.svelte';
  import { initRouter, router } from '$lib/state/router.svelte';
  import { href } from '$lib/state/routes';
  import { driveState, initDriveSync } from '$lib/sync/gdrive-session.svelte';
  import AppNav from '$components/ui/AppNav.svelte';
  import UpdatePrompt from '$components/ui/UpdatePrompt.svelte';
  import LibraryView from '$views/LibraryView.svelte';
  import RecipeView from '$views/RecipeView.svelte';
  import RecipeEditorView from '$views/RecipeEditorView.svelte';
  import MealsView from '$views/MealsView.svelte';
  import MealDetailView from '$views/MealDetailView.svelte';
  import GroceryView from '$views/GroceryView.svelte';

  let cleanupRouter: (() => void) | undefined;
  let cleanupWakeLock: (() => void) | undefined;
  let cleanupStorage: (() => void) | undefined;
  let cleanupSw: (() => void) | undefined;
  let cleanupDrive: (() => void) | undefined;

  let SyncViewComponent = $state<Component<{ initialCode?: string }> | null>(
    null,
  );
  let syncViewError = $state(false);
  let syncViewLoading: Promise<void> | undefined;

  function ensureSyncViewLoaded(): void {
    if (SyncViewComponent || syncViewLoading) return;
    syncViewError = false;
    syncViewLoading = import('$views/SyncView.svelte')
      .then((mod) => {
        SyncViewComponent = mod.default;
      })
      .catch(() => {
        syncViewError = true;
      })
      .finally(() => {
        syncViewLoading = undefined;
      });
  }

  onMount(() => {
    cleanupRouter = initRouter();
    cleanupWakeLock = attachWakeLockVisibility();
    cleanupStorage = initStorageProtection();
    cleanupSw = initServiceWorker();
    cleanupDrive = initDriveSync();
    void loadCookbook();
  });

  onDestroy(() => {
    cleanupRouter?.();
    cleanupWakeLock?.();
    cleanupStorage?.();
    cleanupSw?.();
    cleanupDrive?.();
  });

  $effect(() => {
    if (router.route.name === 'sync') {
      ensureSyncViewLoaded();
    }
    if (typeof document !== 'undefined') {
      document.title =
        router.route.name === 'sync' ? 'Sync & Backup — Mize' : 'Mize';
    }
  });

  const showUpdatePrompt = $derived(
    swState.needRefresh &&
      router.route.name !== 'sync' &&
      driveState.status !== 'syncing',
  );
</script>

<a href="#main-content" class="skip-link">Skip to content</a>

<div class="app-shell">
  <AppNav />

  <UpdatePrompt
    open={showUpdatePrompt}
    onReload={applyUpdate}
    onDismiss={dismissUpdate}
  />

  <main id="main-content" class="main-shell">
    {#if router.route.name === 'library'}
      <LibraryView />
    {:else if router.route.name === 'sync'}
      {#if SyncViewComponent}
        <SyncViewComponent initialCode={router.route.code} />
      {:else if syncViewError}
        <section class="sync-loading">
          <header class="sync-loading-head">
            <h1>Sync &amp; Backup</h1>
          </header>
          <p class="sync-load-err" role="alert">
            Could not load Sync &amp; Backup.
          </p>
          <div>
            <button
              type="button"
              class="btn btn-sm"
              onclick={ensureSyncViewLoaded}
            >
              Retry
            </button>
          </div>
        </section>
      {:else}
        <section class="sync-loading" aria-busy="true">
          <header class="sync-loading-head">
            <h1>Sync &amp; Backup</h1>
          </header>
        </section>
      {/if}
    {:else if router.route.name === 'recipe-new'}
      <RecipeEditorView />
    {:else if router.route.name === 'recipe-edit'}
      <RecipeEditorView
        recipeId={router.route.id}
        initialVariantId={router.route.variantId}
      />
    {:else if router.route.name === 'recipe-detail'}
      <RecipeView
        recipeId={router.route.id}
        variantId={router.route.variantId}
        initialMode={router.route.mode}
      />
    {:else if router.route.name === 'meals'}
      <MealsView />
    {:else if router.route.name === 'grocery'}
      <GroceryView />
    {:else if router.route.name === 'meal-detail'}
      <MealDetailView
        mealId={router.route.id}
        initialMode={router.route.mode}
        initialRecipeId={router.route.recipeId}
      />
    {/if}
  </main>

  <footer class="site-footer">
    <nav class="footer-nav" aria-label="About and legal">
      <a href={href('/about')}>About Mize</a>
      <a href={href('/privacy')}>Privacy Policy</a>
    </nav>
  </footer>
</div>

<style>
  .skip-link {
    position: absolute;
    inset-block-start: -4rem;
    inset-inline-start: 1rem;
    z-index: 50;
    padding: 0.5rem 0.9rem;
    border-radius: var(--radius-md);
    background: var(--accent);
    color: var(--accent-ink);
    text-decoration: none;
    font-weight: var(--font-body-bold-weight);
  }

  .skip-link:focus {
    inset-block-start: 0.75rem;
  }

  .app-shell {
    min-block-size: 100dvh;
    display: flex;
    flex-direction: column;
    padding-inline-start: var(--spine-width);
    background: var(--bg);
  }

  .main-shell {
    flex: 1 0 auto;
    inline-size: 100%;
    max-inline-size: 74rem;
    margin-inline: auto;
    padding: var(--space-5) clamp(1rem, 3vw, 2.5rem) var(--space-6);
  }

  .sync-loading {
    display: grid;
    gap: var(--space-4);
    align-content: start;
    min-block-size: 28rem;
  }

  .sync-loading-head {
    padding-block-end: var(--space-3);
    border-block-end: 2px solid var(--border-strong);
  }

  .sync-loading-head h1 {
    font-size: clamp(1.8rem, 3.4vw, 2.5rem);
  }

  .sync-load-err {
    color: var(--danger);
    font-size: 0.95rem;
  }

  .site-footer {
    inline-size: 100%;
    max-inline-size: 74rem;
    margin-inline: auto;
    padding: 0 clamp(1rem, 3vw, 2.5rem) var(--space-5);
  }

  .footer-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 1.25rem;
    padding-block-start: var(--space-3);
    border-block-start: 1px solid var(--border);
    font-size: 0.85rem;
  }

  .footer-nav a {
    color: var(--ink-muted);
    text-decoration: none;
    padding-block: 0.25rem;
  }

  .footer-nav a:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  @media (max-width: 719px), (pointer: coarse) {
    .footer-nav a {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
    }
  }

  @media (max-width: 820px) {
    .app-shell {
      padding-inline-start: 0;
    }

    .main-shell {
      padding: calc(var(--mobile-nav-height) + var(--space-4))
        var(--space-3)
        var(--space-5);
    }

    .site-footer {
      padding: 0 var(--space-3) var(--space-5);
    }

    .app-shell:has(:global(.update-prompt:popover-open)) .main-shell {
      padding-block-start: calc(
        var(--mobile-nav-height) + var(--update-strip-height) + var(--space-4)
      );
    }
  }
</style>
