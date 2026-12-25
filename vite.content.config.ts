import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * Pass 2 build for `content-extract.js`: standalone classic IIFE for `chrome.scripting.executeScript({ files })`
 * with an explicit lexical completion-value footer so `executeScript` resolves to `ScrapedPage`.
 */
export default defineConfig({
  publicDir: false,
  resolve: {
    alias: {
      $lib: path.resolve('src/lib'),
      $components: path.resolve('src/components'),
      $views: path.resolve('src/views'),
      $styles: path.resolve('src/styles'),
    },
  },
  build: {
    outDir: path.resolve('dist-extension'),
    emptyOutDir: false,
    target: 'es2023',
    lib: {
      entry: path.resolve('extension/src/scrape/content-extract.ts'),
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
