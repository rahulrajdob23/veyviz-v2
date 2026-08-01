// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all ~36 modules — about 4 MB resident per pod the gateway never uses.
import type { DashboardConfig } from '@veyviz/shared/dist/config/dashboard';
import { resolveDashboardConfig } from '@veyviz/shared/dist/config/dashboard';

export const dashboardConfig: DashboardConfig = resolveDashboardConfig(
  process.env as Record<string, string | undefined>,
);
