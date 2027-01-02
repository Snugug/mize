/**
 * JSON-RPC client and push-event hub for Mize's native iOS/Android bridge.
 * Installs `window.__mizeNativeCallback` and `window.__mizeNativeEvent`
 * synchronously on boot, enforces per-method timeouts, and deserializes native
 * error codes into typed JavaScript Error subclasses.
 */
import {
  PromptApiModelNotReadyError,
  PromptApiQuotaError,
  PromptApiUnavailableError,
} from '$lib/ai/prompt-api-budget';
import { DriveAuthError } from '$lib/sync/gdrive-types';
import {
  isNativeBridgeAvailable,
  postNativeBridgeMessage,
  type NativeBridgeError,
  type NativeErrorCode,
  type NativeEventMap,
  type NativeEventName,
  type NativeMethodMap,
  type NativeMethodName,
} from './bridge';

export const DEFAULT_NATIVE_RPC_TIMEOUT_MS = 30_000;

const NO_TIMEOUT_METHODS = new Set<NativeMethodName>([
  'llm.promptText',
  'llm.download',
  'scanner.scanRecipePages',
  'scanner.ocrImages',
  'net.captureAuthenticatedPage',
  'files.share',
  'qr.scanSyncCode',
]);

const BUFFERED_EVENTS = new Set<NativeEventName>([
  'native:handoff',
  'app.deepLink',
]);

const MAX_BUFFERED_EVENTS = 32;

export class NativeRpcError extends Error {
  readonly code: NativeErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: NativeErrorCode,
    name: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = name || 'NativeRpcError';
    this.code = code;
    this.details = details;
  }
}

interface PendingEntry {
  method: NativeMethodName;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer?: ReturnType<typeof setTimeout>;
}

let requestCounter = 0;
const pending = new Map<string, PendingEntry>();
const eventListeners = new Map<
  NativeEventName,
  Set<(payload: unknown) => void>
>();
const earlyEventBuffer = new Map<NativeEventName, unknown[]>();

function attachNativeMeta<T extends object>(
  err: T,
  code: NativeErrorCode,
  details?: Record<string, unknown>,
): T {
  try {
    Object.defineProperty(err, 'code', {
      value: code,
      enumerable: false,
      configurable: true,
    });
    if (details !== undefined) {
      Object.defineProperty(err, 'details', {
        value: details,
        enumerable: false,
        configurable: true,
      });
    }
  } catch {
    // Ignore non-extensible error objects
  }
  return err;
}

function createDomLikeError(
  name: 'AbortError' | 'QuotaExceededError',
  message: string,
  code: NativeErrorCode,
  details?: Record<string, unknown>,
): Error {
  const err =
    typeof DOMException === 'function'
      ? new DOMException(message, name)
      : Object.assign(new Error(message), { name });
  return attachNativeMeta(err, code, details);
}

export function getNativeErrorCode(err: unknown): NativeErrorCode | undefined {
  if (!err || typeof err !== 'object' || !('code' in err)) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? (code as NativeErrorCode) : undefined;
}

export function deserializeNativeError(raw: unknown): Error {
  if (raw instanceof Error) return raw;

  const obj =
    raw && typeof raw === 'object' ? (raw as Partial<NativeBridgeError>) : {};
  const code: NativeErrorCode =
    typeof obj.code === 'string'
      ? (obj.code as NativeErrorCode)
      : 'INTERNAL_ERROR';
  const name = typeof obj.name === 'string' && obj.name ? obj.name : 'Error';
  const message =
    typeof obj.message === 'string' && obj.message
      ? obj.message
      : `Native RPC failed (${code})`;
  const details =
    obj.details && typeof obj.details === 'object' ? obj.details : undefined;

  switch (code) {
    case 'CANCELLED':
    case 'LLM_CANCELLED':
      return createDomLikeError('AbortError', message, code, details);
    case 'QUOTA_EXCEEDED':
      return createDomLikeError('QuotaExceededError', message, code, details);
    case 'LLM_CONTEXT_EXCEEDED':
      return attachNativeMeta(new PromptApiQuotaError(message), code, details);
    case 'LLM_UNAVAILABLE':
      return attachNativeMeta(
        new PromptApiUnavailableError(message),
        code,
        details,
      );
    case 'LLM_NOT_READY':
      return attachNativeMeta(
        new PromptApiModelNotReadyError(message),
        code,
        details,
      );
    case 'AUTH_UNCONFIGURED':
      return attachNativeMeta(
        new DriveAuthError('unconfigured', message),
        code,
        details,
      );
    case 'AUTH_CANCELLED':
      return attachNativeMeta(
        new DriveAuthError('cancelled', message),
        code,
        details,
      );
    case 'AUTH_SCOPE_DENIED':
      return attachNativeMeta(
        new DriveAuthError('scope_denied', message),
        code,
        details,
      );
    case 'AUTH_REVOKED':
    case 'AUTH_INTERACTION_REQUIRED':
    case 'AUTH_NETWORK_ERROR':
    case 'AUTH_FAILED':
      return attachNativeMeta(
        new DriveAuthError('unknown', message),
        code,
        details,
      );
    default:
      return new NativeRpcError(code, name, message, details);
  }
}

export function resolveNativeTimeoutMs<M extends NativeMethodName>(
  method: M,
  params: NativeMethodMap[M]['params'],
): number {
  if (NO_TIMEOUT_METHODS.has(method)) return 0;
  if (
    method === 'auth.driveSignIn' &&
    Boolean((params as { interactive?: boolean }).interactive)
  ) {
    return 0;
  }
  return DEFAULT_NATIVE_RPC_TIMEOUT_MS;
}

function handleNativeCallback(
  id: string,
  ok: boolean,
  resultOrError: unknown,
): void {
  const entry = pending.get(id);
  if (!entry) return;
  pending.delete(id);
  if (entry.timer !== undefined) {
    clearTimeout(entry.timer);
  }
  if (ok) {
    entry.resolve(resultOrError);
  } else {
    entry.reject(deserializeNativeError(resultOrError));
  }
}

function handleNativeEvent(eventName: NativeEventName, payload: unknown): void {
  const listeners = eventListeners.get(eventName);
  if (!listeners || listeners.size === 0) {
    if (BUFFERED_EVENTS.has(eventName)) {
      const queue = earlyEventBuffer.get(eventName) ?? [];
      if (queue.length < MAX_BUFFERED_EVENTS) {
        queue.push(payload);
        earlyEventBuffer.set(eventName, queue);
      }
    }
    return;
  }
  for (const listener of [...listeners]) {
    try {
      listener(payload);
    } catch {
      // Isolate subscriber errors from native push dispatch
    }
  }
}

function defineLockedGlobal(
  name: '__mizeNativeCallback' | '__mizeNativeEvent',
  value: unknown,
): void {
  const existing = Object.getOwnPropertyDescriptor(window, name);
  if (existing && !existing.configurable) return;
  Object.defineProperty(window, name, {
    value,
    writable: false,
    configurable: false,
    enumerable: false,
  });
}

/**
 * Installs `window.__mizeNativeCallback` and `window.__mizeNativeEvent`
 * synchronously. Safe to call multiple times (idempotent). Locks properties as
 * non-writable/non-configurable outside Vitest tests.
 */
export function installNativeBridge(options?: { lock?: boolean }): void {
  if (typeof window === 'undefined') return;
  const shouldLock = options?.lock ?? import.meta.env.MODE !== 'test';
  if (shouldLock) {
    defineLockedGlobal('__mizeNativeCallback', handleNativeCallback);
    defineLockedGlobal('__mizeNativeEvent', handleNativeEvent);
  } else {
    if (window.__mizeNativeCallback !== handleNativeCallback) {
      window.__mizeNativeCallback = handleNativeCallback;
    }
    if (window.__mizeNativeEvent !== handleNativeEvent) {
      window.__mizeNativeEvent = handleNativeEvent;
    }
  }
}

// Install synchronously when module loads in a browser/WebView environment.
installNativeBridge();

export function onNativeEvent<E extends NativeEventName>(
  eventName: E,
  listener: (payload: NativeEventMap[E]) => void,
): () => void {
  installNativeBridge();
  let listeners = eventListeners.get(eventName);
  if (!listeners) {
    listeners = new Set();
    eventListeners.set(eventName, listeners);
  }
  const typedListener = listener as (payload: unknown) => void;
  listeners.add(typedListener);

  const buffered = earlyEventBuffer.get(eventName);
  if (buffered && buffered.length > 0) {
    earlyEventBuffer.delete(eventName);
    for (const item of buffered) {
      try {
        typedListener(item);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  return () => {
    listeners?.delete(typedListener);
  };
}

function generateRpcId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mize-${crypto.randomUUID()}`;
  }
  return `mize-${++requestCounter}`;
}

export function nativeRpc<M extends NativeMethodName>(
  method: M,
  params: NativeMethodMap[M]['params'],
  options?: { timeoutMs?: number },
): Promise<NativeMethodMap[M]['result']> {
  installNativeBridge();
  if (!isNativeBridgeAvailable()) {
    return Promise.reject(
      new NativeRpcError(
        'INTERNAL_ERROR',
        'NativeBridgeUnavailableError',
        `Native bridge is unavailable for ${method}.`,
      ),
    );
  }

  const id = generateRpcId();
  const timeoutMs =
    options?.timeoutMs !== undefined
      ? options.timeoutMs
      : resolveNativeTimeoutMs(method, params);

  let encoded: string;
  try {
    encoded = JSON.stringify({ id, method, params });
  } catch (err) {
    return Promise.reject(
      new NativeRpcError(
        'INVALID_PARAMS',
        'SerializationError',
        err instanceof Error ? err.message : `Could not serialize ${method}`,
      ),
    );
  }

  return new Promise<NativeMethodMap[M]['result']>((resolve, reject) => {
    const entry: PendingEntry = {
      method,
      resolve: resolve as (value: unknown) => void,
      reject,
    };

    if (timeoutMs > 0) {
      entry.timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        reject(
          new NativeRpcError(
            'INTERNAL_ERROR',
            'TimeoutError',
            `Native RPC "${method}" timed out after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);
    }

    pending.set(id, entry);

    try {
      postNativeBridgeMessage(encoded);
    } catch (err) {
      pending.delete(id);
      if (entry.timer !== undefined) clearTimeout(entry.timer);
      reject(
        new NativeRpcError(
          'INTERNAL_ERROR',
          'BridgePostError',
          err instanceof Error ? err.message : `Failed posting ${method}`,
        ),
      );
    }
  });
}

/** Test-only reset for pending requests, counters, and listeners. */
export function _resetNativeRpcForTests(): void {
  for (const entry of pending.values()) {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
  }
  pending.clear();
  eventListeners.clear();
  earlyEventBuffer.clear();
  requestCounter = 0;
}
