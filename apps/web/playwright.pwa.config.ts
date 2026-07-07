import { defineConfig, devices } from '@playwright/test';
import { baseURL, chromiumLaunchArgs, createWebServer, ignoreHTTPSErrors } from './playwright.shared';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    ignoreHTTPSErrors,
    launchOptions: {
      args: chromiumLaunchArgs,
    },
    trace: 'on-first-retry',
  },
  webServer: createWebServer('playwright-pwa-verification-secret-2026'),
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
