/**
 * Coordinates the Gemini API key across in-memory session storage and the
 * encrypted, non-synced IndexedDB `secrets` store.
 */
import { database } from '$lib/db/client';

const GEMINI_KEY_NAME = 'gemini-api-key';

export type KeyStatus = 'saved' | 'session' | 'none';

export interface SaveKeyOutcome {
  status: 'saved' | 'session';
  fallbackNotice?: string;
}

let sessionKey: string | null = null;
let persisted = false;

export async function getKeyStatus(): Promise<KeyStatus> {
  if (sessionKey) {
    return persisted ? 'saved' : 'session';
  }
  const exists = await database.hasSecret(GEMINI_KEY_NAME);
  persisted = exists;
  return exists ? 'saved' : 'none';
}

export async function saveApiKey(
  rawKey: string,
  rememberOnDevice: boolean,
): Promise<SaveKeyOutcome> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new Error('Enter a Gemini API key.');
  }

  if (!rememberOnDevice) {
    sessionKey = trimmed;
    persisted = false;
    await database.deleteSecret(GEMINI_KEY_NAME).catch(() => {});
    return { status: 'session' };
  }

  try {
    const res = await database.putSecret(GEMINI_KEY_NAME, trimmed);
    if (res.ok) {
      sessionKey = trimmed;
      persisted = true;
      return { status: 'saved' };
    }
    sessionKey = trimmed;
    persisted = false;
    const fallbackNotice =
      res.reason === 'crypto_unavailable'
        ? 'Encrypted storage requires HTTPS — keeping key for this session only.'
        : 'This browser blocked encrypted key storage — keeping key for this session only.';
    return { status: 'session', fallbackNotice };
  } catch {
    sessionKey = trimmed;
    persisted = false;
    return {
      status: 'session',
      fallbackNotice:
        'Could not save encrypted key on this device — keeping key for this session only.',
    };
  }
}

export async function loadApiKey(): Promise<string | undefined> {
  if (sessionKey) return sessionKey;
  const loaded = await database.getSecret(GEMINI_KEY_NAME);
  if (loaded) {
    sessionKey = loaded;
    persisted = true;
    return loaded;
  }
  persisted = false;
  return undefined;
}

export async function clearApiKey(): Promise<void> {
  sessionKey = null;
  persisted = false;
  await database.deleteSecret(GEMINI_KEY_NAME);
}

/**
 * Reset in-memory cache (used by tests).
 */
export function resetKeyStoreMemory(): void {
  sessionKey = null;
  persisted = false;
}
