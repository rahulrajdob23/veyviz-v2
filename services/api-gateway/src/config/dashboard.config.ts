// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import type { DashboardConfig } from '@veyviz/shared/dist/config/dashboard';
import { resolveDashboardConfig } from '@veyviz/shared/dist/config/dashboard';

export const dashboardConfig: DashboardConfig = resolveDashboardConfig(
  process.env as Record<string, string | undefined>,
);
