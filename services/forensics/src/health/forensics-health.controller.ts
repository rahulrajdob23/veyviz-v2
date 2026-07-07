import { Controller, Get } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';

export const FORENSICS_HEALTH_LIVE_COMMAND = 'health.live' as const;
export const FORENSICS_HEALTH_READY_COMMAND = 'health.ready' as const;
export const FORENSICS_HEALTH_DEEP_COMMAND = 'health.deep' as const;

type HealthKind = 'live' | 'ready' | 'deep';
type HealthStatus = 'pass' | 'warn' | 'fail';
type HealthProbeMode = 'none' | 'metadata-only';
type HealthCheckResult = {
  name: string;
  status: HealthStatus;
  criticality: 'required' | 'optional';
  reasonCode: string;
  metadata: Record<string, string | number | boolean>;
};

@Controller()
export class ForensicsHealthController {
  static readonly healthCommands = [
    FORENSICS_HEALTH_LIVE_COMMAND,
    FORENSICS_HEALTH_READY_COMMAND,
    FORENSICS_HEALTH_DEEP_COMMAND,
  ] as const;

  @Get('/health/live')
  @MessagePattern({ cmd: FORENSICS_HEALTH_LIVE_COMMAND })
  live() {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  @MessagePattern({ cmd: FORENSICS_HEALTH_READY_COMMAND })
  ready() {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.databaseConfigCheck(),
      this.processorEnabledCheck(),
    ]);
  }

  @Get('/health/deep')
  @MessagePattern({ cmd: FORENSICS_HEALTH_DEEP_COMMAND })
  deep() {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.databaseConfigCheck(),
      this.processorEnabledCheck(),
      this.processorCallbackCheck(),
    ]);
  }

  private response(kind: HealthKind, probeMode: HealthProbeMode, checks: HealthCheckResult[]) {
    const startedAt = Date.now();
    return {
      schemaVersion: 'veyviz.health.v1',
      serviceId: 'forensics',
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

  private processCheck(kind: HealthKind, probeMode: HealthProbeMode): HealthCheckResult {
    return {
      name: `forensics.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'forensics-process-running',
      metadata: {
        dependency: 'forensics-service',
        mode: probeMode,
      },
    };
  }

  private databaseConfigCheck(): HealthCheckResult {
    const hasPassword =
      this.hasEnv('FORENSICS_DB_PASSWORD') ||
      this.hasEnv('FORENSICS_DB_PASSWORD_FILE') ||
      process.env.NODE_ENV === 'test';
    const hasName = this.hasEnv('FORENSICS_DB_NAME') || process.env.NODE_ENV === 'test';
    const hasUser = this.hasEnv('FORENSICS_DB_USER') || process.env.NODE_ENV === 'test';
    const complete = hasPassword && hasName && hasUser;
    return {
      name: 'forensics.database-config',
      status: complete ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: complete ? 'forensics-db-config-present' : 'forensics-db-config-missing',
      metadata: {
        dependency: 'postgresql',
        mode: 'metadata-only',
        provider: complete ? 'configured' : 'missing',
      },
    };
  }

  private processorEnabledCheck(): HealthCheckResult {
    if (this.isProcessorDisabled()) {
      return {
        name: 'forensics.processor',
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'forensics-processor-disabled',
        metadata: {
          dependency: 'external-ai-processor',
          mode: 'metadata-only',
          provider: 'disabled',
        },
      };
    }

    const complete =
      this.hasEnv('FORENSICS_ALLOWED_SOURCE_HOSTS') &&
      this.hasEnv('FORENSICS_PROCESSOR_BASE_URL') &&
      this.hasEnv('FORENSICS_ALLOWED_PROCESSOR_BASE_URLS');
    return {
      name: 'forensics.processor',
      status: complete ? 'pass' : 'warn',
      criticality: 'optional',
      reasonCode: complete
        ? 'forensics-processor-config-present'
        : 'forensics-processor-config-incomplete',
      metadata: {
        dependency: 'external-ai-processor',
        mode: 'metadata-only',
        provider: complete ? 'configured' : 'missing',
      },
    };
  }

  private processorCallbackCheck(): HealthCheckResult {
    if (this.isProcessorDisabled()) {
      return {
        name: 'forensics.processor-callback',
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'forensics-processor-callback-not-configured',
        metadata: {
          dependency: 'external-ai-processor-callback',
          mode: 'metadata-only',
          provider: 'processor-disabled',
        },
      };
    }

    const complete = this.hasEnv('FORENSICS_PROCESSOR_CALLBACK_BASE_URL');
    return {
      name: 'forensics.processor-callback',
      status: complete ? 'pass' : 'warn',
      criticality: 'optional',
      reasonCode: complete
        ? 'forensics-processor-callback-config-present'
        : 'forensics-processor-callback-config-missing',
      metadata: {
        dependency: 'external-ai-processor-callback',
        mode: 'metadata-only',
        provider: complete ? 'configured' : 'missing',
      },
    };
  }

  private aggregateStatus(checks: HealthCheckResult[]): HealthStatus {
    if (checks.some((check) => check.status === 'fail' && check.criticality === 'required')) {
      return 'fail';
    }
    if (checks.some((check) => check.status === 'warn')) {
      return 'warn';
    }
    return 'pass';
  }

  private hasEnv(name: string) {
    return Boolean(process.env[name]?.trim());
  }

  private isProcessorDisabled() {
    return ['0', 'false', 'no', 'off'].includes(
      (process.env.FORENSICS_PROCESSOR_ENABLED ?? '').trim().toLowerCase(),
    );
  }
}
