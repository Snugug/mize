import path from 'node:path';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  root: path.resolve('extension'),
  base: './',
  publicDir: false,
  resolve: {
    alias: {
      $lib: path.resolve('src/lib'),
      $components: path.resolve('src/components'),
      $views: path.resolve('src/views'),
      $styles: path.resolve('src/styles'),
    },
  },
  plugins: [svelte({ configFile: path.resolve('svelte.config.js') })],
  build: {
    outDir: path.resolve('dist-extension'),
    emptyOutDir: true,
    target: 'es2023',
    rollupOptions: {
      input: {
        sidepanel: path.resolve('extension/sidepanel.html'),
        'service-worker': path.resolve('extension/src/service-worker.ts'),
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
