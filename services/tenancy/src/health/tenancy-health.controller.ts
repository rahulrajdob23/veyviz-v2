import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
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
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

interface TenancyHealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: 'tenancy';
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
export class TenancyHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(@InjectConnection() private readonly connection: Connection) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live(): TenancyHealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  ready(): TenancyHealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.mongoCheck(),
    ]);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  deep(): TenancyHealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.mongoCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: HealthCheckResult[],
  ): TenancyHealthResponse {
    const startedAt = Date.now();
    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'tenancy',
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
      name: `tenancy.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'tenancy-process-running',
      metadata: {
        dependency: 'tenancy-service',
        mode: probeMode,
      },
    };
  }

  /**
   * Readiness is the connection state, not a query: the probe must not read tenant rows.
   * `readyState === 1` is mongoose's "connected". Anything else is reported as a failure
   * rather than smoothed into a pass, because a tenancy pod that cannot reach its authority
   * has nothing truthful to answer with.
   */
  private mongoCheck(): HealthCheckResult {
    const connected = this.connection?.readyState === 1;
    return {
      name: 'tenancy.mongo-authority',
      status: connected ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: connected ? 'tenancy-mongo-connected' : 'tenancy-mongo-not-connected',
      metadata: {
        dependency: 'mongodb',
        mode: 'metadata-only',
        provider: connected ? 'connected' : 'disconnected',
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
