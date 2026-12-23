<script lang="ts">
  /**
   * Accessible star rating built to modern-web-guidance: rating.
   * Uses native <meter> for read-only display and native <input type="range"> for interactive input,
   * with inline CSS custom properties so Safari (without typed attr()) renders identically.
   */

  interface Props {
    value: number;
    readonly?: boolean;
    label?: string;
    size?: 'sm' | 'md';
    onChange?: (next: number) => void;
  }

  const {
    value,
    readonly = false,
    label = 'Rating',
    size = 'md',
    onChange,
  }: Props = $props();

  let inputEl = $state<HTMLInputElement>();

  const valuetext = $derived(
    value > 0 ? `${value} out of 5 stars` : 'Not rated',
  );

  function handleInput(e: Event): void {
    const target = e.currentTarget as HTMLInputElement;
    const next = Number(target.value);
    target.style.removeProperty('--pointer-x');
    onChange?.(next);
  }

  function handlePointerMove(e: PointerEvent): void {
    if (!inputEl || e.pointerType === 'touch') return;
    const { left, width } = inputEl.getBoundingClientRect();
    if (width <= 0) return;
    const x = Math.min(1, Math.max(0, (e.clientX - left) / width));
    inputEl.style.setProperty('--pointer-x', String(x));
  }

  function clearPreview(): void {
    inputEl?.style.removeProperty('--pointer-x');
  }
</script>

{#if readonly}
  <meter
    class={['rating', size === 'sm' && 'sm']}
    min="0"
    max="5"
    {value}
    aria-label={label}
    aria-valuetext={valuetext}
    style={`--min: 0; --max: 5; --control-value: ${value};`}
  >
    {valuetext}
  </meter>
{:else}
  <div class="rating-wrap">
    <input
      bind:this={inputEl}
      type="range"
      class={['rating', size === 'sm' && 'sm']}
      min="0"
      max="5"
      step="0.5"
      {value}
      aria-label={label}
      aria-valuetext={valuetext}
      style={`--min: 0; --max: 5; --step: 0.5; --control-value: ${value};`}
      oninput={handleInput}
      onpointermove={handlePointerMove}
      onpointerleave={clearPreview}
      onpointercancel={clearPreview}
      onblur={clearPreview}
    />
    <output class="rating-num tabular" aria-hidden="true">
      {value > 0 ? value.toFixed(1).replace(/\.0$/, '') : '—'}
    </output>
  </div>
{/if}

<style>
  .rating-wrap {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }

  .rating-num {
    min-inline-size: 1.8rem;
    font-size: 0.85rem;
    color: var(--ink-muted);
  }

  .rating {
    --star-size: 1.55rem;
    --icon-star: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5z'/%3E%3C/svg%3E");
    --_offset: 0px;
    --_dir: to right;
    --_edge: left;
    --_clip-left: var(--_offset);
    --_clip-right: 0px;
    --_display-value: var(--control-value, 0);
    inline-size: calc(var(--star-size) * var(--max, 5));
    block-size: var(--star-size);
    --_stars-bg: linear-gradient(
      var(--_dir),
      var(--color-star-filled) calc(var(--_offset) + var(--_display-value) * var(--star-size)),
      var(--color-star-empty) 0
    );
    --_stars-mask: var(--icon-star) 0 0 / var(--star-size) var(--star-size) repeat-x;
    flex-shrink: 0;
  }

  .rating.sm {
    --star-size: 1.15rem;
  }

  meter.rating {
    appearance: none;
    display: block;
    padding: 0;
    border: 0;
    background: var(--_stars-bg);
    mask: var(--_stars-mask);
    mask-position: var(--_edge) 0 top 0;
  }

  meter.rating::-webkit-meter-bar,
  meter.rating::-webkit-meter-optimum-value,
  meter.rating::-webkit-meter-suboptimum-value,
  meter.rating::-webkit-meter-even-less-good-value {
    appearance: none;
    border: 0;
    background: none;
  }

  meter.rating::-moz-meter-bar {
    appearance: none;
    border: 0;
    background: none;
  }

  input[type='range'].rating {
    --_offset: calc(var(--step, 0.5) * var(--star-size));
    --_raw-preview: calc(
      var(--min, 0) - var(--step, 0.5) / 2 +
        var(--pointer-x) * (var(--max, 5) - var(--min, 0) + var(--step, 0.5))
    );
    --_preview-value: clamp(
      var(--min, 0),
      round(nearest, var(--_raw-preview), var(--step, 0.5)),
      var(--max, 5)
    );
    --_display-value: var(--_preview-value, var(--control-value, 0));
    inline-size: calc(var(--_offset) + var(--max, 5) * var(--star-size));
    margin-inline-start: calc(var(--_offset) * -1);
    appearance: none;
    border: 0;
    background: transparent;
    cursor: pointer;
  }

  input[type='range'].rating::-webkit-slider-runnable-track {
    block-size: 100%;
    background: var(--_stars-bg);
    mask: var(--_stars-mask);
    mask-position: var(--_edge) var(--_offset) top 0;
    clip-path: inset(0 var(--_clip-right) 0 var(--_clip-left));
  }

  input[type='range'].rating::-moz-range-track {
    block-size: 100%;
    background: var(--_stars-bg);
    mask: var(--_stars-mask);
    mask-position: var(--_edge) var(--_offset) top 0;
    clip-path: inset(0 var(--_clip-right) 0 var(--_clip-left));
  }

  input[type='range'].rating::-webkit-slider-thumb {
    appearance: none;
    inline-size: calc(var(--step, 0.5) * var(--star-size));
    block-size: 100%;
    border: 0;
    background: transparent;
  }

  input[type='range'].rating::-moz-range-thumb {
    inline-size: calc(var(--step, 0.5) * var(--star-size));
    block-size: 100%;
    border: 0;
    background: transparent;
  }

  @media (forced-colors: active) {
    .rating {
      --color-star-filled: Highlight;
      --color-star-empty: color-mix(in srgb, CanvasText 40%, Canvas);
      forced-color-adjust: none;
    }
  }
</style>
