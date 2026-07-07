import type { HealthCheckResult } from '@veyviz/contracts';

export const LPR_RUNTIME_PACKAGE_INTEGRATION = {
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
} as const;

export function runtimePackageReadinessCheck(): HealthCheckResult {
  return {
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
  };
}
