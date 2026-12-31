/**
 * Explicit typed canonical projection and equality comparison for RecipeSnapshot,
 * shared by revision recording and the semantic diff engine.
 */
import type {
  GroupTimes,
  MakeAheadSpec,
  RecipeGroup,
  RecipeSnapshot,
  RecipeVariant,
  RecipeVariantStepOverride,
  SubRecipeRef,
  TimeSpan,
} from '$lib/types';

export function normalizeProcedureText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trimEnd();
}

export function canonicalizeEquipment(list?: readonly string[]): string[] {
  if (!list || list.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const key = item.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out.sort();
}

function canonicalizeTimeSpan(span?: TimeSpan): [number, number] | null {
  if (!span) return null;
  const min = Math.round(span.minMinutes);
  const max =
    span.maxMinutes !== undefined && Math.round(span.maxMinutes) > min
      ? Math.round(span.maxMinutes)
      : min;
  return [min, max];
}

function canonicalizeTimes(times?: GroupTimes): unknown {
  return {
    active: canonicalizeTimeSpan(times?.active),
    inactive: canonicalizeTimeSpan(times?.inactive),
    rest: canonicalizeTimeSpan(times?.rest),
  };
}

function canonicalizeMakeAhead(spec?: MakeAheadSpec): unknown {
  if (!spec) return null;
  const days = spec.daysAhead ?? null;
  const note = (spec.note ?? '').trim();
  if (days === null && !note) return null;
  return { days, note };
}

function canonicalizeSubRecipe(ref?: SubRecipeRef): unknown {
  if (!ref) return null;
  return {
    recipeId: ref.recipeId,
    variantId: ref.variantId ?? '',
    scale: ref.scale ?? 1,
  };
}

function canonicalizeStepBody(body: RecipeVariantStepOverride): unknown {
  return {
    title: (body.title ?? '').trim(),
    optional: Boolean(body.optional),
    ingredients: body.ingredients.map((i) => i.raw.trim()).filter(Boolean),
    procedure: normalizeProcedureText(body.procedure),
    times: canonicalizeTimes(body.times),
    makeAhead: canonicalizeMakeAhead(body.makeAhead),
    subRecipe: canonicalizeSubRecipe(body.subRecipe),
  };
}

function canonicalizeGroup(group: RecipeGroup): unknown {
  return {
    id: group.id,
    ...(canonicalizeStepBody(group) as Record<string, unknown>),
  };
}

function canonicalizeVariant(variant: RecipeVariant): unknown {
  const overrideEntries = Object.keys(variant.overrides)
    .sort()
    .map((key) => [key, canonicalizeStepBody(variant.overrides[key])]);

  return {
    id: variant.id,
    name: variant.name.trim(),
    equipment: canonicalizeEquipment(variant.equipment),
    overrides: overrideEntries,
    skippedGroupIds: [...new Set(variant.skippedGroupIds)].sort(),
    insertedGroups: variant.insertedGroups.map((ins) => ({
      afterGroupId: ins.afterGroupId,
      group: canonicalizeGroup(ins.group),
    })),
  };
}

export function canonicalizeSnapshot(snapshot: RecipeSnapshot): unknown {
  const sortedVariants = [...(snapshot.variants ?? [])]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(canonicalizeVariant);
  return {
    name: snapshot.name.trim(),
    source: snapshot.source.trim(),
    yield: {
      min: snapshot.yield.min,
      max:
        snapshot.yield.max !== undefined &&
        snapshot.yield.max > snapshot.yield.min
          ? snapshot.yield.max
          : null,
      unit: snapshot.yield.unit.trim(),
    },
    difficulty: snapshot.difficulty,
    equipment: canonicalizeEquipment(snapshot.equipment),
    imageHash: snapshot.imageHash ?? '',
    groups: snapshot.groups.map(canonicalizeGroup),
    variants: sortedVariants,
  };
}

export function snapshotsEqual(a: RecipeSnapshot, b: RecipeSnapshot): boolean {
  return (
    JSON.stringify(canonicalizeSnapshot(a)) ===
    JSON.stringify(canonicalizeSnapshot(b))
  );
}
