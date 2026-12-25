/**
 * Reactive verified-blob dish photo loader for the side panel:
 * fetches selected candidates via `fetchDishImage`, auto-skips broken URLs,
 * manages `URL.createObjectURL` lifecycle, and exposes `ensureReady()` for export.
 */
import type { ImageRecord } from '$lib/types';
import { fetchDishImage } from '../scrape/image-fetch';

export class PhotoLoader {
  candidates = $state<string[]>([]);
  index = $state(0);
  removed = $state(false);
  loading = $state(false);
  record = $state<ImageRecord | null>(null);
  previewUrl = $state<string | null>(null);

  private abortController: AbortController | undefined;
  private inflight: Promise<void> | undefined;
  private seq = 0;

  setCandidates(urls: string[]): void {
    this.candidates = [...urls];
    this.index = 0;
    this.removed = false;
    if (urls.length > 0) {
      this.loadAt(0, true);
    } else {
      this.clear();
    }
  }

  cycle(delta: -1 | 1): void {
    const count = this.candidates.length;
    if (count <= 1) return;
    this.removed = false;
    const next = (this.index + delta + count) % count;
    this.loadAt(next, false);
  }

  toggleRemoved(): void {
    this.removed = !this.removed;
    if (!this.removed && !this.record && this.candidates.length > 0) {
      this.loadAt(this.index, true);
    }
  }

  async ensureReady(): Promise<ImageRecord | undefined> {
    if (this.removed) return undefined;
    if (this.inflight) {
      await this.inflight;
    }
    return !this.removed && this.record ? this.record : undefined;
  }

  clear(): void {
    this.seq += 1;
    this.abortController?.abort();
    this.abortController = undefined;
    this.inflight = undefined;
    this.loading = false;
    this.record = null;
    this.revokePreview();
  }

  dispose(): void {
    this.clear();
  }

  private revokePreview(): void {
    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = null;
    }
  }

  private loadAt(idx: number, autoSkip: boolean): void {
    const url = this.candidates[idx];
    if (!url) {
      this.clear();
      return;
    }
    this.abortController?.abort();
    const ac = new AbortController();
    this.abortController = ac;
    const seq = ++this.seq;
    this.loading = true;
    this.index = idx;

    this.inflight = (async () => {
      try {
        const fetched = await fetchDishImage(url, { signal: ac.signal });
        if (seq !== this.seq || ac.signal.aborted) return;
        this.revokePreview();
        this.record = fetched;
        this.previewUrl = URL.createObjectURL(fetched.blob);
        this.loading = false;
      } catch {
        if (seq !== this.seq || ac.signal.aborted) return;
        this.candidates = this.candidates.filter((_, i) => i !== idx);
        if (autoSkip && this.candidates.length > 0) {
          const nextIdx = Math.min(idx, this.candidates.length - 1);
          this.loadAt(nextIdx, true);
        } else {
          this.clear();
        }
      }
    })();
  }
}
