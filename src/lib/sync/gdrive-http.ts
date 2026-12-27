/**
 * Low-level authenticated Google Drive HTTP transport with typed error
 * classification, bounded 429/403 rate-limit backoff, and resumable upload helpers.
 */
import { DriveApiError, type DriveFileEntry } from './gdrive-types';

const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_DELAY_MS = 30_000;

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function parseRetryAfterMs(header: string | null): number | undefined {
  const trimmed = header?.trim();
  if (!trimmed) return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), MAX_RETRY_DELAY_MS);
  }
  return undefined;
}

async function parseErrorReason(response: Response): Promise<string> {
  try {
    const json = (await response.json()) as {
      error?: { errors?: Array<{ reason?: string }> };
    };
    return json?.error?.errors?.[0]?.reason ?? '';
  } catch {
    return '';
  }
}

async function classifyHttpError(response: Response): Promise<DriveApiError> {
  const status = response.status;
  if (status === 401) {
    return new DriveApiError('auth_expired', 'Google Drive session expired', {
      status,
    });
  }
  if (status === 404) {
    return new DriveApiError('not_found', 'Google Drive file not found', {
      status,
    });
  }
  const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
  if (status === 429) {
    return new DriveApiError('rate_limited', 'Google Drive rate limit exceeded', {
      status,
      retryAfterMs,
    });
  }
  if (status === 403) {
    const reason = await parseErrorReason(response);
    if (reason === 'insufficientPermissions') {
      return new DriveApiError('auth_expired', 'Google Drive permission expired', {
        status,
      });
    }
    if (reason === 'storageQuotaExceeded') {
      return new DriveApiError('quota_exceeded', 'Google Drive storage is full', {
        status,
      });
    }
    if (
      reason === 'rateLimitExceeded' ||
      reason === 'userRateLimitExceeded' ||
      reason === 'sharingRateLimitExceeded'
    ) {
      return new DriveApiError('rate_limited', 'Google Drive rate limit exceeded', {
        status,
        retryAfterMs,
      });
    }
  }
  return new DriveApiError('transient', `Google Drive request failed (${status})`, {
    status,
  });
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export type DriveRequester = (
  url: string,
  init: RequestInit,
  token: string,
  signal?: AbortSignal,
) => Promise<Response>;

export function createDriveRequester(options?: {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): DriveRequester {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const sleep = options?.sleep ?? defaultSleep;

  return async function request(url, init, token, signal) {
    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);

      let response: Response;
      try {
        response = await fetchImpl(url, { ...init, headers, signal });
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        throw new DriveApiError('transient', 'Network error contacting Google Drive');
      }

      if (response.ok) return response;

      const apiErr = await classifyHttpError(response);
      if (apiErr.kind === 'rate_limited' && attempt < MAX_RATE_LIMIT_RETRIES) {
        const baseDelay = 500 * 2 ** attempt;
        const jitter = Math.floor(Math.random() * 250);
        const waitMs = Math.min(
          apiErr.retryAfterMs ?? baseDelay + jitter,
          MAX_RETRY_DELAY_MS,
        );
        attempt += 1;
        await sleep(waitMs, signal);
        continue;
      }
      throw apiErr;
    }
  };
}

export async function uploadResumableMedia(
  request: DriveRequester,
  input: {
    token: string;
    method: 'POST' | 'PATCH';
    initUrl: string;
    metadata: Record<string, unknown> | null;
    mimeType: string;
    blob: Blob;
    signal?: AbortSignal;
  },
): Promise<DriveFileEntry> {
  const initHeaders: Record<string, string> = {
    'X-Upload-Content-Type': input.mimeType,
    'X-Upload-Content-Length': String(input.blob.size),
  };
  let initBody: string | undefined;
  if (input.metadata) {
    initHeaders['Content-Type'] = 'application/json; charset=UTF-8';
    initBody = JSON.stringify(input.metadata);
  }

  const startRes = await request(
    input.initUrl,
    { method: input.method, headers: initHeaders, body: initBody },
    input.token,
    input.signal,
  );
  const uploadUri = startRes.headers.get('Location');
  if (!uploadUri) {
    throw new DriveApiError('transient', 'Missing resumable upload session URI');
  }
  let parsedUploadUrl: URL;
  try {
    parsedUploadUrl = new URL(uploadUri);
  } catch {
    throw new DriveApiError('transient', 'Invalid resumable upload session URI');
  }
  if (parsedUploadUrl.origin !== 'https://www.googleapis.com') {
    throw new DriveApiError('transient', 'Untrusted resumable upload session URI');
  }

  const uploadRes = await request(
    uploadUri,
    {
      method: 'PUT',
      headers: { 'Content-Type': input.mimeType },
      body: input.blob,
    },
    input.token,
    input.signal,
  );
  return (await uploadRes.json()) as DriveFileEntry;
}
