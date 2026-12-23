import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      $lib: path.resolve('src/lib'),
      $components: path.resolve('src/components'),
      $views: path.resolve('src/views'),
      $styles: path.resolve('src/styles'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
  },
});
