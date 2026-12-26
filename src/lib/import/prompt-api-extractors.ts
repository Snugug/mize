/**
 * Structured extraction strategies for Chrome on-device Prompt API (`LanguageModel`):
 * - Explicit sections (`FOR THE ...:` / interleaved headed components): metadata+times
 *   call + exact-key ingredient assignment (100% verbatim procedure & ingredients).
 * - Ungrouped recipes with an ingredient list: outline call + exact-key ingredient
 *   & direction classification with contiguous-gap protection.
 */
import {
  type ExplicitRecipeSection,
  fillContiguousDirectionGaps,
  isYieldLine,
  type ParsedIngredientItem,
  sanitizeForJsonPrompt,
  stripLeadingSectionLabel,
} from './prompt-api-blocks';
import {
  buildEnumMapSchema,
  buildPhaseListSchema,
  CLASSIFY_BOTH_SYSTEM_PROMPT,
  CLASSIFY_INGREDIENTS_SYSTEM_PROMPT,
  formatIngredientListForClassify,
  METADATA_TIMES_SYSTEM_PROMPT,
  OUTLINE_SYSTEM_PROMPT,
  sanitizeEnumTitles,
} from './prompt-api-schemas';

export interface PhaseTiming {
  title: string;
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
}

export interface OutlineBase {
  isRecipe: boolean;
  name: string;
  source: string;
  yieldText: string;
  difficulty: 'easy' | 'medium' | 'hard';
  equipment: string[];
}

export type RunJsonStepFn = <T>(args: {
  systemPrompt: string;
  prefix: string;
  body: string;
  schema: Record<string, unknown>;
  isScan: boolean;
  signal?: AbortSignal;
}) => Promise<T>;

export async function extractExplicitSections(
  runJsonStep: RunJsonStepFn,
  safeText: string,
  sections: readonly ExplicitRecipeSection[],
  ingredientItems: readonly ParsedIngredientItem[],
  equipmentHint: string,
  isScan: boolean,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const phaseList = sections.map((s, i) => `${i + 1}. ${s.title}`).join(' | ');
  const meta = await runJsonStep<OutlineBase & { phaseTimes: PhaseTiming[] }>({
    systemPrompt: METADATA_TIMES_SYSTEM_PROMPT,
    prefix: `Detected phases (in order): ${phaseList}${equipmentHint}\n\nExtract metadata and times for this recipe:\n\n`,
    body: safeText,
    schema: buildPhaseListSchema('phaseTimes'),
    isScan,
    signal,
  });
  if (meta.isRecipe === false) return { isRecipe: false };

  const finalTitles = sections.map((sec, i) =>
    meta.phaseTimes.length === sections.length &&
    meta.phaseTimes[i]?.title?.trim()
      ? meta.phaseTimes[i].title.trim()
      : sec.title,
  );
  const allBound = sections.every((s) => s.boundIngredients !== undefined);

  let ingBuckets: string[][] = sections.map((s) => s.boundIngredients ?? []);
  if (!allBound && ingredientItems.length > 0) {
    const { cleanTitles, enumToIndex } = sanitizeEnumTitles(finalTitles);
    const keys = ingredientItems.map((_, i) => `I${i + 1}`);
    const phaseSummary = sections
      .map((s, i) => `PHASE “${cleanTitles[i]}”: ${s.steps.join(' ')}`)
      .join('\n\n');
    const body = sanitizeForJsonPrompt(
      `INGREDIENTS:\n${formatIngredientListForClassify(ingredientItems)}\n\nPHASE DIRECTIONS:\n${phaseSummary}`,
    );
    const assigned = await runJsonStep<Record<string, string>>({
      systemPrompt: CLASSIFY_INGREDIENTS_SYSTEM_PROMPT,
      prefix: `Phases: ${cleanTitles.join(' | ')}\n\nAssign I1..I${ingredientItems.length}:\n\n`,
      body,
      schema: buildEnumMapSchema(keys, ['skip', ...cleanTitles]),
      isScan,
      signal,
    });
    ingBuckets = sections.map(() => []);
    ingredientItems.forEach((it, idx) => {
      const target = enumToIndex.get(assigned[`I${idx + 1}`]);
      if (target !== undefined) ingBuckets[target].push(it.text);
    });
  }

  return {
    ...meta,
    groups: sections.map((sec, i) => ({
      title: finalTitles[i],
      ingredients: ingBuckets[i],
      procedureLines: sec.steps,
      activeMinutes: meta.phaseTimes[i]?.activeMinutes ?? 0,
      inactiveMinutes: meta.phaseTimes[i]?.inactiveMinutes ?? 0,
      restMinutes: meta.phaseTimes[i]?.restMinutes ?? 0,
    })),
  };
}

export async function extractUngroupedWithBlocks(
  runJsonStep: RunJsonStepFn,
  safeText: string,
  ingredientItems: readonly ParsedIngredientItem[],
  directionBlocks: readonly string[],
  equipmentHint: string,
  isScan: boolean,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const outline = await runJsonStep<OutlineBase & { groups: PhaseTiming[] }>({
    systemPrompt: OUTLINE_SYSTEM_PROMPT,
    prefix: `Extract recipe outline:${equipmentHint}\n\n`,
    body: safeText,
    schema: buildPhaseListSchema('groups'),
    isScan,
    signal,
  });
  if (outline.isRecipe === false || outline.groups.length === 0) {
    return { isRecipe: false };
  }

  const { cleanTitles, enumToIndex } = sanitizeEnumTitles(
    outline.groups.map((g) => g.title),
  );
  const keys = [
    ...ingredientItems.map((_, i) => `I${i + 1}`),
    ...directionBlocks.map((_, i) => `D${i + 1}`),
  ];
  const dirText = directionBlocks
    .map((b, i) => `[D${i + 1}] ${b}`)
    .join('\n\n');
  const body = sanitizeForJsonPrompt(
    `INGREDIENTS:\n${formatIngredientListForClassify(ingredientItems)}\n\nPARAGRAPHS:\n${dirText}`,
  );
  const rawMap = await runJsonStep<Record<string, string>>({
    systemPrompt: CLASSIFY_BOTH_SYSTEM_PROMPT,
    prefix: `Phases (in order): ${cleanTitles.map((t, i) => `${i + 1}. ${t}`).join(' | ')}\n\nAssign I1..I${ingredientItems.length} and D1..D${directionBlocks.length}:\n\n`,
    body,
    schema: buildEnumMapSchema(keys, ['skip', ...cleanTitles]),
    isScan,
    signal,
  });

  const filledDirs = fillContiguousDirectionGaps(
    directionBlocks,
    directionBlocks.map((_, i) => rawMap[`D${i + 1}`] ?? 'skip'),
    cleanTitles,
  );
  const groups = outline.groups
    .map((g, idx) => {
      const ings = ingredientItems
        .filter((_, k) => enumToIndex.get(rawMap[`I${k + 1}`]) === idx)
        .map((it) => it.text);
      const steps = directionBlocks
        .filter(
          (blk, k) => enumToIndex.get(filledDirs[k]) === idx && !isYieldLine(blk),
        )
        .map(stripLeadingSectionLabel)
        .filter(Boolean);
      return {
        title: g.title,
        ingredients: ings,
        procedureLines: steps,
        activeMinutes: g.activeMinutes,
        inactiveMinutes: g.inactiveMinutes,
        restMinutes: g.restMinutes,
      };
    })
    .filter((g) => g.ingredients.length > 0 || g.procedureLines.length > 0);

  return { ...outline, groups };
}
