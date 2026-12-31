import path from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { createViteFeatureDefines } from './scripts/feature-flags.mjs';

export default defineConfig({
  plugins: [svelte()],
  define: createViteFeatureDefines('web'),
  resolve: {
    conditions: ['browser'],
    alias: {
      '@mize/core': path.resolve('packages/core/src/index.ts'),
      $lib: path.resolve('packages/core/src/lib'),
      $components: path.resolve('packages/core/src/components'),
      $styles: path.resolve('packages/core/src/styles'),
      $views: path.resolve('apps/web/src/views'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
  },
});
