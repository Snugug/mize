<script lang="ts">
  /**
   * 1970s flat geometric 2-color SVG fallback used ONLY when a recipe has no photo.
   * Deterministic selection from recipe ID so every photo-less recipe keeps a stable pattern.
   */

  interface Props {
    recipeId: string;
    name: string;
  }

  const { recipeId, name }: Props = $props();

  const hash = $derived.by(() => {
    let h = 0;
    for (let i = 0; i < recipeId.length; i += 1) {
      h = (h * 31 + recipeId.charCodeAt(i)) >>> 0;
    }
    return h;
  });

  const MOTIFS = ['waves', 'arches', 'dots', 'stripes'] as const;
  const SLOTS = ['orange', 'gold', 'roast'] as const;

  const motif = $derived(MOTIFS[hash % MOTIFS.length]);
  const slot = $derived(SLOTS[hash % SLOTS.length]);
</script>

<div class="fallback-plate" data-slot={slot} aria-hidden="true">
  {#if motif === 'arches'}
    <svg class="art" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice">
      <path d="M0 200 A80 80 0 0 1 160 200 Z" fill="currentColor" opacity="0.28" />
      <path d="M160 200 A80 80 0 0 1 320 200 Z" fill="currentColor" opacity="0.28" />
      <path d="M80 200 A80 80 0 0 1 240 200 Z" fill="currentColor" opacity="0.52" />
      <path
        d="M40 120 A120 120 0 0 1 280 120"
        fill="none"
        stroke="currentColor"
        stroke-width="10"
        opacity="0.4"
      />
    </svg>
  {:else if motif === 'stripes'}
    <svg class="art" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice">
      <rect x="0" y="26" width="320" height="22" fill="currentColor" opacity="0.18" />
      <rect x="0" y="64" width="320" height="28" fill="currentColor" opacity="0.32" />
      <rect x="0" y="110" width="320" height="36" fill="currentColor" opacity="0.48" />
      <rect x="0" y="162" width="320" height="16" fill="currentColor" opacity="0.24" />
    </svg>
  {:else if motif === 'dots'}
    <svg class="art" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice">
      {#each [0, 1, 2, 3] as r}
        {#each [0, 1, 2, 3, 4, 5, 6] as c}
          <circle cx={32 + c * 42} cy={32 + r * 44} r="11" fill="currentColor" opacity="0.3" />
        {/each}
      {/each}
    </svg>
  {:else}
    <svg class="art" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice">
      <path
        d="M-10 60 Q70 20 150 60 T330 60"
        fill="none"
        stroke="currentColor"
        stroke-width="14"
        opacity="0.28"
      />
      <path
        d="M-10 104 Q70 64 150 104 T330 104"
        fill="none"
        stroke="currentColor"
        stroke-width="14"
        opacity="0.44"
      />
      <path
        d="M-10 148 Q70 108 150 148 T330 148"
        fill="none"
        stroke="currentColor"
        stroke-width="14"
        opacity="0.28"
      />
    </svg>
  {/if}
  <span class="sr-only">{name}</span>
</div>

<style>
  .fallback-plate {
    inline-size: 100%;
    block-size: 100%;
    overflow: hidden;
  }

  .fallback-plate[data-slot='orange'] {
    background: var(--spine-orange);
    color: var(--spine-bg);
  }

  .fallback-plate[data-slot='gold'] {
    background: var(--spine-gold);
    color: var(--spine-bg);
  }

  .fallback-plate[data-slot='roast'] {
    background: var(--spine-roast);
    color: #f6d884;
  }

  .art {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }
</style>
