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

@Controller()
export class RecordingsHealthController {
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
      this.dependencyPendingCheck(),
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
      serviceId: 'recordings',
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

  private processCheck(kind: HealthCheckKind, mode: HealthProbeMode): HealthCheckResult {
    return {
      name: `recordings.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'recordings-process-running',
      metadata: {
        dependency: 'recordings-service',
        mode,
      },
    };
  }

  private mongooseCheck(): HealthCheckResult {
    const connected = this.connection.readyState === 1;

    return {
      name: 'recordings.mongoose',
      status: connected ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: connected ? 'mongoose-connected' : 'mongoose-not-connected',
      metadata: {
        dependency: 'mongoose',
        mode: 'metadata-only',
      },
    };
  }

  private dependencyPendingCheck(): HealthCheckResult {
    return {
      name: 'recordings.storage.deep',
      status: 'warn',
      criticality: 'optional',
      reasonCode: 'recordings-deep-dependency-check-not-implemented',
      metadata: {
        dependency: 'storage',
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
