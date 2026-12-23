/**
 * Quick Paste / Import parser supporting Schema.org JSON-LD, Markdown tables, and plain text.
 */
import type { ImportedRecipeDraft, RecipeGroup, YieldSpec } from '$lib/types';
import { parseIngredientBlock, parseIngredientLine } from './ingredients';
import { parseProcedureTimes } from './times';

export function parseYieldString(raw: string): YieldSpec {
  const s = raw.trim();
  const range = s.match(/^(\d+(?:\.\d+)?)\s*(?:–|—|-|to)\s*(\d+(?:\.\d+)?)\s*(.*)$/i);
  if (range) {
    return {
      min: Number(range[1]),
      max: Number(range[2]),
      unit: range[3].trim() || 'servings',
    };
  }
  const single = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (single) {
    return {
      min: Number(single[1]),
      unit: single[2].trim() || 'servings',
    };
  }
  return { min: 4, unit: s || 'servings' };
}

function tryParseJsonLd(input: string): ImportedRecipeDraft | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && '@graph' in parsed
        ? (parsed as { '@graph': unknown[] })['@graph']
        : [parsed];

    const recipe = list.find(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        (node as Record<string, unknown>)['@type'] === 'Recipe',
    );
    if (!recipe) return null;

    const name = typeof recipe.name === 'string' ? recipe.name.trim() : 'Imported Recipe';
    const rawYield = Array.isArray(recipe.recipeYield)
      ? String(recipe.recipeYield[0] ?? '4 servings')
      : String(recipe.recipeYield ?? '4 servings');

    const rawIngredients = Array.isArray(recipe.recipeIngredient)
      ? recipe.recipeIngredient.map(String)
      : [];
    const ingredients = rawIngredients.map((line) => parseIngredientLine(line));

    const steps: string[] = [];
    const inst = recipe.recipeInstructions;
    if (typeof inst === 'string') {
      steps.push(...inst.split(/\n+/).map((s) => s.trim()).filter(Boolean));
    } else if (Array.isArray(inst)) {
      for (const entry of inst) {
        if (typeof entry === 'string') steps.push(entry.trim());
        else if (entry && typeof entry === 'object' && 'text' in entry) {
          steps.push(String((entry as { text: unknown }).text).trim());
        }
      }
    }

    const groups: RecipeGroup[] =
      steps.length > 0
        ? steps.map((procedure, idx) => ({
            id: crypto.randomUUID(),
            ingredients: idx === 0 ? ingredients : [],
            procedure,
            times: parseProcedureTimes(procedure),
          }))
        : [
            {
              id: crypto.randomUUID(),
              ingredients,
              procedure: '',
              times: {},
            },
          ];

    return {
      name,
      source: typeof recipe.url === 'string' ? recipe.url : '',
      yield: parseYieldString(rawYield),
      difficulty: 'medium',
      equipment: [],
      groups,
    };
  } catch {
    return null;
  }
}

function tryParseMarkdownTable(input: string): ImportedRecipeDraft | null {
  const lines = input.split(/\r?\n/);
  const tableStart = lines.findIndex((l) => l.trim().startsWith('|') && l.includes('|'));
  if (tableStart === -1) return null;

  let name = 'Imported Recipe';
  let yieldSpec: YieldSpec = { min: 4, unit: 'servings' };

  for (let i = 0; i < tableStart; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#')) {
      name = line.replace(/^#+\s*/, '').trim();
    } else if (/^yield\s*:/i.test(line)) {
      yieldSpec = parseYieldString(line.replace(/^yield\s*:/i, ''));
    }
  }

  const tableLines = lines
    .slice(tableStart)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|'));
  if (tableLines.length < 3) return null;

  const parseRow = (row: string) =>
    row
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  const headers = parseRow(tableLines[0]).map((h) => h.toLowerCase());
  const isThreeCol = headers.length >= 3;
  const dataRows = tableLines.slice(2).map(parseRow);

  const groups: RecipeGroup[] = [];
  let current: RecipeGroup | null = null;

  for (const cols of dataRows) {
    let ingRaw = '';
    let procRaw = '';

    if (isThreeCol) {
      const first = cols[0] ?? '';
      const second = cols[1] ?? '';
      procRaw = cols[2] ?? '';
      ingRaw = second ? `${second} ${first}`.trim() : first;
    } else {
      ingRaw = cols[0] ?? '';
      procRaw = cols[1] ?? '';
    }

    if (procRaw || !current) {
      current = {
        id: crypto.randomUUID(),
        ingredients: [],
        procedure: procRaw,
        times: parseProcedureTimes(procRaw),
      };
      groups.push(current);
    }

    if (ingRaw) {
      current.ingredients.push(parseIngredientLine(ingRaw));
    }
  }

  return {
    name,
    source: '',
    yield: yieldSpec,
    difficulty: 'medium',
    equipment: [],
    groups,
  };
}

function parsePlainText(input: string): ImportedRecipeDraft {
  const lines = input.split(/\r?\n/);
  let name = 'Imported Recipe';
  let yieldSpec: YieldSpec = { min: 4, unit: 'servings' };

  const ingLines: string[] = [];
  const stepLines: string[] = [];
  let mode: 'header' | 'ingredients' | 'steps' = 'header';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^ingredients\s*:?$/i.test(line)) {
      mode = 'ingredients';
      continue;
    }
    if (/^(instructions|directions|procedure|steps|method)\s*:?$/i.test(line)) {
      mode = 'steps';
      continue;
    }
    if (mode === 'header') {
      if (/^yield\s*:/i.test(line)) {
        yieldSpec = parseYieldString(line.replace(/^yield\s*:/i, ''));
      } else if (name === 'Imported Recipe') {
        name = line.replace(/^#+\s*/, '');
      }
      continue;
    }
    if (mode === 'ingredients') {
      ingLines.push(line);
    } else {
      stepLines.push(line.replace(/^\d+[.)]\s*/, ''));
    }
  }

  const ingredients = parseIngredientBlock(ingLines.join('\n'));
  const groups: RecipeGroup[] =
    stepLines.length > 0
      ? stepLines.map((procedure, idx) => ({
          id: crypto.randomUUID(),
          ingredients: idx === 0 ? ingredients : [],
          procedure,
          times: parseProcedureTimes(procedure),
        }))
      : [
          {
            id: crypto.randomUUID(),
            ingredients,
            procedure: '',
            times: {},
          },
        ];

  return {
    name,
    source: '',
    yield: yieldSpec,
    difficulty: 'medium',
    equipment: [],
    groups,
  };
}

/**
 * Import a recipe from JSON-LD, Markdown table, or plain text into an editable draft.
 */
export function importRecipeText(input: string): ImportedRecipeDraft {
  return (
    tryParseJsonLd(input) ??
    tryParseMarkdownTable(input) ??
    parsePlainText(input)
  );
}
