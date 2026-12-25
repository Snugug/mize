/**
 * Extension settings persisted in `chrome.storage.local` (target Mize app origin).
 */

export const DEFAULT_MIZE_ORIGIN = 'https://mize.place';
const STORAGE_KEY = 'mizeOrigin';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function normalizeMizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol === 'https:') {
    return parsed.origin;
  }
  if (parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname)) {
    return parsed.origin;
  }
  return null;
}

function getStorageLocal(): chrome.storage.StorageArea | null {
  if (typeof globalThis.chrome === 'undefined') return null;
  return globalThis.chrome.storage?.local ?? null;
}

export async function loadMizeOrigin(): Promise<string> {
  const storage = getStorageLocal();
  if (!storage) return DEFAULT_MIZE_ORIGIN;
  try {
    const data = await storage.get(STORAGE_KEY);
    const stored = data[STORAGE_KEY];
    if (typeof stored === 'string') {
      const valid = normalizeMizeOrigin(stored);
      if (valid) return valid;
    }
  } catch {
    // Fall back to default origin if storage read fails
  }
  return DEFAULT_MIZE_ORIGIN;
}

export async function saveMizeOrigin(raw: string): Promise<string> {
  const normalized = normalizeMizeOrigin(raw);
  if (!normalized) {
    throw new Error(
      'Enter an https:// URL (or http://localhost for local development).',
    );
  }
  const storage = getStorageLocal();
  if (storage) {
    await storage.set({ [STORAGE_KEY]: normalized });
  }
  return normalized;
}

export async function resetMizeOrigin(): Promise<string> {
  const storage = getStorageLocal();
  if (storage) {
    await storage.remove(STORAGE_KEY);
  }
  return DEFAULT_MIZE_ORIGIN;
}
