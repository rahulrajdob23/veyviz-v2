import {
  REPORTS_FORBIDDEN_TELEMETRY_FIELDS,
  REPORTS_TENANT_SAFE_TRACE_ATTRIBUTES,
  createReportsObservabilityStartupSummary,
  resolveReportsObservabilityConfig,
} from './observability.module';

describe('reports observability module', () => {
  it('stays disabled until the reports-only QA flag is enabled', () => {
    expect(resolveReportsObservabilityConfig({})).toEqual({
      enabled: false,
      serviceName: 'reports-service',
      backend: 'google-cloud-observability-qa-baseline',
      protocol: 'http/protobuf',
      endpointConfigured: false,
      tenantSafe: false,
      redactionRules: 'phase-6c-tenant-safe-v1',
    });
  });

  it('resolves only tenant-safe OTLP metadata and hides endpoint values', () => {
    const config = resolveReportsObservabilityConfig({
      REPORTS_OBSERVABILITY_ENABLED: 'true',
      REPORTS_OTEL_SERVICE_NAME: 'reports-service',
      REPORTS_OBSERVABILITY_BACKEND: 'google-cloud-observability-qa-baseline',
      REPORTS_OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
      REPORTS_OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.example.invalid:4318',
      REPORTS_OBSERVABILITY_TENANT_SAFE: 'true',
      REPORTS_OBSERVABILITY_REDACTION_RULES: 'phase-6c-tenant-safe-v1',
    });

    expect(config).toEqual({
      enabled: true,
      serviceName: 'reports-service',
      backend: 'google-cloud-observability-qa-baseline',
      protocol: 'http/protobuf',
      endpointConfigured: true,
      tenantSafe: true,
      redactionRules: 'phase-6c-tenant-safe-v1',
    });
  });

  it('emits a bounded startup summary without secret or tenant payload fields', () => {
    const summary = createReportsObservabilityStartupSummary(
      resolveReportsObservabilityConfig({
        REPORTS_OBSERVABILITY_ENABLED: 'true',
        REPORTS_OBSERVABILITY_TENANT_SAFE: 'true',
        REPORTS_OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.example.invalid:4318',
      }),
    );
    const serialized = JSON.stringify(summary);

    expect(summary).toMatchObject({
      phase: '6C',
      serviceName: 'reports-service',
      enabled: true,
      endpointConfigured: true,
      tenantSafe: true,
    });
    expect(serialized).not.toContain('collector.example.invalid');
    expect(serialized).not.toContain('tenant payload');
    expect(serialized).not.toContain('password');
  });

  it('defines the tenant-safe allowlist and forbidden telemetry catalog', () => {
    expect(REPORTS_TENANT_SAFE_TRACE_ATTRIBUTES).toContain('tenant.safe_label');
    expect(REPORTS_FORBIDDEN_TELEMETRY_FIELDS).toContain('Mongo URIs');
    expect(REPORTS_FORBIDDEN_TELEMETRY_FIELDS).toContain('RTSP credentials');
  });
});
