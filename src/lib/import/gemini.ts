/**
 * Gemini Helium single-call structured recipe extractor (`responseMimeType: 'application/json'`
 * + strict `responseSchema`, `thinkingLevel: 'MEDIUM'`, and `url_context` for URLs).
 */
import {
  allUrlsFailed,
  callGenerateContent,
  GEMINI_MODEL,
  getRetrievedUrl,
  getUrlMetadata,
  ImportError,
  inspectCandidate,
  type GeminiPart,
  type ImportErrorCode,
} from './gemini-http';
import type { EncodedInlineImage } from './input';
import { parseStructuredRecipe } from './mapper';
import {
  EXTRACTED_RECIPE_SCHEMA,
  SYSTEM_INSTRUCTION,
  type ExtractedRecipe,
} from './schema';

export { GEMINI_MODEL, ImportError, type ImportErrorCode };

export const GEMINI_THINKING_LEVEL = 'MEDIUM';

export interface GeminiExtractRequest {
  apiKey: string;
  url?: string;
  text?: string;
  images?: EncodedInlineImage[];
  dishPhotoIndexHint?: number;
  existingEquipment?: string[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function buildUserParts(req: GeminiExtractRequest): GeminiPart[] {
  const images = req.images ?? [];
  const parts: GeminiPart[] = [];

  if (req.url) {
    parts.push({
      text: `Extract the complete recipe from this URL without summarizing or omitting any ingredients, techniques, cues, or notes:\n${req.url}`,
    });
  }
  if (req.text) {
    parts.push({
      text: `Extract this complete recipe without summarizing or omitting any ingredients, techniques, cues, or notes:\n\n${req.text}`,
    });
  }
  if (!req.url && !req.text && images.length > 0) {
    parts.push({
      text:
        images.length > 1
          ? 'Extract the complete recipe shown in these photos without summarizing or omitting any printed ingredients, fractions, instructions, or notes. The photos may be uploaded out of order—determine their true chronological reading order from the recipe title, ingredients, step numbers, and sentence continuations before grouping steps.'
          : 'Extract the complete recipe shown in this photo without summarizing or omitting any printed ingredients, fractions, instructions, or notes.',
    });
  }
  if (req.existingEquipment && req.existingEquipment.length > 0) {
    parts.push({
      text: `Existing cookbook equipment names (reuse these exact spellings when applicable): ${req.existingEquipment.slice(0, 40).join(', ')}`,
    });
  }

  for (let i = 0; i < images.length; i++) {
    const isMarkedDish = req.dishPhotoIndexHint === i;
    parts.push({
      text: isMarkedDish
        ? `Photo ${i} (marked by user as the finished dish photo):`
        : `Photo ${i}:`,
    });
    parts.push({
      inlineData: { mimeType: images[i].mimeType, data: images[i].data },
    });
  }

  return parts;
}

/**
 * Extract a strongly-typed recipe from a URL, pasted text, and/or images via Gemini Helium.
 */
export async function extractRecipeWithGemini(
  req: GeminiExtractRequest,
): Promise<ExtractedRecipe> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ImportError(
      'offline',
      'You are offline. Reconnect to import with Gemini.',
    );
  }

  const fetchImpl = req.fetchImpl ?? fetch;
  const images = req.images ?? [];
  const parts = buildUserParts(req);

  if (parts.length === 0) {
    throw new ImportError(
      'not_a_recipe',
      'Add a recipe link, paste recipe text, or attach a photo first.',
    );
  }

  const requestBody: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: EXTRACTED_RECIPE_SCHEMA,
      thinkingConfig: { thinkingLevel: GEMINI_THINKING_LEVEL },
    },
  };

  if (req.url) {
    requestBody.tools = [{ url_context: {} }];
  }

  const data = await callGenerateContent(
    req.apiKey,
    requestBody,
    fetchImpl,
    req.signal,
    req.timeoutMs,
  );

  const { candidate, text } = inspectCandidate(data);

  const urlMetadata = getUrlMetadata(candidate);

  // Only check Google's server-side URL retrieval status when a standalone URL was requested
  if (req.url && images.length === 0 && allUrlsFailed(urlMetadata)) {
    throw new ImportError(
      'blocked_url',
      'Gemini could not load that URL. Paste the recipe text or add a screenshot instead.',
    );
  }

  const recipe = parseStructuredRecipe(text);
  if (!recipe) {
    throw new ImportError(
      'invalid_response',
      'Gemini did not return a valid structured recipe. Try again.',
    );
  }

  if (req.url) {
    const retrieved = getRetrievedUrl(urlMetadata);
    if (retrieved) {
      recipe.source = retrieved;
    } else if (
      !URL.canParse(recipe.source) ||
      !/^https?:$/i.test(new URL(recipe.source).protocol)
    ) {
      recipe.source = req.url;
    }
  }

  return recipe;
}
