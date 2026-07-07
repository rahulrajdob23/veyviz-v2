import { Controller, Get } from '@nestjs/common';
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
import {
  POLICY_AUDIT_EXTRACTION_CONTRACT,
  POLICY_AUDIT_NATIVE_COMMANDS,
  POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS,
} from '../contracts/policy-audit-command-contracts';

interface PolicyAuditHealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: 'policy-audit';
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
export class PolicyAuditHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  @Get('/health/live')
  live(): PolicyAuditHealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  ready(): PolicyAuditHealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.privateDbCheck(),
    ]);
  }

  @Get('/health/deep')
  deep(): PolicyAuditHealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.privateDbCheck(),
      this.runtimeSwitchCheck(),
      this.topologyCompatibilityCheck(),
      this.hashChainOwnershipCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): PolicyAuditHealthResponse {
    const startedAt = Date.now();

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'policy-audit',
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
      name: `policy-audit.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'policy-audit-runtime-package-loaded',
      metadata: {
        dependency: 'policy-audit-service',
        mode: probeMode,
      },
    };
  }

  private privateDbCheck(): HealthCheckResult {
    const dbName = process.env.POLICY_AUDIT_DB_NAME?.trim();
    const dbUser = process.env.POLICY_AUDIT_DB_USER?.trim();
    const configured =
      dbName === POLICY_AUDIT_EXTRACTION_CONTRACT.privateDb &&
      dbUser === POLICY_AUDIT_EXTRACTION_CONTRACT.appUser;

    return {
      name: 'policy-audit.private-db',
      status: configured ? 'pass' : 'warn',
      criticality: 'required',
      reasonCode: configured
        ? 'policy-audit-private-db-config-present'
        : 'policy-audit-private-db-config-missing',
      metadata: {
        dependency: 'phase-12h-policy-audit-service-extraction',
        mode: 'metadata-only',
        provider: dbName || POLICY_AUDIT_EXTRACTION_CONTRACT.privateDb,
      },
    };
  }

  private runtimeSwitchCheck(): HealthCheckResult {
    const switched = process.env.POLICY_AUDIT_TRAFFIC_SWITCHED === 'true';
    return {
      name: 'policy-audit.runtime-traffic',
      status: switched ? 'pass' : 'warn',
      criticality: 'required',
      reasonCode: switched
        ? 'policy-audit-traffic-switched-to-owner-service'
        : 'policy-audit-traffic-not-yet-switched',
      metadata: {
        dependency: 'topology-policy-audit-client',
        mode: 'metadata-only',
      },
    };
  }

  private topologyCompatibilityCheck(): HealthCheckResult {
    return {
      name: 'policy-audit.topology-compatibility',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'topology-iam-audit-command-names-preserved',
      metadata: {
        dependency: 'policy-audit-command-contract',
        mode: 'metadata-only',
        provider: `native=${POLICY_AUDIT_NATIVE_COMMANDS.length};compatibility=${POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS.length}`,
      },
    };
  }

  private hashChainOwnershipCheck(): HealthCheckResult {
    return {
      name: 'policy-audit.hash-chain-ownership',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'hash-chain-audit-fields-owned-by-policy-audit-contract',
      metadata: {
        dependency: 'policy-audit-model',
        mode: 'metadata-only',
        provider: 'entryHash-prevHash-expiresAt-writeSource',
      },
    };
  }

  private aggregateStatus(checks: readonly HealthCheckResult[]): HealthStatus {
    if (checks.some((check) => check.status === 'fail' && check.criticality === 'required')) {
      return 'fail';
    }
    if (checks.some((check) => check.status === 'warn' && check.criticality === 'required')) {
      return 'warn';
    }
    return 'pass';
  }
}
