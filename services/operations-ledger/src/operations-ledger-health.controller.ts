import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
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
  OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
} from './contracts/operations-ledger-command-contracts';
import type { Connection } from 'mongoose';

@Controller()
export class OperationsLedgerHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get('/health/live')
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  async ready(): Promise<HealthResponse> {
    return this.response('ready', 'synthetic', [
      this.processCheck('ready', 'metadata-only'),
      this.privateDbConfigCheck(),
      await this.privateDbRuntimeCheck(),
    ]);
  }

  @Get('/health/deep')
  async deep(): Promise<HealthResponse> {
    return this.response('deep', 'synthetic', [
      this.processCheck('deep', 'metadata-only'),
      this.privateDbConfigCheck(),
      await this.privateDbRuntimeCheck(),
      this.commandSurfaceCheck(),
      this.compatibilityCheck(),
      this.deferredTrafficSwitchCheck(),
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
      reasonCode: 'operations-ledger-owner-package-loaded',
      metadata: {
        dependency: 'operations-ledger-service-package',
        mode: probeMode,
      },
    };
  }

  private privateDbConfigCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.private-db-config',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'private-db-target-declared',
      metadata: {
        dependency: 'operations-ledger-private-db',
        mode: 'metadata-only',
        provider: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
      },
    };
  }

  private async privateDbRuntimeCheck(): Promise<HealthCheckResult> {
    const databaseName = this.connection.db?.databaseName;
    const readyState = this.connection.readyState;

    if (!this.connection.db) {
      return {
        name: 'operations-ledger.private-db-runtime',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'private-db-runtime-unavailable',
        metadata: {
          dependency: 'operations-ledger-private-db',
          mode: 'read-only-runtime',
          provider: 'mongodb',
          version: String(readyState),
        },
      };
    }

    if (databaseName !== OPERATIONS_LEDGER_PRIVATE_DB_TARGET) {
      return {
        name: 'operations-ledger.private-db-runtime',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'private-db-target-mismatch',
        metadata: {
          dependency: 'operations-ledger-private-db',
          mode: 'read-only-runtime',
          provider: 'mongodb',
          cluster: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
          version: String(readyState),
        },
      };
    }

    try {
      await Promise.race([
        this.connection.db.command({ ping: 1 }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('private DB ping timed out')), 1500),
        ),
      ]);

      return {
        name: 'operations-ledger.private-db-runtime',
        status: 'pass',
        criticality: 'required',
        reasonCode: 'private-db-runtime-readonly-ping-pass',
        metadata: {
          dependency: 'operations-ledger-private-db',
          mode: 'read-only-runtime',
          provider: 'mongodb',
          cluster: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
          version: String(readyState),
        },
      };
    } catch {
      return {
        name: 'operations-ledger.private-db-runtime',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'private-db-runtime-readonly-ping-failed',
        metadata: {
          dependency: 'operations-ledger-private-db',
          mode: 'read-only-runtime',
          provider: 'mongodb',
          cluster: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
          version: String(readyState),
        },
      };
    }
  }

  private commandSurfaceCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.command-surface',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'operations-ledger-command-surface-declared',
      metadata: {
        dependency: 'operations-ledger-command-contract',
        mode: 'metadata-only',
        provider: `commands=${OPERATIONS_LEDGER_COMMANDS.length}`,
      },
    };
  }

  private compatibilityCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.analytics-compatibility',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'analytics-compatibility-preserved',
      metadata: {
        dependency: 'analytics-operations-ledger-compatibility',
        mode: 'metadata-only',
      },
    };
  }

  private deferredTrafficSwitchCheck(): HealthCheckResult {
    return {
      name: 'operations-ledger.traffic-switch',
      status: 'warn',
      criticality: 'optional',
      reasonCode: 'traffic-switch-and-data-migration-not-proven',
      metadata: {
        dependency: 'phase-11h-operations-ledger-direct-extraction',
        mode: 'metadata-only',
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
