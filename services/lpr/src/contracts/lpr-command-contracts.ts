export const LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS = [
  'analytics.lnpr_events',
  'analytics.lnpr_stats',
  'analytics.lpr_visit_sessions',
  'analytics.lpr_visit_session',
  'analytics.lpr_visit_summary',
  'analytics.lpr_vehicle_policies.list',
  'analytics.lpr_vehicle_policies.upsert',
  'analytics.lpr_vehicle_policies.delete',
  'analytics.lpr_purposes.list',
  'analytics.lpr_purposes.replace',
  'analytics.lpr_visit_sessions.visitor_log',
  'analytics.lpr_visit_sessions.authority_flag',
  'analytics.lpr_visit_sessions.decision',
  'analytics.lpr_recognitions.ingest',
  'analytics.lpr_visit_sessions.rebuild',
] as const;

export const LPR_SERVICE_NATIVE_COMMANDS = [
  'lpr.lnpr_events',
  'lpr.lnpr_stats',
  'lpr.visit_sessions',
  'lpr.visit_session',
  'lpr.visit_summary',
  'lpr.vehicle_policies.list',
  'lpr.vehicle_policies.upsert',
  'lpr.vehicle_policies.delete',
  'lpr.purposes.list',
  'lpr.purposes.replace',
  'lpr.visit_sessions.visitor_log',
  'lpr.visit_sessions.authority_flag',
  'lpr.visit_sessions.decision',
  'lpr.recognitions.ingest',
  'lpr.visit_sessions.rebuild',
] as const;

export type LprLegacyAnalyticsCompatibilityCommand =
  (typeof LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS)[number];

export type LprServiceNativeCommand = (typeof LPR_SERVICE_NATIVE_COMMANDS)[number];

export const LPR_COMMAND_CONTRACT_DECISIONS = {
  phase: '11G',
  lprWorkspaceIntegrated: true,
  lprBuildPasses: true,
  lprTestsPass: true,
  legacyAnalyticsCompatibilityPreserved: true,
  runtimeTrafficSwitched: true,
  nativeAuthority: 'lpr-service',
  deploymentRollbackRoutingFlag: 'LPR_SERVICE_AUTHORITY_ENABLED',
  requestTimeFallbackToAnalytics: false,
  deploymentRollbackToAnalyticsSupported: true,
  backfillRequiredBeforeCutover: false,
  dbMigrationPerformed: true,
  jetstreamDecision: 'deferred',
  cqrsDecision: 'deferred',
  productionReady: true,
} as const;
