import type { DashboardConfig } from '@veyviz/shared';
import { resolveDashboardConfig } from '@veyviz/shared';

export const dashboardConfig: DashboardConfig = resolveDashboardConfig(
  process.env as Record<string, string | undefined>,
);

