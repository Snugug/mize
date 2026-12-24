/**
 * Encrypted local-only secret storage backed by a non-extractable WebCrypto AES-GCM key
 * inside the non-synced IndexedDB `secrets` object store.
 */
import { committed, connection, result } from './idb';
import { STORES } from './schema';

const MASTER_KEY_ID = 'key:master';
const SECRET_PREFIX = 'secret:';
const IV_BYTES = 12;

interface MasterKeyRecord {
  id: string;
  key: CryptoKey;
}

interface EncryptedSecretRecord {
  id: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

export type PutSecretResult =
  | { ok: true }
  | { ok: false; reason: 'crypto_unavailable' | 'uncloneable_key' };

const masterKeysByDb = new WeakMap<IDBDatabase, Promise<CryptoKey>>();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function hasSubtleCrypto(): boolean {
  return Boolean(crypto.subtle);
}

function secretId(name: string): string {
  return `${SECRET_PREFIX}${name}`;
}

function isErrorNamed(err: unknown, target: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === target;
}

async function readMasterKey(db: IDBDatabase): Promise<CryptoKey | undefined> {
  const tx = db.transaction(STORES.secrets, 'readonly');
  const rec = await result<MasterKeyRecord | undefined>(
    tx.objectStore(STORES.secrets).get(MASTER_KEY_ID),
  );
  return rec?.key;
}

async function createAndPersistMasterKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await readMasterKey(db);
  if (existing) return existing;

  // Generate outside any IDB transaction so it never auto-commits across await
  const generated = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  try {
    const tx = db.transaction(STORES.secrets, 'readwrite');
    tx.objectStore(STORES.secrets).add({
      id: MASTER_KEY_ID,
      key: generated,
    } satisfies MasterKeyRecord);
    await committed(tx);
    return generated;
  } catch (err) {
    if (isErrorNamed(err, 'ConstraintError')) {
      const winner = await readMasterKey(db);
      if (winner) return winner;
    }
    throw err;
  }
}

function getOrCreateMasterKey(db: IDBDatabase): Promise<CryptoKey> {
  const cached = masterKeysByDb.get(db);
  if (cached) return cached;

  const pending = createAndPersistMasterKey(db).catch((err) => {
    masterKeysByDb.delete(db);
    throw err;
  });
  masterKeysByDb.set(db, pending);
  return pending;
}

export async function putSecret(
  name: string,
  plaintext: string,
): Promise<PutSecretResult> {
  if (!hasSubtleCrypto()) {
    return { ok: false, reason: 'crypto_unavailable' };
  }

  const db = await connection();
  let key: CryptoKey;
  try {
    key = await getOrCreateMasterKey(db);
  } catch (err) {
    if (isErrorNamed(err, 'DataCloneError')) {
      return { ok: false, reason: 'uncloneable_key' };
    }
    throw err;
  }

  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext),
  );

  const tx = db.transaction(STORES.secrets, 'readwrite');
  tx.objectStore(STORES.secrets).put({
    id: secretId(name),
    iv,
    ciphertext,
    updatedAt: Date.now(),
  } satisfies EncryptedSecretRecord);
  await committed(tx);
  return { ok: true };
}

export async function getSecret(name: string): Promise<string | undefined> {
  if (!hasSubtleCrypto()) return undefined;

  const db = await connection();
  const tx = db.transaction(STORES.secrets, 'readonly');
  const store = tx.objectStore(STORES.secrets);
  const [keyRec, secretRec] = await Promise.all([
    result<MasterKeyRecord | undefined>(store.get(MASTER_KEY_ID)),
    result<EncryptedSecretRecord | undefined>(store.get(secretId(name))),
  ]);

  if (!keyRec?.key || !secretRec) return undefined;

  try {
    const plainBytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(secretRec.iv) },
      keyRec.key,
      secretRec.ciphertext,
    );
    return decoder.decode(plainBytes);
  } catch {
    await deleteSecret(name);
    return undefined;
  }
}

export async function hasSecret(name: string): Promise<boolean> {
  const db = await connection();
  const tx = db.transaction(STORES.secrets, 'readonly');
  const count = await result<number>(
    tx.objectStore(STORES.secrets).count(secretId(name)),
  );
  return count > 0;
}

export async function deleteSecret(name: string): Promise<void> {
  const db = await connection();
  const tx = db.transaction(STORES.secrets, 'readwrite');
  tx.objectStore(STORES.secrets).delete(secretId(name));
  await committed(tx);
}
