/**
 * Pure side-panel error classification and host formatting helpers.
 */
import { NotARecipeError, PromptApiUnavailableError } from '../ai/recipe-schema';
import { UnsupportedPageError } from '../scrape/types';
import type { PanelView } from './controller.svelte';

export function extractHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function isNotAllowedError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    err.name === 'NotAllowedError'
  );
}

export function classifyPanelError(err: unknown): {
  view: PanelView;
  message: string;
} {
  if (err instanceof UnsupportedPageError) {
    return { view: 'unsupported-page', message: err.message };
  }
  if (err instanceof PromptApiUnavailableError) {
    return { view: 'model-unavailable', message: err.message };
  }
  if (err instanceof NotARecipeError) {
    return { view: 'not-a-recipe', message: err.message };
  }
  return {
    view: 'error',
    message:
      err instanceof Error && err.message
        ? err.message
        : 'Could not download this recipe.',
  };
}
