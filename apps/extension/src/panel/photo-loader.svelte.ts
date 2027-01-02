/**
 * Reactive non-blocking dish photo loader for the side panel:
 * previews candidates immediately, fetches & compresses silently in the background
 * with per-URL caching, auto-skips broken URLs, and only blocks if `ensureReady()`
 * is awaited before background compression finishes.
 */
import { compressAndHashImage } from '$lib/media/image';
import { isSafePublicHttpUrl } from '$lib/net/safe-url';
import type { ImageRecord } from '$lib/types';
import {
  fetchDishImage,
  type FetchDishImageOptions,
} from '../scrape/image-fetch';

export type DishImageFetcher = (
  url: string,
  options?: FetchDishImageOptions,
) => Promise<ImageRecord>;

interface CachedPhoto {
  record: ImageRecord;
  blobUrl: string;
}

export class PhotoLoader {
  candidates = $state<string[]>([]);
  index = $state(0);
  removed = $state(false);
  loading = $state(false);
  record = $state<ImageRecord | null>(null);
  previewUrl = $state<string | null>(null);

  private fetcher: DishImageFetcher;
  private cache = new Map<string, CachedPhoto>();
  private customBlobUrl: string | null = null;
  private abortController: AbortController | undefined;
  private inflight: Promise<void> | undefined;
  private seq = 0;

  constructor(fetcher: DishImageFetcher = fetchDishImage) {
    this.fetcher = fetcher;
  }

  /**
   * Verified local `blob:` display URL only — never renders raw remote candidate
   * URLs directly in `<img src>` before credential-free verified fetch completes.
   */
  get displayUrl(): string | null {
    if (this.removed) return null;
    return this.previewUrl;
  }

  setCandidates(urls: string[]): void {
    this.clearCache();
    const safeUrls = urls.filter((url) => isSafePublicHttpUrl(url));
    this.candidates = [...safeUrls];
    this.index = 0;
    this.removed = false;
    if (safeUrls.length > 0) {
      this.loadAt(0, 1);
    } else {
      this.clearCurrent();
    }
  }

  cycle(delta: -1 | 1): void {
    const count = this.candidates.length;
    if (count <= 1) return;
    this.removed = false;
    const next = (this.index + delta + count) % count;
    this.loadAt(next, delta);
  }

  remove(): void {
    this.removed = true;
  }

  toggleRemoved(): void {
    this.removed = !this.removed;
    if (!this.removed && !this.record && this.candidates.length > 0) {
      this.loadAt(this.index, 1);
    }
  }

  async setFile(file: File): Promise<void> {
    this.abortController?.abort();
    this.abortController = undefined;
    const seq = ++this.seq;
    this.removed = false;
    this.loading = true;
    let task: Promise<void> | undefined;
    task = (async () => {
      try {
        const compressed = await compressAndHashImage(file);
        if (seq !== this.seq) return;
        if (this.customBlobUrl) URL.revokeObjectURL(this.customBlobUrl);
        this.customBlobUrl = URL.createObjectURL(compressed.blob);
        this.record = compressed;
        this.previewUrl = this.customBlobUrl;
        this.loading = false;
      } catch {
        if (seq === this.seq) this.loading = false;
      } finally {
        if (this.inflight === task) this.inflight = undefined;
      }
    })();
    this.inflight = task;
    await task;
  }

  async ensureReady(): Promise<ImageRecord | undefined> {
    if (this.removed) return undefined;
    while (this.inflight) {
      const pending = this.inflight;
      await pending;
      if (this.inflight === pending) break;
    }
    return !this.removed && this.record ? this.record : undefined;
  }

  clear(): void {
    this.clearCurrent();
    this.clearCache();
  }

  dispose(): void {
    this.clear();
  }

  private clearCurrent(): void {
    this.seq += 1;
    this.abortController?.abort();
    this.abortController = undefined;
    this.inflight = undefined;
    this.loading = false;
    this.record = null;
    this.previewUrl = null;
  }

  private clearCache(): void {
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.blobUrl);
    }
    this.cache.clear();
    if (this.customBlobUrl) {
      URL.revokeObjectURL(this.customBlobUrl);
      this.customBlobUrl = null;
    }
  }

  private loadAt(idx: number, direction: -1 | 1): void {
    const url = this.candidates[idx];
    if (!url) {
      this.clearCurrent();
      return;
    }

    this.abortController?.abort();
    this.abortController = undefined;
    this.inflight = undefined;
    const seq = ++this.seq;
    this.index = idx;

    const cached = this.cache.get(url);
    if (cached) {
      this.record = cached.record;
      this.previewUrl = cached.blobUrl;
      this.loading = false;
      return;
    }

    this.record = null;
    this.previewUrl = null;
    this.loading = true;
    const ac = new AbortController();
    this.abortController = ac;

    let task: Promise<void> | undefined;
    task = (async () => {
      try {
        const fetched = await this.fetcher(url, { signal: ac.signal });
        if (seq !== this.seq || ac.signal.aborted) return;
        const blobUrl = URL.createObjectURL(fetched.blob);
        this.cache.set(url, { record: fetched, blobUrl });
        this.record = fetched;
        this.previewUrl = blobUrl;
        this.loading = false;
      } catch {
        if (seq !== this.seq || ac.signal.aborted) return;
        this.candidates = this.candidates.filter((_, i) => i !== idx);
        if (this.candidates.length > 0) {
          const nextIdx =
            direction < 0
              ? (idx - 1 + this.candidates.length) % this.candidates.length
              : idx % this.candidates.length;
          this.loadAt(nextIdx, direction);
        } else {
          this.clearCurrent();
        }
      } finally {
        if (this.inflight === task) {
          this.inflight = undefined;
        }
      }
    })();

    this.inflight = task;
  }
}
