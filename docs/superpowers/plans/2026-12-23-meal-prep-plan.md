# Meal Prep Plan & Optional Meal Date/Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an automatic, deterministic grouped meal prep task list (`Prep Plan`) organized by day and chronological work windows across all recipes in a meal, add optional `serveDate` and `serveTime` to meals, support transparent 1-tap per-meal overrides, and keep progress unified with Cook View inside Mize's Band & Spine UI.

**Architecture:** A pure TypeScript scheduling pipeline under `src/lib/planner/` (`datetime` → `estimate` → `extract` → `days` → `solver` → `windows` → `index`) computes a derived `PrepPlan` on demand from `(recipes, meal.items, meal.serveDate, meal.serveTime, meal.plan)` without mutating base recipes or bumping IndexedDB schema version. Optional meal scheduling metadata (`serveDate`, `serveTime`, `plan`) lives on `MealRecord` (synced via WebRTC + `.recipebook`), while step/ingredient completion writes through existing per-meal `CookSessionRecord` entries (`meal:${mealId}:${recipeId}`).

**Tech Stack:** Svelte 5 (runes), TypeScript, Vite, vanilla CSS (`tokens.css` / `controls.css`), native Popover API + CSS Anchor Positioning, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-meal-prep-plan-design.md`

## Global Constraints

- **Hard `<= 350` LOC cap** on every non-test source file (`src/**/*.{ts,svelte,css}`).
- **Zero new runtime dependencies**; 100% offline-first deterministic TypeScript working identically in Chrome and iOS Safari.
- **Zero IndexedDB version bump**; all new `MealRecord` fields are optional and backward-compatible with `.recipebook` archives and WebRTC P2P sync.
- **Band & Spine design language** (`src/styles/tokens.css`, `src/styles/controls.css`): warm cream/tan surfaces, dark espresso borders (`1.5px`), terracotta accent, 1970s kitchen time badges, 3-stripe rail indicator, Krete serif titles + Abacaxi Variable body.
- **Show, Don't Tell:** No explanatory prose or instructional blurbs on the page; concise 1–2 word labels/chips and icon buttons with `title` + `aria-label`.
- **Zero layout shift** on hover, focus, expand, check, and override interactions.
- **WCAG 2.2 AA:** No nested interactive controls, native `popover="auto"` (no `role="menu"` / `aria-haspopup` on plain button-group popovers), logical focus management, `>= 44×44px` mobile touch targets, AA contrast.
- **Do not touch pre-existing uncommitted files** (`src/views/RecipeEditorView.svelte`, `tests/e2e/ui-refinements.spec.ts`); stage only files explicitly modified by this feature.

---

### Task 1: Domain Types, Meal Route Mode, Icons & Archive Round-Trip

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/state/routes.ts`
- Modify: `src/components/ui/Icon.svelte`
- Modify: `src/styles/controls.css`
- Test: `tests/unit/routes-and-meal-schema.test.ts`

**Interfaces:**
- Produces in `src/lib/types.ts`:
  - `export type PrepStrategy = 'auto' | 'conservative';`
  - `export interface MealStepOverride { dayOffset?: number; minutesBeforeServe?: number; dismissed?: boolean; }`
  - `export interface MealPlanConfig { strategy?: PrepStrategy; overrides?: Record<string, MealStepOverride>; checkedSyntheticIds?: string[]; }`
  - `MealRecord` gains optional `serveDate?: string; serveTime?: string; plan?: MealPlanConfig;`
- Produces in `src/lib/state/routes.ts`:
  - `meal-detail` route supports `mode: 'cook' | 'shop' | 'plan'` (`?mode=plan`).
- Produces in `src/components/ui/Icon.svelte`:
  - Adds `'checklist'`, `'checklist-filled'`, `'calendar'`, `'schedule'`, `'tune'`, `'oven'`, `'warning'` to `IconName` using verified `@material-symbols/svg-400/rounded/*.svg?raw` files (`checklist.svg`, `checklist-fill.svg`, `calendar_today.svg`, `schedule.svg`, `tune.svg`, `oven.svg`, `warning.svg`).
- Produces in `src/styles/controls.css`:
  - Adds `input[type='checkbox']:not(.sr-only):indeterminate` styling (horizontal centered bar in `--accent-ink` on `--accent` fill).

- [ ] **Step 1: Write failing unit tests for route `?mode=plan` and archive round-trip of `MealRecord` with `serveDate`, `serveTime`, and `plan`**

```ts
import { describe, expect, it } from 'vitest';
import { parseLocation } from '$lib/state/routes';
import { packArchive, readArchive } from '$lib/sync/archive';
import type { MealRecord } from '$lib/types';

describe('meal plan route and archive schema', () => {
  it('parses ?mode=plan on /meal/:id', () => {
    expect(parseLocation('/meal/abc', '?mode=plan')).toEqual({
      name: 'meal-detail',
      id: 'abc',
      mode: 'plan',
      recipeId: undefined,
    });
  });

  it('preserves serveDate, serveTime, and plan overrides across archive pack/read', async () => {
    const meal: MealRecord = {
      id: '11111111-1111-4111-8111-111111111111',
      updatedAt: 1000,
      name: 'Thanksgiving',
      serveDate: '2026-11-26',
      serveTime: '17:30',
      items: [],
      checkedShopKeys: [],
      plan: {
        strategy: 'auto',
        overrides: { 'r1:g1': { dayOffset: -1 } },
        checkedSyntheticIds: ['reheat:r1:g1'],
      },
    };
    const packed = await packArchive({ recipes: [], meals: [meal], images: [] });
    const unpacked = readArchive(packed);
    expect(unpacked.meals).toHaveLength(1);
    expect(unpacked.meals[0].serveDate).toBe('2026-11-26');
    expect(unpacked.meals[0].serveTime).toBe('17:30');
    expect(unpacked.meals[0].plan?.overrides?.['r1:g1']).toEqual({ dayOffset: -1 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/routes-and-meal-schema.test.ts`
Expected: FAIL because `?mode=plan` currently falls back to `'cook'` and `MealRecord` lacks `serveDate` / `serveTime` / `plan`.

- [ ] **Step 3: Update `src/lib/types.ts`, `src/lib/state/routes.ts`, and `src/components/ui/Icon.svelte`**

  - Add `PrepStrategy`, `MealStepOverride`, `MealPlanConfig`, and optional `serveDate`, `serveTime`, `plan` to `MealRecord` in `src/lib/types.ts`.
  - Update `parseLocation` in `src/lib/state/routes.ts` so `params.get('mode')` handles `'shop' | 'plan' | 'cook'`.
  - Add `checklist`, `checklist-filled`, `calendar`, `tune`, `oven`, `warning` icons to `src/components/ui/Icon.svelte` (verifying exact SVG filenames in `node_modules/@material-symbols/svg-400/rounded/`).

- [ ] **Step 4: Run tests and `svelte-check`**

Run: `pnpm vitest run tests/unit/routes-and-meal-schema.test.ts && pnpm check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/types.ts src/lib/state/routes.ts src/components/ui/Icon.svelte tests/unit/routes-and-meal-schema.test.ts
git commit -m "feat(meal): add optional meal date/time, plan types, route mode, and icons"
```

---

### Task 2: Planner Types & Local Date/Time Formatting (`src/lib/planner/types.ts`, `datetime.ts`)

**Files:**
- Create: `src/lib/planner/types.ts`
- Create: `src/lib/planner/datetime.ts`
- Test: `tests/unit/planner-datetime.test.ts`

**Interfaces:**
- Produces in `src/lib/planner/types.ts`:
  - `ResourceTag`, `MakeAheadSource`, `TaskReasonKind`, `TaskReason`, `ConflictNotice`, `PrepTask`, `PrepWindow`, `PrepDay`, `PrepPlan`, `PlannerMealItem`, `PlannerInput`, `AnalyzedStep`, `ScheduledStep`.
- Produces in `src/lib/planner/datetime.ts`:
  - `isValidIsoDate(value?: string): value is string`
  - `isValidTime24(value?: string): value is string`
  - `shiftIsoDate(isoDate: string, dayOffset: number): string`
  - `formatDayHeader(dayOffset: number, serveDate?: string): { label: string; relativeLabel: string; isoDate?: string }`
  - `formatShortDayChip(dayOffset: number, serveDate?: string): string`
  - `formatClockTime(serveTime: string, minutesBeforeServe: number): string`
  - `formatClockWindow(serveTime: string, startMinBefore: number, endMinBefore: number): string`
  - `formatMealDateTimeSummary(serveDate?: string, serveTime?: string): string | undefined`

- [ ] **Step 1: Write failing tests in `tests/unit/planner-datetime.test.ts`**

Test:
- `isValidIsoDate` rejects `"2026-02-30"`, `"invalid"`, `""`, accepts `"2026-11-26"`.
- `isValidTime24` rejects `"25:00"`, `"6:00"`, accepts `"00:00"`, `"18:30"`.
- `shiftIsoDate("2026-03-01", -1)` → `"2026-02-28"`, `shiftIsoDate("2026-01-01", -2)` → `"2025-12-30"` (local calendar arithmetic, no UTC shift).
- `formatDayHeader(0)` → `{ label: 'Day of', relativeLabel: 'Day of' }`, `formatDayHeader(-1)` → `{ label: 'Day before', relativeLabel: 'Day before' }`, `formatDayHeader(-3)` → `{ label: '3 days before', relativeLabel: '3 days before' }`.
- `formatDayHeader(-1, "2026-11-26")` includes `isoDate: "2026-11-25"` and `relativeLabel: "Day before"` and formatted weekday/month/day label.
- `formatClockTime("18:00", 120)` formats 4:00 PM; `formatClockTime("01:00", 120)` wraps cleanly to 11:00 PM.
- `formatMealDateTimeSummary("2026-11-26", "17:30")` combines formatted date & time; works with date-only or time-only; returns `undefined` when both unset/invalid.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/planner-datetime.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/lib/planner/types.ts` and `src/lib/planner/datetime.ts`**

Keep both files clean, pure, zero side effects, `<= 200` LOC each.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run tests/unit/planner-datetime.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/planner/types.ts src/lib/planner/datetime.ts tests/unit/planner-datetime.test.ts
git commit -m "feat(planner): add planner types and local date/time formatting utilities"
```

---

### Task 3: Culinary Signal Extraction & Untimed Prep Estimation (`estimate.ts`, `extract.ts`)

**Files:**
- Create: `src/lib/planner/estimate.ts`
- Create: `src/lib/planner/extract.ts`
- Test: `tests/unit/planner-extract.test.ts`

**Interfaces:**
- Consumes: `RecipeRecord`, `RecipeGroup`, `PrepStrategy` from `$lib/types`; `AnalyzedStep`, `ResourceTag`, `MakeAheadSource` from `./types`; `splitProcedureLines` from `$lib/nlp`.
- Produces in `src/lib/planner/estimate.ts`:
  - `resolveStepDurations(group: RecipeGroup, scale: number, strategy: PrepStrategy): { activeMinutes: number; inactiveMinutes: number; restMinutes: number; waitMaxMinutes: number; estimated: boolean; implicitOvernight: boolean }`
- Produces in `src/lib/planner/extract.ts`:
  - `analyzeRecipeSteps(recipe: RecipeRecord, scale: number, strategy: PrepStrategy): AnalyzedStep[]`

- [ ] **Step 1: Write failing tests in `tests/unit/planner-extract.test.ts`**

Test:
- Multi-day wait (`inactive: 24–72 hr` or `"dry-brine overnight"`) produces `requiredDaysBefore >= 1` and widens `maxMakeAheadDays` from range max.
- Explicit prose (`"can be made up to 3 days ahead"`, `"keeps in the fridge for 2 days"`, `"make ahead"`, and `group.makeAhead.daysAhead`) yields `makeAheadSource: 'explicit'` with accurate `maxMakeAheadDays`.
- Inferred make-ahead (`"Pie Dough"`, `"Chicken Stock"`, `"Cranberry Sauce"`, `"Braise short ribs"`) yields `makeAheadSource: 'inferred'` under `'auto'`, and `'none'` when guarded by `"serve immediately"` / `"sear"` / `"toss salad just before serving"`.
- Untimed prep step (`3 chopped/diced ingredients`, zero `times`) yields `estimated: true` and `5 <= activeMinutes <= 25` under `'auto'`, scales up gently at `2×`, and stays `activeMinutes: 0, estimated: false` under `'conservative'`.
- Oven temp extraction parses `350°F`, `425 degrees`, `180°C` (→ `356°F`), and `"broil"` → `'broiler'`.
- Holdability assigns `0` for `"serve immediately"`, `240` for `"let cool completely"` / pie, `>= restMinutes` for rested roasts, and `60` for braises/casseroles/sauces.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/planner-extract.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/planner/estimate.ts` and `src/lib/planner/extract.ts`**

Keep each file focused and `<= 280` LOC. Derive concise step `title` fallback from `group.title?.trim()` or first procedure line trimmed cleanly to `<= 64` chars (or `Step ${index + 1}`).

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run tests/unit/planner-extract.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/planner/estimate.ts src/lib/planner/extract.ts tests/unit/planner-extract.test.ts
git commit -m "feat(planner): add culinary signal extraction and untimed prep estimation"
```

---

### Task 4: Multi-Day Distribution, Day-Of Constraint Solver, Window Bucketing, Orchestrator & Mutations

**Files:**
- Create: `src/lib/planner/days.ts`
- Create: `src/lib/planner/solver.ts`
- Create: `src/lib/planner/windows.ts`
- Create: `src/lib/planner/index.ts`
- Create: `src/lib/planner/mutations.ts`
- Modify: `src/lib/state/cookbook.svelte.ts`
- Test: `tests/unit/planner-schedule.test.ts`

**Interfaces:**
- Consumes: `analyzeRecipeSteps` (`extract.ts`), date/time formatters (`datetime.ts`), `MealPlanConfig`, `MealRecord`.
- Produces in `src/lib/planner/days.ts`:
  - `assignStepDays(recipesSteps: AnalyzedStep[][], strategy: PrepStrategy, overrides: Record<string, MealStepOverride>): ScheduledStep[][]` (handles single/last-group overnight waits via `nextDay = i + 1 < steps.length ? steps[i + 1].dayOffset : 0`, plus deterministic backward-then-forward monotonicity pass).
- Produces in `src/lib/planner/solver.ts`:
  - `solveDayZeroSchedule(recipesSteps: ScheduledStep[][], strategy: PrepStrategy, overrides: Record<string, MealStepOverride>): { steps: ScheduledStep[]; synthetics: PrepTask[]; dismissedSyntheticIds: string[] }` (computes sub-intervals directly from `start` without clamping `end` inversions, handles 3+ oven dish chains via bounded greedy placement, emits synthetic reheat when last hot-cooking step is `< 0` and no Day-0 heat step exists, and runs a post-serialization oven verification pass).
- Produces in `src/lib/planner/windows.ts`:
  - `WINDOW_PIN_MINUTES`, `groupIntoDaysAndWindows(tasks: PrepTask[], serveDate?: string, serveTime?: string): PrepDay[]`
- Produces in `src/lib/planner/index.ts`:
  - `normalizeMealPlan(raw: unknown): MealPlanConfig`
  - `buildPrepPlan(input: PlannerInput): PrepPlan` (`overrideCount` includes dismissed synthetic tasks)
  - `pruneMealPlan(meal: MealRecord, recipes: RecipeRecord[]): MealRecord` (preserves valid `reheat:${recipeId}:${groupId}` keys!)
- Produces in `src/lib/planner/mutations.ts`:
  - `setMealDateTime`, `setMealStrategy`, `setMealOverride` (resolves conflicting upstream/downstream day pins), `dismissMealSynthetic`, `toggleMealSynthetic`, `resetMealPlan`.
- Modifies `src/lib/state/cookbook.svelte.ts`:
  - Calls `pruneMealPlan` inside `toggleRecipeInMeal` when removing a recipe.

- [ ] **Step 1: Write failing tests in `tests/unit/planner-schedule.test.ts`**

Test full multi-dish scenarios:
1. **Thanksgiving multi-day meal** (Dry-brined Roast Turkey 24–48 hr wait + Apple Pie 350°F + Roasted Brussels Sprouts 425°F + Pan Gravy):
   - Turkey dry-brine lands on `Day -1` (required wait); Apple Pie dough/bake shifts earlier in `'auto'`.
   - On Day 0, Brussels Sprouts (425°F) and a 350°F Gratin have an oven temperature clash (`|425 - 350| > 25`): in `'auto'`, the holdable gratin shifts earlier with `oven-shifted` reason and emits a dismissible `Warm / reheat` reminder; in `'conservative'`, no auto-shift occurs and a `ConflictNotice` (`oven-temp`) with `suggestedMinutesBeforeServe` is emitted.
   - Two dishes within 25°F (350°F & 375°F) share the oven with `oven-shared` reason and zero conflict.
   - Two dishes with active prep at the same time serialize so one cook isn't double-booked, interleaving active work during another dish's inactive/rest window (`interleaved` reason).
2. **Hard overrides & dependency clamping:**
   - Pinning Step 2 to `dayOffset: -2` pulls Step 1 to `<= -2` automatically (`overridden` flag set on pinned step).
   - Pinning a Day-0 step to `minutesBeforeServe: 180` locks it in the `2–4 hr before` window regardless of auto solver shifts.
   - Dismissing a synthetic reheat reminder removes it from `days` and records its ID in `dismissedSyntheticIds`.
3. **Single-recipe simple dinner:** Does NOT aggressively push simple 1-dish prep to Day -1 when total Day-0 active time `<= 60 min`.
4. **Untimed recipe:** Produces valid ordered tasks without NaN or crashes in both `'auto'` and `'conservative'`.
5. **Date/time upgrade:** Providing `serveDate` and `serveTime` formats real calendar day headers and clock windows; omitting them uses clean relative labels.
6. **`pruneMealPlan`:** Removes overrides and synthetic checks for recipes/groups no longer in the meal while preserving valid ones.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/planner-schedule.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `days.ts`, `solver.ts`, `windows.ts`, and `index.ts`**

Keep every file `<= 320` LOC, strictly deterministic (stable sort tie-breakers by `recipeName`, `recipeId`, `groupIndex`), zero mutation of inputs.

- [ ] **Step 4: Run all unit tests & `svelte-check`**

Run: `pnpm vitest run && pnpm check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/planner/days.ts src/lib/planner/solver.ts src/lib/planner/windows.ts src/lib/planner/index.ts tests/unit/planner-schedule.test.ts
git commit -m "feat(planner): implement multi-day distributor, day-of constraint solver, and window bucketing"
```

---

### Task 5: Meal Date/Time Bar & MealsView Integration

**Files:**
- Create: `src/components/meal/MealDateTimeBar.svelte`
- Modify: `src/views/MealsView.svelte`

**Interfaces:**
- Consumes: `formatMealDateTimeSummary` from `$lib/planner/datetime`, `Icon` from `$components/ui/Icon.svelte`.
- Produces in `MealDateTimeBar.svelte`:
  - Props: `{ serveDate?: string; serveTime?: string; onChange: (patch: { serveDate?: string; serveTime?: string }) => void }`
  - Compact inline `<input type="date">` and `<input type="time">` plus a clear icon button (`visibility: hidden` when empty for zero layout shift).
- Updates `MealsView.svelte`:
  - Displays `formatMealDateTimeSummary(meal.serveDate, meal.serveTime)` beneath the meal heading when set.
  - Adds a Prep Plan icon link (`/meal/${meal.id}?mode=plan`, `checklist` icon) next to the Grocery List icon link.

- [ ] **Step 1: Implement `MealDateTimeBar.svelte` and update `MealsView.svelte`**

Follow Band & Spine tokens (`--surface`, `1.5px solid var(--border)`, `var(--border-strong)` on focus, `>= 2.75rem` touch targets on coarse/mobile, zero layout shift, no explanatory prose).

- [ ] **Step 2: Run `svelte-check` and `pnpm build`**

Run: `pnpm check && pnpm build`
Expected: PASS with zero warnings/errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/meal/MealDateTimeBar.svelte src/views/MealsView.svelte
git commit -m "feat(meal): add optional meal serve date/time controls and MealsView summary"
```

---

### Task 6: Prep Plan UI Components (`PrepTaskOverridePopover`, `PrepTaskBody`, `PrepTaskCard`, `PrepPlanView`)

**Files:**
- Create: `src/components/meal/PrepTaskOverridePopover.svelte`
- Create: `src/components/meal/PrepTaskBody.svelte`
- Create: `src/components/meal/PrepTaskCard.svelte`
- Create: `src/components/meal/PrepPlanView.svelte`

**Interfaces:**
- `PrepTaskOverridePopover.svelte`:
  - Props: `{ task: PrepTask; serveDate?: string; serveTime?: string; onSetOverride: (taskId: string, next: MealStepOverride | null) => void; onDismissSynthetic?: (taskId: string) => void }`
  - Uses native `popover="auto"` + explicit `anchor-name` / `position-anchor` + `position-area: block-end span-inline-start` + `position-try-fallbacks`, plus `@supports not (position-area: block-end) { inset: 0; margin: auto; }` fallback. Closes popover cleanly before triggering updates; exposes `data-task-tune={task.id}` on trigger button for post-move focus restoration.
  - Uses `WINDOW_PIN_MINUTES` constants (`earlier: 300`, `mid: 180`, `prep: 90`, `final: 45`, `finish: 15`).
- `PrepTaskBody.svelte`:
  - Props: `{ task: PrepTask; group?: RecipeGroup; checkedIngredientIds: string[]; checkedGroupIds: string[]; onToggleIngredient: (ingredientId: string) => void; onToggleProcedureLine: (lineKey: string) => void; onDismissSynthetic: (taskId: string) => void }`
  - Owns `container-type: inline-size` (kept off `.task-card` so CSS Anchor Positioning is never clipped/contained). Renders scaled ingredients + procedure checklist matching `CookTableRow` styling and `< 600px` stacking, or concise synthetic instruction + `Dismiss` button.
- `PrepTaskCard.svelte`:
  - Props: `{ task: PrepTask; group?: RecipeGroup; serveDate?: string; serveTime?: string; checkedIngredientIds: string[]; checkedGroupIds: string[]; checkedSynthetic: boolean; onToggleStepAll: () => void; onToggleIngredient: (ingredientId: string) => void; onToggleProcedureLine: (lineKey: string) => void; onToggleSynthetic: () => void; onSetOverride: (taskId: string, next: MealStepOverride | null) => void; onDismissSynthetic: (taskId: string) => void; onOpenRecipe: (recipeId: string) => void }`
  - Non-nested sibling controls in header: `[<label class="task-check-wrap" 2.75rem×2.75rem><input type="checkbox" indeterminate={partial}></label>]` `[disclosure <button aria-expanded aria-controls>]` `[override popover + open-recipe icon buttons]`.
  - Always displays stable `.tabular` progress fraction when `totalLines > 1` and compact `2×` badge when `task.scale !== 1`.
- `PrepPlanView.svelte`:
  - Props: `{ plan: PrepPlan; recipeMap: Map<string, RecipeRecord>; sessionsByRecipe: Record<string, CookSessionRecord>; checkedSyntheticIds: string[]; serveDate?: string; serveTime?: string; onStrategyChange: (strategy: PrepStrategy) => void; onSetOverride: (taskId: string, next: MealStepOverride | null) => void; onDismissSynthetic: (taskId: string) => void; onResetPlan: () => void; onToggleStepAll: (recipeId: string, group: RecipeGroup) => void; onToggleIngredient: (recipeId: string, ingredientId: string) => void; onToggleProcedureLine: (recipeId: string, lineKey: string) => void; onToggleSynthetic: (taskId: string) => void; onOpenRecipe: (recipeId: string) => void }`
  - Polaroid espresso day headers (`--spine-bg`, `--spine-ink`, `--spine-gold-bright`) formatted via `formatTimeSpan`, warm tan window headers (`--surface-subtle`), top bar with `Prep Plan` title, `Auto` / `Simple` `role="group"` + `aria-pressed` toggle, layout-stable `Reset` icon button, and `tick()` keyboard focus restoration after moving/dismissing tasks.

- [ ] **Step 1: Implement `PrepTaskOverridePopover.svelte`, `PrepTaskCard.svelte`, and `PrepPlanView.svelte`**

Keep every component `<= 350` LOC. Verify WCAG AA contrast on all badges/chips/headers and zero layout shift on all states.

- [ ] **Step 2: Run `svelte-check` and check file line counts**

Run: `pnpm check && wc -l src/components/meal/Prep*.svelte src/components/meal/MealDateTimeBar.svelte`
Expected: PASS and every file `<= 350` LOC.

- [ ] **Step 3: Commit**

```bash
git add src/components/meal/PrepTaskOverridePopover.svelte src/components/meal/PrepTaskCard.svelte src/components/meal/PrepPlanView.svelte
git commit -m "feat(meal): build Band & Spine Prep Plan, expandable task cards, and override popover"
```

---

### Task 7: Wire Prep Plan, Meal Date/Time & Race-Free Session Sync into `RecipeView`, `MealRail`, and `MealDetailView`

**Files:**
- Create: `src/lib/state/meal-sessions.svelte.ts`
- Modify: `src/views/RecipeView.svelte`
- Modify: `src/components/meal/MealRail.svelte`
- Modify: `src/views/MealDetailView.svelte`

**Interfaces:**
- `src/lib/state/meal-sessions.svelte.ts`:
  - Manages reactive `sessionsByRecipe: Record<string, CookSessionRecord>` per meal, serialized per-key IDB writes, valid-line counting (`countValidDoneLines(recipe, session)`), and atomic toggles (`toggleStepAll`, `toggleIngredient`, `toggleProcedureLine`, `syncFromRecipeView`) that preserve `scale` and `checkedShopKeys`.
- `src/views/RecipeView.svelte`:
  - Adds optional `initialSession?: CookSessionRecord` and `onSessionChange?: (session: CookSessionRecord) => void` (called inside `persistSession` so `MealDetailView` stays synchronously updated with zero stale-write race).
- `MealRail.svelte`:
  - `mode: 'cook' | 'shop' | 'plan'`, adds `onSelectPlan: () => void`.
  - Stacks `Prep Plan` (Row 1 + `+` Add Recipes button) and `Grocery List` (Row 2 full-width) cleanly within 232px rail width using shared `.rail-action-btn` with Band & Spine 3-stripe `aria-pressed` indicator, calling `collapseIfNarrow()` on selection.
- `MealDetailView.svelte` (`<= 300` LOC):
  - `initialMode?: 'cook' | 'shop' | 'plan'`
  - Renders `MealDateTimeBar` in `.meal-head` beside the meal name input.
  - Explicit `{:else if mode === 'plan'}` and `{:else if mode === 'shop'}` branches.
  - Uses `meal-sessions.svelte.ts` and `planner/mutations.ts` so every file stays well under 350 LOC.

- [ ] **Step 1: Update `MealRail.svelte` and `MealDetailView.svelte` (extracting `src/lib/state/meal-sessions.svelte.ts` to keep every file well under 350 LOC)**

- [ ] **Step 2: Verify line counts, typecheck, unit tests, and production build**

Run: `wc -l src/views/MealDetailView.svelte src/components/meal/MealRail.svelte src/lib/state/meal-sessions.svelte.ts && pnpm check && pnpm test && pnpm build`
Expected: Every file `<= 350` LOC, zero errors, all tests passing.

- [ ] **Step 3: Commit**

```bash
git add src/components/meal/MealRail.svelte src/views/MealDetailView.svelte src/lib/state/meal-sessions.svelte.ts
git commit -m "feat(meal): integrate Prep Plan, serve date/time, and unified session sync into MealDetailView"
```

---

### Task 8: Playwright E2E Tests & Real-Browser Verification (Accessibility, Layout Stability, Performance)

**Files:**
- Create: `tests/e2e/meal-prep-plan.spec.ts`

- [ ] **Step 1: Write comprehensive Playwright E2E test (`tests/e2e/meal-prep-plan.spec.ts`)**

Covers:
1. Creating a multi-dish meal (overnight dry-brine roast + 350°F pie + 425°F roasted veg) and opening **Prep Plan** via `MealRail` (and `?mode=plan`).
2. Verifying multi-day grouping (`Day before`, `Day of`) and chronological work windows.
3. Setting optional `serveDate` and `serveTime` in the meal header → verifying calendar day headers, clock windows, reload persistence, and date/time display on `/meals`.
4. Expanding a task card, checking off an ingredient and procedure lines → switching to that dish's Cook view → verifying exact same checkboxes are checked and `MealRail` step count matches.
5. Opening the override popover, moving a step to `Day -2`, reloading, and verifying persistence; toggling `Auto` / `Simple`; dismissing a synthetic reheat task; resetting overrides.
6. Automated bounding-box (`getBoundingClientRect`) zero-layout-shift assertions during hover, checkbox toggle, card expand (header row stays locked in place), date/time clear, and popover open on both desktop (`1280×800`) and mobile (`390×844`) viewports.

- [ ] **Step 2: Run full Vitest + Playwright E2E suite**

Run: `pnpm test && pnpm e2e:test tests/e2e/meal-prep-plan.spec.ts`
Expected: PASS.

- [ ] **Step 3: Real-browser manual/MCP verification (Chrome DevTools MCP)**

Start local preview (`pnpm preview --port 4173`), inspect desktop & mobile viewports, verify accessibility tree, keyboard navigation (Tab / Enter / Space / Escape on popovers & disclosures), visual harmony with Band & Spine palette, and zero console/network errors.

- [ ] **Step 4: Commit E2E tests and any refinements**

```bash
git add tests/e2e/meal-prep-plan.spec.ts
git commit -m "test(e2e): add meal prep plan, date/time, sync, and layout stability tests"
```
