import { defineConfig, devices } from '@playwright/test';
import { baseURL, chromiumLaunchArgs, createWebServer, ignoreHTTPSErrors } from './playwright.shared';

const TENANT_MENU_CONFIG = {
  default: {
    topLevel: {
      dashboard: false,
      alerts: false,
      analytics: false,
      live: false,
      recordings: false,
      forensics: true,
      iam: false,
      settings: false,
    },
    inventoryTabs: {
      agents: false,
      analyticsData: true,
    },
    forensicsFeatures: {
      search: true,
      watchlistManagement: true,
    },
  },
};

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
    trace: 'retain-on-failure',
  },
  webServer: createWebServer('playwright-smoke-secret-2026', {
    VV_TENANT_MENU_CONFIG_JSON: JSON.stringify(TENANT_MENU_CONFIG),
    NEXT_PUBLIC_DEFAULT_TENANT: 'master',
    E2E_DEFAULT_TENANT: 'master',
  }),
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } },
    },
  ],
});
