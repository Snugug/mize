/**
 * Shared recipe import error codes and ImportError class.
 * Kept separate from `gemini-http.ts` so native builds dead-code-eliminate
 * all Gemini REST transport code cleanly.
 */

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
