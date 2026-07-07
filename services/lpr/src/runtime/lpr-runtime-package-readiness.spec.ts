import {
  LPR_RUNTIME_PACKAGE_INTEGRATION,
  runtimePackageReadinessCheck,
} from './lpr-runtime-package-readiness';

describe('LPR runtime package readiness', () => {
  it('records LPR package integration without a product-readiness traffic switch', () => {
    expect(LPR_RUNTIME_PACKAGE_INTEGRATION).toEqual({
      phase: '11G',
      lprWorkspaceIntegrated: true,
      lprBuildPasses: true,
      lprTestsPass: true,
      runtimeTrafficSwitched: false,
      legacyAnalyticsCompatibilityPreserved: true,
      dbMigrationPerformed: false,
      jetstreamDecision: 'deferred',
      cqrsDecision: 'deferred',
      productionReady: false,
    });
  });

  it('exposes analytics-compatibility readiness for health checks', () => {
    expect(runtimePackageReadinessCheck()).toEqual({
      name: 'lpr.runtime-package-integration',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'lpr-analytics-compatibility-preserved',
      metadata: {
        dependency: 'product-readiness-no-architecture-drift',
        mode: 'analytics-compatibility-rpc',
        provider: 'analytics-service',
        version: 'productionReady=false',
      },
    });
  });
});
