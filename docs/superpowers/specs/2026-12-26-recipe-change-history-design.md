# Recipe Change History & Split Save with Comment — Design Specification

**Date:** 2026-12-26
**Status:** Hardened after independent Development & UX/Accessibility reviews
**Scope:** Embedded snapshot-based change history on `RecipeRecord`, split Save button with an anchor-positioned optional comment popover in the Recipe Editor, editor-scoped History modal dialog with semantic diffs and draft-safe Restore, bidirectional P2P sync / `.recipebook` backup merging, historical image retention, and history stripping on `.mizerecipe` sharing.

---

## 1. Overview & Goals

Give Mize users full visibility into how their recipes evolve over time without cluttering the Recipe Detail view:

1. **Split Save button with anchor-positioned comment popover:** In the Recipe Editor header, replace the plain `Save` button with a visually unified split button: `[ Save | <comment icon> ]`. Clicking **Save** saves immediately; clicking the **comment icon** opens a native top-layer popover anchored directly beneath the button where the user can type an optional change note and click **Save with note** (or press `Ctrl/Cmd + Enter`). If the user drafts a note and light-dismisses the popover to verify a step, a crisp indicator stays on the comment button and clicking header **Save** preserves that note rather than silently dropping it.
2. **Editor-only History access:** Place a **History** button in the Recipe Editor header (only when editing an existing recipe) so `RecipeHeroActions` on Recipe Detail stays uncluttered.
3. **Full timeline, semantic visual diffs, and draft-safe Restore:** Clicking **History** opens a wide modal `<dialog>` over the editor showing a reverse-chronological timeline of saves (timestamp, optional comment, concise change category chips), a detailed semantic diff against the previous revision (metadata, photo, equipment, ingredients, word-level procedure diff, times, optional/make-ahead flags, sub-recipes with variant/scale, and variants with override/inserted-step diffs), and a **Restore** action that loads any previous revision into the editor as an active unsaved draft so the user can inspect, tweak, and save (with a pre-filled editable/clearable note).
4. **Seamless sync & private sharing:** History embeds directly on `RecipeRecord` (no IndexedDB schema migration and no sync protocol version bump), converges bidirectionally across P2P sync via a backwards-compatible optional `SyncIndex.recipeHistory` digest, retains historical photo blobs against orphan pruning, and is stripped when exporting a single `.mizerecipe` share file or tombstoning a deleted recipe.
5. **Platform-native, accessible, zero-shift UI:** Follows `modern-web-guidance` (`viewport-aware-dropdowns`, `dialog`), WCAG 2.1/2.2 AA, Mize's 1970s Band & Spine palette, `.agents/rules/ui-no-black-buttons.md`, `ui-layout-stability` (`0px` interaction shift), `ui-show-dont-tell`, and the hard `<= 350` LOC source file cap.

### Explicit Non-Goals
- **History button on Recipe Detail view:** Intentionally excluded to keep `RecipeHeroActions` uncluttered.
- **Per-revision branching / editing past comments:** History is an append-only timeline of saved snapshots; restoring loads a snapshot into the editor to be saved as a new revision.
- **Tracking quick-toggle metadata (`rating`, `favorite`):** Star ratings and favorites happen outside the editor and do not create history entries.
- **Standalone comment-only notes on unmodified recipes:** Both halves of the split Save button share `canSave` (a half-disabled split button is avoided). The `'Note'` diff category still cleanly handles dirty-then-reverted drafts saved with a note and synced comment-only revisions.
- **Storing history in `RecipeDraftRecord`:** Drafts only represent the active unsaved edit buffer; committed history lives on `RecipeRecord`.

---

## 2. Data Model & Revision Lifecycle

### 2.1 Snapshot & Revision Types (`src/lib/types.ts`)

```ts
export interface RecipeSnapshot {
  name: string;
  source: string;
  yield: YieldSpec;
  difficulty: Difficulty;
  equipment: string[];
  imageHash?: string;
  groups: RecipeGroup[];
  variants?: RecipeVariant[];
}

export interface RecipeRevision {
  /** Safe ID matching /^[a-z0-9-]+$/i (<= 128 chars): UUID v4 or deterministic baseline ID. */
  id: string;
  /** Epoch milliseconds when this revision was saved. */
  savedAt: number;
  /** Optional trimmed save comment (omitted when empty; max 500 chars). */
  comment?: string;
  /** Full editable recipe content at the time of save. */
  snapshot: RecipeSnapshot;
}

// On RecipeRecord:
history?: RecipeRevision[]; // newest-first, capped at 50 entries

// On SyncIndex (optional v1 extension; older peers ignore unknown keys):
recipeHistory?: Record<string, string>; // recipeId -> deterministic digest of revision IDs
```

- `MAX_RECIPE_HISTORY = 50`
- `MAX_REVISION_COMMENT_LENGTH = 500`
- No IndexedDB schema bump (`DB_VERSION` remains `4`).

### 2.2 Pure Revision Lifecycle (`src/lib/recipe/history.ts`)

All cloning inside `history.ts` MUST use `clonePlain` (`JSON.parse(JSON.stringify(value))`) — **never** bare `structuredClone` — because callers may pass Svelte 5 `$state` proxy objects (which throw `DataCloneError` in `structuredClone`).

```ts
export const MAX_RECIPE_HISTORY = 50;
export const MAX_REVISION_COMMENT_LENGTH = 500;

export function makeBaselineRevisionId(recipeId: string, updatedAt: number): string;
export function extractRecipeSnapshot(recipe: RecipeRecord): RecipeSnapshot;
export function normalizeRevisionComment(raw?: string): string | undefined;
export function canonicalizeSnapshot(snapshot: RecipeSnapshot): unknown;
export function snapshotsEqual(a: RecipeSnapshot, b: RecipeSnapshot): boolean;
export function computeHistoryDigest(history?: readonly RecipeRevision[]): string;
export function effectiveHistoryForMerge(recipe: RecipeRecord): RecipeRevision[];
export function mergeRecipeHistory(
  primary?: readonly RecipeRevision[],
  secondary?: readonly RecipeRevision[],
): RecipeRevision[] | undefined;
export function recordRecipeRevision(
  existing: RecipeRecord | undefined,
  next: RecipeRecord,
  options?: { comment?: string; now?: number },
): { record: RecipeRecord; changed: boolean };
export function getDisplayHistory(recipe: RecipeRecord): RecipeRevision[];
```

**Deterministic rules for `recordRecipeRevision(existing, next, options)`:**
1. Normalize `comment = normalizeRevisionComment(options?.comment)` (normalize `\r\n` → `\n`, trim, clamp to `MAX_REVISION_COMMENT_LENGTH`, return `undefined` if empty).
2. Extract `nextSnapshot = extractRecipeSnapshot(next)` (plain deep clone omitting empty `variants` and undefined `imageHash`).
3. Build prior history base (only when `existing && !existing.deletedAt`):
   - **New recipe (`!existing || existing.deletedAt`):** `prior = []`.
   - **Existing recipe with `existing.history?.length > 0`:** `prior = clonePlain(existing.history)`. If `!snapshotsEqual(prior[0].snapshot, extractRecipeSnapshot(existing))` (e.g., modified by an older peer build), prepend a deterministic baseline revision `{ id: makeBaselineRevisionId(existing.id, existing.updatedAt), savedAt: existing.updatedAt, snapshot: extractRecipeSnapshot(existing) }` first so no state is ever lost.
   - **Legacy recipe (`existing` exists, `!existing.history?.length`):** Seed deterministic baseline:
     `prior = [{ id: makeBaselineRevisionId(existing.id, existing.updatedAt), savedAt: existing.updatedAt, snapshot: extractRecipeSnapshot(existing) }]`
     where `makeBaselineRevisionId(id, ts)` returns `` `baseline-${id}-${Math.floor(ts)}` `` (safe under `isSafeId`; identical across offline devices so concurrent legacy upgrades deduplicate cleanly).
4. **No-op save detection:**
   - If `existing && !existing.deletedAt && prior.length > 0 && snapshotsEqual(prior[0].snapshot, nextSnapshot) && !comment`:
     - Return `{ record: { ...clonePlain(existing), history: existing.history }, changed: false }` — **do NOT bump `updatedAt`**, preventing spurious library sort jumps and P2P sync churn.
5. **Recording a new revision:**
   - Compute strictly monotonic timestamp:
     `savedAt = Math.max(options?.now ?? Date.now(), (existing?.updatedAt ?? 0) + 1, (prior[0]?.savedAt ?? 0) + 1)`.
   - Prepend `{ id: crypto.randomUUID(), savedAt, ...(comment ? { comment } : {}), snapshot: nextSnapshot }` and slice to `MAX_RECIPE_HISTORY`.
   - Return `{ record: { ...clonePlain(next), updatedAt: savedAt, history: nextHistory }, changed: true }`.
6. **`saveRecipe` wiring (`src/lib/state/cookbook.svelte.ts`):**
   - `saveRecipe(recipe: RecipeRecord, options?: { comment?: string }): Promise<void>` loads the authoritative `const existing = await database.getRecipe(plain.id)` directly from IndexedDB.
   - If `existing && !existing.deletedAt`, preserves `existing.rating` and `existing.favorite` on `plain` so stale drafts or restored snapshots never regress star ratings/favorites toggled outside the editor.
   - Calls `const { record, changed } = recordRecipeRevision(existing, plain, { comment: options?.comment })`.
   - Never overwrites `record.updatedAt = Date.now()` afterward!
   - If `changed` (or `!existing`), persists `database.putRecipe(record)`, reloads cookbook, and runs `pruneRecipeReferences`. If `!changed`, skips redundant IDB writes (draft is still cleared by `commitRecipeSave`).
- **Non-editor mutations & Proxy efficiency (`cookbook.svelte.ts`, `operations.ts`):**
  - `updateRecipeMeta` (`rating`, `favorite`) preserves `existing.history` intact without appending a revision and without deep-cloning all 50 snapshots (shallow-copy top-level record while keeping plain `history` array).
  - Convert `cookbook` to a Svelte 5 `CookbookState` class storing `recipes = $state.raw<RecipeRecord[]>([])` and `imageUrls = $state.raw<Record<string, string>>({})` so Svelte 5 does not recursively wrap 50-revision histories in deep Proxies.
  - `deleteRecipe` (`src/lib/db/operations.ts`) strips `history` when writing a tombstone (`deletedAt`) so deleted recipes do not bloat IDB or sync payloads with 50 dead snapshots.
8. **`getDisplayHistory(recipe)`:** Returns `recipe.history` when non-empty; for legacy recipes without `history`, returns a single synthetic entry `[{ id: makeBaselineRevisionId(recipe.id, recipe.updatedAt), savedAt: recipe.updatedAt, snapshot: extractRecipeSnapshot(recipe) }]`.

### 2.3 Canonical Snapshot Projection (`canonicalizeSnapshot` & `snapshotsEqual`)
Shared explicit typed projection used by both `snapshotsEqual` and `history-diff.ts` so they **never disagree** (zero false-positive `'Note'` revisions):
- Normalizes `name.trim()`, `source.trim()`, `difficulty`, `imageHash ?? ''`.
- Normalizes `yield`: `{ min, max: yield.max ?? null, unit: yield.unit.trim() }`.
- Normalizes `equipment`: case-insensitively deduplicated and sorted canonically (matching `equipmentDiff`'s set semantics so pure equipment reordering never creates an empty `'Note'` revision).
- Normalizes `groups` (in order) and `variants` (in order):
  - Excludes `ingredient.id` in **both** base `groups` AND `variant.overrides` / `variant.insertedGroups` (comparing normalized `raw`, `name`, `amount`, `unit`, `prep`, `canonicalKey`, `scalable`, and `alternatives`).
  - Normalizes `title` (`(g.title ?? '').trim()`), `optional` (`Boolean(g.optional)`), `procedure` (normalize `\r\n` → `\n` and trim trailing whitespace per line & trailing blank lines).
  - Normalizes `times` to effective `{ active, inactive, rest }` spans only (ignoring UI-only `manual` / `manualFields`).
  - Normalizes `makeAhead` (`daysAhead ?? null`, `(note ?? '').trim()`).
  - Normalizes `subRecipe` (`{ recipeId, variantId: variantId ?? '', scale: scale ?? 1 }`).
- In `buildRecipeRecordForSave` (`src/lib/state/recipe-editor-io.ts`), when all groups are empty (`survivingGroups.length === 0`), preserve `rawGroups[0]?.id` on the fallback empty group instead of generating a new random UUID every save.

---

## 3. Sync, Backup, Media Retention & Sharing

### 3.1 Defensive Sanitization (`src/lib/sync/validate-recipe.ts` + `validate-recipe-history.ts`)
- Tighten `isSafeId` (`src/lib/recipe/variants.ts`): require `typeof v === 'string' && v.length > 0 && v.length <= 128 && SAFE_ID_RE.test(v) && !Object.hasOwn(Object.prototype, v)` so prototype keys (`"constructor"`, `"toString"`) and oversized IDs are rejected everywhere.
- Add strict runtime sanitizers in `src/lib/sync/validate-recipe.ts` (reused by both live recipes and history snapshots so malformed `.recipebook` files can never crash diffing or rendering):
  - `sanitizeIngredient(raw, depth = 0)` — validates `id`, `raw`, `name`, `canonicalKey`, `scalable`, optional `amount`/`unit`/`prep`, and `alternatives` (max depth `1`).
  - `sanitizeGroupTimes(raw)` — validates optional `active`/`inactive`/`rest` `TimeSpan` objects (`minMinutes >= 0`, optional `maxMinutes >= minMinutes`) and boolean `manual`/`manualFields`.
  - `sanitizeMakeAhead(raw)` — validates optional finite `daysAhead >= 0` and string `note`.
  - `sanitizeYield(raw)` — requires finite `min > 0`, drops invalid `max` (`<= min` or non-finite), defaults missing/empty `unit` to `'servings'`.
  - `sanitizeDifficulty(raw)` — `'easy' | 'medium' | 'hard'`, defaulting to `'medium'`.
- `sanitizeRecipeHistory(raw)` in `src/lib/sync/validate-recipe-history.ts`:
  - Returns `undefined` if `!Array.isArray(raw)`.
  - Pre-filters entries with valid `isSafeId(id)` and finite `savedAt > 0`, deduplicates by `id`, sorts newest-first (`b.savedAt - a.savedAt || b.id.localeCompare(a.id)`), and scans at most the top `MAX_RECIPE_HISTORY * 2` candidates before deep-sanitizing up to `MAX_RECIPE_HISTORY` valid snapshots (preventing DoS on huge malicious arrays).
  - Inside each `snapshot`, sanitizes `name`, `source`, `yield`, `difficulty`, `equipment`, optional `imageHash`, deduplicates `groups` by `id` (via `sanitizeGroup`), and deduplicates `variants` by `id` (via `sanitizeVariant`).
  - Drops invalid revisions individually without invalidating the parent `RecipeRecord`.
- In `sanitizeRecipe`, **always** `delete copy.history` whenever `sanitizeRecipeHistory(value.history)` returns `undefined` or empty (so malformed non-array `history` never leaks onto a record).

### 3.2 Bidirectional P2P Sync & Archive Merge (`src/lib/sync/archive.ts`, `src/lib/db/maintenance.ts`)
- **History digest in `SyncIndex` (`archive.ts`):**
  - `computeHistoryDigest(history)` produces a compact deterministic 16-hex-char digest over the sorted revision IDs (two independent 32-bit FNV-1a hashes, synchronous, zero dependencies).
  - `buildIndex(...)` **always** populates optional `recipeHistory: Record<string, string>` (even `{}`) so history-capable peers with no history yet are distinguished from legacy v1 peers (`recipeHistory === undefined`). Older v1 peers ignore this unknown field cleanly.
  - `computeDelta(...)` includes a recipe `r` if:
    1. `!(typeof at === 'number' && at >= r.updatedAt)` (standard LWW), **OR**
    2. `!r.deletedAt && peerHistory !== undefined && r.history?.length > 0 && peerHistory[r.id] !== computeHistoryDigest(r.history)`.
  - This guarantees **exact bidirectional history convergence in a single P2P sync** when two devices edit offline, and keeps historical photos synchronized with the revisions that reference them (eliminating orphan-image pruning races).
- **Archive & P2P merge (`maintenance.ts` `mergeArchive`):**
  - When `!existing`: store `incoming` verbatim (don't inflate single-device legacy imports).
  - When both `existing` and `incoming` exist:
    - Determine `winner` (`incoming.updatedAt > existing.updatedAt ? incoming : existing`) and `loser`.
    - If `winner.deletedAt`: tombstone wins (`delete winner.history`), persist if `incoming` won.
    - If `!winner.deletedAt`:
      - Only compute `mergedHistory` when **at least one side already has history** (`Boolean(existing.history?.length || incoming.history?.length)`), keeping legacy-vs-legacy LWW merges untouched. When merging history, union `effectiveHistoryForMerge(winner)` (primary, breaking equal-`savedAt` ties in favor of `winner`) and `effectiveHistoryForMerge(loser)` via `mergeRecipeHistory` (ensuring the live `winner` snapshot is always represented at `history[0]` even when `winner` came from an older build without `history`).
      - Persist if `incoming` won LWW **or** `mergedHistory` adds revision IDs not already in `existing.history` (keeping `winner.updatedAt` unchanged so LWW ordering stays stable).
- **Historical image sync & orphan pruning:**
  - `computeDelta` collects `r.imageHash` and every `rev.snapshot.imageHash` across non-deleted recipes into `referenced`.
  - `pruneOrphanImages` keeps `r.imageHash` and every `rev.snapshot.imageHash` across non-deleted recipes (plus `d.imageHash` on drafts).
- **Single-recipe sharing (`src/lib/recipe/pack.ts`):**
  - `packSingleRecipe` strips `history` alongside `deletedAt` (`const { deletedAt: _d, history: _h, ...cleanRecipe } = recipe;`) so `.mizerecipe` files stay small and private.

---

## 4. Split Save Button & Anchor-Positioned Comment Popover

### 4.1 Responsive Editor Header (`RecipeEditorHeader.svelte`)
Action cluster order in `.ed-actions` (left to right):
1. **History button** (rendered only when `showHistory` is `true`, i.e., `Boolean(recipeId)`):
   - `<button type="button" class="btn btn-ghost btn-history" aria-label="Change history" title="Change history" disabled={!canOpenHistory} onclick={onOpenHistory}><Icon name="history" size={16} /><span class="history-label">History</span></button>`
   - `canOpenHistory` is explicitly `Boolean(recipeId && savedRecipe && editor.hydrated && !editor.saving)`.
   - On desktop (`>= 720px`), shows icon + `History` label (unmistakably distinct from Undo/Import/Discard); below `720px`, collapses smoothly to icon-only (matching `Import`'s pattern).
2. **Import button** (existing; collapses to icon-only below `520px`).
3. **Cancel / Discard button** (existing).
4. **Split Save button** (`SplitSaveButton.svelte`).

**Responsive layout & touch-target guarantees (fixing 320px/360px/200%-zoom collisions):**
- **Desktop (`> 600px`):** Keeps the inline-reserved masthead title (`ed-reserve` + `bind:offsetWidth={actionsWidth}`), sets `--ed-actions-fallback: 20rem` (matching real measured width so first paint doesn't shift), and sets `.ed-actions` gap to `0.5rem` (`8px`) so `-4px` `::after` hit-target expansions never overlap between adjacent buttons.
- **Mobile (`<= 600px`):** Drops the `position: absolute` / `.ed-reserve` overlay entirely. `.ed-title` flows full-width above a clean right-aligned `.ed-actions` row (`position: static; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin-block-start: var(--space-2);`) where **every** control uses full `min-block-size: 2.75rem` (`44px`) and icon controls use `min-inline-size: 2.75rem` (`44px`) — zero title collision, zero 200% zoom overflow, zero `::after` overlap, true WCAG 2.5.8 / mobile `44×44px` touch targets!

### 4.2 `SplitSaveButton.svelte` Structure, Aesthetics & Interaction Contract
- **Self-contained sizing (no Svelte CSS scoping leakage):** Accepts `--ed-btn-h` CSS custom property from `RecipeEditorHeader` on desktop (`> 600px`) and uses `2.75rem` (`44px`) on mobile (`<= 600px`), matching sibling buttons pixel-for-pixel.
- **Visual design (zero black fills, WCAG 1.4.11 compliant divider):**
  - Inline-flex `.split-save` joining two `btn-primary` halves (`--accent` burnt orange, `--accent-ink` cream):
    - `.split-save-main`: `<button type="submit" class="btn btn-primary split-save-main" disabled={!canSave}>Save</button>` — `border-inline-end: 0; border-radius: var(--radius-md) 0 0 var(--radius-md);`.
    - `.split-save-comment`: `<button type="button" class="btn btn-primary split-save-comment" popovertarget={popoverId} aria-expanded={popoverOpen} disabled={!canSave} aria-label={hasComment ? 'Change note (drafted)' : 'Add change note'} title={hasComment ? 'Edit change note' : 'Add change note'}>` with `<Icon name="comment" size={16} />` and a non-shifting `6px` cream dot (`.comment-dot` with `box-shadow: 0 0 0 1.5px var(--accent)` knockout ring) when `comment.trim().length > 0` (`border-radius: 0 var(--radius-md) var(--radius-md) 0;`).
    - **Crisp divider (`> 4.5:1` non-text contrast):** `border-inline-start: 1.5px solid var(--surface);` on `.split-save-comment`, preserved explicitly on `:hover:not(:disabled)` so hover never erases the seam!
    - **Focus ring elevation:** `.split-save .btn:focus-visible { position: relative; z-index: 2; }` so neither half's focus ring is ever clipped by its sibling.
    - **Hit-target isolation (desktop `> 600px`):** `.split-save-main::after { inset: -8px 0 -8px -4px; }` and `.split-save-comment::after { inset: -8px -4px -8px 0; }`.
- **Attached-note state model (zero silent comment loss):**
  - `saveComment` state is lifted to `RecipeEditorView.svelte` (reset whenever `recipeId` changes, cleared on `Discard` and after a successful save — never cleared on failed save).
  - Clicking header **Save** submits `<form class="editor">` and calls `saveAndNavigate(saveComment)` — if the user drafted a comment and clicked header `Save` (either while the popover was open or after light-dismissing to check a step), their comment is **preserved and saved**, never silently destroyed!
  - Inside the popover, the primary CTA is labeled **`Save with note`** (never a duplicate identical `"Save"` button right beneath header `"Save"`), alongside a compact **`Clear`** ghost button (visible when `comment.length > 0`, reserved slot so `0px` shift) to discard an unwanted note.
- **Anchor-positioned comment popover (`modern-web-guidance: viewport-aware-dropdowns`):**
  - Native `<div id={popoverId} popover="auto" class="save-comment-pop">` paired via `popovertarget={popoverId}` (implicit anchor association; no `role="menu"`, no `aria-haspopup`, **no nested `<form>`**).
  - Styling: `inline-size: min(20rem, calc(100dvw - 1.5rem)); padding: var(--space-3); border: 1.5px solid var(--border-strong); border-radius: var(--radius-md); background: var(--surface); color: var(--ink); box-shadow: var(--shadow-md);`.
  - **Progressive-enhancement Anchor Positioning:**
    ```css
    @supports (position-area: block-end) {
      .save-comment-pop {
        inset: auto;
        margin: 0.4rem 0 0;
        position-area: block-end span-inline-start;
        position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
      }
    }

    @supports not (position-area: block-end) {
      .save-comment-pop {
        margin: calc(var(--mobile-nav-height) + 1rem) auto auto;
      }
    }
    ```
    In unsupported browsers, `inset: auto` is never applied, and top-biased margin prevents mobile virtual keyboards from covering the popover.
  - **Popover contents & keyboard contract:**
    - `<label for={inputId} class="sr-only">Save comment</label>`
    - `<textarea id={inputId} class="field comment-input" rows="2" maxlength={500} placeholder="What changed?" bind:value={comment} onkeydown={handleKeydown}></textarea>`
    - Footer row: inline-start reserved counter slot (shows `{comment.length}/500` in `tabular-nums` `--ink-muted` only when `comment.length >= 400`, `0px` shift) + inline-end `Clear` (`btn-ghost btn-sm`, `visibility: hidden` when empty to avoid shifting `Save with note`) + `Save with note` (`btn-primary btn-sm`, `disabled={!canSave}`).
    - On `ontoggle` (`e.newState === 'open'`): synchronously call `inputEl?.focus({ preventScroll: true })`.
    - Keyboard inside `<textarea>`: guard `if (e.isComposing || e.keyCode === 229) return;`! Bare `Enter` inserts a newline normally (preventing accidental editor exits); `Ctrl/Cmd + Enter` calls `e.preventDefault(); e.stopPropagation(); void submitWithComment();`.
    - If `canSave` transitions to `false` while open, close safely with `if (popoverEl?.matches(':popover-open')) popoverEl.hidePopover()`.

---

## 5. Semantic Diff Engine (`src/lib/recipe/history-diff.ts`)

Pure, zero-DOM diff engine: `diffRecipeSnapshots(prev: RecipeSnapshot | undefined, curr: RecipeSnapshot, recipeMap?: ReadonlyMap<string, RecipeRecord>): RecipeDiffResult`.

```ts
export type DiffCategory =
  | 'Initial'
  | 'Details'
  | 'Photo'
  | 'Equipment'
  | 'Ingredients'
  | 'Steps'
  | 'Variants'
  | 'Note';

export interface TextDiffSegment {
  kind: 'same' | 'add' | 'del';
  text: string;
}

export interface MetaFieldDiff {
  field: 'name' | 'source' | 'yield' | 'difficulty';
  label: string;
  before: string;
  after: string;
}

export interface ListDiff {
  added: string[];
  removed: string[];
}

export interface PhotoDiff {
  kind: 'added' | 'changed' | 'removed';
  beforeHash?: string;
  afterHash?: string;
}

export interface IngredientLineDiff {
  kind: 'same' | 'add' | 'del';
  text: string;
}

export interface StepDiff {
  groupId: string;
  kind: 'added' | 'removed' | 'modified' | 'reordered';
  title: string;
  stepNumberBefore?: number;
  stepNumberAfter?: number;
  titleChange?: { before: string; after: string };
  optionalChange?: { before: boolean; after: boolean };
  makeAheadChange?: { before: string; after: string };
  timesChange?: { before: string; after: string };
  subRecipeChange?: { before: string; after: string };
  ingredientDiffs: IngredientLineDiff[];
  procedureDiff?: TextDiffSegment[];
  addedSnapshot?: RecipeGroup;
  removedSnapshot?: RecipeGroup;
}

export interface VariantDiff {
  variantId: string;
  kind: 'added' | 'removed' | 'modified';
  name: string;
  nameChange?: { before: string; after: string };
  equipmentDiff?: ListDiff;
  skippedChanges: { kind: 'skipped' | 'restored'; stepLabel: string }[];
  stepChanges: StepDiff[]; // structured diffs for added/removed/modified overrides & inserted steps
  anchorChanges: { stepLabel: string; beforeAnchor: string; afterAnchor: string }[];
}

export interface RecipeDiffResult {
  isInitial: boolean;
  categories: DiffCategory[];
  metaChanges: MetaFieldDiff[];
  equipmentDiff?: ListDiff;
  photoDiff?: PhotoDiff;
  stepChanges: StepDiff[];
  variantChanges: VariantDiff[];
}
```

### Key Diff Guarantees
1. **Initial revision (`prev === undefined`):** Returns `{ isInitial: true, categories: ['Initial'], metaChanges: [], stepChanges: [], variantChanges: [] }`. UI renders a clean snapshot summary instead of coloring the whole recipe green.
2. **Metadata:** Uses `scaleYield(snapshot.yield, 1)` from `$lib/nlp` for yield formatting; compares `name`, `source`, `yield`, `difficulty`, `equipment` (case-insensitive set diff matching `canonicalizeSnapshot`), and `imageHash` (`added` / `changed` / `removed`).
3. **Base steps (matched by `group.id`):**
   - Groups only in `curr` → `added`; groups only in `prev` → `removed`.
   - Surviving steps compute minimal moved set via **Longest Increasing Subsequence (LIS)** on old indices so moving Step 1 to the bottom flags only Step 1 (not every untouched step!). Populate `stepNumberBefore` and `stepNumberAfter` on **both** `'reordered'` and `'modified'` steps whenever a step moved!
   - `subRecipe`: compares `(recipeId, variantId ?? '', scale ?? 1)` and formats display labels using `recipeMap` — e.g., `"Pie Crust · Gluten-Free (2×)"`, `"Deleted sub-recipe"`, or `"Pie Crust · Deleted variant"`.
   - `ingredients`: index-based DP LCS over normalized `raw` lines (accurately diffs duplicate lines like `["1 tsp salt", "1 tsp salt"] → ["1 tsp salt"]`).
   - `procedure`: normalized `\r\n` + trailing-whitespace-trimmed word diff where each word token attaches its trailing whitespace (halving token count) and common prefix/suffix tokens are stripped **before** applying the 400-token cap — keeping edits inside 600-word steps crisp and instant.
4. **Variants (matched by `variant.id`):**
   - Added/removed variants shown by name.
   - Modified variants diff `name`, `equipment`, `skippedGroupIds` (resolved to step titles/numbers from `curr.groups`/`prev.groups`, never raw UUIDs), `overrides` (reusing the step diff helper for added/reset/modified base-step overrides!), and `insertedGroups` (matched by `ins.group.id`, tracking content edits and `afterGroupId` anchor moves). Guarantees every variant change that flips `snapshotsEqual` produces a non-empty `VariantDiff`.
5. **Summary categories:** Derived from non-empty diff sections (`Details`, `Photo`, `Equipment`, `Ingredients`, `Steps`, `Variants`), or `['Note']` when snapshots are canonically equal.

---

## 6. Recipe History Dialog & Draft-Safe Restore Flow

### 6.1 Components
- **`src/components/recipe/RecipeHistoryDialog.svelte`** (`<= 350` LOC):
  - Native modal `<dialog closedby="any" aria-labelledby={titleId}>` using `showModalDialog` / `closeModalDialog` / `syncDialogCloseFocus` (`<h1>` title; no manual `role="dialog"`, `aria-modal`, focus trap, or `Esc` handler).
  - Bounded geometry: `inline-size: min(95dvw, 56rem); block-size: min(86dvh, 44rem);` (fixed height on desktop → `0px` dialog resize across revisions).
  - **State reset invariants:** Whenever `open` transitions `false → true`, reset `selectedIndex = 0`, `confirmingRestore = false`, and mobile pane (`mobilePane = revisions.length === 1 ? 'detail' : 'list'`). Whenever `selectedIndex` changes or returning to mobile list view, reset `confirmingRestore = false`.
  - **Two-pane desktop layout (`>= 720px`):**
    - Left pane: `<nav class="hist-rail" aria-label="Saved versions">` (`17rem`, `overflow-y: auto`, `padding: 0.5rem` so Mize's `6px` dual focus ring is never clipped). Contains `<ul>` of `<button type="button" aria-current={selected ? 'true' : undefined}>`:
      - `<time datetime={iso}>{formattedDate}</time>` with decorative `·` wrapped in `<span aria-hidden="true">`.
      - Distinct `Current` badge inline beside the timestamp on index `0` (kept separate from diff category chips).
      - Optional comment preview (up to 2 lines, bold `--ink`).
      - Compact diff category chips styled with `background: var(--surface-bright); border: 1px solid var(--border); color: var(--ink-muted);` (crisp on both default `#faf4e8` and selected `--accent-soft` `#f5dcc7` rows).
      - Selected row: `var(--accent-soft)` fill + `3px solid var(--accent)` inline-start indicator + dark `--ink` text (zero black fills).
    - Right pane: `<section class="hist-detail" aria-label="Version changes">`:
      - Subheader with `<h2>` timestamp heading + optional full comment callout (warm `--surface-subtle` card with `3px solid var(--accent)` inline-start bar).
      - Scrollable diff body (`<RecipeRevisionDiff />`).
      - Polite `sr-only` `role="status"` announcing selected version on selection change.
      - Sticky footer with fixed `min-block-size` (`3.5rem` desktop / `4.25rem` coarse/mobile) so confirmation states cause `0px` vertical shift.
  - **Mobile layout (`< 720px`):**
    - Single-pane master/detail switcher: opens directly to `'detail'` if `revisions.length === 1`, otherwise `'list'`.
    - Selecting a revision moves focus to `← Versions` (via `suppressPointerFocusIfNeeded`); clicking `← Versions` restores focus to the previously selected revision `<button>` (via `suppressPointerFocusIfNeeded`).
- **`src/components/recipe/RecipeRevisionDiff.svelte`** (`<= 350` LOC):
  - Triggers `ensureImageUrl(hash)` inside `$effect` (never inside `$derived` or template expressions) for any historical `imageHash`es displayed.
  - Photo thumbnails reserve fixed geometry (`inline-size: 6rem; aspect-ratio: 4 / 3; background: var(--surface-subtle); border: 1px solid var(--border);`) with an explicit `"Photo unavailable"` text fallback when a blob is missing (`0px` shift).
  - **Accessible high-contrast diffs:**
    - Inline `<ins>`: `background: #d9e8c8; color: #243912; font-weight: var(--font-body-bold-weight); border-block-end: 1.5px solid #3f5d22; text-decoration: none;` wrapped with `<span class="sr-only"> [added: </span>…<span class="sr-only">] </span>`.
    - Inline `<del>`: `background: var(--danger-soft); color: var(--danger); text-decoration: line-through; text-decoration-thickness: 1.5px;` wrapped with `<span class="sr-only"> [removed: </span>…<span class="sr-only">] </span>`.
    - Block-level added/removed rows (ingredients, equipment): visible `+` / `−` marked `aria-hidden="true"` paired with `<span class="sr-only">Added: </span>` / `<span class="sr-only">Removed: </span>`.
    - Unchanged ingredient lines in modified steps are dimmed (`color: var(--ink-muted)`) and runs of > 3 consecutive unchanged lines collapse to a compact `… N unchanged` line (keeping 1 context line on each side of an edit) so small tweaks scan immediately.

### 6.2 Draft-Safe Restore Flow
- **Index `0` when `!hasActiveDraft`:** Footer displays a clear visible muted label `Current version` (no ambiguous disabled button relying on `title`).
- **Index `0` when `hasActiveDraft === true`, OR any older revision (`index > 0`):** Footer shows `Restore` (`btn-accent-soft` or `btn-primary` — use `btn-primary` for clear primary action in footer).
  - **When `!hasActiveDraft`:** Clicking **Restore** immediately restores and closes the dialog.
  - **When `hasActiveDraft`:** Clicking **Restore** swaps the fixed-height footer into inline confirmation (`0px` vertical shift, fits `320px` in a single row):
    - `<span id={confirmMsgId} class="confirm-msg" role="status">Replace draft?</span>`
    - `<button type="button" class="btn btn-danger btn-sm" aria-describedby={confirmMsgId} onclick={confirmRestore}>Replace</button>` (destructive styling matching `Confirm Delete`, placed inline-start of `Cancel` so a double-click on the original right-aligned `Restore` spot lands on safe `Cancel`!).
    - `<button type="button" class="btn btn-ghost btn-sm" bind:this={cancelConfirmBtn} aria-describedby={confirmMsgId} onclick={cancelConfirm}>Cancel</button>` (receives focus via `suppressPointerFocusIfNeeded`; clicking `Cancel` returns focus to `Restore` via `suppressPointerFocusIfNeeded`).
- **Restore execution (`RecipeEditorController.restoreSnapshot` + `RecipeEditorView`):**
  1. `editor.restoreSnapshot(revision.snapshot)`:
     - Calls `this.autosaver.cancel()`, increments `this.loadSeq += 1`, sets `this.hydrated = true`.
     - Loads `fieldsFromSnapshot(snapshot, { rating: this.rating, favorite: this.favorite })` (guarding empty `groups` with `[createEmptyGroup()]`), resolves/preserves `activeVariantId`, bumps `this.revision += 1`, and calls `this.markDirty()`.
     - Verifies `snapshot.imageHash` via `ensureImageUrl(snapshot.imageHash)`: if the blob is genuinely absent from IDB, clears `this.imageHash = undefined` (avoiding saving an invisible phantom hash behind `"Add Photo"`).
  2. `RecipeEditorView` closes `RecipeHistoryDialog`, pre-fills `saveComment` with `` `Restored from ${formatShortRevisionDate(revision.savedAt)}` `` (only when restoring an older revision `index > 0`; empty when restoring index `0`), and updates an `sr-only` `role="status" aria-live="polite"` announcer: `"Loaded version from {formattedDate} as unsaved draft."`.
- **Paste protection (`RecipeEditorView.svelte`):**
  - Update `onWindowPaste` to return early when `importOpen || historyOpen || addVariantOpen || variantSettingsOpen || pickerTarget !== null || e.defaultPrevented`, OR when the paste target is inside `.save-comment-pop:popover-open`.
- **Image preload effect (`RecipeEditorView.svelte`):**
  - Add `$effect(() => { if (editor.imageHash) void ensureImageUrl(editor.imageHash); })`, and update `ensureImageUrl` in `cookbook.svelte.ts` to track `pendingImages: Map<string, Promise<string | undefined>>` so concurrent callers await the same in-flight promise.

---

## 7. Modularity (`<= 350 LOC` Cap) & File Map

| File | Action | Responsibility | Est. LOC |
|---|---|---|---|
| `src/lib/types.ts` | Modify | Add `RecipeSnapshot`, `RecipeRevision`, `RecipeRecord.history`, `SyncIndex.recipeHistory` | ~300 |
| `src/lib/recipe/variants.ts` | Modify | Tighten `isSafeId` (`<= 128` chars, reject `Object.prototype` keys) | ~165 |
| `src/lib/recipe/history.ts` | Create | Snapshot extraction, `canonicalizeSnapshot`, `snapshotsEqual`, `recordRecipeRevision`, `mergeRecipeHistory`, `computeHistoryDigest`, `getDisplayHistory`, `formatRevisionDate` | ~250 |
| `src/lib/recipe/history-diff.ts` | Create | Semantic snapshot diff engine (meta, equipment, photo, LIS step reorder + edits, index-LCS ingredients, trimmed word diff, variant diffs, sub-recipe variant/scale formatting) | ~310 |
| `src/lib/sync/validate-recipe.ts` | Modify | Add `sanitizeIngredient`, `sanitizeGroupTimes`, `sanitizeMakeAhead`, `sanitizeYield`, `sanitizeDifficulty`; wire `sanitizeRecipeHistory` & clean invalid `history` | ~285 |
| `src/lib/sync/validate-recipe-history.ts` | Create | Defensive bounded sanitizer for `RecipeRevision[]` | ~125 |
| `src/lib/db/operations.ts` | Modify | Strip `history` on `deleteRecipe` tombstones | ~210 |
| `src/lib/db/maintenance.ts` | Modify | Union history in `mergeArchive` (with `effectiveHistoryForMerge`); retain historical `imageHash`es in `pruneOrphanImages` | ~170 |
| `src/lib/sync/archive.ts` | Modify | Emit `recipeHistory` digest in `buildIndex`; bidirectional history delta & historical `imageHash`es in `computeDelta` | ~210 |
| `src/lib/recipe/pack.ts` | Modify | Strip `history` in `packSingleRecipe` | ~62 |
| `src/lib/state/cookbook.svelte.ts` | Modify | `$state.raw` for `recipes`, `Map`-based `ensureImageUrl`, `saveRecipe(recipe, { comment })` calling `recordRecipeRevision` against `database.getRecipe`, shallow copy in `updateRecipeMeta` | ~335 |
| `src/lib/state/recipe-editor-io.ts` | Modify | Add `fieldsFromSnapshot`, preserve `rawGroups[0]?.id` on empty-group fallback, pass optional `comment` to `saveRecipe`, absorb `commitSave`/`discardDraft`/`deleteCurrent` helpers | ~280 |
| `src/lib/state/recipe-editor.svelte.ts` | Modify | Add `restoreSnapshot(snapshot)` and `commitSave(comment?)` (staying strictly `<= 330` LOC) | ~325 |
| `src/components/ui/Icon.svelte` | Modify | Add `history` (`history.svg`) and `comment` (`comment.svg`) Material Symbols icons | ~235 |
| `src/components/recipe/SplitSaveButton.svelte` | Create | Self-sized split `[ Save \| Comment ]` button + drafted-note dot + anchor-positioned `popover="auto"` comment field | ~220 |
| `src/components/recipe/RecipeEditorHeader.svelte` | Modify | Add History button, integrate `SplitSaveButton`, desktop `> 600px` reserved layout & mobile `<= 600px` stacked `44px` action row | ~215 |
| `src/components/recipe/RecipeRevisionDiff.svelte` | Create | Accessible semantic diff renderer (high-contrast `<ins>`/`<del>` + SR wrappers, collapsed unchanged ingredients, fixed-box photo thumbs) | ~290 |
| `src/components/recipe/RecipeHistoryDialog.svelte` | Create | Wide modal `<dialog>` two-pane desktop / master-detail mobile timeline + zero-shift `btn-danger` Restore confirmation | ~310 |
| `src/views/RecipeEditorView.svelte` | Modify | Lift `saveComment` state, single `saveAndNavigate(comment)`, History dialog wiring, paste guards, image preload effect, polite restore announcer | ~340 |

---

## 8. Testing & Verification Plan

1. **Unit Tests (`tests/unit/`):**
   - `tests/unit/recipe/history.test.ts`: `extractRecipeSnapshot`, `canonicalizeSnapshot` & `snapshotsEqual` (key order, `ingredient.id` exclusion in both base and variants, `times.manual` ignored, `subRecipe.scale: 1` vs `undefined`, case-insensitive equipment order, newline/trailing-space invariance), `recordRecipeRevision` (new, existing, deterministic legacy baseline seeding, no-op does not bump `updatedAt`, comment-only creates entry, 50-cap, monotonic timestamps, 500-char clamp), `mergeRecipeHistory`, `computeHistoryDigest`, `effectiveHistoryForMerge`, `getDisplayHistory`.
   - `tests/unit/recipe/history-diff.test.ts`: initial revision, meta changes (`scaleYield`), equipment set diff, photo diff, LIS minimal reorder detection + simultaneous reorder & edit, duplicate ingredient LCS, word diff (prefix/suffix strip + >400-token fallback), sub-recipe variant & scale changes, variant override/skip/insert/anchor diffs, comment-only `'Note'` category.
   - `tests/unit/recipe/share.test.ts`: verify `packSingleRecipe` strips `history` while preserving live fields and variants.
   - `tests/unit/sync/validate.test.ts`: `sanitizeRecipe` with valid & malformed `history`, non-array `history` deletion, prototype-key ID rejection, malformed `ingredients`/`times`/`makeAhead`/`yield`, duplicate group/variant dedup inside snapshots, 50-cap & comment clamping.
   - `tests/unit/sync/archive.test.ts` & `tests/integration/db.test.ts`: bidirectional `computeDelta` via `recipeHistory` digest, `mergeArchive` history unioning (both LWW directions + older client without `history` preserving live `history[0]`), `pruneOrphanImages` keeping live historical photos & reclaiming deleted recipe photos, `deleteRecipe` stripping `history` on tombstone, `saveRecipe` preserving `rating`/`favorite` and monotonic `updatedAt`.
2. **E2E & Real-Browser Verification (`tests/e2e/recipe-history.spec.ts` + Chrome DevTools MCP):**
   - Create recipe with comment via split Save button popover (`Save with note` and `Ctrl/Cmd+Enter`); verify popover anchors beneath button with `0px` header shift, IME/Enter newline safety, drafted-note dot persistence across light-dismiss + preservation on header `Save`, and `Clear` button.
   - Edit recipe across multiple revisions (plain Save + commented Save), verify History button appears in Recipe Editor and NOT on Recipe Detail hero.
   - Verify timeline order, `Current` badge, category chips, semantic diffs (`<ins>`/`<del>` SR text, collapsed unchanged ingredients, contrast), and desktop/mobile (`1280×900` and `390×844` + `360×800`) layout stability (`0px` interaction shift via `getBoundingClientRect`), touch target sizes (`>= 44px` on mobile), and zero black button fills.
   - Verify Restore flow both without active draft (immediate load + pre-filled editable note + SR live announcement) and with active draft (zero-shift inline `Replace draft?` confirmation, `Cancel` focus return, `Replace` (`btn-danger`) load into editor, revision switch resets confirmation).
   - Verify zero console/page errors and smooth real-browser performance.
