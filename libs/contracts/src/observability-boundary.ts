export type ObservabilityRuntimeStatus =
  | 'live-evidence'
  | 'source-catalog'
  | 'blocked'
  | 'pending-runtime-rollout';

export type ObservabilityServiceRequirement = {
  service: string;
  ownerCapability: string;
  logsRequired: boolean;
  metricsRequired: boolean;
  tracesRequired: boolean;
  alertsRequired: boolean;
  tenantSafeTelemetryRequired: boolean;
  runtimeStatus: ObservabilityRuntimeStatus;
  evidencePhase?: string;
  blocker?: string;
};

export type ObservabilityRuntimeTelemetrySlice = {
  service: string;
  route: string;
  statusClass: 'source-ready' | 'live-proof-passed' | 'blocked';
  liveProofPassed: boolean;
  durableBackportRequired: boolean;
  logs: readonly string[];
  metrics: readonly string[];
  traces: readonly string[];
  alerts: readonly string[];
  runbook: string;
  tenantSafeAttributesOnly: boolean;
  blocker: string;
};

export const OBSERVABILITY_BOUNDARY_VERSION = '12L-observability-closure-v1';

export const OBSERVABILITY_SERVICE_REQUIREMENTS: readonly ObservabilityServiceRequirement[] = [
  {
    service: 'api-gateway',
    ownerCapability: 'thin-gateway-and-internal-rpc',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'live-evidence',
    evidencePhase: '6F/6G',
  },
  {
    service: 'reports-service',
    ownerCapability: 'reports',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'live-evidence',
    evidencePhase: '6C/6D',
  },
  {
    service: 'alerts-service',
    ownerCapability: 'alerts',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'deep-health pass exists; tenant-safe logs, metrics, traces, and alert rules need runtime rollout evidence',
  },
  {
    service: 'lpr-service',
    ownerCapability: 'lpr',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'service health and traffic smoke pass; service-level telemetry and alert rules need rollout evidence',
  },
  {
    service: 'legal-service',
    ownerCapability: 'legal',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker: 'live legal-service traffic rollout and service-level telemetry evidence are pending',
  },
  {
    service: 'policy-audit-service',
    ownerCapability: 'policy-audit',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'private DB and health pass; tenant-safe audit telemetry and alert rules need rollout evidence',
  },
  {
    service: 'runtime-config-controller',
    ownerCapability: 'runtime-config',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'private DB health pass; target-workload mutation telemetry waits for active consumers',
  },
  {
    service: 'device-identity-service',
    ownerCapability: 'device-identity',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'runtime deployment and tenant-safe health evidence exist; private DB ownership, mTLS validation, metrics, traces, and alert rules remain pending',
  },
  {
    service: 'operations-ledger-service',
    ownerCapability: 'operations-ledger',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker:
      'source package and tenant-safe runtime health evidence exist; traffic migration, private DB runtime ownership, metrics, traces, and alert rules remain pending',
  },
  {
    service: 'dashboard-read-model',
    ownerCapability: 'analytics-dashboard-read-model',
    logsRequired: true,
    metricsRequired: true,
    tracesRequired: true,
    alertsRequired: true,
    tenantSafeTelemetryRequired: true,
    runtimeStatus: 'pending-runtime-rollout',
    blocker: 'read-model ownership exists; durable projection telemetry and alerting are pending',
  },
] as const;

export const OBSERVABILITY_TELEMETRY_SAFETY_RULES = {
  tenantSafeAttributesOnly: true,
  rawTenantPayloadLoggingAllowed: false,
  credentialLoggingAllowed: false,
  browserTokenLoggingAllowed: false,
  storageStateLoggingAllowed: false,
  allowedTenantAttributeShape: 'tenant hash, realm id, or safe label only',
} as const;

export const OBSERVABILITY_RUNTIME_TELEMETRY_SLICES: readonly ObservabilityRuntimeTelemetrySlice[] =
  [
    {
      service: 'operations-ledger-service',
      route: '/observability/runtime-contract',
      statusClass: 'source-ready',
      liveProofPassed: false,
      durableBackportRequired: true,
      logs: [
        'structured service-start metadata without tenant payload fields',
        'health probe result summaries with reasonCode and dependency only',
      ],
      metrics: [
        'operations_ledger_observability_contract_source_ready by service/status class',
        'operations_ledger_observability_live_proof_passed by service',
        'operations_ledger_observability_tenant_safe_attributes_only by service',
        'operations_ledger_http_requests_total by route/status class',
        'operations_ledger_health_probe_status by probe kind and result',
        'operations_ledger_private_db_ping_duration_ms bucketed without tenant labels',
      ],
      traces: [
        'HTTP route span name only, with tenant-safe attributes',
        'private DB read-only ping span without query text or credential values',
      ],
      alerts: [
        'operations-ledger ready/deep health required-check failure',
        'operations-ledger private DB ping failure or sustained latency',
        'operations-ledger traffic-switch warning after rollout window',
      ],
      runbook:
        'docs/architecture/phase-12l-observability-closure.md#operations-ledger-runtime-telemetry-source-slice',
      tenantSafeAttributesOnly: true,
      blocker:
        'source endpoint, QA metrics backend scrape, and QA alert evaluation proof exist; trace export, raw runtime log safety proof, production rollout, and traffic migration remain pending',
    },
  ] as const;
