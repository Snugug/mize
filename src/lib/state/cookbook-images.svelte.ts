/**
 * Reactive blob-URL cache for recipe images with concurrent request deduplication.
 */
import { database } from '$lib/db/client';
import type { ImageRecord } from '$lib/types';

export interface ImageUrlHost {
  imageUrls: Record<string, string>;
}

const pendingImages = new Map<string, Promise<string | undefined>>();

export function createImageUrlHelpers(host: ImageUrlHost): {
  ensureImageUrl: (hash: string) => Promise<string | undefined>;
  saveImage: (image: ImageRecord) => Promise<void>;
} {
  async function ensureImageUrl(hash: string): Promise<string | undefined> {
    if (Object.hasOwn(host.imageUrls, hash)) return host.imageUrls[hash];
    const inflight = pendingImages.get(hash);
    if (inflight) return inflight;

    const promise = (async () => {
      try {
        const rec = await database.getImage(hash);
        if (!rec) return undefined;
        if (Object.hasOwn(host.imageUrls, hash)) return host.imageUrls[hash];
        const url = URL.createObjectURL(rec.blob);
        host.imageUrls = { ...host.imageUrls, [hash]: url };
        return url;
      } finally {
        pendingImages.delete(hash);
      }
    })();

    pendingImages.set(hash, promise);
    return promise;
  }

  async function saveImage(image: ImageRecord): Promise<void> {
    await database.putImage(image);
    if (!Object.hasOwn(host.imageUrls, image.hash)) {
      const url = URL.createObjectURL(image.blob);
      host.imageUrls = { ...host.imageUrls, [image.hash]: url };
    }
  }

  return { ensureImageUrl, saveImage };
}
