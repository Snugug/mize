<script lang="ts">
  import { setWakeLock, wakeLock } from '$lib/pwa/wakelock.svelte';
  import { href, router } from '$lib/state/router.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    onOpenSync: () => void;
  }

  const { onOpenSync }: Props = $props();

  const isRecipes = $derived(
    router.route.name === 'library' ||
      router.route.name === 'recipe-detail' ||
      router.route.name === 'recipe-edit' ||
      router.route.name === 'recipe-new',
  );

  const isMeals = $derived(
    router.route.name === 'meals' || router.route.name === 'meal-detail',
  );
</script>

<header class="topbar">
  <div class="topbar-inner">
    <a href={href('/')} class="brand" aria-label="Mise Recipes">
      <img
        src="/icons/icon.svg"
        alt=""
        width="28"
        height="28"
        class="brand-logo"
      />
      <span class="brand-word">Mise</span>
    </a>

    <nav class="nav-links" aria-label="Primary">
      <a
        href={href('/')}
        class="nav-item"
        aria-current={isRecipes ? 'page' : undefined}
      >
        <Icon name="book" size={18} />
        <span>Recipes</span>
      </a>

      <a
        href={href('/meals')}
        class="nav-item"
        aria-current={isMeals ? 'page' : undefined}
      >
        <Icon name="restaurant" size={18} />
        <span>Meals</span>
      </a>
    </nav>

    <div class="actions">
      {#if wakeLock.supported}
        <button
          type="button"
          class="btn btn-ghost btn-icon wake-btn"
          aria-pressed={wakeLock.desired}
          aria-label="Keep screen awake"
          title="Keep screen awake"
          onclick={() => setWakeLock(!wakeLock.desired)}
        >
          <Icon name={wakeLock.desired ? 'sun-filled' : 'sun'} size={19} />
        </button>
      {/if}

      <button
        type="button"
        class="btn btn-ghost btn-icon"
        title="Sync & Backup"
        aria-label="Sync and Backup"
        onclick={onOpenSync}
      >
        <Icon name="sync" size={19} />
      </button>
    </div>
  </div>
</header>

<style>
  .topbar {
    position: sticky;
    inset-block-start: 0;
    z-index: 20;
    background: var(--surface);
    border-block-end: 1px solid var(--border);
    padding-block-start: env(safe-area-inset-top);
  }

  .topbar-inner {
    max-inline-size: 74rem;
    margin-inline: auto;
    min-block-size: var(--nav-height);
    padding-inline: var(--space-4);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 2.75rem;
    font-family: var(--font-serif);
    font-size: 1.25rem;
    font-weight: 700;
    color: var(--ink);
    text-decoration: none;
    letter-spacing: -0.01em;
  }

  .brand-logo {
    display: block;
    inline-size: 1.75rem;
    block-size: 1.75rem;
    border-radius: 6px;
    flex-shrink: 0;
  }

  .nav-links {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  .nav-item {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    min-block-size: 2.75rem;
    padding: 0.4rem 0.85rem;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--ink-muted);
    font-size: 0.92rem;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .nav-item:hover {
    background: var(--surface-subtle);
    color: var(--ink);
  }

  .nav-item[aria-current='page'] {
    color: var(--accent);
  }

  .nav-item[aria-current='page']::after {
    content: '';
    position: absolute;
    inset-inline: 0.6rem;
    inset-block-end: 0;
    border-block-end: 2.5px solid var(--accent);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.2rem;
  }

  .wake-btn[aria-pressed='true'] {
    background: var(--caution-soft);
    color: var(--caution);
    border-color: var(--caution-border);
  }

  @media (max-width: 520px) {
    .topbar-inner {
      padding-inline: var(--space-3);
      gap: var(--space-2);
    }

    .nav-item {
      padding: 0.35rem 0.55rem;
      font-size: 0.88rem;
    }

    .nav-item :global(.icon) {
      display: none;
    }
  }

  @media (max-width: 440px) {
    .brand-word {
      display: none;
    }
  }
</style>
