/**
 * Pure side-panel error classification helpers.
 */
import { isNotAllowedError } from '$lib/ai/prompt-api';
import { NotARecipeError, PromptApiUnavailableError } from '../ai/recipe-schema';
import { UnsupportedPageError } from '$lib/scrape/types';
import type { PanelView } from './controller.svelte';

export { isNotAllowedError };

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
