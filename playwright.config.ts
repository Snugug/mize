import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: /extension-sidepanel\.spec\.ts/,
  fullyParallel: true,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command:
        'pnpm exec vite preview --config apps/web/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 30000,
    },
    {
      command:
        'VITE_GOOGLE_CLIENT_ID=test-client-id.apps.googleusercontent.com MIZE_OUT_DIR=dist-e2e pnpm build && MIZE_OUT_DIR=dist-e2e pnpm exec vite preview --config apps/web/vite.config.ts --host 127.0.0.1 --port 4174 --strictPort',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
  projects: [
    {
      name: 'desktop-chrome',
      testIgnore: [/extension-sidepanel\.spec\.ts/, /sync-page\.spec\.ts/],
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        baseURL: 'http://127.0.0.1:4173',
      },
    },
    {
      name: 'sync-gdrive',
      testMatch: /sync-page\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        baseURL: 'http://127.0.0.1:4174',
      },
    },
  ],
});
