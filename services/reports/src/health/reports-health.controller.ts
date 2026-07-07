import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckResult,
  type HealthCheckKind,
  type HealthProbeMode,
  type HealthResponse,
  type HealthStatus,
} from '@veyviz/contracts';

const REPORTS_DB_OPT_IN_ENV = ['REPORTS_DATABASE_CONFIG', 'OPT_IN'].join('_');

@Controller()
export class ReportsHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(
    @InjectConnection()
    private readonly connection: Pick<Connection, 'readyState'>,
  ) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  ready(): HealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.mongooseCheck(),
    ]);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  deep(): HealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.mongooseCheck(),
      this.reportsDatabaseConfigCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): HealthResponse {
    const startedAt = Date.now();
    const status = this.aggregateStatus(checks);

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'reports',
      kind,
      status,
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
      name: `reports.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'reports-process-running',
      metadata: {
        dependency: 'reports-service',
        mode: probeMode,
      },
    };
  }

  private mongooseCheck(): HealthCheckResult {
    const connected = this.connection.readyState === 1;

    return {
      name: 'reports.mongoose',
      status: connected ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: connected ? 'mongoose-connected' : 'mongoose-not-connected',
      metadata: {
        dependency: 'mongoose',
        mode: 'metadata-only',
      },
    };
  }

  private reportsDatabaseConfigCheck(): HealthCheckResult {
    if (!this.isReportsDatabaseConfigOptInEnabled()) {
      return {
        name: 'reports.database-config',
        status: 'pass',
        criticality: 'required',
        reasonCode: 'reports-db-opt-in-not-enabled',
        metadata: {
          dependency: 'reports-db-config',
          mode: 'metadata-only',
        },
      };
    }

    const complete =
      this.hasEnv('REPORTS_DATABASE_ISOLATION_MODE') &&
      this.hasEnv('REPORTS_DATABASE_CLUSTER_REF') &&
      (this.hasEnv('REPORTS_MONGO_URI_FILE') || this.hasEnv('REPORTS_MONGO_URI')) &&
      this.hasEnv('REPORTS_MONGO_DB') &&
      this.hasEnv('REPORTS_MONGO_USER') &&
      (this.hasEnv('REPORTS_MONGO_PASSWORD_FILE') || this.hasEnv('REPORTS_MONGO_PASSWORD'));

    return {
      name: 'reports.database-config',
      status: complete ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: complete
        ? 'reports-db-opt-in-config-present'
        : 'reports-db-opt-in-config-missing',
      metadata: {
        dependency: 'reports-db-config',
        mode: 'metadata-only',
      },
    };
  }

  private isReportsDatabaseConfigOptInEnabled(): boolean {
    return ['1', 'true', 'yes', 'on'].includes(
      (process.env[REPORTS_DB_OPT_IN_ENV] ?? '').trim().toLowerCase(),
    );
  }

  private hasEnv(name: string): boolean {
    return Boolean(process.env[name]?.trim());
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
