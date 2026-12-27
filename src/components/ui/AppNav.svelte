<script lang="ts">
  import { onMount } from 'svelte';
  import { setWakeLock, wakeLock } from '$lib/pwa/wakelock.svelte';
  import { href, router } from '$lib/state/router.svelte';
  import { driveState } from '$lib/sync/gdrive-session.svelte';
  import Icon from './Icon.svelte';
  import NavDrawer from './NavDrawer.svelte';
  import './app-nav.css';

  interface Props {
    onOpenSync: () => void;
  }

  const { onOpenSync }: Props = $props();

  const drawerId = 'mobile-nav-drawer';

  let headerEl = $state<HTMLElement>();
  let fitProbeEl = $state<HTMLDivElement>();
  let drawerRef = $state<ReturnType<typeof NavDrawer>>();
  let isCompact = $state(false);
  let drawerExpanded = $state(false);

  const isRecipes = $derived(
    router.route.name === 'library' ||
      router.route.name === 'recipe-detail' ||
      router.route.name === 'recipe-edit' ||
      router.route.name === 'recipe-new',
  );

  const isMeals = $derived(
    router.route.name === 'meals' || router.route.name === 'meal-detail',
  );

  const isGrocery = $derived(router.route.name === 'grocery');

  const driveBadge = $derived<'attention' | 'syncing' | null>(
    !driveState.configured || !driveState.linked
      ? null
      : driveState.status === 'reconnect_needed' || driveState.status === 'error'
        ? 'attention'
        : driveState.status === 'syncing'
          ? 'syncing'
          : null,
  );

  const syncLabel = $derived.by(() => {
    if (driveBadge === 'syncing') return 'Sync & Backup (Syncing)';
    if (driveState.status === 'reconnect_needed') {
      return 'Sync & Backup (Google Drive session expired)';
    }
    if (driveState.status === 'error') {
      return 'Sync & Backup (Google Drive sync error)';
    }
    return 'Sync & Backup';
  });

  const showMenuBadge = $derived(isCompact && !drawerExpanded && Boolean(driveBadge));

  const menuLabel = $derived.by(() => {
    if (!showMenuBadge) return 'Open menu';
    if (driveBadge === 'syncing') return 'Open menu — Syncing with Google Drive';
    if (driveState.status === 'reconnect_needed') {
      return 'Open menu — Google Drive session expired';
    }
    return 'Open menu — Google Drive sync error';
  });

  function updateFit(): void {
    if (!headerEl || !fitProbeEl) return;
    if (window.innerWidth > 820) {
      if (isCompact) isCompact = false;
      if (drawerExpanded) drawerRef?.close(true);
      return;
    }
    const available = Math.floor(headerEl.getBoundingClientRect().width);
    const needed = Math.ceil(fitProbeEl.getBoundingClientRect().width);
    const nextCompact = needed > 0 && available < needed;
    isCompact = nextCompact;
    if (!nextCompact && drawerExpanded) {
      drawerRef?.close(true);
    }
  }

  onMount(() => {
    if (!headerEl || !fitProbeEl) return;
    const ro = new ResizeObserver(updateFit);
    ro.observe(headerEl);
    ro.observe(fitProbeEl);
    void document.fonts?.ready.then(updateFit);
    updateFit();
    return () => ro.disconnect();
  });
</script>

<header
  bind:this={headerEl}
  class={['spine-rail', 'on-dark', isCompact && 'is-compact']}
>
  <div class="spine-core">
    <a href={href('/')} class="brand" aria-label="Mize Recipes">
      <span class="brand-word">Mize</span>
    </a>

    <nav class="nav-links" aria-label="Primary">
      <a
        href={href('/')}
        class="nav-item"
        aria-current={isRecipes ? 'page' : undefined}
      >
        <Icon name="book" size={19} />
        <span class="nav-label">Recipes</span>
      </a>

      <a
        href={href('/meals')}
        class="nav-item"
        aria-current={isMeals ? 'page' : undefined}
      >
        <Icon name="restaurant" size={19} />
        <span class="nav-label">Meals</span>
      </a>

      <a
        href={href('/grocery')}
        class="nav-item"
        aria-current={isGrocery ? 'page' : undefined}
      >
        <Icon name="cart" size={19} />
        <span class="nav-label">Groceries</span>
      </a>
    </nav>

    <div class="actions">
      {#if wakeLock.supported}
        <button
          type="button"
          class="spine-btn wake-btn"
          aria-pressed={wakeLock.desired}
          aria-label="Keep screen awake"
          title="Keep screen awake"
          onclick={() => setWakeLock(!wakeLock.desired)}
        >
          <Icon name={wakeLock.desired ? 'coffee-filled' : 'coffee'} size={20} />
        </button>
      {/if}

      <button
        type="button"
        class="spine-btn"
        title={syncLabel}
        aria-label={syncLabel}
        onclick={onOpenSync}
      >
        <Icon name="sync" size={19} />
        {#if driveBadge}
          <span
            class={['status-dot', `status-dot-${driveBadge}`]}
            aria-hidden="true"
          ></span>
        {/if}
      </button>
    </div>

    <button
      type="button"
      class="spine-btn menu-trigger"
      aria-label={menuLabel}
      aria-expanded={drawerExpanded}
      aria-controls={drawerId}
      title={menuLabel}
      onclick={() => drawerRef?.open()}
    >
      <Icon name="menu" size={24} />
      {#if showMenuBadge && driveBadge}
        <span
          class={['status-dot', `status-dot-${driveBadge}`]}
          aria-hidden="true"
        ></span>
      {/if}
    </button>
  </div>

  <div class="spine-tri-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>

  <div class="fit-probe-box" aria-hidden="true">
    <div bind:this={fitProbeEl} class="fit-probe">
      <span class="brand"><span class="brand-word">Mize</span></span>
      <span class="nav-links">
        <span class="nav-item"><Icon name="book" size={19} /><span class="nav-label">Recipes</span></span>
        <span class="nav-item"><Icon name="restaurant" size={19} /><span class="nav-label">Meals</span></span>
        <span class="nav-item"><Icon name="cart" size={19} /><span class="nav-label">Groceries</span></span>
      </span>
      <span class="actions">
        {#if wakeLock.supported}
          <span class="spine-btn"><Icon name="coffee" size={20} /></span>
        {/if}
        <span class="spine-btn"><Icon name="sync" size={19} /></span>
      </span>
    </div>
  </div>
</header>

<NavDrawer
  bind:this={drawerRef}
  id={drawerId}
  {isRecipes}
  {isMeals}
  {isGrocery}
  {driveBadge}
  {syncLabel}
  {onOpenSync}
  onExpandedChange={(next) => (drawerExpanded = next)}
/>
