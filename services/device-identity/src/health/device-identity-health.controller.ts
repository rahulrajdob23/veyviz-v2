import { Controller, Inject } from '@nestjs/common';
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
import {
  DEVICE_IDENTITY_DB_OWNERSHIP,
  DEVICE_IDENTITY_RUNTIME_COMMANDS,
  SERVICE_CLIENT_RUNTIME_COMMANDS,
} from '../contracts/device-identity-command-contracts';
import {
  DeviceIdentityPostgresService,
  type DeviceIdentityDbOwnershipProbe,
} from '../persistence/device-identity-postgres.service';

interface DeviceIdentityHealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: 'device-identity';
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
export class DeviceIdentityHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(
    @Inject(DeviceIdentityPostgresService)
    private readonly postgres: DeviceIdentityDbOwnershipProbe,
  ) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live(): DeviceIdentityHealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  async ready(): Promise<DeviceIdentityHealthResponse> {
    return this.response('ready', 'synthetic', [
      this.processCheck('ready', 'metadata-only'),
      this.packageCheck(),
      this.dbConfigCheck(),
      await this.dbRuntimeCheck(),
      await this.dbAuthoritySchemaCheck(),
      await this.runtimeProjectionOutboxCheck(),
    ]);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  async deep(): Promise<DeviceIdentityHealthResponse> {
    return this.response('deep', 'synthetic', [
      this.processCheck('deep', 'metadata-only'),
      this.packageCheck(),
      this.dbConfigCheck(),
      await this.dbRuntimeCheck(),
      await this.runtimeProjectionOutboxCheck(),
      this.commandSurfaceCheck(),
      this.mtlsContractCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): DeviceIdentityHealthResponse {
    const startedAt = Date.now();

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'device-identity',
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
      name: `device-identity.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'device-identity-package-loaded',
      metadata: {
        dependency: 'device-identity-service-package',
        mode: probeMode,
      },
    };
  }

  private packageCheck(): HealthCheckResult {
    return {
      name: 'device-identity.service-package',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'device-identity-workspace-package-created',
      metadata: {
        dependency: 'phase-12h-platform-private-db-execution',
        mode: 'metadata-only',
        provider: 'services/device-identity',
        version: 'productionReady=false',
      },
    };
  }

  private dbConfigCheck(): HealthCheckResult {
    return {
      name: 'device-identity.private-db-config',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'private-db-target-declared',
      metadata: {
        dependency: 'device-identity-private-db',
        mode: 'metadata-only',
        provider: DEVICE_IDENTITY_DB_OWNERSHIP.dbName,
      },
    };
  }

  private async dbRuntimeCheck(): Promise<HealthCheckResult> {
    return this.postgres.probeOwnership();
  }

  private commandSurfaceCheck(): HealthCheckResult {
    return {
      name: 'device-identity.command-surface',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'device-and-service-client-command-names-recorded',
      metadata: {
        dependency: 'topology-compatibility',
        mode: 'metadata-only',
        provider: `device=${DEVICE_IDENTITY_RUNTIME_COMMANDS.length}`,
        version: `serviceClient=${SERVICE_CLIENT_RUNTIME_COMMANDS.length}`,
      },
    };
  }

  private async dbAuthoritySchemaCheck(): Promise<HealthCheckResult> {
    if (!this.postgres.probeAuthoritySchema) {
      return {
        name: 'device-identity.authority-schema',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'device-identity-authority-schema-probe-missing',
      };
    }
    return this.postgres.probeAuthoritySchema();
  }

  private async runtimeProjectionOutboxCheck(): Promise<HealthCheckResult> {
    if (!this.postgres.probeRuntimeProjectionOutbox) {
      return {
        name: 'device-identity.runtime-projection-outbox',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'device-identity-runtime-projection-probe-missing',
      };
    }
    return this.postgres.probeRuntimeProjectionOutbox();
  }

  private mtlsContractCheck(): HealthCheckResult {
    return {
      name: 'device-identity.mtls-contract',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'mtls-contract-preserved-at-gateway',
      metadata: {
        dependency: 'device-and-service-client-principal-guards',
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
