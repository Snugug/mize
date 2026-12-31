import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createViteFeatureDefines } from '../../scripts/feature-flags.mjs';

const EXT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(EXT_ROOT, '../..');
const CORE_SRC = path.resolve(REPO_ROOT, 'packages/core/src');
const WEB_VIEWS = path.resolve(REPO_ROOT, 'apps/web/src/views');

export default defineConfig({
  root: EXT_ROOT,
  base: './',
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
  plugins: [svelte({ configFile: path.resolve(REPO_ROOT, 'svelte.config.js') })],
  build: {
    outDir: path.resolve(REPO_ROOT, 'dist-extension'),
    emptyOutDir: true,
    target: 'es2023',
    rollupOptions: {
      input: {
        sidepanel: path.resolve(EXT_ROOT, 'sidepanel.html'),
        'service-worker': path.resolve(EXT_ROOT, 'src/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'service-worker'
            ? 'service-worker.js'
            : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
