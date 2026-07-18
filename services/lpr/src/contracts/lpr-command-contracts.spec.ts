import {
  LPR_COMMAND_CONTRACT_DECISIONS,
  LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS,
  LPR_SERVICE_NATIVE_COMMANDS,
} from './lpr-command-contracts';

describe('LPR command contracts', () => {
  it('preserves legacy analytics command names for compatibility', () => {
    expect(LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS).toEqual([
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
    ]);
  });

  it('declares native LPR as production authority with deployment rollback only', () => {
    expect(LPR_SERVICE_NATIVE_COMMANDS.every((command) => command.startsWith('lpr.'))).toBe(true);
    expect(LPR_SERVICE_NATIVE_COMMANDS).toHaveLength(
      LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS.length,
    );
    expect(LPR_COMMAND_CONTRACT_DECISIONS).toEqual({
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
    });
  });
});
