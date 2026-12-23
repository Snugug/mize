# Offline-First Recipe Web App — Design Specification

**Date:** 2026-12-22
**Status:** Draft for review
**Scope:** Phase 1 full offline-first recipe & meal PWA with browser-only P2P sync; clean schema/interface hooks for Phase 2 on-device meal prep staging.

---

## 1. Overview & Goals

Build an installable, offline-first recipe web application targeting **latest Chrome** and **iOS Safari**. The app centers on grouped, table-based recipes (inspired by `snugug.com/cookbook`) where each step pairs its specific ingredients and amounts alongside the procedure that uses them, with live client-side natural language parsing for ingredients and active/inactive/rest times.

### Core Phase 1 Capabilities
- **Rich Recipe Metadata:** Name, source (text and/or URL), yield (single value or range with unit), difficulty (`easy` | `medium` | `hard`), equipment list, compressed photo, rating (0–5, half-star capable), and favorite flag.
- **Grouped Table Recipes with Live NLP:** Structured step groups pairing ingredients + amounts with their procedure; live deterministic parsing of quantities, units, ingredient names, prep notes, and active/inactive/rest durations.
- **Scaling:** Preset (`0.5×`, `1×`, `1.5×`, `2×`, `3×`), custom multiplier, or target yield scaling with kitchen-friendly fraction formatting and same-family unit promotion.
- **Cook View & Shop View:**
  - *Cook View:* Side-by-side grouped table (stacking cleanly per group on narrow phones), checkable ingredients and step groups, Screen Wake Lock, and progress reset.
  - *Shop View:* Aggregates identical ingredients across all groups at the active scale, sums compatible units, and tracks purchased check-offs.
- **Meals (Active & Planned, Non-Calendar):**
  - Pin one **Current Meal** for one-tap recipe addition from anywhere and fast flipping between active dishes while cooking (each with its own meal-specific scale factor).
  - Create additional planned meals ahead of time, each with a unified, summed shopping list across all included recipes.
- **Browser-Only Multi-Device Sync & Backup:**
  - Direct peer-to-peer WebRTC sync using the exact proven `monsters-and-magic` protocol (Crockford Base32 room code + QR, PBKDF2/HKDF + DTLS-fingerprint-bound HMAC proof, Metered signaling + TURN, two-way index-first chunked delta streaming).
  - Portable `.recipebook` export/import reusing the same validated archive format and non-destructive merge routine.
- **Offline-First & Installable:** Native IndexedDB in a module Worker (zero storage wrapper libraries), precaching Service Worker, full PWA manifest + iOS Safari standalone support.

### Phase 2 Boundary (Out of Scope for Phase 1 Implementation)
- On-device smart meal prep-stage combining (batching shared prep tasks across dishes, interleaving inactive bake/simmer windows, and grouping `"can be done X days ahead"` prep windows).
- Must work cross-browser on **both Chrome and iOS Safari** (cannot depend on Chrome-only Prompt API). Phase 1 preserves clean schema hooks (`makeAhead` on `RecipeGroup`) and an async `PrepPlanner` boundary so Phase 2 defaults to a pure-TS deterministic culinary scheduler with optional future WASM/WebGPU enhancement.

---

## 2. Tech Stack & Architectural Boundaries

- **Frontend:** Svelte 5 + Vite + TypeScript + vanilla CSS (no runtime CSS framework, no IndexedDB wrapper libraries).
- **Package Manager / Tooling:** `pnpm`, Vitest (`unit` + `integration` with `fake-indexeddb`), Playwright E2E, `svelte-check`, Prettier.
- **Modularity Constraint:** Every non-test source file stays `<= 350` lines of code, split into cohesive single-responsibility modules:
  - `src/lib/nlp/` — pure deterministic ingredient parser, time extractor, canonicalizer, scaler, aggregator, and Quick Paste importers.
  - `src/lib/db/` — native IndexedDB schema, connection/transactions, CRUD/merge logic inside a dedicated Web Worker (`worker.ts`), plus typed RPC client (`rpc.ts`, `client.ts`).
  - `src/lib/sync/` — Crockford codes + SVG QR, PBKDF2/HKDF/DTLS proof (`secret.ts`), Metered signaling (`signal.ts`) and TURN lookup (`servers.ts`), WebRTC connection (`connection.ts`), chunked delta transfer (`transfer.ts`), archive pack/validate (`archive.ts`), reactive Svelte 5 session (`session.svelte.ts`).
  - `src/lib/media/` — client-side image resize/compress and SHA-256 hashing.
  - `src/lib/pwa/` — Service Worker registration/update state, Screen Wake Lock helper, storage persistence request.
  - `src/components/` & `src/views/` — UI views and reusable accessible primitives.

---

## 3. Data Model & Native IndexedDB Storage

All persistent state lives in a single native IndexedDB database (`name: 'recipes'`, `version: 1`) accessed through a dedicated module Web Worker over a ~70-line typed `postMessage` RPC channel (mirroring `monsters-and-magic/src/js/workers/idb.ts` and `src/js/rpc.ts`). Handles `onversionchange` (clean close) and `onblocked`. Requests `navigator.storage.persist()` on first write.

### Object Stores

#### 1. `recipes` (`keyPath: 'id'`, indexes: `updatedAt`, `name`, `favorite`, `rating`)
```ts
export interface YieldSpec {
  min: number;
  max?: number;
  unit: string; // e.g. "portions", "sandwiches", "servings"
}

export interface AmountRange {
  min: number;
  max?: number;
}

export interface IngredientItem {
  id: string;              // UUIDv4
  raw: string;             // Original authored line, never lost
  amount?: AmountRange;    // Parsed numeric quantity or range
  unit?: string;           // Canonical unit token ("tbsp", "cup", "g", "lb", "clove", ...)
  name: string;            // Parsed core ingredient name ("unsalted butter")
  prep?: string;           // Parsed modifier/prep note ("melted", "finely chopped")
  canonicalKey: string;    // Normalized merge key ("unsalted butter")
  scalable: boolean;       // False for "to taste", "as needed", etc.
}

export interface TimeSpan {
  minMinutes: number;
  maxMinutes?: number;
}

export interface GroupTimes {
  active?: TimeSpan;
  inactive?: TimeSpan;
  rest?: TimeSpan;
  manual?: boolean;        // True when user manually overrides parsed times
}

export interface MakeAheadSpec {
  daysAhead?: number;      // Phase 2 hook
  note?: string;
}

export interface RecipeGroup {
  id: string;              // UUIDv4
  title?: string;          // Optional phase heading, e.g. "Stock Preparation"
  ingredients: IngredientItem[];
  procedure: string;
  times: GroupTimes;
  makeAhead?: MakeAheadSpec;
}

export interface RecipeRecord {
  id: string;              // UUIDv4
  updatedAt: number;       // Epoch ms (LWW merge clock)
  deletedAt?: number;      // Tombstone for sync deletion propagation
  name: string;
  source: string;          // Free text or URL
  yield: YieldSpec;
  difficulty: 'easy' | 'medium' | 'hard';
  equipment: string[];
  imageHash?: string;      // SHA-256 hex key into `images` store
  rating: number;          // 0..5 in 0.5 increments (0 = unrated)
  favorite: boolean;
  groups: RecipeGroup[];
}
```
Derived totals (`totalActive`, `totalInactive`, `totalRest`) are computed from `groups` on read so they never go stale.

#### 2. `meals` (`keyPath: 'id'`, indexes: `updatedAt`, `isActive`)
```ts
export interface MealRecipeEntry {
  recipeId: string;
  scale: number;           // Meal-scoped scale multiplier; never mutates base recipe
  addedAt: number;
}

export interface MealRecord {
  id: string;              // UUIDv4
  updatedAt: number;       // Epoch ms
  deletedAt?: number;      // Tombstone
  name: string;
  isActive: boolean;       // At most one active "Current Meal" at a time
  items: MealRecipeEntry[];
  checkedShopKeys: string[]; // Canonical keys checked off on this meal's shopping list (synced)
}
```
Shopping lists are strictly derived from the meal's recipes (no ad-hoc non-recipe items in Phase 1). Checking off groceries on a meal updates `updatedAt` so laptop-planned / phone-shopped meals sync naturally.

#### 3. `sessions` (`keyPath: 'key'`, device-local only, not synced)
```ts
export interface CookSessionRecord {
  key: string;             // `recipe:${recipeId}` or `meal:${mealId}:${recipeId}`
  scale: number;
  checkedIngredientIds: string[];
  checkedGroupIds: string[];
  checkedShopKeys: string[]; // For single-recipe Shop View
  updatedAt: number;
}
```

#### 4. `images` (`keyPath: 'hash'`)
```ts
export interface ImageRecord {
  hash: string;            // SHA-256 hex of compressed bytes
  blob: Blob;
  mimeType: string;        // 'image/webp' or 'image/jpeg' fallback
  width: number;
  height: number;
  byteLength: number;
}
```

---

## 4. Deterministic NLP Engine, Scaling & Aggregation

All parsing, scaling, and shopping aggregation run in pure, zero-dependency TypeScript (< 0.3 ms per recipe, zero WASM startup/boundary overhead, identical behavior in Chrome and iOS Safari).

### Ingredient Line Parser (`src/lib/nlp/ingredients.ts`)
- Parses leading quantities: Unicode fractions (`½`, `⅓`, `⅔`, `¼`, `¾`, `⅛`, `⅜`, `⅝`, `⅞`), ASCII mixed fractions (`1 1/2`, `3/4`), decimals (`1.5`), and ranges (`1.5–2`, `6-8`).
- Recognizes parenthetical package sizes (`2 (1.5–2 lb) live Maine lobsters`, `1 (14 oz) can diced tomatoes`) and non-scalable qualifiers (`to taste`, `as needed`, `pinch`, `optional`).
- Normalizes unit aliases (`tbsp`/`T`/`tablespoons` → `tbsp`, `tsp`/`t`/`teaspoons` → `tsp`, `c`/`cups` → `cup`, `oz`/`ounces` → `oz`, `lb`/`lbs`/`pounds` → `lb`, `g`/`grams` → `g`, `kg`, `ml`, `l`, `cloves`/`clove` → `clove`, etc.).
- Splits prep/modifier notes after commas or trailing parentheses (`unsalted butter, melted` → `name: "unsalted butter"`, `prep: "melted"`).
- Generates `canonicalKey`: lowercases, trims punctuation, singularizes common culinary plurals (`eggs` → `egg`, `onions` → `onion`, `mushrooms` → `mushroom`, `cloves` → `clove`, `tomatoes` → `tomato`), and strips leading/trailing prep adjectives (`melted`, `softened`, `minced`, `finely chopped`, `shredded`, `lightly beaten`, `room temperature`, `freshly ground`, `sliced`, `diced`, `cubed`) so repeated uses of the same ingredient across groups merge reliably.

### Procedure Time Extractor (`src/lib/nlp/times.ts`)
- Recognizes explicit inline annotations first (e.g., `Active: 5 min | Inactive: 20–25 min | Rest: 10 min`), which take precedence over heuristic extraction.
- Extracts duration spans (`15 minutes`, `50–60 min`, `1 hour 40 minutes`, `1½ hrs`, `15 seconds`) and classifies each span using surrounding culinary cue verbs:
  - **Active:** sauté, stir, whisk, swirl, chop, mince, beat, fold, toss, knead, mix, sear, brown, whisk until, cook until fragrant.
  - **Inactive:** bake, simmer, boil, roast, braise, steam, chill, freeze, marinate, proof, rise, steep.
  - **Rest:** rest, cool, let sit, let stand, stand before.
- Sums multiple durations within the same bucket per group (`{ minMinutes, maxMinutes }`).
- In the editor, parsed times render as clickable pills; editing a pill sets `times.manual = true` so subsequent text edits never overwrite the user's explicit adjustment (with a one-click reset to auto-parse).

### Scaling Engine (`src/lib/nlp/scale.ts`)
- Multiplies `amount.min` / `amount.max` and `yield.min` / `yield.max` by `scale` (skipping `scalable: false` items).
- Formats US volume and count quantities with clean kitchen fractions (snapping to nearest `⅛`, `¼`, `⅓`, `½`, `⅔`, `¾` within tight tolerance) and metric/weight values with clean rounding (`175 g`, `1.5 lb`).
- Applies same-family unit promotion when clean (e.g., `3 tsp` → `1 tbsp`, `4 tbsp` → `¼ cup`, `16 oz` → `1 lb`, `1000 g` → `1 kg`, `1000 ml` → `1 l`), never converting across weight↔volume.

### Ingredient Aggregation (`src/lib/nlp/aggregate.ts`)
- Groups scaled `IngredientItem`s across a single recipe (Shop View) or across all recipes in a Meal (Meal Shop View) by `canonicalKey`.
- Within each group, sums compatible units in the same family:
  - US volume (`tsp`, `tbsp`, `fl oz`, `cup`, `pt`, `qt`, `gal`)
  - Metric volume (`ml`, `l`)
  - US weight (`oz`, `lb`)
  - Metric weight (`g`, `kg`)
  - Matching count/unitless units (`clove`, `egg`, `can`, unitless)
- Incompatible units for the same ingredient stay combined on one row as distinct segments (e.g., `200 g + 1 cup`) rather than guessing density or dropping amounts.
- Each aggregated row preserves source recipe labels (`sources: string[]`) for Meal Shop View attribution.

### Quick Paste / Import (`src/lib/nlp/import.ts`)
- Single lightweight parser accepting:
  1. Schema.org `application/ld+json` Recipe JSON (`recipeIngredient`, `recipeInstructions`, `recipeYield`, `name`, `prepTime`/`cookTime`).
  2. Markdown tables (2- or 3-column `| Ingredient | Amount | Procedure |` or `| Ingredients | Procedure |` with grouped rows).
  3. Plain pasted recipe text (ingredients block + numbered/paragraphed steps).
- Always populates the structured Recipe Editor for quick review before saving.

---

## 5. P2P Sync & `.recipebook` Backup

### Direct Adaptation of `monsters-and-magic/src/js/sync/`
Reuses the exact Metered project credentials from `monsters-and-magic` (isolated from `monsters-and-magic` rooms via our own PBKDF2 salt and realm prefix):
- **Signaling:** `@metered-ca/realtime` `SignallingClient` with publishable key `pk_live_1ff7035630e4a4b14b0d2a37a859b7efb8bffca6`.
- **STUN/TURN:** `https://magicmonster.metered.live/api/v1/turn/credentials?apiKey=705b1138d594ba222e95f2962f2b93da8e90` (10 s fetch timeout, `cache: 'no-store'`).
- **Room Code (`code.ts`):** 8-char Crockford Base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), typo-normalized (`I/L → 1`, `O → 0`), 10-minute host expiry, plus a client-generated inline SVG QR code encoding `${location.origin}${location.pathname}#/sync/${code}` so scanning with the native iOS/Android Camera opens the app and auto-connects (zero camera-scanner JS libraries needed).
- **Cryptographic Binding (`secret.ts`):**
  - PBKDF2-SHA256 (`600,000` iterations, salt `'recipes-sync-v1'`) → HKDF-SHA256 expanding separate `recipes:room` (160-bit hex channel name) and `recipes:proof` (256-bit HMAC-SHA256 key), with small hex/base64 helpers (using native `Uint8Array.prototype.toHex`/`toBase64` with fallback).
  - Mutual `prove`/`check` signs `${localFingerprint}|${remoteFingerprint}` extracted from SDP `a=fingerprint:` lines (throwing if missing or ambiguous).
- **Connection & Transfer (`connection.ts`, `transfer.ts`, `queue.ts`):**
  - Host calls `attend(room)` (reconnecting on transient signaling drops, accepting first peer); joiner calls `offer(room)` (30 s wait timeout).
  - Over one `RTCDataChannel`, both peers run `vouch` (mutual DTLS-bound proof verification), then exchange a unified JSON index:
    ```ts
    interface SyncIndex {
      version: 1;
      recipes: Record<string, number>; // id -> updatedAt (includes tombstones)
      meals: Record<string, number>;   // id -> updatedAt (includes tombstones)
      images: string[];                // SHA-256 hashes already held locally
    }
    ```
  - Each peer builds a delta archive containing only recipes/meals the other peer lacks or holds an older `updatedAt` for, plus only referenced image blobs whose hashes are absent from the peer's `images` list.
  - Streams archive in 16 KB `ArrayBuffer` chunks with `HIGH = 1 MB` backpressure (`bufferedAmountLowThreshold = 256 KB`), validates incoming records strictly, merges into IndexedDB in the Worker (LWW by `updatedAt`, enforcing single active meal invariant after merge), sends `ack`, and resolves once both sides have merged and acknowledged.

### Portable `.recipebook` Export & Import (`archive.ts`)
- Reuses the exact same versioned JSON archive schema (with base64-encoded image blobs) and Worker `merge` routine (non-destructive: keeps every record either side has, newest `updatedAt` wins).
- **Export:** Uses `navigator.share({ files: [file] })` when supported (iOS Safari Share Sheet → AirDrop, iCloud Drive, Files), falling back to `<a download="cookbook-YYYY-MM-DD.recipebook">` on desktop Chrome.
- **Import:** `<input type="file" accept=".recipebook,application/json">` validates schema and merges cleanly with a summary toast (`Imported X recipes, Y meals`).

---

## 6. Offline-First PWA, iOS Safari & Media Pipeline

- **Service Worker:** Vite PWA precache manifest caches all build outputs (HTML, JS, CSS, Worker bundles, icons, fonts) so cold offline launches work reliably in both Chrome and iOS Safari. Non-blocking update toast offers one-tap reload when a new version installs.
- **Installability:** Standard `manifest.webmanifest` (`display: "standalone"`, `192×192`, `512×512`, and maskable icons) + iOS metadata (`apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-touch-icon`, `viewport-fit=cover`). Safe-area insets (`env(safe-area-inset-top/bottom/left/right)`) ensure headers and bottom navigation never collide with iOS notches or the home indicator.
- **Screen Wake Lock:** Cook View requests `navigator.wakeLock.request('screen')` when toggled on (works in Chrome & iOS Safari 16.4+), automatically re-acquiring on `visibilitychange` when returning to the tab and releasing when leaving Cook View.
- **Image Pipeline (`src/lib/media/image.ts`):** Resizes uploaded or camera-captured photos via `createImageBitmap` + `<canvas>` to max 1200 px on the longest edge, encodes as `image/webp` at quality `0.82` (falling back cleanly to `image/jpeg` if canvas WebP encoding returns PNG on an older engine), computes SHA-256 via `crypto.subtle.digest`, and stores deduplicated blobs in IndexedDB `images`.

---

## 7. UI Architecture, Views & Standards

### Cross-Cutting UI Rules
- **Show, Don't Tell:** No instructional blurbs or helper prose on-screen. Use concise labels, clear hierarchy, and crisp icon buttons with `title` + `aria-label`.
- **Zero Layout Shift:** Transparent borders / `outline` for focus/hover/active states, `font-variant-numeric: tabular-nums` on scaled quantities and times, fixed/reserved slot sizing for check-off indicators and inline edits.
- **WCAG 2.1/2.2 AA & Modern Web Primitives:**
  - Semantic grouped `<table>` (`<thead>`, `<tbody>`, `<th>`, `role="region"`, `tabindex="0"`) with `@container (width < 600px)` stacked mobile transformation (`modern-web-guidance: responsive-table`).
  - Native `<input type="range" class="rating">` for interactive star ratings and `<meter class="rating">` for read-only card ratings, with Safari progressive fallback for CSS typed `attr()` (`modern-web-guidance: rating`).
  - Native `<dialog>` for Sync, Quick Paste, and Add-to-Meal modals (`modern-web-guidance: dialog`).
  - Native `<input type="checkbox">` for check-offs with 44×44 px touch targets on mobile.
  - Light and dark color schemes (`color-scheme: light dark`, `light-dark()`) meeting AA contrast, plus `forced-colors` and `prefers-reduced-motion` support.

### Views & Navigation (Hash-Routed for Zero-Config Static Hosting)
- **Shell Navigation:** Top bar on desktop / bottom tab bar on mobile (`Recipes`, `Current Meal` with count badge, `Meals`) + `Sync` icon button.
- **1. Recipes Library (`#/`):** Instant client-side search (name, ingredients, equipment, source), filter pills (Favorites, Difficulty, Min Rating), sort selector (Recent, Name, Rating), `+ New` button, responsive card grid with quick **"+ Meal"** toggle on each card. Clean empty state offers `+ New Recipe`, `Quick Paste`, and `Sync / Import`.
- **2. Recipe View (`#/recipe/:id`):**
  - Header: image, title, source (external link when URL), interactive star rating, favorite toggle, equipment chips, difficulty, scaled yield, total Active / Inactive / Rest times, **"+ Meal"**, **Edit**, and **Scale bar** (`0.5×`, `1×`, `1.5×`, `2×`, custom / target yield).
  - **Cook | Shop** segmented tabs:
    - *Cook:* Grouped recipe table with checkable ingredient rows and checkable step groups, per-group Active/Inactive/Rest pills, Wake Lock toggle, and Reset.
    - *Shop:* Aggregated, summed ingredient list at the active scale with purchase checkboxes and Reset.
- **3. Structured Recipe Editor (`#/recipe/new`, `#/recipe/:id/edit`):**
  - Metadata inputs + photo picker/camera upload + equipment tag editor + **Quick Paste** dialog trigger.
  - Reorderable step groups: optional title, multi-line Ingredients textarea with live parsed preview chips, Procedure textarea with live auto-parsed Active/Inactive/Rest pills (clickable to override/lock).
- **4. Meals (`#/meals`, `#/meal/:id`):**
  - Active Meal highlighted at top + Planned Meals list + `+ New Meal`.
  - Inside a Meal: inline-editable name, **"Set Active"** toggle, recipe picker, per-recipe scale controls, and **Cook | Shop** mode switch:
    - *Cook:* Horizontal recipe switcher strip (`Dressing · 2×`, `Mac & Cheese · 1×`, ...) flipping seamlessly between full Cook Views while preserving each recipe's check-off progress.
    - *Shop:* Combined, summed shopping list across all meal recipes (respecting each recipe's scale) with recipe attribution chips and synced purchase check-offs.
- **5. Sync & Backup Dialog (`#/sync/:code` auto-connect supported):**
  - Room code display + scannable deep-link SVG QR code, input form to connect to another device's code, live status (`Waiting → Finding → Connecting → Syncing → Done / Retry`), and one-tap **Export `.recipebook`** / **Import `.recipebook`** controls.

---

## 8. Error Handling & Edge Cases

- **Offline / Unreachable Signaling:** Sync dialog detects offline state and failed Metered signaling/TURN lookups cleanly, surfacing clear retry actions while keeping `.recipebook` export/import always available.
- **Active Meal Conflict on Sync:** If both devices independently marked different meals `isActive: true`, the Worker merge keeps the meal with the newer `updatedAt` active and clears `isActive` on the other so the single-active-meal invariant always holds.
- **Deleted Recipe Referenced by a Meal:** Meals gracefully hide or allow removing references to recipes whose tombstone (`deletedAt`) is set without crashing Meal Cook or Shop views.
- **Storage Quota / iOS Eviction:** Compressing photos to <= 1200 px WebP/JPEG keeps a 200-recipe photo cookbook around ~20–30 MB; quota errors surface a clear non-destructive toast rather than silently failing writes.
- **Malformed Import / Peer Archive:** Strict runtime validation rejects malformed archives and drops invalid rows without corrupting existing IndexedDB data.

---

## 9. Testing & Verification Strategy

- **Unit Tests (Vitest):**
  - Ingredient parser (Unicode/ASCII fractions, ranges, parentheticals, prep stripping, `canonicalKey` normalization).
  - Procedure time parser (active/inactive/rest classification, multi-duration summing, explicit overrides).
  - Scaling & fraction formatting + same-family unit promotion.
  - Single-recipe and multi-recipe Meal aggregation (compatible summing + incompatible side-by-side display).
  - Quick Paste importers (JSON-LD, Markdown tables, plain text).
  - Sync modules (Crockford code generation/normalization, PBKDF2/HKDF + DTLS proof verification, index/lacking delta calculation, tombstone & active-meal merge invariants).
- **Integration Tests (Vitest + `fake-indexeddb`):**
  - Worker IndexedDB schema creation, CRUD, image SHA-256 deduplication, archive merge with tombstones, and cook/shop session persistence.
- **End-to-End & Real-Browser Verification (Playwright + Chrome DevTools MCP):**
  - Full workflows: author grouped recipe with live NLP → scale → check off Cook View → verify summed Shop View → add to Active Meal & create Planned Meal → flip dishes & verify combined Meal shopping list → export/import `.recipebook` → reload offline via Service Worker.
  - Explicit desktop + mobile viewport audits verifying WCAG AA accessibility (a11y tree, keyboard nav, contrast, focus states), zero interaction layout shift (`getBoundingClientRect`), and runtime responsiveness.
