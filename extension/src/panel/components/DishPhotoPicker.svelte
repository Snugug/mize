<script lang="ts">
  import Icon from '$components/ui/Icon.svelte';

  interface Props {
    previewUrl: string | null;
    loading: boolean;
    removed: boolean;
    index: number;
    total: number;
    recipeName: string;
    onPrev: () => void;
    onNext: () => void;
    onToggleRemove: () => void;
  }

  const {
    previewUrl,
    loading,
    removed,
    index,
    total,
    recipeName,
    onPrev,
    onNext,
    onToggleRemove,
  }: Props = $props();
</script>

{#if total > 0}
  <section class="photo-card" aria-label="Dish photo">
    <div class="photo-frame">
      {#if !removed && previewUrl}
        <img
          src={previewUrl}
          alt={recipeName ? `${recipeName} dish photo` : 'Dish photo'}
          class="photo-img"
        />
      {:else if !removed && loading}
        <div class="photo-placeholder" aria-busy="true">
          <span class="placeholder-label">Loading photo…</span>
        </div>
      {:else}
        <div class="photo-placeholder">
          <Icon name="camera" size={22} />
          <span class="placeholder-label">No photo</span>
        </div>
      {/if}

      <div class="photo-controls on-dark">
        {#if total > 1 && !removed}
          <div class="photo-pager">
            <button
              type="button"
              class="photo-btn"
              aria-label="Previous photo"
              title="Previous photo"
              onclick={onPrev}
            >
              <Icon name="left" size={18} />
            </button>
            <span class="photo-count tabular">{index + 1}/{total}</span>
            <button
              type="button"
              class="photo-btn"
              aria-label="Next photo"
              title="Next photo"
              onclick={onNext}
            >
              <Icon name="right" size={18} />
            </button>
          </div>
        {/if}

        <button
          type="button"
          class="photo-btn photo-toggle"
          aria-label={removed ? 'Restore dish photo' : 'Remove dish photo'}
          title={removed ? 'Restore photo' : 'Remove photo'}
          onclick={onToggleRemove}
        >
          <Icon name={removed ? 'photo-add' : 'trash'} size={17} />
        </button>
      </div>
    </div>
  </section>
{/if}

<style>
  .photo-card {
    border: 1.5px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }

  .photo-frame {
    position: relative;
    inline-size: 100%;
    aspect-ratio: 16 / 9;
    background: var(--surface-subtle);
    overflow: hidden;
  }

  .photo-img {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .photo-placeholder {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    inline-size: 100%;
    block-size: 100%;
    color: var(--ink-muted);
    font-size: 0.82rem;
  }

  .photo-controls {
    position: absolute;
    inset-block-end: 0.45rem;
    inset-inline: 0.45rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    pointer-events: none;
  }

  .photo-pager {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.12rem;
    border-radius: var(--radius-md);
    background: rgb(36 21 11 / 0.84);
    color: var(--spine-ink);
    pointer-events: auto;
  }

  .photo-count {
    font-size: 0.74rem;
    padding-inline: 0.2rem;
    min-inline-size: 2.2rem;
    text-align: center;
  }

  .photo-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2.1rem;
    block-size: 2.1rem;
    padding: 0;
    border: 1.5px solid transparent;
    border-radius: var(--radius-md);
    background: rgb(36 21 11 / 0.84);
    color: var(--spine-ink);
    pointer-events: auto;
    transition: border-color 120ms ease, color 120ms ease;
  }

  .photo-pager .photo-btn {
    background: transparent;
  }

  .photo-btn:hover {
    border-color: var(--spine-gold);
    color: var(--spine-gold-bright);
  }

  .photo-toggle {
    margin-inline-start: auto;
  }
</style>
