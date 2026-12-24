# Meal Prep Plan & Optional Meal Date/Time — Design Specification

**Date:** 2026-12-23
**Status:** Ready for clean-agent review
**Scope:** Automatic grouped meal prep task list (`Prep Plan`) organized by day and chronological work windows across all recipes in a meal, optional meal `serveDate` and `serveTime`, deterministic smart optimization with transparent 1-tap per-meal overrides, unified Cook View progress sync, and Band & Spine UI integration.

---

## 1. Goals & Constraints

- **Automatic multi-day & day-of meal planning:** Turn any meal's recipes (at their meal-specific scales) into a chronological, checkable prep plan grouped by **day** (earliest day first through Day of) and **work windows** within each day, keeping every task tied to its dish.
- **Optional first-class meal date & time:** Meals support optional `serveDate` (`YYYY-MM-DD`) and `serveTime` (`HH:MM`). Without them, the plan works immediately using relative labels (`2 days before`, `Day before`, `Day of`, `2–4 hr before`). Setting either or both upgrades day headings to real calendar dates (`Wed, Nov 25 · Day before`) and Day-of windows to clock ranges (`2:00–4:00 PM`).
- **Smart optimizer with effortless overrides (Approach B + hard constraints):**
  - Automatically extracts required multi-day lead times, explicit and inferred make-ahead windows, untimed prep duration estimates, oven temperatures, shared equipment, and holdability cues from existing recipe data (no recipe editor bloat, no base recipe mutation).
  - Automatically balances make-ahead work across earlier days, serializes single-cook active hands-on work by interleaving active prep into other dishes' inactive/rest windows, and resolves oven-temperature clashes by shifting holdable dishes earlier (generating dismissible `Warm / reheat` reminders when needed) while flagging unresolvable clashes clearly.
  - Every inferred duration, make-ahead shift, oven shift, or synthetic reminder is tagged with concise metadata and is 1-tap overridable per meal (`dayOffset`, `minutesBeforeServe`, `dismissed`, or global `auto` / `conservative` mode). User overrides act as **hard constraints** that the solver always obeys.
- **Unified progress with Cook View:** Real recipe steps check off against the exact same `CookSessionRecord` (`meal:${mealId}:${recipeId}`) used by `RecipeView` and `MealRail`.
- **Platform & Engineering Constraints:**
  - 100% offline-first, deterministic TypeScript; works identically on latest Chrome and iOS Safari (no cloud APIs, no Chrome-only Prompt API, zero new runtime dependencies).
  - Zero IndexedDB schema version bump; full backward compatibility with `.recipebook` archives and WebRTC P2P sync.
  - Strict `<= 350` LOC per non-test source file.
  - Grounded in Mize's 1970s **Band & Spine** design language (`tokens.css` / `controls.css`), WCAG 2.2 AA accessible, zero layout shift on interactions, "Show, Don't Tell" minimal UI copy, and verified in a real browser.

---

## 2. Data Model & Sync Boundary

### 2.1 Additions to `MealRecord` (`src/lib/types.ts`)

All new fields are optional so existing records, `.recipebook` imports, and P2P peers remain 100% compatible without bumping IndexedDB version:

```ts
export type PrepStrategy = 'auto' | 'conservative';

export interface MealStepOverride {
  /** Pinned day offset relative to serve day: 0 = Day of, -1 = Day before, -2 = 2 days before, etc. */
  dayOffset?: number;
  /** Pinned Day-of start offset in minutes before serve (e.g. 120 = start 2 hr before serve). */
  minutesBeforeServe?: number;
  /** Suppresses a synthetic reminder task (e.g. auto-generated reheat step). */
  dismissed?: boolean;
}

export interface MealPlanConfig {
  /** 'auto' (default): uses required + explicit + inferred make-ahead, untimed estimation, and oven-clash shifting.
   *  'conservative': only required waits + explicit make-ahead, flags oven clashes without auto-shifting. */
  strategy?: PrepStrategy;
  /** Hard per-step overrides keyed by `${recipeId}:${groupId}` (or synthetic task id for dismiss). */
  overrides?: Record<string, MealStepOverride>;
  /** Checked state for synthetic tasks (e.g. `reheat:${recipeId}:${groupId}`) which have no CookSessionRecord. */
  checkedSyntheticIds?: string[];
}
```

Added directly to `MealRecord`:
```ts
export interface MealRecord {
  id: string;
  updatedAt: number;
  deletedAt?: number;
  name: string;
  serveDate?: string; // Optional local YYYY-MM-DD
  serveTime?: string; // Optional local 24h HH:MM
  items: MealRecipeEntry[];
  checkedShopKeys: string[];
  plan?: MealPlanConfig;
}
```

### 2.2 Sync, Pruning & Cook Session Contract

- **Sync:** Editing `serveDate`, `serveTime`, `plan.strategy`, `plan.overrides`, or `plan.checkedSyntheticIds` updates `meal.updatedAt` and persists via `saveMeal()`, syncing automatically over WebRTC P2P and `.recipebook` export/import.
- **Validation (`src/lib/sync/archive.ts`):** `isValidMeal` continues accepting meals with or without `serveDate`, `serveTime`, and `plan`. When `serveDate` is present, ignore malformed strings at display/planner time (must match `/^\d{4}-\d{2}-\d{2}$/` and be a valid calendar date); when `serveTime` is present, must match `/^([01]\d|2[0-3]):[0-5]\d$/`.
- **Override pruning & malformed import resilience:**
  - A defensive `normalizeMealPlan(raw: unknown): MealPlanConfig` helper sanitizes potentially malformed `meal.plan` payloads on read/import so corrupted `.recipebook` files never throw.
  - When recipes are removed from `meal.items` (both in `MealDetailView.svelte` and `toggleRecipeInMeal` in `src/lib/state/cookbook.svelte.ts`), `pruneMealPlan(meal, recipes)` cleans stale keys from `meal.plan.overrides` and `meal.plan.checkedSyntheticIds` — explicitly stripping the `reheat:` prefix before checking `${recipeId}:${groupId}` so valid synthetic dismissals/checks are never wiped.
  - Clearing `serveDate` or `serveTime` deletes the property from `MealRecord` in a single `mutateMeal` write rather than storing `undefined`.
- **Cook session progress (bidirectional, race-free sync):**
  - Real recipe step tasks read/write `CookSessionRecord` at key `meal:${meal.id}:${recipe.id}` through a dedicated `src/lib/state/meal-sessions.svelte.ts` controller that maintains an in-memory reactive `sessionsByRecipe` map and serializes per-key `database.putSession()` writes (preserving `scale` and `checkedShopKeys`).
  - `RecipeView.svelte` accepts optional `initialSession?: CookSessionRecord` and emits `onSessionChange?: (session: CookSessionRecord) => void` alongside `onStepsChange`, so toggling in `RecipeView` updates `sessionsByRecipe` synchronously and switching to `PrepPlanView` (or back to `RecipeView`) never reads stale state or overwrites checks.
  - Checking an individual ingredient toggles `ingredient.id` in `checkedIngredientIds`; checking an individual procedure line toggles `${group.id}:${lineIdx}` in `checkedGroupIds`.
  - Checking the card-level step checkbox toggles all valid `${group.id}:${lineIdx}` keys for that group (or all ingredient IDs if the group has zero procedure lines). Progress counters in `MealRail` and `PrepTaskCard` filter `checkedGroupIds` against currently valid line keys so edited recipes never inflate counts.

### 2.3 Derived `PrepPlan` Output Types (`src/lib/planner/types.ts`)

Never persisted; computed deterministically via `buildPrepPlan(input)`:

```ts
export type ResourceTag =
  | 'oven'
  | 'broiler'
  | 'stovetop'
  | 'grill'
  | 'slow-cooker'
  | 'pressure-cooker'
  | 'stand-mixer';

export type MakeAheadSource = 'required' | 'explicit' | 'inferred' | 'none';

export type TaskReasonKind =
  | 'required-wait'
  | 'make-ahead'
  | 'inferred-make-ahead'
  | 'estimated-time'
  | 'oven-shifted'
  | 'oven-shared'
  | 'interleaved'
  | 'pinned'
  | 'reheat';

export interface TaskReason {
  kind: TaskReasonKind;
  label: string; // Concise 1–3 word badge text, e.g. "Make-ahead", "Oven 350°F", "Shifted", "Pinned"
  detail?: string; // Short tooltip (`title`) explanation, never rendered as on-page prose
}

export interface ConflictNotice {
  kind: 'oven-temp' | 'active-overload';
  label: string; // e.g. "Oven clash"
  detail: string; // Tooltip detail, e.g. "350°F overlaps 425°F Roast Chicken"
  suggestedDayOffset?: number;
  suggestedMinutesBeforeServe?: number;
}

export interface PrepTask {
  id: string; // `${recipeId}:${groupId}` for steps, `reheat:${recipeId}:${groupId}` for synthetic
  kind: 'step' | 'synthetic';
  recipeId: string;
  recipeName: string;
  groupId: string;
  groupIndex: number;
  scale: number;
  title: string; // Step group title, or trimmed first procedure line summary, or "Warm / reheat ..."
  syntheticInstruction?: string; // Short instruction line when kind === 'synthetic'
  dayOffset: number; // <= 0 (0 = Day of, -1 = Day before, ...)
  startMinutesBeforeServe?: number; // Defined for Day-of (0) tasks; undefined for earlier-day untimed buckets
  endMinutesBeforeServe?: number; // Defined for Day-of (0) tasks
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  estimated: boolean; // True when activeMinutes was estimated for an untimed step
  ovenTempF?: number;
  resources: ResourceTag[];
  makeAheadSource: MakeAheadSource;
  allowedDayRange: [number, number]; // [earliestOffset, latestOffset], e.g. [-3, 0]
  reasons: TaskReason[];
  conflict?: ConflictNotice;
  overridden: boolean;
}

export interface PrepWindow {
  id: string; // e.g. "day-1:ahead", "day0:240-120", "day0:60-0"
  label: string; // Relative ("2–4 hr before", "Final hour", "Rest & serve") or clock ("2:00–4:00 PM")
  sublabel?: string; // Relative offset when clock label is primary (e.g. "2–4 hr before")
  startMinutesBeforeServe?: number;
  endMinutesBeforeServe?: number;
  tasks: PrepTask[];
}

export interface PrepDay {
  dayOffset: number; // -3, -2, -1, 0
  label: string; // "Day of", "Day before", "2 days before" — or "Thu, Nov 26" when serveDate set
  relativeLabel: string; // Always "Day of", "Day before", "2 days before", etc.
  isoDate?: string; // "2026-11-26" when serveDate is set
  totalActiveMinutes: number;
  taskCount: number;
  windows: PrepWindow[];
}

export interface PrepPlan {
  strategy: PrepStrategy;
  days: PrepDay[];
  totalTasks: number;
  overrideCount: number;
  dismissedSyntheticIds: string[];
  conflictCount: number;
}
```

---

## 3. Culinary Extraction & Estimation (`src/lib/planner/extract.ts`, `estimate.ts`)

Each `(recipe, entry.scale, group, groupIndex)` is analyzed into an `AnalyzedStep`:

### 3.1 Duration & Untimed Prep Estimation (`estimate.ts`)
1. **Explicit/parsed `group.times`:**
   - Extract `active`, `inactive`, `rest` spans from `group.times`.
   - For scheduling duration:
     - On multi-day waits (`>= 720 min` / 12 hr), use `minMinutes` so a `"1–4 days"` brine schedules for Day -1 by default instead of unnecessarily forcing Day -4, while recording `maxMinutes` to widen `allowedDayRange`.
     - For same-day active/inactive/rest spans, use `maxMinutes ?? minMinutes` so the cook never runs late.
   - **Implicit overnight cue:** If `group.times` has no `inactive`/`rest` span `>= 360 min` and procedure prose indicates a mandatory overnight wait (matching `/\b(overnight|next\s+(?:day|morning))\b/i` OR `"the night before"` paired with a wait/chill/brine/marinate/soak/proof/rise/rest/thaw/steep/ferment cue, **and NOT** an optional make-ahead phrasing like `"can be made the night before"` / `"may be prepared the night before"`), assign `inactiveMinutes = 720` (12 hr) so it triggers a mandatory `Day -1` boundary.
2. **Untimed step estimation (when `active + inactive + rest === 0`):**
   - Only runs when `strategy === 'auto'` AND the group is non-empty (`ingredients.length > 0 || procedureLines.length > 0`). In `'conservative'` (or empty groups), untimed steps get `activeMinutes = 0, estimated = false`.
   - Compute `raw = 2 + prepIngCount * 2 + simpleIngCount * 0.5 + lineBonus`:
     - `prepIngCount`: ingredients whose `prep` or `raw` matches `/\b(chop\w*|dic\w*|minc\w*|slic\w*|julienn\w*|grat\w*|shred\w*|peel\w*|zest\w*|crush\w*|trim\w*|core\w*|seed\w*|halv\w*|quarter\w*|cube\w*|finely|coarsely|thinly)\b/i`.
     - `simpleIngCount`: remaining ingredients in the group.
     - `lineBonus`: `Math.max(0, procedureLineCount - 1) * 1.5`.
   - Scale factor: if `scale >= 2`, multiply by `Math.min(1.5, 1 + (scale - 1) * 0.2)`.
   - Round to nearest `5 min`, clamped to `[5, 25]`. Set `estimated = true` and attach reason `{ kind: 'estimated-time', label: '~${mins}m', detail: 'Estimated prep time' }`.

### 3.2 Make-Ahead Classification (`extract.ts`)
1. **`required` lead days (`requiredDaysBefore`):**
   - Walk backward through each recipe's groups from last to first, accumulating `downstreamMinutes`:
     - Any group whose own `inactive` or `rest` is `>= 720 min` (12 hr) forces at least `Math.max(1, Math.ceil(waitMinMinutes / 1440))` days before the day of its following step (so if the final step is Day 0, this step is forced to `dayOffset <= -days`).
     - Similarly, if cumulative `downstreamMinutes` before serve exceeds `720 min` (12 hr of total work/waits on Day 0), push earlier steps across the day boundary cleanly.
2. **`explicit` make-ahead (`explicitMaxDays`):**
   - Check `group.makeAhead?.daysAhead` first (honoring the Phase 1 schema hook).
   - Check procedure prose (and title) for patterns:
     - `/(?:up\s+to|for\s+up\s+to)?\s*(\d+)\s*(?:to|–|-)?\s*(\d+)?\s*days?\s*(?:ahead|in\s+advance)/i` → `maxDays = Number(m[2] ?? m[1])`
     - `/(?:keeps?|stores?|refrigerat\w*|chill\w*)\s+(?:covered\s+)?(?:in\s+the\s+(?:fridge|refrigerator)\s+)?(?:for\s+)?(?:up\s+to\s+)?(\d+)\s*(?:to|–|-)?\s*(\d+)?\s*days?/i` → `maxDays = Number(m[2] ?? m[1])`
     - `/\b(make[\s-]ahead|made\s+ahead|day\s+ahead|night\s+before|ahead\s+of\s+time)\b/i` → `maxDays = Math.max(maxDays, 1)`
     - Clamp `explicitMaxDays` to `[1, 5]`.
3. **`inferred` make-ahead (`inferredMaxDays`, used in `'auto'`):**
   - Guarded by **serve-hot negative cues** (`/\b(serve\s+immediately|right\s+away|while\s+hot|just\s+before\s+serving|sear\w*|pan[\s-]fry|deep[\s-]fry|stir[\s-]fry|poach\s+eggs|souffl[eé]|toss\s+(?:salad|greens)|drizzle\s+just\s+before)\b/i`). If matched, never infer make-ahead.
   - Positive component cues in group title, procedure, or recipe name:
     - Tier 2 (`maxDays = 2`): `/\b(dough|pastry|pie\s+crust|tart\s+shell|stock|broth|brine|marinade|dry[\s-]rub|spice\s+rub|pickl\w*|curd|custard|ice\s+cream|sorbet|braise|stew|chili|rag[uù]|bolognese)\b/i`
     - Tier 1 (`maxDays = 1`): `/\b(sauce|gravy|glaze|vinaigrette|dressing|compound\s+butter|herb\s+butter|filling|pie|tart|cake|brownie|cookie|cheesecake|mousse|panna\s+cotta|soup|dip|hummus|salsa|chutney|compote|cranberry|stuffing\s+base|mirepoix|chop|dice|mince)\b/i` (for chop/dice/mince, only when the step is purely prep with no heat verbs like sauté/simmer/bake/roast).
   - For a single-group recipe (e.g. a whole Pie or Soup recipe), only infer make-ahead when it matches bake-and-cool / chilled / braise / sauce / soup cues and has no serve-hot guard.

### 3.3 Equipment, Oven Temperature & Holdability (`extract.ts`)
- **Oven temp:** Split procedure prose into clauses and prefer temperatures in clauses mentioning oven/preheat/bake/roast/convection (ignoring clauses about `internal`, `thermometer`, `reaches`, `oil`, `deep-fry`, `candy`, `syrup`). Match `/(\d{3})\s*°?\s*([FC])\b|\b(\d{3})\s+degrees?\s*(F|C|fahrenheit|celsius)?\b|(\d{3})\s*°(?!\s*[FC])/i` (bare `350°` defaults to °F). Convert `°C` to `°F` (`Math.round(c * 9 / 5 + 32)`). Clamp sensible culinary oven temps (`175°F–550°F`).
- **Broiler:** Match `/\bbroil(?:er|ing)?\b/i` → resource `'broiler'` (treated as exclusive with `'oven'`).
- **Other resources:** Match step prose (intersected/augmented with `recipe.equipment`) for `'oven'`, `'stovetop'`, `'grill'`, `'slow-cooker'`, `'pressure-cooker'`, `'stand-mixer'`.
- **Holdability (`holdMinutes`):**
  - Serve-immediately guard → `0`.
  - Room-temp/cool-completely/chilled dessert/bread cues (`cool completely`, `chill`, `refrigerate`, `room temperature`, `pie`, `tart`, `cake`, `cookie`, `rolls`, `bread`, `salad`, `dip`) → `240`.
  - Explicit `restMinutes > 0` → `Math.max(restMinutes, 20)`.
  - Holdable/reheatable hot dishes (`braise`, `stew`, `casserole`, `gratin`, `lasagna`, `bake`, `roast`, `sauce`, `gravy`, `soup`, `mash`, `stuffing`, `dressing`) → `60` (requires warm/reheat if shifted `> 30 min` before serve).
  - Default → `15`.

---

## 4. Multi-Day Distribution & Day-Of Solver (`days.ts`, `solver.ts`, `windows.ts`)

### 4.1 Stage 1 — Multi-Day Assignment (`src/lib/planner/days.ts`)
1. **Per-recipe legal day bounds:** Every step starts with `allowedDayRange = [-maxAllowedDays, 0]` (expanding down to `-5` if the user manually moves further back, and always clamping `step[i].dayOffset <= step[i+1].dayOffset`).
2. **Apply hard user `dayOffset` overrides first:**
   - If the user pinned `step[k]` to `dayOffset = d`, lock `step[k].dayOffset = d`.
   - Enforce intra-recipe monotonicity (`step[i].dayOffset <= step[i+1].dayOffset`) with a deterministic backward-then-forward pass (when setting a new override via `setMealOverride`, any conflicting upstream/downstream pin in the same recipe is adjusted/cleared so user overrides never deadlock).
3. **Assign required multi-day waits:**
   - Walk each recipe backward from its last step: let `nextDay = i + 1 < steps.length ? steps[i + 1].dayOffset : 0` (so single-group or last-group overnight waits like Overnight Oats or chilled Cheesecake still move to `Day -1`!). If step `i` has `requiredDaysBefore > 0`, ensure `step[i].dayOffset <= nextDay - requiredDaysBefore` (unless explicitly pinned by user).
4. **Distribute optional make-ahead steps:**
   - Compute Day-0 total active minutes across all recipes.
   - In `'auto'` strategy:
     - Eligible explicit make-ahead steps (`source === 'explicit'`) are placed on `Day -1` (or `Day -2` if `maxDays >= 2` and Day -1 active work already exceeds `90 min`) whenever moving them doesn't violate a pinned downstream/upstream step or break an active-hot chain.
     - Eligible inferred make-ahead steps (`source === 'inferred'`) are moved to `Day -1` when the meal has `>= 2` recipes **or** total Day-0 active work exceeds `60 min`, keeping Day-0 active workload focused on cooking & finishing.
     - Whenever a step is moved earlier, its unpinned earlier prerequisite groups in the same recipe move to `<= that day` so you never see Step 2 on Day -1 and Step 1 on Day 0!
   - In `'conservative'` strategy:
     - Only `required` multi-day steps move off Day 0 automatically; explicit make-ahead steps stay on Day 0 with a `Make-ahead` badge so the user can move them with 1 tap.
5. **Earlier-day ordering (days `< 0`):**
   - Within each earlier day (`Day -3`, `Day -2`, `Day -1`), bucket tasks into up to 2 clean windows only when meaningful:
     - `Prep & make-ahead` (shorter prep/dough/sauce tasks)
     - `Start overnight / long wait` (tasks with `>= 4 hr` inactive/rest wait that must start so they finish in time)
     - If all tasks on that day belong to the same bucket, render them under a single clean day section without redundant sub-headers!

### 4.2 Stage 2 — Day-Of Constraint Solver (`src/lib/planner/solver.ts`)
Only runs on `dayOffset === 0` steps (plus any synthetic reheat tasks for earlier-day dishes that need warming on Day 0):

1. **Synthetic Day-0 warm/reheat for moved hot dishes:**
   - If a recipe's **last hot-cooking step** (with hot-dish cues like braise/sauce/gravy/casserole/soup/stuffing/roast/bake, NOT cold/room-temp pies/salads/dips) was scheduled on `dayOffset < 0`, AND no Day-0 step of that recipe already contains a heat/reheat verb (`reheat|warm|bake|roast|simmer|boil|broil|sear|saut[eé]`), emit a synthetic Day-0 task `reheat:${recipeId}:${hotGroupId}` (`active: 5 min`, `inactive: 15 min`, target `T-20` to `T-0`) unless `overrides[id]?.dismissed === true`.
2. **Initial backward critical path (per recipe):**
   - For each recipe's Day-0 steps (walking backward from last to first):
     - Last step finishes at `end = 0` (serve time), starts at `start = active + inactive + rest`.
     - Preceding Day-0 step finishes at `nextStep.start`, starts at `end + active + inactive + rest`.
   - If a user pinned `minutesBeforeServe` on a step, lock `start = pinned` and keep `end = start - totalDur` internally (never inverting `start - active < end + rest`; only clamp displayed finish offsets to `>= 0`), propagating backward to earlier unpinned steps in that recipe.
3. **Oven / Broiler Conflict Detection & Resolution (bounded greedy placement):**
   - Collect all Day-0 intervals using `'oven'` or `'broiler'`. Derive sub-spans directly from `start`: `ovenStart = start - activeMinutes` (or `start` if `inactiveMinutes === 0`), `ovenEnd = ovenStart - (inactiveMinutes || Math.max(activeMinutes, 10))` — guaranteeing `ovenStart > ovenEnd`.
   - Two oven intervals conflict when they overlap in time AND either one is `'broiler'` OR both have explicit `ovenTempF` with `Math.abs(tempA - tempB) > 25`. Intervals within `25°F` share the oven with `{ kind: 'oven-shared', label: 'Shared oven', detail: 'Within 25°F of ...' }`.
   - Sort oven tasks with pinned and lowest-`holdMinutes` dishes placed first (anchored), then iterate remaining oven tasks against **all** already-placed incompatible intervals (handling 3+ dish chains cleanly, max 6 passes):
     - In `'auto'` strategy: if an unpinned conflicting dish has `holdMinutes >= 20`, shift it (and its Day-0 prerequisites) earlier until its `ovenEnd >= maxConflictingOvenStart + 10` (10 min preheat/temp-change buffer) and clear of all placed incompatible intervals; tag `{ kind: 'oven-shifted', label: 'Oven shift', detail: 'Baked earlier to avoid ...' }`, and if its finish is now `> 30 min` before serve on a hot dish (not room-temp baked goods), emit a dismissible synthetic `Warm / reheat` reminder (`T-15` to `T-0`).
     - If neither dish is safely holdable (`holdMinutes < 20`), or both are pinned, or strategy is `'conservative'`: do **not** silently shift; attach a `ConflictNotice` (`Oven clash`, tooltip detailing the two dishes/temps, plus `suggestedMinutesBeforeServe` for a 1-click "Shift earlier" action).
4. **One-Cook Active-Work Serialization & Post-Serialization Oven Verification:**
   - Active intervals (`[start, start - activeMinutes]`) across unpinned Day-0 steps are sorted by latest finish (closest to serve first, deterministic tie-breaker). Walking backward from serve time, overlapping active intervals slide the earlier/lower-priority step earlier while allowing `inactive` and `rest` spans to overlap freely; tag interleaved steps with `{ kind: 'interleaved', label: 'While waiting', detail: 'Do while <Other Dish> cooks/rests' }`.
   - Propagate shifted starts to earlier prerequisites within the same recipe, capping unpinned shifts at `720 min` (12 hr) before serve (attaching `active-overload` notice if exceeded).
   - **Final oven verification pass:** Re-check all oven intervals after active serialization so any newly introduced temperature clash is resolved (1 bounded shift pass in `'auto'`) or explicitly flagged with `ConflictNotice` — never silently hidden.

### 4.3 Stage 3 — Work Window Bucketing & Date/Time Formatting (`src/lib/planner/windows.ts`)
- **Day-0 windows** (only non-empty buckets are rendered, ordered chronologically from earliest to serve time, with shared `WINDOW_PIN_MINUTES` constants so override chips land deterministically inside their exact bucket):
  1. `earlier`: `start > 240` (pin `300`, `4+ hr before` / e.g. `Before 2:00 PM`)
  2. `mid`: `120 < start <= 240` (pin `180`, `2–4 hr before` / e.g. `2:00–4:00 PM`)
  3. `prep`: `60 < start <= 120` (pin `90`, `1–2 hr before` / e.g. `4:00–5:00 PM`)
  4. `final`: `15 < start <= 60` (pin `45`, `Final hour` / e.g. `5:00–5:45 PM`)
  5. `finish`: `start <= 15` (pin `15`, `Finish & serve` / e.g. `5:45–6:00 PM`)
- Inside each window, tasks sort chronologically by `startMinutesBeforeServe` descending (earliest start first), then recipe name, then group index.
- **Date formatting** (pure local date math using `new Date(year, month - 1, day)` — zero UTC off-by-one bugs!):
  - Without `serveDate`: `dayOffset === 0 ? 'Day of' : dayOffset === -1 ? 'Day before' : `${Math.abs(dayOffset)} days before``
  - With `serveDate`: `Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })` (e.g., `Wed, Nov 25`), paired with `relativeLabel` (`Day before`) as subtle metadata.
- **Time formatting** (pure 24h `HH:MM` arithmetic with explicit prior-day detection):
  - Without `serveTime`: relative labels (`2–4 hr before`, `Final hour`).
  - With `serveTime`: formatted 12h/locale clock ranges (`2:00–4:00 PM`) as primary label + relative offset (`2–4 hr before`) as secondary tabular cue. When `minutesBeforeServe > serveTimeMinutes` (crossing midnight backward, e.g. brunch at `09:00` or late-night `01:00`), prefix with `Prev day` (or fall back to relative label if `>= 1440` min) so clock ranges never look misleading.

---

## 5. UI Design, Grounded in Band & Spine

### 5.1 Design Language & Rule Compliance
- **Exact tokens & aesthetics:** Uses `var(--surface)`, `var(--surface-bright)`, `var(--surface-subtle)`, `var(--border)`, `var(--border-strong)`, `var(--accent)`, `var(--spine-bg)`, `var(--spine-gold)`, `.time-active` / `.time-inactive` / `.time-rest`, `--font-title` (`krete`), `--font-body` (`abacaxi-latin-variable`), `--radius-md` (`2px`), and the signature 9px 3-stripe Band & Spine indicator (`gold / orange / roast`).
- **Show, Don't Tell:** Zero instructional paragraphs, zero helper blurbs, zero "how this works" prose. Communicate solely via day headings, chronological window dividers, crisp 1–2 word status chips, and icon buttons with `title` + `aria-label`.
- **Zero layout shift:**
  - Hover/focus/active states use pre-allocated border widths (`1.5px` / `1px`) and color/background transitions only — never changing font weight or border thickness on hover.
  - Inline action buttons reserve fixed widths; status chips sit in a consistent metadata row; step progress fractions occupy a stable slot (shown whenever `totalLines > 1`); expanding a task card reveals its full-width `.task-body` strictly below the header (never shifting header controls horizontally).
- **Accessibility (WCAG 2.2 AA) & Modern Web Guidance:**
  - Per `modern-web-guidance` `accordion`: never nest interactive controls (`checkbox`, popover trigger, link button) inside `<summary>` (which exposes `role="button"`). Instead, each task card uses clean sibling controls in its header row: an independent completion `<input type="checkbox">` wrapped in a `>= 2.75rem × 2.75rem` hit-target `<label>` (with `:indeterminate` styling added to `src/styles/controls.css`), a dedicated disclosure `<button type="button" aria-expanded={open} aria-controls={panelId}>` for expanding/collapsing the full-width body (`hidden={!open}`), and sibling action buttons on the right. Day sections (`<h2>`) and Window sub-sections (`<h3>`) provide clean heading navigation outside the disclosure buttons.
  - Per `modern-web-guidance` `viewport-aware-dropdowns`: use native `popover="auto"` + explicit `anchor-name`/`position-anchor` + `position-area` + `position-try-fallbacks` for the per-task timing/override popover (button group inside popover, NOT `role="menu"` or `aria-haspopup`), with a `@supports not (position-area: block-end)` centered fallback for older Safari/Firefox. Apply `container-type: inline-size` only to `.task-body`, never `.task-card`, so containment cannot interfere with anchor positioning.
  - Focus restoration: closing the override popover on move/dismiss restores keyboard focus cleanly after `tick()` to the moved task's adjust button (or next task / reset button on dismiss).
  - Minimum `44×44px` (`2.75rem`) touch targets on coarse/mobile viewports; `font-size: max(1rem, 0.9rem)` on `<input type="date">` / `<input type="time">` inside fixed-width icon-prefixed labels to prevent iOS Safari auto-zoom and empty-to-filled layout shift; AA contrast verified on all badges, chips, and dark spine headers.

### 5.2 Navigation & Meal Header Integration

1. **Meal Header (`MealDetailView.svelte`):**
   - Meal name editable `<input>` stays on the left, paired with a compact inline **date & time cluster** (`MealDateTimeBar.svelte`) on the right (wrapping cleanly below on narrow phones):
     - Icon-prefixed fixed-width `<label>` wrappers (`calendar` + `<input type="date" aria-label="Serve date">`, `schedule` + `<input type="time" aria-label="Serve time">`) with `min-block-size: 2.75rem` and `font-size: max(1rem, 0.9rem)` (prevents iOS Safari auto-zoom and empty-to-filled resize shift), plus a subtle icon clear button (`close`) only active when a date or time is set (`visibility: hidden` when empty for zero layout shift).
2. **Meals List (`MealsView.svelte`):**
   - When `meal.serveDate` or `meal.serveTime` is set, display a compact single-line `.tabular` metadata line beneath the meal title (e.g., `Thu, Nov 26 · 6:00 PM`) and add a quick-link icon button to jump straight to `?mode=plan` (`checklist` icon) alongside the existing Grocery List icon button.
3. **Meal Rail (`MealRail.svelte`) & Routes (`routes.ts`):**
   - Route `meal-detail` `mode` expands from `'cook' | 'shop'` to `'cook' | 'shop' | 'plan'` (`?mode=plan`).
   - Because the sticky rail's inner width is `14.5rem` (232px), `MealRail.svelte` stacks **Prep Plan** (Row 1, paired with the `+` Add Recipes icon button) and **Grocery List** (Row 2, full-width) using a shared `.rail-action-btn` style with the exact Band & Spine 3-stripe `aria-pressed` indicator (`checklist`/`checklist-filled` and `cart`/`cart-filled`), calling `collapseIfNarrow()` on both.

### 5.3 Prep Plan View (`PrepPlanView.svelte`, `PrepTaskCard.svelte`, `PrepTaskBody.svelte`, `PrepTaskOverridePopover.svelte`)

- **Top Plan Toolbar:**
  - Title (`Prep Plan`) on the left.
  - Compact right-side controls (no explanatory prose):
    - Segmented strategy toggle (`role="group" aria-label="Plan mode"` with `aria-pressed` buttons: `Auto` / `Simple`) — switches `meal.plan.strategy` between `'auto'` and `'conservative'` without losing manual overrides.
    - Icon button `Reset overrides` (`reset` icon, `title="Reset schedule adjustments"`, `disabled` + `visibility: hidden` when `overrideCount === 0`, where `overrideCount` includes dismissed synthetic tasks so they can be restored).
- **Day Sections (`<section class="prep-day">`):**
  - Framed **Polaroid dark espresso day header bar** (`background: var(--spine-bg)`, `color: var(--spine-ink)`, gold accent `var(--spine-gold-bright)`) — echoing `GroupTimeControls` and `AppNav`:
    - Left: Day heading (`<h2>` e.g., `Wed, Nov 25` or `Day before`), plus subtle relative pill (`Day before`) when a date is set.
    - Right: `.tabular` active time sum formatted via `formatTimeSpan` (omitted when `0`) + done/total progress count (e.g. `1 hr 30 min · 1/3`).
- **Chronological Work Windows (`<div class="prep-window">`):**
  - Compact uppercase tracked header row (`background: var(--surface-subtle)`) with `<h3>` window label (`2:00–4:00 PM` or `2–4 hr before`), optional relative sublabel, and hairline border.
  - Contains the ordered list of `PrepTaskCard` items.
- **Expandable Step-Group Cards (`PrepTaskCard.svelte` + `PrepTaskBody.svelte`):**
  - Header row (`<div class="task-head">`) with three non-nested sibling zones:
    - Left: `<label class="task-check-wrap">` (`2.75rem × 2.75rem` hit target) containing flat vintage checkbox (checks/unchecks all lines in the group; sets `indeterminate` property styled in `controls.css` when partially done).
    - Center disclosure button (`<button type="button" aria-expanded={open} aria-controls={bodyId}>`): Chevron marker (rotates smoothly), **Dish name** (terracotta/espresso bold kicker + compact `2×` badge when `task.scale !== 1`), **Step title / summary**, stable `.tabular` progress fraction (`2/4` whenever `totalLines > 1`), compact **time pills** (`.time-active` / `.time-inactive` / `.time-rest`, prefixed with `~` when estimated), optional `Oven 350°F` pill, concise reason/conflict chip (`Make-ahead`, `Shifted`, `Pinned`, or brick-red `Oven clash` with hover tooltip).
    - Right action icons:
      - **Adjust timing / move day** button (`tune` icon, `data-task-tune={task.id}`) opening `PrepTaskOverridePopover` (`popover="auto"`, anchored).
      - **Open in Cook View** icon button (`link` icon) jumping directly to that recipe in `MealDetailView` (not shown on synthetic tasks).
  - Expanded body (`PrepTaskBody.svelte` rendered inside `<div id={bodyId} class="task-body" hidden={!open}>`, owning `container-type: inline-size`):
    - Spans full card width and reuses the exact two-column ingredients + procedure checklist visual pattern from `CookTableRow` (stacking cleanly on `< 600px`), showing **scaled** ingredients (`scaleIngredient(ing, task.scale)`) and individual checkable procedure lines (`formatProcedureText`) bound directly to `CookSessionRecord`.
    - For synthetic tasks (e.g., `Warm / reheat`), shows the single concise instruction line + a 1-tap `Dismiss` button.
- **1-Tap Override Popover (`PrepTaskOverridePopover.svelte`):**
  - Anchored via native `popover="auto"` + CSS Anchor Positioning (same proven pattern as `EquipmentPopover.svelte`):
    - **Day quick-chips:** `Day -3`, `Day -2`, `Day -1`, `Day of` (with real weekday abbreviations when `serveDate` is set, e.g., `Tue`, `Wed`, `Thu`). Clicking any chip pins `dayOffset` immediately and re-solves the plan.
    - **Day-of window quick-chips** (when on `Day of`): `4+ hr`, `2–4 hr`, `1–2 hr`, `Final hr`, `Serve` (pins `minutesBeforeServe`).
    - **Quick conflict fix** (when `task.conflict?.suggestedMinutesBeforeServe` exists): one button `Shift earlier` applying the suggested offset.
    - **Reset / Dismiss:** `Reset step` (only when `task.overridden`) or `Dismiss` (for synthetic tasks).

---

## 6. Module Architecture (`<= 350` LOC per file)

| File | Responsibility |
| --- | --- |
| `src/lib/types.ts` | Add `PrepStrategy`, `MealStepOverride`, `MealPlanConfig`, and optional `serveDate`, `serveTime`, `plan` on `MealRecord` |
| `src/lib/planner/types.ts` | Pure planner input/output & intermediate analysis types |
| `src/lib/planner/datetime.ts` | Local date/time parsing, validation, calendar arithmetic, day & clock-window formatting |
| `src/lib/planner/estimate.ts` | Duration selection, implicit overnight detection, deterministic untimed prep estimation |
| `src/lib/planner/extract.ts` | Per-group culinary NLP: make-ahead windows (required/explicit/inferred), oven temps, resources, holdability |
| `src/lib/planner/days.ts` | Multi-day assignment, hard override enforcement, intra-recipe dependency clamping, workload spread |
| `src/lib/planner/solver.ts` | Day-of backward critical path, oven conflict detection/shifting, synthetic reheat reminders, single-cook active serialization & inactive interleaving |
| `src/lib/planner/windows.ts` | Work-window bucketing, earlier-day grouping, sorting, and `PrepDay` assembly |
| `src/lib/planner/index.ts` | Public `buildPrepPlan()`, `normalizeMealPlan()`, and `pruneMealPlan()` helpers |
| `src/lib/planner/mutations.ts` | Pure meal-plan mutation helpers (`setMealDateTime`, `setMealStrategy`, `setMealOverride`, `dismissMealSynthetic`, `toggleMealSynthetic`, `resetMealPlan`) |
| `src/lib/state/routes.ts` | Support `?mode=plan` on `/meal/:id` |
| `src/lib/state/cookbook.svelte.ts` | Prune stale meal plan overrides in `toggleRecipeInMeal` when removing a recipe |
| `src/lib/state/meal-sessions.svelte.ts` | Reactive per-meal `CookSessionRecord` store with serialized IDB writes and bidirectional sync |
| `src/styles/controls.css` | Add `:indeterminate` flat vintage checkbox styling |
| `src/components/ui/Icon.svelte` | Add Material Symbols icons (`checklist`, `checklist-filled`, `calendar`, `schedule`, `tune`, `oven`, `warning`) |
| `src/components/meal/MealDateTimeBar.svelte` | Compact optional serve date & time inputs + clear control for meal header |
| `src/components/meal/PrepTaskOverridePopover.svelte` | Anchored native popover with `@supports` fallback for 1-tap day/window pinning, conflict fix, reset/dismiss |
| `src/components/meal/PrepTaskBody.svelte` | Expanded scaled ingredients + procedure checklist + synthetic body (`container-type: inline-size`) |
| `src/components/meal/PrepTaskCard.svelte` | Expandable step-group & synthetic task card header synced with Cook sessions |
| `src/components/meal/PrepPlanView.svelte` | Full grouped-by-day & work-window plan view with strategy toggle, reset, and focus restoration |
| `src/components/meal/MealRail.svelte` | Stacked `Prep Plan` + `Grocery List` Band & Spine rail actions |
| `src/views/RecipeView.svelte` | Accept `initialSession` and emit `onSessionChange` for race-free bidirectional sync |
| `src/views/MealDetailView.svelte` | Wire `mode === 'plan'`, `MealDateTimeBar`, `meal-sessions`, and `planner/mutations` (`<= 300` LOC) |
| `src/views/MealsView.svelte` | Display optional meal date/time metadata + Prep Plan shortcut icon |

---

## 7. Edge Cases & Testing Strategy

### Edge Cases
- **Empty meal (0 recipes):** Shows existing empty state with `Add Recipes` button.
- **Single-recipe meal:** Still generates a clean plan (multi-day if the recipe has overnight/multi-day waits or explicit make-ahead; single Day-of chronological breakdown otherwise — avoiding aggressive implicit Day -1 splitting for simple 1-dish dinners unless Day-0 active time exceeds 60 min).
- **Recipes with zero times anywhere:** `'auto'` estimates prep times transparently (`~10m`) and orders steps chronologically; `'conservative'` places steps in recipe order under `Finish & serve` without crashing or inventing fake clock gaps.
- **Conflicting user overrides:** Pinning Step 2 to `Day -2` automatically clamps Step 1 to `<= Day -2` (never allowing impossible reversed recipe sequences).
- **Invalid/partial dates & times:** `serveDate` alone upgrades day headers while keeping relative windows (`2–4 hr before`); `serveTime` alone upgrades Day-of windows to clock ranges (`4:00–5:00 PM`) while keeping relative day headers (`Day before`, `Day of`); malformed strings fall back safely to relative mode.
- **Deleted/removed recipes or edited groups:** Ignored during planning and pruned on meal write.

### Testing Strategy
- **Unit tests (Vitest):**
  - `tests/unit/planner-datetime.test.ts` — local date arithmetic (including month/year boundaries, DST days, midnight wrap), validation, and formatting.
  - `tests/unit/planner-extract.test.ts` — duration picking, overnight detection, untimed prep estimation + scaling, explicit/inferred make-ahead + serve-hot negative guards, °F/°C oven temp extraction, resources, holdability.
  - `tests/unit/planner-schedule.test.ts` — end-to-end Thanksgiving-scale multi-dish meals (dry-brined turkey + pie + roasted veggies + pan gravy): required multi-day placement, inferred make-ahead spread, oven temperature conflict shifting + synthetic reheat generation, active-work serialization & inactive interleaving, hard override pinning & dependency clamping, conservative vs auto strategy, untimed recipes, and `pruneMealPlan`.
- **Integration / Archive tests:** Verify `MealRecord` with `serveDate`, `serveTime`, and `plan` round-trips cleanly through `.recipebook` archive pack/read and IDB `mergeArchive`.
- **E2E & Real-Browser Verification (Playwright + Chrome DevTools MCP):**
  - `tests/e2e/meal-prep-plan.spec.ts` — create multi-dish meal, verify Prep Plan day & window grouping, set optional date & time (verify real dates/clock windows & MealsView display), expand card and check off ingredients/steps (verify bidirectional sync with Cook View and MealRail counters), override a step to another day (verify reload persistence), dismiss synthetic reheat, switch Auto/Simple, reset overrides.
  - Real-browser audit on desktop (1280×800) & mobile (390×844): WCAG AA accessibility tree, keyboard navigation, contrast, and `getBoundingClientRect` zero-layout-shift checks across hover/toggle/override interactions.
