import { Controller, Get } from '@nestjs/common';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckKind,
  type HealthCheckResult,
  type HealthProbeMode,
  type HealthResponse,
  type HealthStatus,
} from '@veyviz/contracts';
import {
  OPERATIONS_LEDGER_COMMANDS,
  OPERATIONS_LEDGER_EXTRACTION_CONTRACT,
} from '../contracts/operations-ledger-command-contracts';

@Controller()
export class OperationsLedgerHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  @Get('/health/live')
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  ready(): HealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.privateDbCheck(),
      this.trafficSwitchCheck(),
    ]);
  }

  @Get('/health/deep')
  deep(): HealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.privateDbCheck(),
      this.trafficSwitchCheck(),
      this.analyticsCompatibilityCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): HealthResponse {
    const startedAt = Date.now();

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'operations-ledger',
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
      name: `operations-ledger.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'operations-ledger-runtime-loaded',
      metadata: {
        dependency: 'operations-ledger-service',
        mode: probeMode,
      },
    };
  }

  private privateDbCheck(): HealthCheckResult {
    const dbName = process.env.OPERATIONS_LEDGER_MONGO_DB?.trim() || process.env.MONGO_DB?.trim();
    const dbUser = process.env.OPERATIONS_LEDGER_MONGO_USER?.trim();
    return {
      name: 'operations-ledger.private-db',
      status:
        dbName === OPERATIONS_LEDGER_EXTRACTION_CONTRACT.privateDb &&
        dbUser === OPERATIONS_LEDGER_EXTRACTION_CONTRACT.appUser
          ? 'pass'
          : 'warn',
      criticality: 'required',
      reasonCode: 'operations-ledger-private-db-config-present',
      metadata: {
        dependency: 'phase-11h-operations-ledger-direct-extraction',
        mode: 'metadata-only',
        provider: dbName ?? 'missing',
      },
    };
  }

  private trafficSwitchCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.runtime-traffic',
      status: process.env.OPERATIONS_LEDGER_TRAFFIC_SWITCHED === 'true' ? 'pass' : 'warn',
      criticality: 'required',
      reasonCode: 'operations-ledger-traffic-switched-to-owner-service',
      metadata: {
        dependency: 'api-gateway-operations-ledger-client',
        mode: 'metadata-only',
      },
    };
  }

  private analyticsCompatibilityCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.analytics-compatibility',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'analytics-compatibility-command-names-preserved',
      metadata: {
        dependency: 'analytics-compatibility-command-contract',
        mode: 'metadata-only',
        provider: `commands=${OPERATIONS_LEDGER_COMMANDS.length}`,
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
