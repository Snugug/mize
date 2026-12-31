import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { createViteFeatureDefines } from '../../scripts/feature-flags.mjs';

const EXT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(EXT_ROOT, '../..');
const CORE_SRC = path.resolve(REPO_ROOT, 'packages/core/src');
const WEB_VIEWS = path.resolve(REPO_ROOT, 'apps/web/src/views');

/**
 * Pass 2 build for `content-extract.js`: standalone classic IIFE for `chrome.scripting.executeScript({ files })`
 * with an explicit lexical completion-value footer so `executeScript` resolves to `ScrapedPage`.
 */
export default defineConfig({
  publicDir: false,
  define: createViteFeatureDefines('extension', process.env),
  resolve: {
    alias: {
      '@mize/core': path.resolve(CORE_SRC, 'index.ts'),
      $lib: path.resolve(CORE_SRC, 'lib'),
      $components: path.resolve(CORE_SRC, 'components'),
      $styles: path.resolve(CORE_SRC, 'styles'),
      $views: WEB_VIEWS,
    },
  },
  build: {
    outDir: path.resolve(REPO_ROOT, 'dist-extension'),
    emptyOutDir: false,
    target: 'es2023',
    lib: {
      entry: path.resolve(CORE_SRC, 'lib/scrape/content-extract.ts'),
      name: '__mizeExtract',
      formats: ['iife'],
      fileName: () => 'content-extract.js',
    },
    rollupOptions: {
      output: {
        exports: 'default',
        footer:
          '(() => { const r = __mizeExtract; __mizeExtract = undefined; return r; })();',
      },
    },
  },
});
