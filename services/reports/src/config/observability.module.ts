import { Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';

const TRUTHY_VALUES = new Set(['1', 'true', 'yes', 'on']);

export const REPORTS_OBSERVABILITY_ENV_KEYS = {
  enabled: 'REPORTS_OBSERVABILITY_ENABLED',
  otelEnabled: 'REPORTS_OTEL_ENABLED',
  serviceName: 'REPORTS_OTEL_SERVICE_NAME',
  backend: 'REPORTS_OBSERVABILITY_BACKEND',
  protocol: 'REPORTS_OTEL_EXPORTER_OTLP_PROTOCOL',
  endpoint: 'REPORTS_OTEL_EXPORTER_OTLP_ENDPOINT',
  tenantSafe: 'REPORTS_OBSERVABILITY_TENANT_SAFE',
  redactionRules: 'REPORTS_OBSERVABILITY_REDACTION_RULES',
} as const;

export const REPORTS_TENANT_SAFE_TRACE_ATTRIBUTES = [
  'service.name',
  'service.namespace',
  'deployment.environment',
  'phase.id',
  'tenant.safe_label',
] as const;

export const REPORTS_FORBIDDEN_TELEMETRY_FIELDS = [
  'tenant payloads',
  'bearer tokens',
  'internal service tokens',
  'bootstrap tokens',
  'service-client certificates',
  'mTLS material',
  'private keys',
  'Mongo URIs',
  'Redis URLs',
  'passwords',
  'camera stream credentials',
  'RTSP credentials',
  'signed URLs',
  'raw watchlist/person data',
  'cross-tenant identifiers outside explicit tenant-safe labels',
] as const;

type ReportsObservabilityConfig = {
  enabled: boolean;
  serviceName: string;
  backend: string;
  protocol: string;
  endpointConfigured: boolean;
  tenantSafe: boolean;
  redactionRules: string;
};

function isTruthy(value?: string) {
  return TRUTHY_VALUES.has(value?.trim().toLowerCase() ?? '');
}

export function resolveReportsObservabilityConfig(
  env: NodeJS.ProcessEnv = process.env,
): ReportsObservabilityConfig {
  const enabled =
    isTruthy(env[REPORTS_OBSERVABILITY_ENV_KEYS.enabled]) ||
    isTruthy(env[REPORTS_OBSERVABILITY_ENV_KEYS.otelEnabled]);

  return {
    enabled,
    serviceName: env[REPORTS_OBSERVABILITY_ENV_KEYS.serviceName]?.trim() || 'reports-service',
    backend:
      env[REPORTS_OBSERVABILITY_ENV_KEYS.backend]?.trim() ||
      'google-cloud-observability-qa-baseline',
    protocol: env[REPORTS_OBSERVABILITY_ENV_KEYS.protocol]?.trim() || 'http/protobuf',
    endpointConfigured: Boolean(env[REPORTS_OBSERVABILITY_ENV_KEYS.endpoint]?.trim()),
    tenantSafe: isTruthy(env[REPORTS_OBSERVABILITY_ENV_KEYS.tenantSafe]),
    redactionRules:
      env[REPORTS_OBSERVABILITY_ENV_KEYS.redactionRules]?.trim() || 'phase-6c-tenant-safe-v1',
  };
}

export function createReportsObservabilityStartupSummary(config: ReportsObservabilityConfig) {
  return {
    phase: '6C',
    serviceName: config.serviceName,
    enabled: config.enabled,
    backend: config.backend,
    protocol: config.protocol,
    endpointConfigured: config.endpointConfigured,
    tenantSafe: config.tenantSafe,
    tenantSafeAttributes: [...REPORTS_TENANT_SAFE_TRACE_ATTRIBUTES],
    redactionRules: config.redactionRules,
    forbiddenTelemetryFieldCount: REPORTS_FORBIDDEN_TELEMETRY_FIELDS.length,
  };
}

@Injectable()
export class ReportsObservabilityStartupLogger implements OnModuleInit {
  private readonly logger = new Logger('ReportsObservability');

  onModuleInit() {
    const config = resolveReportsObservabilityConfig();
    if (!config.enabled) {
      return;
    }

    this.logger.log(JSON.stringify(createReportsObservabilityStartupSummary(config)));
  }
}

@Module({
  providers: [ReportsObservabilityStartupLogger],
})
export class ReportsObservabilityModule {}
