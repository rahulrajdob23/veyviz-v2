import type { DashboardConfig } from '@veyviz/shared';
import { resolveDashboardConfig } from '@veyviz/shared';

const env: Record<string, string | undefined> =
  typeof process !== 'undefined' && process.env
    ? (process.env as Record<string, string | undefined>)
    : {};

export const dashboardConfig: DashboardConfig = resolveDashboardConfig(env);
