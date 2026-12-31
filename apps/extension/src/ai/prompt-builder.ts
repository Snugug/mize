/**
 * Context-budget-aware prompt formatter that prefers compact schema.org recipe digests
 * over verbose blog prose for fast, accurate Gemini Nano grouping.
 */
import type { ScrapedPage, StructuredRecipeHint } from '$lib/scrape/types';

export const DEFAULT_MAX_PROMPT_CHARS = 9000;
export const MIN_PROMPT_CHARS = 1200;

function formatStructuredDigest(
  hint: StructuredRecipeHint,
  url: string,
  title: string,
): string {
  const lines: string[] = [];
  lines.push(`Title: ${hint.name || title || 'Untitled'}`);
  lines.push(`URL: ${url}`);
  if (hint.yieldText) lines.push(`Yield: ${hint.yieldText}`);
  const times: string[] = [];
  if (hint.prepMinutes) times.push(`Prep ${hint.prepMinutes} min`);
  if (hint.cookMinutes) times.push(`Cook ${hint.cookMinutes} min`);
  if (hint.totalMinutes) times.push(`Total ${hint.totalMinutes} min`);
  if (times.length > 0) lines.push(`Times: ${times.join(', ')}`);
  if (hint.equipment.length > 0) {
    lines.push(`Equipment: ${hint.equipment.join(', ')}`);
  }

  if (hint.ingredients.length > 0) {
    lines.push('\nIngredients:');
    for (const item of hint.ingredients) {
      lines.push(`- ${item}`);
    }
  }

  if (hint.instructions.length > 0) {
    lines.push('\nInstructions:');
    let stepNum = 1;
    for (const sec of hint.instructions) {
      if (sec.section) lines.push(`[${sec.section}]`);
      for (const step of sec.steps) {
        lines.push(`${stepNum}. ${step}`);
        stepNum += 1;
      }
    }
  }

  return lines.join('\n');
}

export function buildRecipePromptInput(
  scraped: ScrapedPage,
  maxChars = DEFAULT_MAX_PROMPT_CHARS,
): string {
  const budget = Math.max(MIN_PROMPT_CHARS, Math.floor(maxChars));
  const hint = scraped.structured;
  const hasFullStructured =
    Boolean(hint) &&
    (hint?.ingredients.length ?? 0) > 0 &&
    (hint?.instructions.length ?? 0) > 0;

  if (hasFullStructured && hint) {
    const digest = formatStructuredDigest(hint, scraped.url, scraped.title);
    if (digest.length <= budget) return digest;
    return `${digest.slice(0, budget - 1)}…`;
  }

  const headerParts: string[] = [];
  if (scraped.title) headerParts.push(`Page Title: ${scraped.title}`);
  headerParts.push(`URL: ${scraped.url}`);
  if (hint) {
    headerParts.push(formatStructuredDigest(hint, scraped.url, scraped.title));
  }

  const prefix = `${headerParts.join('\n')}\n\nPage Content:\n`;
  const remaining = Math.max(400, budget - prefix.length);
  const body =
    scraped.pageText.length > remaining
      ? `${scraped.pageText.slice(0, remaining - 1)}…`
      : scraped.pageText;

  return `${prefix}${body}`;
}
