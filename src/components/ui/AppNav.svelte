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

  const isGrocery = $derived(router.route.name === 'grocery');
</script>

<header class="spine-rail on-dark">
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
        <span>Recipes</span>
      </a>

      <a
        href={href('/meals')}
        class="nav-item"
        aria-current={isMeals ? 'page' : undefined}
      >
        <Icon name="restaurant" size={19} />
        <span>Meals</span>
      </a>

      <a
        href={href('/grocery')}
        class="nav-item"
        aria-current={isGrocery ? 'page' : undefined}
      >
        <Icon name="cart" size={19} />
        <span>Groceries</span>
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
        title="Sync & Backup"
        aria-label="Sync and Backup"
        onclick={onOpenSync}
      >
        <Icon name="sync" size={19} />
      </button>
    </div>
  </div>

  <div class="spine-tri-stripe" aria-hidden="true">
    <span class="s1"></span>
    <span class="s2"></span>
    <span class="s3"></span>
  </div>
</header>

<style>
  .spine-rail {
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: var(--spine-width);
    z-index: 20;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 12px;
    background: var(--spine-bg);
    color: var(--spine-ink);
  }

  .spine-core {
    display: grid;
    grid-template-rows: auto 1fr auto;
    justify-items: center;
    padding: var(--space-4) 0.2rem;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .spine-tri-stripe {
    display: grid;
    grid-template-columns: repeat(3, 4px);
    block-size: 100%;
  }

  .spine-tri-stripe .s1 {
    background: var(--spine-roast);
  }

  .spine-tri-stripe .s2 {
    background: var(--spine-orange);
  }

  .spine-tri-stripe .s3 {
    background: var(--spine-gold);
  }

  .brand {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2.75rem;
    min-block-size: 2.75rem;
    padding: 0.25rem 0.2rem;
    font-family: var(--font-wordmark);
    font-size: 2.5rem;
    line-height: 1;
    font-weight: var(--font-wordmark-weight);
    font-synthesis-weight: none;
    font-variant-ligatures: common-ligatures;
    font-feature-settings: var(--font-wordmark-features);
    color: var(--spine-ink);
    text-decoration: none;
    border-block-end: 2px solid var(--spine-gold);
  }

  .brand-word {
    text-transform: uppercase;
  }

  .nav-links {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.65rem;
    inline-size: 100%;
  }

  .nav-item {
    position: relative;
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    inline-size: 100%;
    min-block-size: 3.1rem;
    padding: 0.45rem 0.1rem;
    border: 0;
    border-block-end: 3px solid transparent;
    background: transparent;
    color: var(--spine-muted);
    font-size: 0.65rem;
    font-weight: var(--font-body-bold-weight);
    letter-spacing: 0.02em;
    text-transform: uppercase;
    text-decoration: none;
    white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }

  .nav-item:hover {
    background: var(--spine-surface);
    color: var(--spine-ink);
  }

  .nav-item[aria-current='page'] {
    color: var(--spine-gold-bright);
    border-block-end-color: var(--spine-gold-bright);
  }

  .actions {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
  }

  .spine-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2.75rem;
    min-block-size: 2.75rem;
    padding: 0.4rem;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--spine-muted);
    transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
  }

  .spine-btn:hover {
    background: var(--spine-surface);
    border-color: var(--spine-border);
    color: var(--spine-ink);
  }

  .wake-btn[aria-pressed='true'] {
    color: var(--spine-gold-bright);
  }

  @media (max-width: 820px) {
    .spine-rail {
      inset-block-end: auto;
      inset-inline-end: 0;
      inline-size: auto;
      block-size: auto;
      min-block-size: var(--mobile-nav-height);
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 1fr 12px;
      background-color: var(--spine-bg);
    }

    .spine-core {
      min-block-size: calc(var(--mobile-nav-height) - 12px);
      grid-template-rows: auto;
      grid-template-columns: auto 1fr auto;
      align-items: center;
      padding: 0.35rem var(--space-3);
      gap: var(--space-2);
    }

    .spine-tri-stripe {
      grid-template-columns: 1fr;
      grid-template-rows: repeat(3, 4px);
      block-size: 12px;
    }

    .brand {
      border-block-end: 0;
      font-size: 2.5rem;
    }

    .nav-links {
      flex-direction: row;
      justify-content: center;
      gap: 0.35rem;
    }

    .nav-item {
      flex-direction: row;
      inline-size: auto;
      min-block-size: 2.75rem;
      padding: 0.35rem 0.65rem;
      font-size: 0.84rem;
    }

    .actions {
      flex-direction: row;
      gap: 0.15rem;
    }
  }

  @media (max-width: 620px) {
    .spine-core {
      padding: 0.25rem 0.5rem;
      gap: 0.35rem;
    }

    .brand {
      font-size: 1.65rem;
      min-inline-size: 2.25rem;
      padding: 0.2rem 0.1rem;
    }

    .nav-links {
      gap: 0.15rem;
    }

    .nav-item {
      padding: 0.35rem 0.35rem;
      font-size: 0.72rem;
      letter-spacing: 0.02em;
      min-block-size: 2.75rem;
    }
  }

  @media (max-width: 520px) {
    .nav-item :global(.icon) {
      display: none;
    }
  }

  @media (max-width: 420px) {
    .spine-core {
      padding-inline: 0.4rem;
      gap: 0.2rem;
    }

    .brand {
      font-size: 1.5rem;
      min-inline-size: 2.75rem;
    }

    .nav-item {
      padding-inline: 0.25rem;
      font-size: 0.7rem;
    }
  }
</style>
