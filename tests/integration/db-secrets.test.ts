import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { committed, connection, resetDatabase, result } from '$lib/db/idb';
import {
  allImageHashes,
  allMeals,
  allRecipes,
  deleteSecret,
  getSecret,
  hasSecret,
  pruneOrphanImages,
  putSecret,
} from '$lib/db/operations';
import { STORES } from '$lib/db/schema';
import { packArchive } from '$lib/sync/archive';

beforeEach(async () => {
  await resetDatabase();
});

describe('encrypted non-synced secrets store', () => {
  it('encrypts secrets with a non-extractable AES-GCM key and decrypts round-trip', async () => {
    const apiKey = 'AIzaSyTestSecretKeyForMize1234567890';
    expect(await hasSecret('gemini-api-key')).toBe(false);

    const saved = await putSecret('gemini-api-key', apiKey);
    expect(saved).toEqual({ ok: true });
    expect(await hasSecret('gemini-api-key')).toBe(true);
    expect(await getSecret('gemini-api-key')).toBe(apiKey);

    // Inspect raw IndexedDB records directly: key is non-extractable & secret is opaque ciphertext
    const db = await connection();
    const tx = db.transaction(STORES.secrets, 'readonly');
    const store = tx.objectStore(STORES.secrets);
    const keyRec = await result<{ id: string; key: CryptoKey }>(
      store.get('key:master'),
    );
    const secretRec = await result<{
      id: string;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
    }>(store.get('secret:gemini-api-key'));

    expect(keyRec.key.extractable).toBe(false);
    expect(secretRec.iv.byteLength).toBe(12);
    const rawCipherText = new TextDecoder().decode(
      new Uint8Array(secretRec.ciphertext),
    );
    expect(rawCipherText).not.toContain('AIzaSy');

    await deleteSecret('gemini-api-key');
    expect(await hasSecret('gemini-api-key')).toBe(false);
    expect(await getSecret('gemini-api-key')).toBeUndefined();
  });

  it('auto-clears corrupted ciphertext instead of throwing', async () => {
    await putSecret('gemini-api-key', 'AIzaSyValidKey1234567890');

    // Corrupt ciphertext bytes directly in IDB
    const db = await connection();
    const tx = db.transaction(STORES.secrets, 'readwrite');
    tx.objectStore(STORES.secrets).put({
      id: 'secret:gemini-api-key',
      iv: new Uint8Array(12).fill(7),
      ciphertext: new Uint8Array([1, 2, 3, 4, 5, 6]).buffer,
      updatedAt: Date.now(),
    });
    await committed(tx);

    expect(await getSecret('gemini-api-key')).toBeUndefined();
    expect(await hasSecret('gemini-api-key')).toBe(false);
  });

  it('never leaks secrets into sync queries, archive exports, or orphan pruning', async () => {
    const apiKey = 'AIzaSyNeverExported99999999999';
    await putSecret('gemini-api-key', apiKey);

    const [recipes, meals, imageHashes] = await Promise.all([
      allRecipes(true),
      allMeals(true),
      allImageHashes(),
    ]);
    const archiveText = await packArchive({ recipes, meals, images: [] });

    expect(recipes).toHaveLength(0);
    expect(meals).toHaveLength(0);
    expect(imageHashes).toHaveLength(0);
    expect(archiveText).not.toContain(apiKey);
    expect(archiveText).not.toContain('gemini-api-key');

    await pruneOrphanImages();
    expect(await getSecret('gemini-api-key')).toBe(apiKey);
  });
});
