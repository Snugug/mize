/**
 * Low-level Gemini REST transport, timeout/abort handling, error classification,
 * and candidate/urlContextMetadata inspection.
 */

export const GEMINI_MODEL = 'gemini-helium';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
export const REQUEST_TIMEOUT_MS = 150_000;

export type ImportErrorCode =
  | 'offline'
  | 'invalid_key'
  | 'rate_limited'
  | 'blocked_url'
  | 'not_a_recipe'
  | 'content_blocked'
  | 'timeout'
  | 'aborted'
  | 'invalid_response'
  | 'network'
  | 'api_error'
  | 'quota_exceeded'
  | 'prompt_api_unavailable'
  | 'unsupported_image';

export class ImportError extends Error {
  readonly code: ImportErrorCode;

  constructor(code: ImportErrorCode, message: string) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
}

export interface UrlMetaEntry {
  retrievedUrl?: string;
  retrieved_url?: string;
  urlRetrievalStatus?: string;
  url_retrieval_status?: string;
}

export interface GeminiCandidate {
  finishReason?: string;
  content?: { parts?: GeminiPart[] };
  urlContextMetadata?: {
    urlMetadata?: UrlMetaEntry[];
    url_metadata?: UrlMetaEntry[];
  };
  url_context_metadata?: {
    urlMetadata?: UrlMetaEntry[];
    url_metadata?: UrlMetaEntry[];
  };
}

export interface GeminiResponsePayload {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{ reason?: string }>;
  };
}

function scrubKey(message: string, apiKey: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join('[redacted]');
}

function isApiKeyError(
  status: number,
  errBody?: GeminiResponsePayload['error'],
): boolean {
  if (status === 401 || status === 403) return true;
  if (status !== 400 || !errBody) return false;
  if (errBody.details?.some((d) => d.reason === 'API_KEY_INVALID')) return true;
  return /api[_\s-]?key/i.test(errBody.message ?? '');
}

export function extractAnswerText(candidate?: GeminiCandidate): string {
  const parts = candidate?.content?.parts ?? [];
  return parts
    .filter((p) => p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text ?? '')
    .join('\n')
    .trim();
}

export function getUrlMetadata(candidate?: GeminiCandidate): UrlMetaEntry[] {
  const meta = candidate?.urlContextMetadata ?? candidate?.url_context_metadata;
  return meta?.urlMetadata ?? meta?.url_metadata ?? [];
}

export function allUrlsFailed(entries: UrlMetaEntry[]): boolean {
  if (entries.length === 0) return false;
  return !entries.some((e) => {
    const st = e.urlRetrievalStatus ?? e.url_retrieval_status;
    return st === 'URL_RETRIEVAL_STATUS_SUCCESS';
  });
}

export function getRetrievedUrl(entries: UrlMetaEntry[]): string | undefined {
  for (const e of entries) {
    const st = e.urlRetrievalStatus ?? e.url_retrieval_status;
    if (st && st !== 'URL_RETRIEVAL_STATUS_SUCCESS') continue;
    const url = (e.retrievedUrl ?? e.retrieved_url ?? '').trim();
    if (url && URL.canParse(url)) {
      const { protocol } = new URL(url);
      if (protocol === 'http:' || protocol === 'https:') return url;
    }
  }
  return undefined;
}

export async function callGenerateContent(
  apiKey: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<GeminiResponsePayload> {
  const endpoint = `${GEMINI_BASE_URL}/${GEMINI_MODEL}:generateContent`;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const linkedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: linkedSignal,
    });
  } catch (err) {
    if (timeoutSignal.aborted) {
      throw new ImportError(
        'timeout',
        'Gemini took too long to respond. Try again or paste the recipe text directly.',
      );
    }
    if (
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new ImportError('aborted', 'Import canceled.');
    }
    throw new ImportError(
      'network',
      'Could not reach Gemini. Check your internet connection and try again.',
    );
  }

  let data: GeminiResponsePayload = {};
  try {
    data = (await response.json()) as GeminiResponsePayload;
  } catch {
    if (!response.ok) {
      throw new ImportError(
        'api_error',
        `Gemini returned HTTP ${response.status}. Try again.`,
      );
    }
  }

  if (!response.ok) {
    if (isApiKeyError(response.status, data.error)) {
      throw new ImportError(
        'invalid_key',
        'Gemini rejected this API key. Check or replace your key.',
      );
    }
    if (response.status === 429) {
      throw new ImportError(
        'rate_limited',
        'Gemini rate limit reached. Wait a moment and try again.',
      );
    }
    if (response.status >= 500) {
      throw new ImportError(
        'api_error',
        'Gemini is temporarily busy. Please try again in a moment.',
      );
    }
    const detail = scrubKey(
      data.error?.message || `HTTP ${response.status}`,
      apiKey,
    );
    throw new ImportError('api_error', `Gemini error: ${detail}`);
  }

  return data;
}

export function inspectCandidate(data: GeminiResponsePayload): {
  candidate: GeminiCandidate;
  text: string;
} {
  if (data.promptFeedback?.blockReason) {
    throw new ImportError(
      'content_blocked',
      'Gemini blocked this request. Try pasting plain recipe text instead.',
    );
  }
  const candidate = data.candidates?.[0];
  if (!candidate) {
    throw new ImportError(
      'invalid_response',
      'Gemini returned an empty response. Try again.',
    );
  }
  if (
    candidate.finishReason === 'SAFETY' ||
    candidate.finishReason === 'RECITATION'
  ) {
    throw new ImportError(
      'content_blocked',
      'Gemini could not transcribe this source directly. Try pasting the recipe text instead.',
    );
  }
  if (candidate.finishReason === 'MAX_TOKENS') {
    throw new ImportError(
      'invalid_response',
      'Recipe was too long for one response. Try importing fewer pages at once.',
    );
  }
  return { candidate, text: extractAnswerText(candidate) };
}
