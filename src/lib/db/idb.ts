/**
 * Native IndexedDB connection management and minimal request/transaction promise helpers.
 */
import { DB_NAME, DB_VERSION, SCHEMA } from './schema';

let handle: Promise<IDBDatabase> | undefined;

function upgrade(db: IDBDatabase, tx: IDBTransaction): void {
  for (const [name, spec] of Object.entries(SCHEMA)) {
    const exists = db.objectStoreNames.contains(name);
    const store = exists
      ? tx.objectStore(name)
      : db.createObjectStore(name, { keyPath: spec.keyPath });

    for (const [indexName, indexSpec] of Object.entries(spec.indexes)) {
      if (exists && store.indexNames.contains(indexName)) continue;
      store.createIndex(indexName, indexSpec.keyPath, {
        multiEntry: indexSpec.multiEntry ?? false,
      });
    }
  }
}

export function connection(): Promise<IDBDatabase> {
  if (!handle) {
    handle = new Promise((resolve, reject) => {
      let abandoned = false;
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        upgrade(request.result, request.transaction!);
      };

      request.onblocked = () => {
        abandoned = true;
        handle = undefined;
        reject(new Error('Database open blocked by another open connection.'));
      };

      request.onsuccess = () => {
        const db = request.result;
        if (abandoned) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          handle = undefined;
          db.close();
        };
        resolve(db);
      };

      request.onerror = () => {
        handle = undefined;
        reject(request.error);
      };
    });
  }
  return handle;
}

export function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
  });
}

/**
 * Close and delete the database (used by integration tests).
 */
export async function resetDatabase(): Promise<void> {
  if (handle) {
    const db = await handle.catch(() => null);
    db?.close();
    handle = undefined;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}
