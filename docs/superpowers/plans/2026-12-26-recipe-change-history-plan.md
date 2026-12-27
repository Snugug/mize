# Recipe Change History & Split Save with Comment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add embedded snapshot-based recipe change history, a split Save button with an anchor-positioned optional comment popover in the Recipe Editor, an editor-only History modal with semantic diffs and draft-safe Restore, bidirectional P2P sync / `.recipebook` backup merging, historical image retention, and `.mizerecipe` history stripping.

**Architecture:** Store `history?: RecipeRevision[]` (newest-first, capped at 50 full `RecipeSnapshot`s) directly on `RecipeRecord` with no IndexedDB schema bump or sync protocol version bump. Authoritative saves flow through `saveRecipe(recipe, { comment })` in `cookbook.svelte.ts` (backed by a Svelte 5 `CookbookState` class using `$state.raw` for `recipes` and `imageUrls`) using pure canonical equality and revision recording in `src/lib/recipe/history.ts`; bidirectional P2P sync always emits an optional v1 `SyncIndex.recipeHistory` digest map plus `mergeArchive` history unioning whenever at least one side carries history; UI surfaces a split `[ Save | Comment ]` button using native `popover="auto"` + explicit `anchor-name`/`position-anchor` with `@supports (position-area: block-end)` and a native modal `<dialog>` (`RecipeHistoryDialog`) opened solely from `RecipeEditorHeader`.

**Tech Stack:** Svelte 5 (runes), TypeScript, Vite, Native IndexedDB Worker, Native Popover API + CSS Anchor Positioning, Native `<dialog>`, Vitest (`fake-indexeddb`), Playwright, `svelte-check` (`pnpm check`).

**Spec:** `docs/superpowers/specs/2026-12-26-recipe-change-history-design.md`

## Global Constraints

- **Hard `<= 350 LOC` cap** on every non-test source file (`*.ts`, `*.svelte`, `*.css`). Never delete comments or collapse expressions to game line counts — use the modular splits below.
- **No black/near-black background buttons** on light surfaces (`.agents/rules/ui-no-black-buttons.md`). Use `--accent`, `--accent-soft`, `--danger-soft`, or `--surface`.
- **Zero layout shift (`0px` delta)** on all interactions (`ui-layout-stability.md`): hover, focus, opening comment popover, toggling drafted-note dot, showing character counter, switching revisions in History dialog, entering/exiting inline Restore confirmation.
- **Show, don't tell** (`ui-show-dont-tell.md`): zero instructional blurbs or helper sentences on screen.
- **Accessibility (WCAG 2.1/2.2 AA):** native `<dialog closedby="any">` (no `role="dialog"`, no `aria-modal`, no manual focus trap or `Esc` handler), native `popover="auto"` (no `role="menu"`, no `aria-haspopup`, no nested `<form>`), explicit `type="button"` on non-submit buttons inside `<form class="editor">`, `>= 44×44px` touch targets on mobile (`<= 600px`), `> 4.5:1` split-button divider contrast, `sr-only` boundaries inside `<ins>`/`<del>` and block-level `+`/`−` markers, `await tick()` + `suppressPointerFocusIfNeeded` on all programmatic focus moves.
- **Accessible name separation:** The comment popover trigger is named **`Add change note`** / **`Change note (drafted)`** (never containing `"save"`, preventing screen-reader confusion and Playwright `getByRole('button', { name: 'Save' })` strict-mode collisions).
- **Svelte 5 Proxy safety:** Never call bare `structuredClone()` on inputs that may be Svelte `$state` proxies inside pure `.ts` modules; use `clonePlain` (`JSON.parse(JSON.stringify(value))`).
- **History is editor-only:** Never add a History button to `RecipeHeroActions.svelte` / Recipe Detail view.
- **Every task uses strict TDD** (write failing test → verify red → minimal implementation → verify green → commit) and leaves `pnpm check` and `pnpm vitest run` green.

---

## File Map

### New Source Files
- `src/lib/recipe/history.ts` (`<= 270 LOC`) — `MAX_RECIPE_HISTORY`, `MAX_REVISION_COMMENT_LENGTH`, `makeBaselineRevisionId`, `extractRecipeSnapshot`, `normalizeRevisionComment`, `canonicalizeSnapshot`, `snapshotsEqual`, `computeHistoryDigest`, `effectiveHistoryForMerge`, `mergeRecipeHistory`, `recordRecipeRevision`, `getDisplayHistory`, `formatRevisionDate`, `formatShortRevisionDate`.
- `src/lib/recipe/history-diff-text.ts` (`<= 140 LOC`) — pure `diffWords` (trailing-whitespace word tokens, prefix/suffix trimming, 400-token guard), `diffIngredientLines` (index DP LCS), `collapseUnchangedIngredientDiffs`, `computeMovedGroupIds` (LIS).
- `src/lib/recipe/history-diff.ts` (`<= 260 LOC`) — re-exports text/list helpers + `diffRecipeSnapshots`, sub-recipe `(recipeId, variantId, scale)` label formatting, and full variant diffing (`overrides`, `insertedGroups`, same-anchor reorders, `skippedChanges`, `anchorChanges`).
- `src/lib/sync/validate-recipe-fields.ts` (`<= 150 LOC`) — `sanitizeEquipmentList`, `sanitizeIngredient` (allows `:alt:` colons; `<= 160` chars; max alt depth `1`), `sanitizeGroupTimes`, `sanitizeMakeAhead`, `sanitizeYield`, `sanitizeDifficulty`.
- `src/lib/sync/validate-recipe-history.ts` (`<= 140 LOC`) — bounded defensive `sanitizeRecipeHistory`.
- `src/lib/state/cookbook-images.svelte.ts` (`<= 65 LOC`) — `Map`-based `ensureImageUrl`, `saveImage`, `resetPendingImagesForTests` (re-exported from `cookbook.svelte.ts`).
- `src/components/recipe/SplitSaveButton.svelte` (`<= 250 LOC`) — self-sized split `[ Save | Comment ]` button + knockout `.comment-dot` + explicit-anchor `popover="auto"` comment field.
- `src/components/recipe/RecipeRevisionDiff.svelte` (`<= 300 LOC`) — accessible high-contrast semantic diff renderer + initial snapshot view + fixed-box lazy photo thumbnails with `missingHashes` tracking.
- `src/components/recipe/RecipeHistoryDialog.svelte` (`<= 330 LOC`) — wide native `<dialog>` timeline/detail viewer, scrollable header+comment+diff pane, landscape `max-height: 500px` tuning, `await tick()` focus management, zero-shift `btn-danger` Restore confirmation.
- `src/components/recipe/RecipeEditorDialogs.svelte` (`<= 115 LOC`) — extracted mount wrapper for `SubRecipePickerDialog`, `VariantDialogs`, `ImportRecipeDialog`, and `RecipeHistoryDialog` so `RecipeEditorView.svelte` stays `<= 270 LOC`.

### Modified Source Files
- `src/lib/types.ts` — add `RecipeSnapshot`, `RecipeRevision`, `RecipeRecord.history`, `SyncIndex.recipeHistory`.
- `src/lib/recipe/variants.ts` — tighten `isSafeId` (`<= 128` chars, reject `Object.prototype` keys).
- `src/lib/sync/validate-recipe.ts` (`<= 230 LOC`) — re-export leaf sanitizers from `validate-recipe-fields.ts`, wire `sanitizeRecipeHistory`, delete invalid/empty `copy.history` and strip `copy.history` on `deletedAt` tombstones.
- `src/lib/sync/archive.ts` (`<= 225 LOC`) — always emit `SyncIndex.recipeHistory` (even `{}`) in `buildIndex`; bidirectional history delta & historical `imageHash`es in `computeDelta`.
- `src/lib/db/operations.ts` (`<= 215 LOC`) — strip `history` when writing `deleteRecipe` tombstones.
- `src/lib/db/maintenance.ts` (`<= 185 LOC`) — union history in `mergeArchive` whenever at least one side has history (keeping live winner at `history[0]` via `effectiveHistoryForMerge` + primary tie-break); retain historical `imageHash`es in `pruneOrphanImages`.
- `src/lib/recipe/pack.ts` (`<= 65 LOC`) — strip `history` in `packSingleRecipe`.
- `src/lib/state/cookbook.svelte.ts` (`<= 315 LOC`) — `CookbookState` class with `$state.raw` for `recipes` and `imageUrls`, re-export image helpers from `cookbook-images.svelte.ts`, `saveRecipe(recipe, { comment })` loading `database.getRecipe(plain.id)` + preserving `rating`/`favorite` + monotonic `recordRecipeRevision` + clearing `deletedAt` + passing `record` to `pruneRecipeReferences`, shallow-copy `updateRecipeMeta`.
- `src/lib/state/recipe-editor-io.ts` (`<= 305 LOC`) — `fieldsFromSnapshot`, preserve `rawGroups[0]?.id` on empty-group fallback, `commitRecipeSave(record, draftRecipeId, comment?)`, `executeEditorSave`, `executeEditorDiscard`, `executeEditorDelete`.
- `src/lib/state/recipe-editor.svelte.ts` (`<= 320 LOC`) — delegate save/discard/delete to `recipe-editor-io.ts`, bump `loadSeq` on discard/delete, add race-safe `restoreSnapshot(snapshot)` (verifies `imageHash` before `applyFields`) & `commitSave(comment?)`.
- `src/components/ui/Icon.svelte` (`<= 240 LOC`) — add `'history'` (`history.svg`) and `'comment'` (`comment.svg`).
- `src/components/recipe/RecipeEditorHeader.svelte` (`<= 225 LOC`) — History button + `SplitSaveButton` + desktop `> 600px` reserved masthead & mobile `<= 600px` stacked `44px` action row (`<= 360px` tight gap).
- `src/views/RecipeEditorView.svelte` (`<= 270 LOC`) — lifted `saveComment`, unified `saveAndNavigate(comment)`, `RecipeEditorDialogs` mount, paste guards, `ensureImageUrl` `$effect`, polite restore announcer.

---

### Task 1: Domain Types, Hardened `isSafeId`, and Pure History Lifecycle

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/recipe/variants.ts:12-18`
- Create: `src/lib/recipe/history.ts`
- Create Test: `tests/unit/recipe/history.test.ts`
- Modify Test: `tests/unit/recipe/variants.test.ts`

**Interfaces:**
- Produces:
  - `src/lib/types.ts`: `RecipeSnapshot`, `RecipeRevision`, `RecipeRecord.history?: RecipeRevision[]`, `SyncIndex.recipeHistory?: Record<string, string>`.
  - `src/lib/recipe/variants.ts`: hardened `isSafeId(value: unknown): value is string` rejecting `value.length > 128` and `Object.hasOwn(Object.prototype, value)`.
  - `src/lib/recipe/history.ts`:
    - `MAX_RECIPE_HISTORY = 50`
    - `MAX_REVISION_COMMENT_LENGTH = 500`
    - `makeBaselineRevisionId(recipeId: string, updatedAt: number): string`
    - `extractRecipeSnapshot(recipe: RecipeRecord): RecipeSnapshot`
    - `normalizeRevisionComment(raw?: string): string | undefined`
    - `canonicalizeSnapshot(snapshot: RecipeSnapshot): unknown`
    - `snapshotsEqual(a: RecipeSnapshot, b: RecipeSnapshot): boolean`
    - `computeHistoryDigest(history?: readonly RecipeRevision[]): string`
    - `effectiveHistoryForMerge(recipe: RecipeRecord): RecipeRevision[]`
    - `mergeRecipeHistory(primary?: readonly RecipeRevision[], secondary?: readonly RecipeRevision[]): RecipeRevision[] | undefined`
    - `recordRecipeRevision(existing: RecipeRecord | undefined, next: RecipeRecord, options?: { comment?: string; now?: number }): { record: RecipeRecord; changed: boolean }`
    - `getDisplayHistory(recipe: RecipeRecord): RecipeRevision[]`
    - `formatRevisionDate(ts: number, now?: number): { primary: string; full: string; iso: string }`
    - `formatShortRevisionDate(ts: number): string`

- [ ] **Step 1: Write failing tests in `tests/unit/recipe/history.test.ts` and `tests/unit/recipe/variants.test.ts`**
  - Add prototype-key (`'constructor'`, `'toString'`) and length (`'a'.repeat(129)`) rejection tests to `tests/unit/recipe/variants.test.ts`.
  - Create `tests/unit/recipe/history.test.ts` covering:
    1. `extractRecipeSnapshot` omits `id`/`updatedAt`/`deletedAt`/`rating`/`favorite`/`history`, omits empty `variants` & undefined `imageHash`.
    2. `normalizeRevisionComment` trims, normalizes `\r\n` → `\n`, returns `undefined` on blank, clamps `> 500` chars.
    3. `snapshotsEqual` projects ingredients to normalized `raw` strings (ignoring `ingredient.id` and parsed fields in BOTH base and variant steps), ignores `times.manual`/`manualFields` and `maxMinutes === minMinutes`, normalizes `subRecipe.scale ?? 1`, empty `makeAhead` (`{}` / `{ note: '  ' }`) → `null`, `title ?? ''`, `optional ?? false`, sorted `overrides` keys & `skippedGroupIds`, case-insensitive equipment order in both base and variants, and `\r\n`/trailing line whitespace; detects all real content edits including same-anchor `insertedGroups` reorders.
    4. `recordRecipeRevision`: new recipe, legacy recipe deterministic baseline seeding (`makeBaselineRevisionId`), stale-history live baseline prepending, no-op save returns `changed: false` without bumping `updatedAt`, comment-only save returns `changed: true` with monotonic `updatedAt`, deletes any `deletedAt` tombstone when saving over a deleted ID, 50-entry cap.
    5. `mergeRecipeHistory`: unions & dedupes by `id`, sorts newest-first, breaks equal `savedAt` ties in favor of `primary[0].id` (so live winner stays at `history[0]`), caps at 50.
    6. `computeHistoryDigest`: deterministic, order-independent, changes on add/remove, returns `''` for empty.
    7. `effectiveHistoryForMerge` & `getDisplayHistory`: deterministic baseline for legacy records, `[]` for tombstones.

- [ ] **Step 2: Run test to verify failure**
  Run: `pnpm vitest run tests/unit/recipe/history.test.ts tests/unit/recipe/variants.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement types, `isSafeId` hardening, and `src/lib/recipe/history.ts` (`<= 270 LOC`)**
  Use `clonePlain` (`JSON.parse(JSON.stringify(value))`) everywhere (never bare `structuredClone`).

- [ ] **Step 4: Verify tests and typecheck**
  Run: `pnpm vitest run tests/unit/recipe/history.test.ts tests/unit/recipe/variants.test.ts && pnpm check`
  Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**
  ```bash
  git add src/lib/types.ts src/lib/recipe/variants.ts src/lib/recipe/history.ts tests/unit/recipe/history.test.ts tests/unit/recipe/variants.test.ts
  git commit -m "feat(history): add recipe revision types, hardened safe IDs, and pure history lifecycle"
  ```

---

### Task 2: Semantic Snapshot Diff Engine

**Files:**
- Create: `src/lib/recipe/history-diff-text.ts`
- Create: `src/lib/recipe/history-diff.ts`
- Create Test: `tests/unit/recipe/history-diff.test.ts`

**Interfaces:**
- Consumes: `RecipeGroup`, `RecipeRecord`, `RecipeSnapshot`, `RecipeVariant`, `SubRecipeRef`, `GroupTimes`, `MakeAheadSpec` from `$lib/types`; `scaleYield`, `formatTimeSpan` from `$lib/nlp`; `snapshotsEqual` from `$lib/recipe/history`.
- Produces (`src/lib/recipe/history-diff-text.ts` & re-exported from `src/lib/recipe/history-diff.ts`):
  - Types: `DiffCategory`, `TextDiffSegment`, `MetaFieldDiff`, `ListDiff`, `PhotoDiff`, `IngredientLineDiff`, `CollapsedIngredientDiffItem`, `StepDiff`, `VariantDiff`, `RecipeDiffResult`.
  - Functions:
    - `diffWords(before: string, after: string): TextDiffSegment[]`
    - `diffIngredientLines(before: readonly string[], after: readonly string[]): IngredientLineDiff[]`
    - `collapseUnchangedIngredientDiffs(diffs: readonly IngredientLineDiff[]): CollapsedIngredientDiffItem[]`
    - `computeMovedGroupIds(prevIds: readonly string[], currIds: readonly string[]): Set<string>`
    - `diffRecipeSnapshots(prev: RecipeSnapshot | undefined, curr: RecipeSnapshot, recipeMap?: ReadonlyMap<string, RecipeRecord>): RecipeDiffResult`

- [ ] **Step 1: Write failing tests in `tests/unit/recipe/history-diff.test.ts`**
  Cover:
  1. Initial revision (`prev = undefined`) → `{ isInitial: true, categories: ['Initial'], ... }`.
  2. Canonically identical snapshots → `categories: ['Note']` with empty change arrays.
  3. Meta diffs: `name`, `source`, `yield` (via `scaleYield(y, 1)`), `difficulty`, `equipment` (case-insensitive set diff), `photoDiff` (`added`/`changed`/`removed`).
  4. Base steps: `added`, `removed`, LIS minimal reorder (`[A,B,C,D] → [B,C,D,A]` flags only `A`), simultaneous reorder + edit (`kind: 'modified'` WITH `stepNumberBefore`/`stepNumberAfter`), `titleChange`, `optionalChange`, `makeAheadChange`, `timesChange` (ignoring `manual`/`manualFields` and `maxMinutes === minMinutes`), `subRecipeChange` (including `variantId` and `scale` changes like `"Pie Crust · Gluten-Free (2×)"` and `"Deleted sub-recipe"`), duplicate ingredient DP LCS, `collapseUnchangedIngredientDiffs` (1 context line around edits, collapses >3 unchanged), `diffWords` (trailing-whitespace tokens + prefix/suffix strip keeping 1-word edits inside 600-word steps crisp + >400-token changed-middle fallback).
  5. Variants: added, removed, modified (rename, equipment, skipped/restored resolved to human step titles/numbers, added/reset/modified base-step overrides, added/removed/modified inserted steps, `afterGroupId` anchor moves, AND same-anchor `insertedGroups` reorder!).
  6. Parity invariant test: every variant/base mutation where `snapshotsEqual(prev, curr) === false` yields at least one concrete diff item (never `'Note'`).

- [ ] **Step 2: Run test to verify failure**
  Run: `pnpm vitest run tests/unit/recipe/history-diff.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `history-diff-text.ts` (`<= 140 LOC`) and `history-diff.ts` (`<= 260 LOC`)**

- [ ] **Step 4: Verify tests and typecheck**
  Run: `pnpm vitest run tests/unit/recipe/history-diff.test.ts && pnpm check`
  Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**
  ```bash
  git add src/lib/recipe/history-diff-text.ts src/lib/recipe/history-diff.ts tests/unit/recipe/history-diff.test.ts
  git commit -m "feat(history): add semantic recipe snapshot diff engine"
  ```

---

### Task 3: Defensive Sanitization, Bidirectional Sync, Archive Merge, Orphan Pruning & `.mizerecipe` Stripping

**Files:**
- Create: `src/lib/sync/validate-recipe-fields.ts`
- Create: `src/lib/sync/validate-recipe-history.ts`
- Modify: `src/lib/sync/validate-recipe.ts`
- Modify: `src/lib/sync/archive.ts`
- Modify: `src/lib/db/operations.ts:46-63`
- Modify: `src/lib/db/maintenance.ts`
- Modify: `src/lib/recipe/pack.ts:34-60`
- Modify Test: `tests/unit/sync/validate.test.ts`
- Modify Test: `tests/unit/sync/archive.test.ts`
- Modify Test: `tests/unit/recipe/share.test.ts`
- Modify Test: `tests/integration/db.test.ts`

**Interfaces:**
- Consumes: `MAX_RECIPE_HISTORY`, `computeHistoryDigest`, `effectiveHistoryForMerge`, `mergeRecipeHistory`, `normalizeRevisionComment` from `$lib/recipe/history`; `isSafeId` from `$lib/recipe/variants`.
- Produces:
  - `src/lib/sync/validate-recipe-fields.ts` (`<= 150 LOC`): `sanitizeEquipmentList`, `sanitizeIngredient` (allows `:alt:` colons; `id.length <= 160` & `!Object.hasOwn(Object.prototype, id)`; max alternative nesting depth `1`), `sanitizeGroupTimes`, `sanitizeMakeAhead`, `sanitizeYield`, `sanitizeDifficulty`.
  - `src/lib/sync/validate-recipe.ts` (`<= 230 LOC`): re-exports leaf sanitizers + `sanitizeGroup`, `sanitizeVariant`, `sanitizeRecipe` (validates `history`, deletes invalid/empty `copy.history`, and deletes `copy.history` when `copy.deletedAt !== undefined`).
  - `src/lib/sync/validate-recipe-history.ts` (`<= 140 LOC`): `sanitizeRecipeHistory(value: unknown): RecipeRevision[] | undefined` (dedupes by `id`, caps raw scan to top `MAX_RECIPE_HISTORY * 2` candidates before deep-sanitizing up to `MAX_RECIPE_HISTORY`, dedupes snapshot `groups`/`variants`).
  - `src/lib/sync/archive.ts`: `buildIndex` **always** emits `recipeHistory: Record<string, string>` (even `{}`) so history-capable peers with no history yet are distinguished from legacy v1 peers (`recipeHistory === undefined`); `computeDelta` includes recipe `r` when `!(at >= r.updatedAt)` OR `(!r.deletedAt && peerHistory !== undefined && r.history?.length && peerHistory[r.id] !== computeHistoryDigest(r.history))`, and includes historical `imageHash`es in `missingImageHashes`.
  - `src/lib/db/operations.ts`: `deleteRecipe` strips `history` when writing a tombstone.
  - `src/lib/db/maintenance.ts`: `mergeArchive` unions histories using `effectiveHistoryForMerge(winner)` as primary + `effectiveHistoryForMerge(loser)` as secondary **only when at least one side already has history** (`Boolean(existing.history?.length || incoming.history?.length)`), keeping legacy-vs-legacy LWW merges untouched; tombstones strip `history`; `pruneOrphanImages` retains `rev.snapshot.imageHash` for live recipes.
  - `src/lib/recipe/pack.ts`: `packSingleRecipe` strips `history` alongside `deletedAt`.

- [ ] **Step 1: Write failing tests in `validate.test.ts`, `archive.test.ts`, `share.test.ts`, and `db.test.ts`**
  1. `validate.test.ts`: valid history round-trip, malformed `history: "bad"` deleted, tombstoned recipe strips `history`, quantified alternative ingredient with `:alt:` ID (`"ing-1:alt:1"`) preserved intact, malformed ingredients/times/makeAhead/yield dropped/normalized safely, prototype-key revision/group/variant IDs rejected, duplicate snapshot groups/variants deduped, 50-cap & 500-char comment clamp.
  2. `archive.test.ts`: `buildIndex` always includes `recipeHistory` (even `{}`); `computeDelta` sends older `updatedAt` recipe when `peer.recipeHistory` digest differs (including when peer is a new build with `recipeHistory: {}`!), falls back cleanly when peer omits `recipeHistory` (legacy v1 peer), and includes historical `imageHash`es in `missingImageHashes`.
  3. `share.test.ts`: `packSingleRecipe` strips `history` while preserving groups, variants, and image.
  4. `db.test.ts`: `deleteRecipe` strips `history` on tombstones; `mergeArchive` preserves existing legacy-vs-legacy test (`recipesMerged === 1`), unions histories in both LWW directions when either side has history (including equal-`updatedAt` tie keeping winner at `history[0]` and newer older-build `incoming` without `history` staying at `history[0]`); `pruneOrphanImages` preserves live historical photo blobs and deletes them after `deleteRecipe`.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm vitest run tests/unit/sync/ tests/unit/recipe/share.test.ts tests/integration/db.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement sanitization, sync, maintenance, tombstone cleanup, and `.mizerecipe` stripping**
  Verify every touched/created file is `<= 350 LOC`.

- [ ] **Step 4: Run tests and typecheck**
  Run: `pnpm vitest run tests/unit/sync/ tests/unit/recipe/share.test.ts tests/integration/db.test.ts && pnpm check`
  Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**
  ```bash
  git add src/lib/sync/validate-recipe-fields.ts src/lib/sync/validate-recipe-history.ts src/lib/sync/validate-recipe.ts src/lib/sync/archive.ts src/lib/db/operations.ts src/lib/db/maintenance.ts src/lib/recipe/pack.ts tests/unit/sync/validate.test.ts tests/unit/sync/archive.test.ts tests/unit/recipe/share.test.ts tests/integration/db.test.ts
  git commit -m "feat(history): sanitize, sync bidirectionally, retain historical photos, and strip history on share"
  ```

---

### Task 4: Cookbook Store (`CookbookState` Class) & Editor Controller History/Restore Wiring

**Files:**
- Create: `src/lib/state/cookbook-images.svelte.ts`
- Modify: `src/lib/state/cookbook.svelte.ts`
- Modify: `src/lib/state/recipe-editor-io.ts`
- Modify: `src/lib/state/recipe-editor.svelte.ts`
- Modify Test: `tests/integration/cookbook.test.ts`
- Create Test: `tests/unit/recipe/editor-history.test.ts`

**Interfaces:**
- Consumes: `recordRecipeRevision`, `RecipeSnapshot` from `$lib/recipe/history` & `$lib/types`; `database` from `$lib/db/client`.
- Produces:
  - `src/lib/state/cookbook.svelte.ts` (`<= 315 LOC`):
    - Converts `cookbook` to `class CookbookState` with `recipes = $state.raw<RecipeRecord[]>([])` and `imageUrls = $state.raw<Record<string, string>>({})` (exact same exported `cookbook.*` API, zero Svelte 5 `$state.raw` placement errors, zero deep-Proxy wrapping of 50-revision histories!).
    - Re-exports `ensureImageUrl` and `saveImage` from `src/lib/state/cookbook-images.svelte.ts` (`<= 65 LOC`, `Map`-based `pendingImages` so concurrent callers await the same promise).
    - `saveRecipe(recipe: RecipeRecord, options?: { comment?: string }): Promise<void>`: clones via `clonePlain`, loads authoritative `existing = await database.getRecipe(plain.id)`, preserves `existing.rating`/`existing.favorite` when `!existing?.deletedAt`, runs `recordRecipeRevision(existing, plain, { comment: options?.comment })`, deletes any stale `deletedAt`, persists & runs `pruneRecipeReferences(record, ...)` only when `changed || !existing`, never overwrites monotonic `updatedAt`.
    - `updateRecipeMeta` shallow-copies `{ ...existing, ...patch, updatedAt: ... }` without deep-cloning `history` and without creating a revision.
  - `src/lib/state/recipe-editor-io.ts` (`<= 305 LOC`):
    - `fieldsFromSnapshot(snapshot, preserved)` (guards empty `groups` with `[createEmptyGroup()]`).
    - `buildRecipeRecordForSave` preserves `rawGroups[0]?.id` when all groups are blank.
    - `commitRecipeSave(record, draftRecipeId, comment?)`
    - `executeEditorSave(recipeId, fields, comment?)`, `executeEditorDiscard(recipeId)`, `executeEditorDelete(recipeId)` (extracted from `RecipeEditorController` so `recipe-editor.svelte.ts` stays `<= 320 LOC`).
  - `src/lib/state/recipe-editor.svelte.ts` (`<= 320 LOC`):
    - `commitSave(comment?: string): Promise<string | null>`
    - `discardDraft()` & `deleteCurrent()` increment `this.loadSeq += 1` so in-flight `loadDraft`/`restoreSnapshot` cannot overwrite state.
    - Race-safe `restoreSnapshot(snapshot: RecipeSnapshot): Promise<void>`: cancels autosaver, grabs `const seq = ++this.loadSeq`, awaits `ensureImageUrl(snapshot.imageHash)` **before** `applyFields` (setting `verifiedImageHash = undefined` if missing), guards `if (this.loadSeq !== seq) return;`, sets `hydrated = true`, calls `applyFields(...)` and `markDirty()`.

- [ ] **Step 1: Write failing tests in `tests/integration/cookbook.test.ts` and `tests/unit/recipe/editor-history.test.ts`**
  - In `tests/integration/cookbook.test.ts`: reset `cookbook.imageUrls = {}` in `beforeEach`; add tests for commented `saveRecipe`, legacy recipe baseline seeding, `updateRecipeMeta` preserving history & not creating revisions, `saveRecipe` preserving `rating`/`favorite` & monotonic `updatedAt`, no-op `saveRecipe` not bumping `updatedAt`, and concurrent `ensureImageUrl(hash)` both resolving to the same blob URL.
  - In `tests/unit/recipe/editor-history.test.ts`: include `import 'fake-indexeddb/auto'` and `vi.mock('$lib/db/client', async () => ({ database: await import('$lib/db/operations') }))`; test `fieldsFromSnapshot`, empty-group fallback UUID preservation in `buildRecipeRecordForSave`, `restoreSnapshot` with existing vs missing photo blob (and race cancellation if `discardDraft` runs mid-restore), and `commitSave('Less salt')` forwarding comment.

- [ ] **Step 2: Run tests to verify failure**
  Run: `pnpm vitest run tests/integration/cookbook.test.ts tests/unit/recipe/editor-history.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `cookbook-images.svelte.ts`, `cookbook.svelte.ts`, `recipe-editor-io.ts`, and `recipe-editor.svelte.ts`**
  Check `wc -l src/lib/state/cookbook-images.svelte.ts src/lib/state/cookbook.svelte.ts src/lib/state/recipe-editor-io.ts src/lib/state/recipe-editor.svelte.ts` — every file MUST be `<= 350 LOC`.

- [ ] **Step 4: Run full unit/integration test suite and typecheck**
  Run: `pnpm vitest run && pnpm check`
  Expected: ALL PASS, 0 errors.

- [ ] **Step 5: Commit**
  ```bash
  git add src/lib/state/cookbook-images.svelte.ts src/lib/state/cookbook.svelte.ts src/lib/state/recipe-editor-io.ts src/lib/state/recipe-editor.svelte.ts tests/integration/cookbook.test.ts tests/unit/recipe/editor-history.test.ts
  git commit -m "feat(history): wire revision recording in cookbook store and draft-safe restore in editor controller"
  ```

---

### Task 5: Material Icons, Split Save Button (`SplitSaveButton.svelte`), Responsive Header & Mobile Header Regression Updates

**Files:**
- Modify: `src/components/ui/Icon.svelte`
- Create: `src/components/recipe/SplitSaveButton.svelte`
- Modify: `src/components/recipe/RecipeEditorHeader.svelte`
- Modify: `src/views/RecipeEditorView.svelte` (minimal Task 5 prop wiring so `pnpm check` stays green)
- Modify Test: `tests/e2e/ui-refinements.spec.ts:203-298` (update mobile `<= 600px` header contract + `601px` wrap check)

**Interfaces:**
- Consumes: `Icon` (`history`, `comment`), `MAX_REVISION_COMMENT_LENGTH`, `suppressPointerFocusIfNeeded` from `$lib/ui/focus-modality`.
- Produces:
  - `Icon.svelte`: `'history'` (`history.svg?raw`) and `'comment'` (`comment.svg?raw`).
  - `SplitSaveButton.svelte` (`<= 250 LOC`) props:
    ```ts
    interface Props {
      canSave: boolean;
      saving: boolean;
      comment: string;
      onCommentChange: (value: string) => void;
      onSaveWithComment: () => Promise<boolean>;
    }
    ```
  - `RecipeEditorHeader.svelte` (`<= 225 LOC`) props:
    ```ts
    interface Props {
      headingText: string;
      hasActiveDraft: boolean;
      canSave: boolean;
      saving: boolean;
      canImport: boolean;
      showHistory: boolean;
      canOpenHistory: boolean;
      saveComment: string;
      onSaveCommentChange: (value: string) => void;
      onSaveWithComment: () => Promise<boolean>;
      onOpenHistory: () => void;
      onImport: () => void;
      onExit: () => void;
    }
    ```

- [ ] **Step 1: Update `src/components/ui/Icon.svelte`**
  Import `history.svg?raw` and `comment.svg?raw` from `@material-symbols/svg-400/rounded/` and add `'history'` and `'comment'` to `IconName` and `SVGS`.

- [ ] **Step 2: Create `src/components/recipe/SplitSaveButton.svelte` (`<= 250 LOC`)**
  Implement all hardened UX & technical requirements:
  - Self-contained height styling using `.split-save .btn` (`min-block-size: var(--ed-btn-h, 1.85rem); min-inline-size: auto;`) above `600px` (explicitly matching/beating `controls.css`'s `@media (max-width: 719px), (pointer: coarse)` so desktop & iPad heights match sibling buttons pixel-for-pixel!) and switching to `min-block-size: 2.75rem` (`44px`, with `min-inline-size: 2.75rem` on `.split-save-comment`) inside `@media (max-width: 600px)`.
  - Joined primary split button (`.split-save`):
    - `<button type="submit" class="btn btn-primary btn-save split-save-main" disabled={!canSave}>Save</button>` (`border-inline-end: 0; border-radius: var(--radius-md) 0 0 var(--radius-md);`).
    - `<button type="button" class="btn btn-primary split-save-comment" style:anchor-name={anchorName} popovertarget={popoverId} aria-expanded={popoverOpen} disabled={!canSave} aria-label={hasDraftedComment ? 'Change note (drafted)' : 'Add change note'} title={hasDraftedComment ? 'Edit change note' : 'Add change note'}>` (`border-inline-start: 1.5px solid var(--surface);` preserved explicitly on `:hover:not(:disabled)`, `padding-inline: 0.5rem`, `position: relative`).
    - Non-shifting `.comment-dot` rendered when `hasDraftedComment`: `inline-size: 6px; block-size: 6px; border-radius: 50%; background: var(--accent-ink); box-shadow: 0 0 0 1.5px var(--accent); position: absolute; inset-block-start: 2px; inset-inline-end: 2px;` (at `@media (max-width: 600px)`: `inset-block-start: 7px; inset-inline-end: 7px;`).
    - `.split-save .btn:focus-visible { position: relative; z-index: 2; }` so focus rings never clip.
    - Gate desktop hit-target expansions inside `@media (min-width: 601px)`: `.split-save-main::after { inset: -8px 0 -8px -4px; }` and `.split-save-comment::after { inset: -8px -4px -8px 0; }`.
  - Native `<div id={popoverId} popover="auto" class="save-comment-pop" style:position-anchor={anchorName} bind:this={popoverEl} ontoggle={handleToggle}>` (no `role="menu"`, no `aria-haspopup`, no nested `<form>`):
    - `@supports (position-area: block-end)` gates `inset: auto; margin: 0.4rem 0 0; position-area: block-end span-inline-start; position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;`.
    - `@supports not (position-area: block-end)` sets `margin: calc(var(--mobile-nav-height) + 1rem) auto auto;`.
    - `<label for={inputId} class="sr-only">Change note</label>`
    - `<textarea id={inputId} bind:this={inputEl} class="field comment-input" rows="2" maxlength={MAX_REVISION_COMMENT_LENGTH} placeholder="What changed?" value={comment} oninput={...} onkeydown={handleKeydown}></textarea>`
    - `handleKeydown`: `if (e.isComposing || e.keyCode === 229) return;` — bare `Enter` inserts newline; `(e.ctrlKey || e.metaKey) && e.key === 'Enter'` calls `e.preventDefault(); e.stopPropagation(); void submitWithComment();`.
    - Footer row:
      - Inline-start reserved counter slot (`min-block-size: 1.2em;`) showing `{comment.length}/500` visually (`aria-hidden="true"`) when `comment.length >= 400`, plus an `sr-only` `aria-live="polite"` span announcing only at `450` and `500` chars.
      - Inline-end `<button type="button" class="btn btn-ghost btn-sm clear-btn" disabled={!comment.length} aria-hidden={!comment.length || undefined} onclick={handleClear}>Clear</button>` (`.clear-btn:disabled { visibility: hidden; }`; `handleClear` calls `onCommentChange('')` then `inputEl?.focus({ preventScroll: true })` so focus never drops to `document.body`!).
      - `<button type="button" class="btn btn-primary btn-sm" disabled={!canSave} onclick={() => void submitWithComment()}>Save with note</button>`.
    - `ontoggle`: updates `popoverOpen = e.newState === 'open'`; on `'open'`, focuses `inputEl` synchronously and places caret at end (`const len = inputEl.value.length; inputEl.setSelectionRange(len, len);`); on `'closed'`, calls `suppressPointerFocusIfNeeded(document.activeElement)`.
    - `$effect`: when `!canSave && !saving && typeof popoverEl?.hidePopover === 'function' && popoverEl.matches(':popover-open')`, calls `popoverEl.hidePopover()`.
    - `submitWithComment()`: awaits `const ok = await onSaveWithComment()` **first**; if `ok` and popover is open, calls `popoverEl.hidePopover()`; if `!ok`, keeps popover open and re-focuses `inputEl`.

- [ ] **Step 3: Update `src/components/recipe/RecipeEditorHeader.svelte` (`<= 225 LOC`) & minimal `RecipeEditorView.svelte` props**
  - Add History button (`showHistory` renders it; `disabled={!canOpenHistory}`; `.history-label` collapses cleanly to icon-only below `720px`).
  - Desktop `> 600px`: `--ed-actions-fallback: 20rem; gap: 0.5rem;` with `::after` hit-target expansions gated inside `@media (min-width: 601px)`.
  - Mobile `<= 600px`: `.ed-reserve { display: none; }`, `.ed-actions { position: static; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin-block-start: var(--space-2); }`, all buttons `min-block-size: 2.75rem`, icon buttons `min-inline-size: 2.75rem`.
  - Extra-narrow `@media (max-width: 360px)`: `.ed-actions { gap: 0.375rem; }` and `.ed-actions .btn-exit { min-inline-size: auto; padding-inline: 0.55rem; }` (fits `320px` cleanly with `>= 44px` touch height).

- [ ] **Step 4: Update `tests/e2e/ui-refinements.spec.ts:203-298`**
  - Change line 204 mid-width desktop wrap check from `600` → `601` (just above the `<= 600px` mobile stacked breakpoint).
  - Update the `375px` mobile header assertions (lines 233–298) to verify the new stacked responsive contract (full-width `.ed-title` above right-aligned `.ed-actions`, zero overlap, `>= 44px` button touch height, `0px` horizontal overflow).

- [ ] **Step 5: Verify & commit**
  Run: `pnpm check && pnpm vitest run && wc -l src/components/ui/Icon.svelte src/components/recipe/SplitSaveButton.svelte src/components/recipe/RecipeEditorHeader.svelte`
  Expected: PASS, 0 errors, every file `<= 350 LOC`.
  ```bash
  git add src/components/ui/Icon.svelte src/components/recipe/SplitSaveButton.svelte src/components/recipe/RecipeEditorHeader.svelte src/views/RecipeEditorView.svelte tests/e2e/ui-refinements.spec.ts
  git commit -m "feat(editor): add split Save button with anchor-positioned comment popover and responsive History header"
  ```

---

### Task 6: Recipe History Dialog, Semantic Diff Renderer & Full Editor View Integration

**Files:**
- Create: `src/components/recipe/RecipeRevisionDiff.svelte`
- Create: `src/components/recipe/RecipeHistoryDialog.svelte`
- Create: `src/components/recipe/RecipeEditorDialogs.svelte`
- Modify: `src/views/RecipeEditorView.svelte`

**Interfaces:**
- Consumes: `diffRecipeSnapshots`, `collapseUnchangedIngredientDiffs`, `RecipeDiffResult` from `$lib/recipe/history-diff`; `formatRevisionDate`, `formatShortRevisionDate`, `getDisplayHistory` from `$lib/recipe/history`; `ensureImageUrl`, `cookbook` from `$lib/state/cookbook.svelte`; `showModalDialog`, `closeModalDialog`, `syncDialogCloseFocus`, `suppressPointerFocusIfNeeded` from `$lib/ui/focus-modality`.
- Produces:
  - `RecipeRevisionDiff.svelte` (`<= 300 LOC`): `{ revision, diff, recipeMap }`.
  - `RecipeHistoryDialog.svelte` (`<= 330 LOC`): `{ open, recipeName, revisions, hasActiveDraft, recipeMap, onClose, onRestore }`.
  - `RecipeEditorDialogs.svelte` (`<= 115 LOC`): renders `SubRecipePickerDialog`, `VariantDialogs`, `ImportRecipeDialog`, and `RecipeHistoryDialog` outside `<form class="editor">`.

- [ ] **Step 1: Create `src/components/recipe/RecipeRevisionDiff.svelte` (`<= 300 LOC`)**
  - `$effect` calling `ensureImageUrl(hash)` for displayed photo hashes; tracks `missingHashes` (reactive set populated ONLY after `await ensureImageUrl(hash)` resolves `undefined`) so loading shows a quiet `--surface-subtle` `6rem` `4/3` box and only genuinely absent blobs show `"Photo unavailable"` (`0px` shift, zero flash).
  - Meaningful `alt` text: `"Previous recipe photo"`, `"Updated recipe photo"`, `"Recipe photo"`.
  - Accessible inline `<ins>` (`background: #d9e8c8; color: #243912; font-weight: var(--font-body-bold-weight); border-block-end: 1.5px solid #3f5d22; text-decoration: none;`) and `<del>` (`background: var(--danger-soft); color: var(--danger); text-decoration: line-through; text-decoration-thickness: 1.5px;`) with `<span class="sr-only"> [added: </span>…<span class="sr-only">] </span>` / `[removed: …]`.
  - Block-level `+` / `−` marked `aria-hidden="true"` + `<span class="sr-only">Added: </span>` / `<span class="sr-only">Removed: </span>`.
  - Modified step ingredients use `collapseUnchangedIngredientDiffs`; simultaneous reorder + edit displays `Step {before} → {after}` tag; initial revision renders a clean read-only summary; comment-only `'Note'` renders a minimal state without duplicating the comment callout.

- [ ] **Step 2: Create `src/components/recipe/RecipeHistoryDialog.svelte` (`<= 330 LOC`)**
  - Native `<dialog bind:this={el} aria-labelledby={titleId} closedby="any" onclose={handleClose}>` with `<h1>` title (`Change History`), `showModalDialog` / `closeModalDialog` / `syncDialogCloseFocus`, `inline-size: min(95dvw, 56rem); block-size: min(86dvh, 44rem);` (and `@media (max-height: 500px) { dialog { block-size: 96dvh; } }`).
  - Gate diff computation on `open` (`diffs = $derived(open ? revisions.map((rev, idx) => diffRecipeSnapshots(revisions[idx + 1]?.snapshot, rev.snapshot, recipeMap)) : [])`) and clamp `safeIndex = $derived(Math.min(selectedIndex, Math.max(0, revisions.length - 1)))`.
  - Reset `selectedIndex = 0`, `confirmingRestore = false`, `selectionAnnouncement = ''`, `mobilePane = revisions.length === 1 ? 'detail' : 'list'` whenever `open` transitions `false → true`.
  - Left rail: `<nav class="hist-rail" aria-label="Saved versions">` (`padding: 0.5rem`, no `overflow: hidden` clipping) with `<ul>` of `<button type="button" aria-current={idx === safeIndex ? 'true' : undefined}>`:
    - `<time datetime={d.iso}>{d.primary}</time>`, `<span class="sr-only">, </span>` delimiters between parts, separate `Current` badge (`background: var(--accent); color: var(--accent-ink);` — 6.40:1 contrast, zero black fills!) on `idx === 0`, optional comment preview, category chips (`background: var(--surface-bright); border: 1px solid var(--border); color: var(--ink-muted);`), selected row (`background: var(--accent-soft); border-inline-start: 3px solid var(--accent); color: var(--ink);`).
  - Right pane: `<section class="hist-detail" aria-label="Version changes">` (`min-block-size: 0; display: flex; flex-direction: column;`):
    - Compact mobile `< 720px` back bar (`← Versions`, hidden on desktop or when `revisions.length === 1`, `padding: 0.5rem`).
    - Scrollable inner container (`flex: 1 1 auto; min-block-size: 0; overflow-y: auto;`) holding **`<h2>` timestamp heading + full comment callout card + `<RecipeRevisionDiff />`** so short landscape viewports (`667×375`) and long 500-char comments never starve scroll height!
    - Polite `sr-only` `role="status"` `{selectionAnnouncement}` (empty on open; updated only inside `selectRevision`).
    - Fixed-height sticky footer (`min-block-size: 3.5rem` desktop / `4.25rem` mobile; `@media (max-width: 719px) { padding-inline: var(--space-3); gap: 0.4rem; }`; `@media (max-height: 500px) { min-block-size: 3.25rem; }`, no `overflow: hidden`):
      - `safeIndex === 0 && !hasActiveDraft`: muted label `Current version`.
      - Otherwise when `!confirmingRestore`: `<button type="button" class="btn btn-primary btn-sm" bind:this={restoreBtn} onclick={handleRestoreClick}>Restore</button>`.
      - When `confirmingRestore`: `<span id={confirmMsgId} class="confirm-msg">Replace draft?</span>` (NO `role="status"` — announced via `aria-describedby` on focused `Cancel`), `<button type="button" class="btn btn-danger btn-sm" aria-describedby={confirmMsgId} onclick={handleConfirmRestore}>Replace</button>`, `<button type="button" class="btn btn-ghost btn-sm" bind:this={cancelConfirmBtn} aria-describedby={confirmMsgId} onclick={handleCancelConfirm}>Cancel</button>`.
  - **All 4 focus handoffs use `await tick()` + `suppressPointerFocusIfNeeded(targetEl)`:**
    1. `handleRestoreClick` (when `hasActiveDraft`): `confirmingRestore = true; await tick(); cancelConfirmBtn?.focus(); suppressPointerFocusIfNeeded(cancelConfirmBtn);`
    2. `handleCancelConfirm`: `confirmingRestore = false; await tick(); restoreBtn?.focus(); suppressPointerFocusIfNeeded(restoreBtn);`
    3. `selectRevision(idx)`: resets `confirmingRestore = false`, updates `selectionAnnouncement`, and ONLY when `window.matchMedia('(max-width: 719px)').matches && revisions.length > 1`, sets `mobilePane = 'detail'; await tick(); backBtn?.focus(); suppressPointerFocusIfNeeded(backBtn);`.
    4. `handleBackToList`: `confirmingRestore = false; mobilePane = 'list'; await tick(); railButtons[safeIndex]?.focus(); suppressPointerFocusIfNeeded(railButtons[safeIndex]);`.

- [ ] **Step 3: Create `src/components/recipe/RecipeEditorDialogs.svelte` (`<= 115 LOC`) and wire `src/views/RecipeEditorView.svelte` (`<= 270 LOC`)**
  - In `RecipeEditorView.svelte`:
    - Lift `saveComment = $state('')`, `historyOpen = $state(false)`, `restoreAnnouncement = $state('')`.
    - Reset `saveComment`, `historyOpen`, `restoreAnnouncement` on `recipeId` change.
    - `$effect(() => { if (editor.imageHash) void ensureImageUrl(editor.imageHash); })`.
    - `savedRecipe = $derived(recipeId ? recipeMap.get(recipeId) : undefined)`, `displayHistory = $derived(savedRecipe ? getDisplayHistory(savedRecipe) : [])`, `canSave = $derived(editor.hydrated && Boolean(editor.name.trim()) && !editor.saving && (editor.hasActiveDraft || !recipeId))`, `canOpenHistory = $derived(Boolean(recipeId && savedRecipe && editor.hydrated && !editor.saving))`.
    - Unified `saveAndNavigate(comment?: string): Promise<boolean>`: commits save, clears `saveComment` only on success, navigates to `buildRecipeDetailUrl(id, { variantId: validVariantId })`.
    - `handleSubmit` calls `void saveAndNavigate(saveComment)` (preserving drafted notes on header Save!).
    - `handleExit` clears `saveComment = ''`.
    - `handleRestoreRevision(rev, isCurrent)`: awaits `editor.restoreSnapshot(rev.snapshot)`, closes `historyOpen = false`, sets `saveComment = isCurrent ? '' : \`Restored from ${formatShortRevisionDate(rev.savedAt)}\``, updates `restoreAnnouncement = \`Loaded version from ${formatRevisionDate(rev.savedAt).full} as unsaved draft.\``.
    - Gate `onWindowPaste` on `importOpen || historyOpen || addVariantOpen || variantSettingsOpen || pickerTarget !== null || e.defaultPrevented`, OR `target instanceof Element && target.closest('.save-comment-pop:popover-open')`.
    - Mount `<RecipeEditorDialogs ... />` outside `<form class="editor">` + `<p class="sr-only" role="status" aria-live="polite">{restoreAnnouncement}</p>`.

- [ ] **Step 4: Verify typecheck, unit/integration tests, and LOC limits**
  Run: `pnpm check && pnpm vitest run && wc -l src/components/recipe/RecipeRevisionDiff.svelte src/components/recipe/RecipeHistoryDialog.svelte src/components/recipe/RecipeEditorDialogs.svelte src/views/RecipeEditorView.svelte`
  Expected: ALL PASS, 0 errors, every file `<= 350 LOC`.

- [ ] **Step 5: Commit**
  ```bash
  git add src/components/recipe/RecipeRevisionDiff.svelte src/components/recipe/RecipeHistoryDialog.svelte src/components/recipe/RecipeEditorDialogs.svelte src/views/RecipeEditorView.svelte
  git commit -m "feat(history): add RecipeHistoryDialog, accessible semantic diff view, and full editor integration"
  ```

---

### Task 7: Playwright E2E Suite & Real-Browser Accessibility / Layout-Stability / Performance Audit

**Files:**
- Create Test: `tests/e2e/recipe-history.spec.ts`

- [ ] **Step 1: Write comprehensive E2E tests in `tests/e2e/recipe-history.spec.ts`**
  Cover:
  1. **Split Save & Anchor-Positioned Comment Popover (`1280×900`):**
     - Create recipe on `/recipe/new`; capture `.ed-head` & `.split-save` bounding rects; open popover via `Add change note`; verify `:popover-open`, anchored below split button (`popRect.top >= btnRect.bottom - 1`), `<= 0.5px` header shift.
     - Bare `Enter` inserts newline (does not exit editor); light-dismiss retains `.comment-dot` indicator; clicking header `Save` (`exact: true`) preserves and saves the drafted note.
     - Confirm Recipe Detail hero has **NO** `Change history` button.
  2. **Keyboard-Only Flow, `Clear`, `Ctrl/Cmd+Enter`, `Escape` & Pointer Focus Suppression:**
     - Open comment popover via keyboard `Enter`, type note, `Esc` closes and restores visible focus ring on `Change note (drafted)`; re-open, activate `Clear` via keyboard and confirm focus moves to `<textarea>` (not `<body>`) and `.comment-dot` clears; type new note, submit with `Control+Enter`.
     - Verify `modal-focus.spec.ts`-style pointer vs keyboard focus suppression when opening `Change history` by click vs keyboard `Enter`, clicking `Restore` (confirmation `Cancel` has `data-pointer-focus` on click, visible ring on keyboard), and returning focus to `Restore` on `Cancel`.
  3. **Timeline, Semantic Diffs, Variant Diff, Photo Thumbnails & Paste Guard:**
     - Verify newest-first order, `Current` badge (`rgb(166, 56, 6)` accent fill, never `rgb(36, 21, 11)` black fill), category chips, `<ins>` / `<del>` with `sr-only` boundaries, collapsed unchanged ingredients (`… N unchanged`), variant diff rendering, fixed `4/3` photo diff thumbnails (with meaningful `alt` text and `0px` shift), `<= 0.5px` dialog height shift across revision switches, and paste guard blocking image overwrite while History dialog or comment popover is open.
  4. **Draft-Safe Restore (without draft AND with active draft):**
     - Restore older version when clean → immediate load into editor with `Discard` active, `saveComment` pre-filled (`"Restored from ..."`), `.comment-dot` visible, polite live announcement populated.
     - Re-open History while dirty → select Rev 0 (`Current`), verify `Restore` is enabled → click `Restore` → inline `Replace draft?` + `Replace` (`btn-danger`) + `Cancel` appear with `<= 0.5px` footer shift and `Cancel` focused → switch to Rev 1 and verify confirmation resets → `Restore` → `Cancel` returns focus to `Restore` → `Restore` → `Replace` → `Save with note`.
  5. **Mobile Viewports (`390×844`, `320×568` Reflow, `667×375` Short Landscape):**
     - `390×844` & `320×568`: zero horizontal overflow (`scrollWidth <= clientWidth`), `.ed-actions` buttons `>= 44px` touch height (icon buttons `>= 44×44px`), no title/button overlap, History mobile master/detail + `← Versions` focus handoff, single-row `Replace draft?` confirmation without overflow.
     - `667×375` landscape: scrollable diff area remains `>= 150px` tall even with a long comment.
  6. **Zero pageerror / console errors** across every scenario.

- [ ] **Step 2: Run full test, build, E2E, and LOC verification**
  Run:
  - `pnpm check`
  - `pnpm vitest run`
  - `pnpm build`
  - `pnpm e2e:test tests/e2e/recipe-history.spec.ts tests/e2e/ui-refinements.spec.ts tests/e2e/recipe-variants.spec.ts tests/e2e/recipe-import.spec.ts tests/e2e/modal-focus.spec.ts`
  - `pnpm e2e:test` (entire E2E suite)
  - Verify every created/modified non-test source file is strictly `<= 350 LOC`.

- [ ] **Step 3: Real-browser Chrome DevTools MCP audit**
  Start preview server and inspect live desktop (`1280×900`) and mobile (`390×844`) views via Chrome DevTools MCP: audit accessibility tree, keyboard navigation, focus states, contrast, anchor positioning, layout stability, and performance.

- [ ] **Step 4: Commit E2E tests**
  ```bash
  git add tests/e2e/recipe-history.spec.ts
  git commit -m "test(e2e): add Playwright end-to-end suite for recipe change history and split save"
  ```
