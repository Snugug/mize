/**
 * Responsive disclosure attachment adapted from monsters-and-magic:
 * holds a <details> rail open when its host sets --collapsed: 0 (side-by-side),
 * and collapses it when --collapsed: 1 (stacked on narrow viewports).
 */

export function collapse(el: HTMLDetailsElement): () => void {
  let held: boolean | undefined;

  const sync = (): void => {
    const beside =
      getComputedStyle(el).getPropertyValue('--collapsed').trim() === '0';
    if (beside === held) return;
    held = beside;
    el.open = beside;
  };

  const hold = (): void => {
    if (held && !el.open) el.open = true;
  };

  sync();
  const observer = new ResizeObserver(sync);
  observer.observe(el);
  el.addEventListener('toggle', hold);

  return () => {
    observer.disconnect();
    el.removeEventListener('toggle', hold);
  };
}
