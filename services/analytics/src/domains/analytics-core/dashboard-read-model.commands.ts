export const DASHBOARD_READ_MODEL_COMMANDS = [
  'dashboard.snapshot',
  'dashboard.history',
  'dashboard.events',
] as const;

export const DASHBOARD_READ_MODEL_UPSTREAM_SOURCE = 'topology-service';

export type DashboardReadModelCommand = (typeof DASHBOARD_READ_MODEL_COMMANDS)[number];
