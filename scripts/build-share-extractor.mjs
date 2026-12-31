/**
 * Builds `@mize/core`'s shared recipe DOM scraper into a zero-dependency classic IIFE
 * (`packages/core/dist/share-extractor.js`) and copies it into the iOS Safari Share
 * Extension resources and Android WebView assets directories.
 *
 * Consumers:
 * - iOS Safari Share Extension (`NSExtensionJavaScriptPreprocessingFile`):
 *   invokes global `ExtensionPreprocessingJS.run({ completionFunction })`
 * - iOS authenticated capture `WKWebView` & Android WebView (`evaluateJavascript`):
 *   invokes `window.__mizeExtractRecipe()` or `window.__mizeExtractRecipeJson()`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const CORE_DIR = path.join(REPO_ROOT, 'packages/core');
const DIST_DIR = path.join(CORE_DIR, 'dist');
const OUTPUT_FILE = path.join(DIST_DIR, 'share-extractor.js');

const COPY_TARGETS = [
  path.join(
    REPO_ROOT,
    'apps/ios/MizeShareExtension/Resources/share-extractor.js',
  ),
  path.join(
    REPO_ROOT,
    'apps/android/app/src/main/assets/extractors/share-extractor.js',
  ),
];

const SHARE_EXTRACTOR_FOOTER = `
var ExtensionPreprocessingJS = {
  run: function (args) {
    try {
      var result = __mizeShareExtractor.runShareExtractor(document, location.href);
      args.completionFunction({ scrapedPage: result });
    } catch (err) {
      args.completionFunction({
        error: String(err && err.message ? err.message : err),
      });
    }
  },
  finalize: function () {},
};
globalThis.ExtensionPreprocessingJS = ExtensionPreprocessingJS;
globalThis.__mizeExtractRecipe = function () {
  return __mizeShareExtractor.runShareExtractor(document, location.href);
};
globalThis.__mizeExtractRecipeJson = function () {
  return JSON.stringify(
    __mizeShareExtractor.runShareExtractor(document, location.href),
  );
};
`.trim();

await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: DIST_DIR,
    emptyOutDir: true,
    target: 'es2020',
    minify: 'esbuild',
    lib: {
      entry: path.join(CORE_DIR, 'src/lib/scrape/share-extractor.ts'),
      name: '__mizeShareExtractor',
      formats: ['iife'],
      fileName: () => 'share-extractor.js',
    },
    rollupOptions: {
      output: {
        footer: SHARE_EXTRACTOR_FOOTER,
      },
    },
  },
});

const builtSource = await fs.readFile(OUTPUT_FILE, 'utf8');
for (const target of COPY_TARGETS) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, builtSource, 'utf8');
}

console.log(
  `Built share-extractor.js (${(builtSource.length / 1024).toFixed(1)} KiB) -> ${OUTPUT_FILE} and copied to ${COPY_TARGETS.length} native targets`,
);
