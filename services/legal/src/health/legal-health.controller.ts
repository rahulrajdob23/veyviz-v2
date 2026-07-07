import { Controller } from '@nestjs/common';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckKind,
  type HealthCheckResult,
  type HealthProbeMode,
  type HealthStatus,
} from '@veyviz/contracts';
import { LEGAL_RUNTIME_COMPATIBILITY_COMMANDS } from '../contracts/legal-command-contracts';

interface LegalHealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: 'legal';
  readonly kind: HealthCheckKind;
  readonly status: HealthStatus;
  readonly checkedAt: string;
  readonly durationMs: number;
  readonly tenantSafety: {
    readonly probeMode: HealthProbeMode;
    readonly tenantDataExposed: false;
    readonly tenantAuthorizationBypassed: false;
    readonly crossTenantVisibilityClaimed: false;
  };
  readonly externalContractSafety: {
    readonly externalContractsChanged: false;
    readonly serviceClientSecretsExposed: false;
    readonly redisCredentialsExposed: false;
    readonly mtlsMaterialExposed: false;
    readonly internalTokensExposed: false;
  };
  readonly checks: readonly HealthCheckResult[];
}

@Controller()
export class LegalHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  live(): LegalHealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  ready(): LegalHealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.runtimePackageCheck(),
    ]);
  }

  deep(): LegalHealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.runtimePackageCheck(),
      this.topologyCompatibilityCheck(),
      this.policyAuditDependencyCheck(),
      this.deferredArchitectureCheck('database-migration'),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): LegalHealthResponse {
    const startedAt = Date.now();

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'legal',
      kind,
      status: this.aggregateStatus(checks),
      checkedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      tenantSafety: {
        probeMode,
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
      checks,
    };
  }

  private processCheck(kind: HealthCheckKind, probeMode: HealthProbeMode): HealthCheckResult {
    return {
      name: `legal.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'legal-runtime-package-loaded',
      metadata: {
        dependency: 'legal-runtime-package',
        mode: probeMode,
      },
    };
  }

  private runtimePackageCheck(): HealthCheckResult {
    return {
      name: 'legal.runtime-package',
      status: 'warn',
      criticality: 'optional',
      reasonCode: 'legal-runtime-source-switched-live-rollout-pending',
      metadata: {
        dependency: 'phase-12g-direct-legal-traffic-switch',
        mode: 'metadata-only',
        provider: 'source-targets-legal-service-live-rollout-pending',
        version: 'productionReady=false',
      },
    };
  }

  private topologyCompatibilityCheck(): HealthCheckResult {
    return {
      name: 'legal.topology-compatibility',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'topology-legal-command-names-preserved',
      metadata: {
        dependency: 'legal-command-contract',
        mode: 'metadata-only',
        provider: `commands=${LEGAL_RUNTIME_COMPATIBILITY_COMMANDS.length}`,
      },
    };
  }

  private policyAuditDependencyCheck(): HealthCheckResult {
    return {
      name: 'legal.policy-audit-dependency',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'policy-audit-dependency-preserved',
      metadata: {
        dependency: 'policy-audit-service',
        mode: 'metadata-only',
        provider: 'future-owner-preserved',
      },
    };
  }

  private deferredArchitectureCheck(decision: 'database-migration'): HealthCheckResult {
    return {
      name: `legal.${decision}`,
      status: 'warn',
      criticality: 'optional',
      reasonCode: `${decision}-not-performed`,
      metadata: {
        dependency: `legal-${decision}`,
        mode: 'metadata-only',
      },
    };
  }

  private aggregateStatus(checks: readonly HealthCheckResult[]): HealthStatus {
    if (checks.some((check) => check.status === 'fail' && check.criticality === 'required')) {
      return 'fail';
    }

    if (checks.some((check) => check.status === 'warn')) {
      return 'warn';
    }

    return 'pass';
  }
}
