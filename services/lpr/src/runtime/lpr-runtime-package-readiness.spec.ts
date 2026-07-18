import {
  LPR_RUNTIME_PACKAGE_INTEGRATION,
  runtimePackageReadinessCheck,
} from './lpr-runtime-package-readiness';

describe('LPR runtime package readiness', () => {
  it('records native LPR production authority without request-time fallback', () => {
    expect(LPR_RUNTIME_PACKAGE_INTEGRATION).toEqual({
      phase: '11G',
      lprWorkspaceIntegrated: true,
      lprBuildPasses: true,
      lprTestsPass: true,
      runtimeTrafficSwitched: true,
      legacyAnalyticsCompatibilityPreserved: true,
      nativeAuthority: 'lpr-service',
      requestTimeFallbackToAnalytics: false,
      deploymentRollbackRoutingFlag: 'LPR_SERVICE_AUTHORITY_ENABLED',
      dbMigrationPerformed: true,
      jetstreamDecision: 'deferred',
      cqrsDecision: 'deferred',
      productionReady: true,
    });
  });

  it('exposes native-owner readiness for health checks', () => {
    expect(runtimePackageReadinessCheck()).toEqual({
      name: 'lpr.runtime-package-integration',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'lpr-native-authority-active',
      metadata: {
        dependency: 'product-readiness-no-architecture-drift',
        mode: 'native-owner-rpc',
        provider: 'lpr-service',
        version: 'productionReady=true',
      },
    });
  });
});
