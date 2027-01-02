<script lang="ts">
  import { onDestroy, onMount, type Component } from 'svelte';
  import { loadNativeCapabilities } from '$lib/platform/capabilities.svelte';
  import { FEATURE_SERVICE_WORKER, IS_NATIVE } from '$lib/platform/features';
  import {
    clearHandoffMessage,
    confirmPendingHandoffArchive,
    dismissPendingHandoffArchive,
    flushPendingNativeHandoffs,
    handoffState,
    initNativeHandoffs,
  } from '$lib/platform/handoff';
  import { initNativeAppLifecycle } from '$lib/platform/native-app';
  import {
    applyUpdate,
    dismissUpdate,
    initServiceWorker,
    swState,
  } from '$lib/pwa/sw.svelte';
  import { initStorageProtection } from '$lib/pwa/storage.svelte';
  import { attachWakeLockVisibility } from '$lib/pwa/wakelock.svelte';
  import { cookbook, loadCookbook } from '$lib/state/cookbook.svelte';
  import { initRouter, navigate, router } from '$lib/state/router.svelte';
  import { href } from '$lib/state/routes';
  import {
    driveState,
    initDriveSync,
    prepareGoogleSignIn,
    reconnectGoogleDrive,
  } from '$lib/sync/gdrive-session.svelte';
  import AppNav from '$components/ui/AppNav.svelte';
  import ConfirmDialog from '$components/ui/ConfirmDialog.svelte';
  import UpdatePrompt, {
    type ActionToastItem,
  } from '$components/ui/UpdatePrompt.svelte';
  import LibraryView from '$views/LibraryView.svelte';
  import RecipeView from '$views/RecipeView.svelte';
  import RecipeEditorView from '$views/RecipeEditorView.svelte';
  import MealsView from '$views/MealsView.svelte';
  import MealDetailView from '$views/MealDetailView.svelte';
  import GroceryView from '$views/GroceryView.svelte';

  const HOME_TITLE =
    'Mize — Offline-First Recipe Book, Meal Planner & Grocery List';
  const PUBLIC_ORIGIN = (
    import.meta.env.VITE_PUBLIC_ORIGIN || 'https://mize.place'
  ).replace(/\/+$/, '');

  interface SyncDialogProps {
    open: boolean;
    initialCode?: string;
    onClose: () => void;
  }

  let syncOpen = $state(false);
  let deepLinkCode = $state<string | undefined>(undefined);
  let drivePromptDismissed = $state(false);
  let SyncDialogComponent = $state<Component<SyncDialogProps> | null>(null);
  let syncDialogLoading: Promise<void> | undefined;

  let cleanupRouter: (() => void) | undefined;
  let cleanupWakeLock: (() => void) | undefined;
  let cleanupStorage: (() => void) | undefined;
  let cleanupSw: (() => void) | undefined;
  let cleanupDrive: (() => void) | undefined;
  let cleanupNativeApp: (() => void) | undefined;
  let cleanupHandoffs: (() => void) | undefined;
  let destroyed = false;

  function ensureSyncDialogLoaded(): void {
    if (SyncDialogComponent || syncDialogLoading) return;
    syncDialogLoading = import('$components/sync/SyncDialog.svelte')
      .then((mod) => {
        SyncDialogComponent = mod.default;
      })
      .finally(() => {
        syncDialogLoading = undefined;
      });
  }

  onMount(() => {
    cleanupRouter = initRouter();
    cleanupWakeLock = attachWakeLockVisibility();
    cleanupStorage = initStorageProtection();
    if (FEATURE_SERVICE_WORKER) {
      cleanupSw = initServiceWorker();
    }
    cleanupNativeApp = initNativeAppLifecycle({
      onSyncCode: (code) => {
        deepLinkCode = code;
        syncOpen = true;
      },
      onHandoffTrigger: () => {
        void flushPendingNativeHandoffs();
      },
      onCloseSync: () => {
        if (!syncOpen) return false;
        closeSync();
        return true;
      },
    });
    void loadNativeCapabilities().finally(() => {
      if (destroyed) return;
      cleanupDrive = initDriveSync();
      cleanupHandoffs = initNativeHandoffs();
      void loadCookbook();
    });
  });

  onDestroy(() => {
    destroyed = true;
    cleanupRouter?.();
    cleanupWakeLock?.();
    cleanupStorage?.();
    cleanupSw?.();
    cleanupDrive?.();
    cleanupNativeApp?.();
    cleanupHandoffs?.();
  });

  $effect(() => {
    if (router.syncCode) {
      deepLinkCode = router.syncCode;
      syncOpen = true;
    }
  });

  $effect(() => {
    if (syncOpen) {
      ensureSyncDialogLoaded();
    }
  });

  $effect(() => {
    const r = router.route;
    if (r.name === 'library') {
      document.title = HOME_TITLE;
    } else if (r.name === 'meals') {
      document.title = 'Meals — Mize';
    } else if (r.name === 'grocery') {
      document.title = 'Groceries — Mize';
    } else if (r.name === 'recipe-new') {
      document.title = 'New Recipe — Mize';
    } else if (r.name === 'recipe-detail') {
      const rec = cookbook.recipes.find((item) => item.id === r.id);
      document.title = rec?.name ? `${rec.name} — Mize` : 'Recipe — Mize';
    } else if (r.name === 'recipe-edit') {
      const rec = cookbook.recipes.find((item) => item.id === r.id);
      document.title = rec?.name
        ? `Edit ${rec.name} — Mize`
        : 'Edit Recipe — Mize';
    } else if (r.name === 'meal-detail') {
      const meal = cookbook.meals.find((item) => item.id === r.id);
      document.title = meal?.name ? `${meal.name} — Mize` : 'Meal — Mize';
    }
  });

  function openSync(): void {
    deepLinkCode = undefined;
    syncOpen = true;
  }

  function closeSync(): void {
    syncOpen = false;
    deepLinkCode = undefined;
    if (router.syncCode) {
      navigate('/');
    }
  }

  const showUpdatePrompt = $derived(
    swState.needRefresh && !syncOpen && driveState.status !== 'syncing',
  );

  const showDriveReconnectPrompt = $derived(
    !syncOpen &&
      !drivePromptDismissed &&
      driveState.configured &&
      driveState.linked &&
      !driveState.offline &&
      driveState.status === 'reconnect_needed',
  );

  const handoffMessage = $derived(
    handoffState.busy
      ? handoffState.stageLabel || 'Importing shared recipe…'
      : handoffState.error || handoffState.notice,
  );

  const actionToasts = $derived.by<ActionToastItem[]>(() => {
    const list: ActionToastItem[] = [];
    if (showUpdatePrompt) {
      list.push({
        id: 'app-update',
        message: 'Update ready',
        actionLabel: 'Reload',
        actionIcon: 'refresh',
        regionLabel: 'App update',
        dismissLabel: 'Dismiss update notification',
        announcement: 'Update ready. Actions available.',
        onAction: applyUpdate,
        onDismiss: dismissUpdate,
      });
    }
    if (showDriveReconnectPrompt) {
      list.push({
        id: 'drive-reconnect',
        message: 'Drive session expired',
        actionLabel: driveState.gisError ? 'Retry' : 'Reconnect',
        actionIcon: 'sync',
        actionDisabled: !driveState.gisReady && !driveState.gisError,
        regionLabel: 'Google Drive',
        dismissLabel: 'Dismiss Google Drive reconnect notification',
        announcement: 'Google Drive session expired. Reconnect available.',
        onAction: handleDriveToastReconnect,
        onDismiss: () => (drivePromptDismissed = true),
      });
    }
    if (handoffMessage) {
      list.push({
        id: handoffState.busy ? 'handoff-busy' : 'handoff-message',
        message: handoffMessage,
        regionLabel: 'Shared recipe import',
        dismissLabel: 'Dismiss import notification',
        announcement: handoffMessage,
        onDismiss: clearHandoffMessage,
      });
    }
    return list;
  });

  // Reset toast dismissal when Drive leaves reconnect_needed
  $effect(() => {
    if (driveState.status !== 'reconnect_needed') {
      drivePromptDismissed = false;
    }
  });

  // Preload GIS while reconnect toast is visible so clicking Reconnect preserves user gesture
  $effect(() => {
    if (
      showDriveReconnectPrompt &&
      !driveState.gisReady &&
      !driveState.gisError
    ) {
      void prepareGoogleSignIn();
    }
  });

  const archiveConfirmMessage = $derived.by(() => {
    const pending = handoffState.pendingArchiveImport;
    if (!pending) return '';
    const { counts, filename } = pending;
    const parts: string[] = [];
    if (counts.recipes > 0) {
      parts.push(`${counts.recipes} ${counts.recipes === 1 ? 'recipe' : 'recipes'}`);
    }
    if (counts.meals > 0) {
      parts.push(`${counts.meals} ${counts.meals === 1 ? 'meal' : 'meals'}`);
    }
    if (counts.images > 0) {
      parts.push(`${counts.images} ${counts.images === 1 ? 'photo' : 'photos'}`);
    }
    if (counts.hasGrocery) {
      parts.push('grocery list');
    }
    if (counts.sessions > 0) {
      parts.push(`${counts.sessions} ${counts.sessions === 1 ? 'session' : 'sessions'}`);
    }
    const deletions = counts.deletedRecipes + counts.deletedMeals;
    if (deletions > 0) {
      parts.push(`${deletions} ${deletions === 1 ? 'deletion' : 'deletions'}`);
    }
    const summary = parts.length > 0 ? parts.join(', ') : 'cookbook data';
    return `Merge ${summary} from "${filename}" into your cookbook? Existing items with older timestamps may be updated or deleted.`;
  });

  function handleDriveToastReconnect(): void {
    if (driveState.gisError) {
      void prepareGoogleSignIn();
      return;
    }
    void reconnectGoogleDrive();
  }
</script>

<a href="#main-content" class="skip-link">Skip to content</a>

<div class="app-shell">
  <AppNav onOpenSync={openSync} />

  <UpdatePrompt items={actionToasts} />

  <main id="main-content" class="main-shell">
    {#if router.route.name === 'library'}
      <LibraryView onOpenSync={openSync} />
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
      <a href={IS_NATIVE ? `${PUBLIC_ORIGIN}/about` : href('/about')}>About Mize</a>
      <a href={IS_NATIVE ? `${PUBLIC_ORIGIN}/privacy` : href('/privacy')}>Privacy Policy</a>
    </nav>
  </footer>
</div>

{#if SyncDialogComponent}
  <SyncDialogComponent
    open={syncOpen}
    initialCode={deepLinkCode}
    onClose={closeSync}
  />
{/if}

<ConfirmDialog
  open={Boolean(handoffState.pendingArchiveImport)}
  title="Import cookbook archive"
  message={archiveConfirmMessage}
  confirmLabel="Import & Merge"
  danger={false}
  busy={handoffState.busy}
  onConfirm={async () => {
    await confirmPendingHandoffArchive();
  }}
  onCancel={dismissPendingHandoffArchive}
/>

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

  @media (pointer: coarse) {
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

    .app-shell:has(:global(.toast-stack[data-count='1']:popover-open)) .main-shell {
      padding-block-start: calc(
        var(--mobile-nav-height) + var(--update-strip-height) + var(--space-4)
      );
    }

    .app-shell:has(:global(.toast-stack[data-count='2']:popover-open)) .main-shell {
      padding-block-start: calc(
        var(--mobile-nav-height) + var(--update-strip-height) * 2 + var(--space-4)
      );
    }
  }
</style>
