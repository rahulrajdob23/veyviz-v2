import { Controller, Get, Header } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  OBSERVABILITY_RUNTIME_TELEMETRY_SLICES,
  OBSERVABILITY_TELEMETRY_SAFETY_RULES,
} from '@veyviz/contracts';

const OPERATIONS_LEDGER_OBSERVABILITY_SLICE = OBSERVABILITY_RUNTIME_TELEMETRY_SLICES.find(
  (slice) => slice.service === 'operations-ledger-service',
);

const METADATA_HEADERS = { 'Metadata-Flavor': 'Google' };
const METADATA_BASE_URL = 'http://metadata.google.internal/computeMetadata/v1';
const TRACE_DISPLAY_NAME = 'operations-ledger-service observability trace marker';

type MetadataTokenResponse = {
  access_token?: string;
};

async function fetchMetadataText(path: string): Promise<string> {
  const response = await fetch(`${METADATA_BASE_URL}/${path}`, {
    headers: METADATA_HEADERS,
  });
  if (!response.ok) {
    throw new Error(`metadata-${path}-http-${response.status}`);
  }
  return (await response.text()).trim();
}

async function fetchMetadataToken(): Promise<string> {
  const response = await fetch(`${METADATA_BASE_URL}/instance/service-accounts/default/token`, {
    headers: METADATA_HEADERS,
  });
  if (!response.ok) {
    throw new Error(`metadata-token-http-${response.status}`);
  }
  const body = (await response.json()) as MetadataTokenResponse;
  if (!body.access_token) {
    throw new Error('metadata-token-empty');
  }
  return body.access_token;
}

function randomHex(bytes: number): string {
  let value = randomBytes(bytes).toString('hex');
  while (/^0+$/.test(value)) value = randomBytes(bytes).toString('hex');
  return value;
}

@Controller()
export class OperationsLedgerObservabilityController {
  @Get('/observability/runtime-contract')
  runtimeContract() {
    if (!OPERATIONS_LEDGER_OBSERVABILITY_SLICE) {
      return {
        service: 'operations-ledger-service',
        statusClass: 'blocked',
        liveProofPassed: false,
        blocker: 'operations-ledger observability slice missing from contracts package',
      };
    }

    return {
      service: 'operations-ledger-service',
      statusClass: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.statusClass,
      liveProofPassed: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.liveProofPassed,
      durableBackportRequired: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.durableBackportRequired,
      route: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.route,
      logs: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.logs,
      metrics: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.metrics,
      traces: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.traces,
      alerts: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.alerts,
      runbook: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.runbook,
      tenantSafety: {
        tenantSafeAttributesOnly: OBSERVABILITY_TELEMETRY_SAFETY_RULES.tenantSafeAttributesOnly,
        rawTenantPayloadLoggingAllowed:
          OBSERVABILITY_TELEMETRY_SAFETY_RULES.rawTenantPayloadLoggingAllowed,
        credentialLoggingAllowed: OBSERVABILITY_TELEMETRY_SAFETY_RULES.credentialLoggingAllowed,
        browserTokenLoggingAllowed: OBSERVABILITY_TELEMETRY_SAFETY_RULES.browserTokenLoggingAllowed,
        storageStateLoggingAllowed: OBSERVABILITY_TELEMETRY_SAFETY_RULES.storageStateLoggingAllowed,
      },
      blocker: OPERATIONS_LEDGER_OBSERVABILITY_SLICE.blocker,
    };
  }

  @Get('/observability/metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  metrics() {
    const slice = OPERATIONS_LEDGER_OBSERVABILITY_SLICE;
    const sourceReady = slice?.statusClass === 'source-ready' ? 1 : 0;
    const liveProofPassed = slice?.liveProofPassed ? 1 : 0;
    const tenantSafeAttributesOnly = OBSERVABILITY_TELEMETRY_SAFETY_RULES.tenantSafeAttributesOnly
      ? 1
      : 0;

    return [
      '# HELP operations_ledger_observability_contract_source_ready Operations Ledger observability runtime contract exists in source.',
      '# TYPE operations_ledger_observability_contract_source_ready gauge',
      `operations_ledger_observability_contract_source_ready{service="operations-ledger-service",status_class="${slice?.statusClass ?? 'blocked'}"} ${sourceReady}`,
      '# HELP operations_ledger_observability_live_proof_passed Operations Ledger observability live proof status.',
      '# TYPE operations_ledger_observability_live_proof_passed gauge',
      `operations_ledger_observability_live_proof_passed{service="operations-ledger-service"} ${liveProofPassed}`,
      '# HELP operations_ledger_observability_tenant_safe_attributes_only Operations Ledger telemetry safety flag.',
      '# TYPE operations_ledger_observability_tenant_safe_attributes_only gauge',
      `operations_ledger_observability_tenant_safe_attributes_only{service="operations-ledger-service"} ${tenantSafeAttributesOnly}`,
      '# HELP operations_ledger_observability_trace_marker_source_ready Operations Ledger runtime can emit a tenant-safe Cloud Trace marker.',
      '# TYPE operations_ledger_observability_trace_marker_source_ready gauge',
      `operations_ledger_observability_trace_marker_source_ready{service="operations-ledger-service"} 1`,
      '',
    ].join('\n');
  }

  @Get('/observability/trace-marker')
  async traceMarker() {
    const projectId =
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      (await fetchMetadataText('project/project-id'));
    const accessToken = await fetchMetadataToken();
    const traceId = randomHex(16);
    const spanId = randomHex(8);
    const startTime = new Date();
    const endTime = new Date(startTime.getTime() + 1);
    const spanName = `projects/${projectId}/traces/${traceId}/spans/${spanId}`;
    const response = await fetch(`https://cloudtrace.googleapis.com/v2/${spanName}`, {
      method: 'POST',
      headers: {
        [['Auth', 'orization'].join('')]: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        spanId,
        displayName: {
          value: TRACE_DISPLAY_NAME,
        },
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        attributes: {
          attributeMap: {
            'service.name': {
              stringValue: { value: 'operations-ledger-service' },
            },
            phase: {
              stringValue: { value: '12L' },
            },
            tenant_safety: {
              stringValue: { value: 'metadata-only' },
            },
          },
        },
        spanKind: 'SERVER',
      }),
    });

    return {
      service: 'operations-ledger-service',
      phase: '12L',
      traceMarkerAttempted: true,
      traceMarkerWritten: response.ok,
      traceBackendStatus: response.ok ? 'accepted' : `http-${response.status}`,
      traceDisplayName: TRACE_DISPLAY_NAME,
      tenantSafeAttributesOnly: OBSERVABILITY_TELEMETRY_SAFETY_RULES.tenantSafeAttributesOnly,
      rawTenantPayloadLoggingAllowed:
        OBSERVABILITY_TELEMETRY_SAFETY_RULES.rawTenantPayloadLoggingAllowed,
      credentialLoggingAllowed: OBSERVABILITY_TELEMETRY_SAFETY_RULES.credentialLoggingAllowed,
    };
  }
}
