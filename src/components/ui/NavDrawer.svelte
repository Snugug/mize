<script lang="ts">
  /**
   * Right-side modal <dialog> navigation flyout built per modern-web-guidance: navigation-drawer.
   * Uses a two-stop horizontal scroll-snap surface for native swipe-to-dismiss,
   * scroll-driven backdrop fade (with scroll-listener fallback), IntersectionObserver
   * close completion, and icon-only bottom utility controls.
   */
  import { onMount } from 'svelte';
  import { setWakeLock, wakeLock } from '$lib/pwa/wakelock.svelte';
  import { href } from '$lib/state/router.svelte';
  import {
    closeModalDialog,
    showModalDialog,
    syncDialogCloseFocus,
  } from '$lib/ui/focus-modality';
  import Icon from './Icon.svelte';
  import './nav-drawer.css';

  interface Props {
    id: string;
    isRecipes: boolean;
    isMeals: boolean;
    isGrocery: boolean;
    driveSyncing: boolean;
    driveAttention: boolean;
    syncLabel: string;
    onOpenSync: () => void;
    onExpandedChange: (expanded: boolean) => void;
  }

  const {
    id,
    isRecipes,
    isMeals,
    isGrocery,
    driveSyncing,
    driveAttention,
    syncLabel,
    onOpenSync,
    onExpandedChange,
  }: Props = $props();

  let dialogEl = $state<HTMLDialogElement>();
  let scrollerEl = $state<HTMLDivElement>();
  let sheetEl = $state<HTMLDivElement>();
  let opening = false;
  let closing = false;

  function finishClose(): void {
    opening = false;
    closing = false;
    if (dialogEl?.open) {
      closeModalDialog(dialogEl);
    }
    onExpandedChange(false);
  }

  export function open(): void {
    if (!dialogEl || !scrollerEl || !sheetEl || dialogEl.open) return;
    opening = true;
    closing = false;
    showModalDialog(dialogEl);
    scrollerEl.scrollTo({ left: 0, behavior: 'instant' });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!scrollerEl || !sheetEl || !opening) return;
        scrollerEl.scrollTo({ left: sheetEl.offsetWidth, behavior: 'auto' });
      });
    });
  }

  export function close(instant = false): void {
    if (!dialogEl || !scrollerEl || !dialogEl.open) return;
    opening = false;
    if (instant) {
      finishClose();
      return;
    }
    closing = true;
    scrollerEl.scrollTo({ left: 0, behavior: 'auto' });
  }

  function handleNavClick(): void {
    // Defer smooth slide-out one frame so Navigation API commit doesn't cancel the scroll
    requestAnimationFrame(() => close());
  }

  function handleSync(): void {
    close(true);
    onOpenSync();
  }

  function handleDialogClick(event: MouseEvent): void {
    if (sheetEl && !sheetEl.contains(event.target as Node)) {
      close();
    }
  }

  function handleCancel(event: Event): void {
    if (event.cancelable) {
      event.preventDefault();
      close();
    } else {
      finishClose();
    }
  }

  onMount(() => {
    if (!dialogEl || !scrollerEl || !sheetEl) return;
    const dlg = dialogEl;
    const scroller = scrollerEl;
    const sheet = sheetEl;

    const visibleThreshold = 0.02;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) {
          if (!opening && dlg.open) {
            finishClose();
          }
        } else if (entry.intersectionRatio >= 0.99) {
          opening = false;
          if (closing) {
            scroller.scrollTo({ left: 0, behavior: 'auto' });
          } else {
            onExpandedChange(true);
          }
        }
      },
      { root: dlg, threshold: [visibleThreshold, 0.99] },
    );
    observer.observe(sheet);

    const onScrollEnd = (): void => {
      if (closing && dlg.open && scroller.scrollLeft <= 2) {
        finishClose();
      }
    };
    scroller.addEventListener('scrollend', onScrollEnd);

    const needsFallback = !CSS.supports('animation-timeline: scroll()');
    const onScroll = (): void => {
      const w = sheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, scroller.scrollLeft / w));
      dlg.style.setProperty('--drawer-backdrop', String(ratio));
    };
    if (needsFallback) {
      scroller.addEventListener('scroll', onScroll, { passive: true });
    }

    return () => {
      observer.disconnect();
      scroller.removeEventListener('scrollend', onScrollEnd);
      if (needsFallback) {
        scroller.removeEventListener('scroll', onScroll);
      }
    };
  });
</script>

<dialog
  bind:this={dialogEl}
  {id}
  class="nav-drawer on-dark"
  aria-label="Navigation menu"
  onclick={handleDialogClick}
  oncancel={handleCancel}
  onclose={syncDialogCloseFocus}
>
  <div bind:this={scrollerEl} class="drawer-scroller">
    <div bind:this={sheetEl} class="drawer-sheet">
      <div class="drawer-tri-stripe" aria-hidden="true">
        <span class="s1"></span>
        <span class="s2"></span>
        <span class="s3"></span>
      </div>

      <div class="drawer-inner">
        <div class="drawer-head">
          <a
            href={href('/')}
            class="drawer-brand"
            aria-label="Mize Recipes"
            onclick={handleNavClick}
          >
            <span class="drawer-brand-word">Mize</span>
          </a>

          <!-- svelte-ignore a11y_autofocus -->
          <button
            type="button"
            class="drawer-icon-btn"
            aria-label="Close menu"
            title="Close"
            autofocus
            onclick={() => close()}
          >
            <Icon name="close" size={22} />
          </button>
        </div>

        <nav class="drawer-nav" aria-label="Primary">
          <a
            href={href('/')}
            class="drawer-link"
            aria-current={isRecipes ? 'page' : undefined}
            onclick={handleNavClick}
          >
            <Icon name="book" size={20} />
            <span class="drawer-label">Recipes</span>
          </a>

          <a
            href={href('/meals')}
            class="drawer-link"
            aria-current={isMeals ? 'page' : undefined}
            onclick={handleNavClick}
          >
            <Icon name="restaurant" size={20} />
            <span class="drawer-label">Meals</span>
          </a>

          <a
            href={href('/grocery')}
            class="drawer-link"
            aria-current={isGrocery ? 'page' : undefined}
            onclick={handleNavClick}
          >
            <Icon name="cart" size={20} />
            <span class="drawer-label">Groceries</span>
          </a>
        </nav>

        <div class="drawer-footer">
          {#if wakeLock.supported}
            <button
              type="button"
              class="drawer-icon-btn wake-btn"
              aria-pressed={wakeLock.desired}
              aria-label="Keep screen awake"
              title="Keep screen awake"
              onclick={() => setWakeLock(!wakeLock.desired)}
            >
              <Icon
                name={wakeLock.desired ? 'coffee-filled' : 'coffee'}
                size={21}
              />
            </button>
          {/if}

          <button
            type="button"
            class={['drawer-icon-btn sync-btn', driveSyncing && 'is-syncing']}
            title={syncLabel}
            aria-label={syncLabel}
            onclick={handleSync}
          >
            <Icon name="sync" size={20} />
            {#if driveAttention}
              <span
                class="drawer-status-dot drawer-status-dot-attention"
                aria-hidden="true"
              ></span>
            {/if}
          </button>
        </div>
      </div>
    </div>
  </div>
</dialog>
