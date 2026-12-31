/**
 * End-to-end on-device recipe grouping: builds budgeted prompt, runs schema-constrained
 * Prompt API call, validates `isRecipe`, and maps into Mize's deterministic NLP fields.
 */
import {
  mapExtractedToEditorInput,
  parseStructuredRecipe,
} from '$lib/import/mapper';
import type { ImportedRecipeFields } from '$lib/import/schema';
import type { ScrapedPage } from '$lib/scrape/types';
import { runStructuredPrompt } from './prompt-api';
import {
  buildRecipePromptInput,
  DEFAULT_MAX_PROMPT_CHARS,
} from './prompt-builder';
import {
  EXTENSION_SYSTEM_PROMPT,
  NotARecipeError,
  PROMPT_API_RECIPE_SCHEMA,
} from './recipe-schema';

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export async function groupScrapedRecipe(
  scraped: ScrapedPage,
  options?: {
    onDownloadProgress?: (pct: number) => void;
    signal?: AbortSignal;
  },
): Promise<ImportedRecipeFields> {
  const userPrompt = buildRecipePromptInput(scraped, DEFAULT_MAX_PROMPT_CHARS);

  const rawOutput = await runStructuredPrompt({
    systemPrompt: EXTENSION_SYSTEM_PROMPT,
    userPrompt,
    schema: PROMPT_API_RECIPE_SCHEMA,
    onDownloadProgress: options?.onDownloadProgress,
    signal: options?.signal,
    shrinkPrompt: (ratio) =>
      buildRecipePromptInput(
        scraped,
        Math.floor(DEFAULT_MAX_PROMPT_CHARS * ratio),
      ),
  });

  const cleanJson = stripJsonFences(rawOutput);

  let decoded: unknown;
  try {
    decoded = JSON.parse(cleanJson);
  } catch {
    throw new Error('On-device AI did not return valid JSON. Try again.');
  }

  if (
    typeof decoded === 'object' &&
    decoded !== null &&
    (decoded as Record<string, unknown>).isRecipe === false
  ) {
    throw new NotARecipeError('No recipe found on this page.');
  }

  const extracted = parseStructuredRecipe(cleanJson);
  if (!extracted) {
    throw new NotARecipeError('No recipe steps were found on this page.');
  }

  return mapExtractedToEditorInput(extracted, scraped.url);
}
