import { defineConfig, devices } from '@playwright/test';
import { baseURL, chromiumLaunchArgs, createWebServer, ignoreHTTPSErrors } from './playwright.shared';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    ignoreHTTPSErrors,
    launchOptions: {
      args: chromiumLaunchArgs,
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  webServer: createWebServer('playwright-smoke-secret-2026'),
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
