/**
 * Lazy-loaded Google Identity Services (GIS) OAuth2 Token Client (web) and
 * persistent native OAuth 2.0 PKCE bridge delegation (`auth.*` RPCs on iOS/Android),
 * plus encrypted IndexedDB `secrets` cache for short-lived web `drive.appdata` tokens.
 */
import { database } from '$lib/db/client';
import {
  IS_NATIVE,
} from '$lib/platform/features';
import { nativeRpc } from '$lib/platform/native-rpc';
import {
  getGoogleClientId,
  setNativeDriveConfigured,
  useNativeDriveAuth,
} from './gdrive-meta';
import {
  DRIVE_APPDATA_SCOPE,
  DriveAuthError,
} from './gdrive-types';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const TOKEN_SECRET_KEY = 'gdrive-token';
const DEFAULT_LOAD_TIMEOUT_MS = 10_000;

export const TOKEN_SKEW_MS = 120_000;

export interface CachedDriveToken {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

let nativeDriveReady = false;

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenError {
  type?: 'popup_closed' | 'popup_failed_to_open' | 'unknown' | string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken(overrideConfig?: {
    prompt?: '' | 'none' | 'consent' | 'select_account';
    login_hint?: string;
  }): void;
}

interface GisOAuth2Namespace {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: GisTokenError) => void;
  }): GisTokenClient;
  hasGrantedAllScopes?(
    tokenResponse: GisTokenResponse,
    firstScope: string,
    ...restScopes: string[]
  ): boolean;
}

interface GoogleGlobal {
  accounts?: {
    oauth2?: GisOAuth2Namespace;
  };
}

function getOAuth2(): GisOAuth2Namespace | undefined {
  const g = (globalThis as { google?: GoogleGlobal }).google;
  return g?.accounts?.oauth2;
}

let loadPromise: Promise<void> | null = null;
let tokenClient: GisTokenClient | null = null;
let tokenClientId = '';
let pendingRequest: {
  resolve: (token: CachedDriveToken) => void;
  reject: (err: DriveAuthError) => void;
} | null = null;

function hasRequiredScope(
  oauth2: GisOAuth2Namespace | undefined,
  response: GisTokenResponse,
): boolean {
  if (typeof oauth2?.hasGrantedAllScopes === 'function') {
    return oauth2.hasGrantedAllScopes(response, DRIVE_APPDATA_SCOPE);
  }
  const scopes = (response.scope ?? '').split(/\s+/).filter(Boolean);
  return scopes.includes(DRIVE_APPDATA_SCOPE);
}

function handleTokenCallback(response: GisTokenResponse): void {
  const active = pendingRequest;
  pendingRequest = null;
  if (!active) return;

  if (response.error) {
    if (response.error === 'access_denied') {
      active.reject(new DriveAuthError('cancelled', 'Sign-in cancelled'));
    } else {
      active.reject(
        new DriveAuthError('unknown', response.error_description || response.error),
      );
    }
    return;
  }

  if (!hasRequiredScope(getOAuth2(), response)) {
    active.reject(
      new DriveAuthError('scope_denied', 'Google Drive permission is required'),
    );
    return;
  }

  const accessToken = response.access_token?.trim();
  const expiresInSec = Number(response.expires_in);
  if (!accessToken || !Number.isFinite(expiresInSec) || expiresInSec <= 0) {
    active.reject(new DriveAuthError('unknown', 'Invalid Google token response'));
    return;
  }

  active.resolve({
    accessToken,
    expiresAt: Date.now() + expiresInSec * 1000,
  });
}

function handleTokenErrorCallback(err: GisTokenError): void {
  const active = pendingRequest;
  pendingRequest = null;
  if (!active) return;

  if (err.type === 'popup_closed') {
    active.reject(new DriveAuthError('cancelled', 'Sign-in cancelled'));
  } else if (err.type === 'popup_failed_to_open') {
    active.reject(
      new DriveAuthError('popup_blocked', 'Pop-up blocked by browser'),
    );
  } else {
    active.reject(
      new DriveAuthError('unknown', err.message || 'Google sign-in failed'),
    );
  }
}

function ensureTokenClient(clientId: string): boolean {
  const oauth2 = getOAuth2();
  if (!oauth2) return false;
  if (tokenClient && tokenClientId === clientId) return true;
  tokenClient = oauth2.initTokenClient({
    client_id: clientId,
    scope: DRIVE_APPDATA_SCOPE,
    callback: handleTokenCallback,
    error_callback: handleTokenErrorCallback,
  });
  tokenClientId = clientId;
  return true;
}

function loadGisScript(timeoutMs: number): Promise<void> {
  if (getOAuth2()) return Promise.resolve();
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      loadPromise = null;
      reject(new DriveAuthError('gis_load_failed', 'Document unavailable'));
      return;
    }

    let settled = false;
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`,
    );
    const script = existing ?? document.createElement('script');

    const onLoad = (): void => {
      if (getOAuth2()) {
        finish();
      } else {
        finish(
          new DriveAuthError('gis_load_failed', 'Google sign-in failed to initialize'),
        );
      }
    };
    const onError = (): void => {
      finish(
        new DriveAuthError('gis_load_failed', 'Could not load Google sign-in'),
      );
    };

    const finish = (err?: DriveAuthError): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
      if (err) {
        script.remove();
        loadPromise = null;
        reject(err);
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      finish(
        new DriveAuthError('gis_load_failed', 'Timed out loading Google sign-in'),
      );
    }, timeoutMs);

    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });

    if (!existing) {
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });

  return loadPromise;
}

export async function getNativeDriveStatus(): Promise<{
  configured: boolean;
  signedIn: boolean;
  email?: string;
  expiresAt?: number;
} | null> {
  if (!useNativeDriveAuth()) return null;
  try {
    const status = await nativeRpc('auth.driveStatus', {});
    setNativeDriveConfigured(status.configured);
    nativeDriveReady = status.configured;
    return status;
  } catch {
    nativeDriveReady = false;
    return null;
  }
}

export async function signOutNativeDrive(revoke = true): Promise<void> {
  if (!useNativeDriveAuth()) return;
  try {
    await nativeRpc('auth.driveSignOut', { revoke });
  } catch {
    // Best-effort sign-out cleanup
  }
}

export async function preloadGis(options?: {
  timeoutMs?: number;
}): Promise<void> {
  if (useNativeDriveAuth()) {
    const status = await nativeRpc('auth.driveStatus', {});
    setNativeDriveConfigured(status.configured);
    nativeDriveReady = status.configured;
    if (!status.configured) {
      throw new DriveAuthError(
        'unconfigured',
        'Google Drive sign-in is not configured on this build.',
      );
    }
    return;
  }
  if (IS_NATIVE) {
    setNativeDriveConfigured(false);
    nativeDriveReady = false;
    throw new DriveAuthError(
      'unconfigured',
      'Google Drive sign-in is disabled on this build.',
    );
  }

  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new DriveAuthError('unconfigured', 'Google Drive Client ID is not configured');
  }
  await loadGisScript(options?.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS);
  if (!ensureTokenClient(clientId)) {
    throw new DriveAuthError('gis_load_failed', 'Google sign-in unavailable');
  }
}

export function isGisReady(): boolean {
  if (useNativeDriveAuth()) {
    return nativeDriveReady;
  }
  if (IS_NATIVE) {
    return false;
  }
  const clientId = getGoogleClientId();
  if (!clientId) return false;
  return ensureTokenClient(clientId);
}

export function requestDriveToken(options: {
  prompt: '' | 'select_account';
  loginHint?: string;
}): Promise<CachedDriveToken> {
  if (useNativeDriveAuth()) {
    return nativeRpc('auth.driveSignIn', {
      interactive: true,
      ...(options.loginHint ? { loginHint: options.loginHint } : {}),
      ...(options.prompt === 'select_account'
        ? { forceAccountPicker: true }
        : {}),
    }).then((res) => ({
      accessToken: res.accessToken,
      expiresAt: res.expiresAt,
      ...(res.email ? { email: res.email } : {}),
    }));
  }
  if (IS_NATIVE) {
    return Promise.reject(
      new DriveAuthError(
        'unconfigured',
        'Google Drive sign-in is disabled on this build.',
      ),
    );
  }

  const clientId = getGoogleClientId();
  if (!clientId) {
    return Promise.reject(
      new DriveAuthError('unconfigured', 'Google Drive Client ID is not configured'),
    );
  }
  if (!ensureTokenClient(clientId) || !tokenClient) {
    return Promise.reject(
      new DriveAuthError('gis_load_failed', 'Google sign-in is not ready yet'),
    );
  }

  if (pendingRequest) {
    pendingRequest.reject(new DriveAuthError('cancelled', 'Sign-in superseded'));
    pendingRequest = null;
  }

  return new Promise<CachedDriveToken>((resolve, reject) => {
    pendingRequest = { resolve, reject };
    try {
      tokenClient!.requestAccessToken({
        prompt: options.prompt,
        ...(options.loginHint ? { login_hint: options.loginHint } : {}),
      });
    } catch {
      pendingRequest = null;
      reject(new DriveAuthError('popup_blocked', 'Pop-up blocked by browser'));
    }
  });
}

export function isTokenFresh(
  token: CachedDriveToken | null,
  now = Date.now(),
): token is CachedDriveToken {
  return Boolean(
    token &&
      token.accessToken &&
      Number.isFinite(token.expiresAt) &&
      token.expiresAt - now > TOKEN_SKEW_MS,
  );
}

export async function readCachedToken(): Promise<CachedDriveToken | null> {
  if (useNativeDriveAuth()) {
    try {
      const res = await nativeRpc('auth.driveSignIn', { interactive: false });
      const token: CachedDriveToken = {
        accessToken: res.accessToken,
        expiresAt: res.expiresAt,
        ...(res.email ? { email: res.email } : {}),
      };
      return isTokenFresh(token) ? token : null;
    } catch {
      return null;
    }
  }

  try {
    const raw = await database.getSecret(TOKEN_SECRET_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.accessToken !== 'string' ||
      typeof rec.expiresAt !== 'number' ||
      !Number.isFinite(rec.expiresAt)
    ) {
      return null;
    }
    const token: CachedDriveToken = {
      accessToken: rec.accessToken,
      expiresAt: rec.expiresAt,
    };
    if (!isTokenFresh(token)) {
      await clearCachedToken();
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export async function saveCachedToken(token: CachedDriveToken): Promise<boolean> {
  if (useNativeDriveAuth()) {
    // Native OAuth persists refresh_token & access_token in Keychain / Keystore.
    return true;
  }
  try {
    const res = await database.putSecret(TOKEN_SECRET_KEY, JSON.stringify(token));
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearCachedToken(): Promise<void> {
  if (useNativeDriveAuth()) {
    return;
  }
  try {
    await database.deleteSecret(TOKEN_SECRET_KEY);
  } catch {
    // Ignore IDB cleanup errors
  }
}

/** Test-only reset for module-level GIS loader state. */
export function _resetGisForTests(): void {
  loadPromise = null;
  tokenClient = null;
  tokenClientId = '';
  pendingRequest = null;
  nativeDriveReady = false;
  setNativeDriveConfigured(null);
}
