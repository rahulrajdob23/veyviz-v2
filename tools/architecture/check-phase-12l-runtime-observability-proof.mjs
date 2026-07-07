#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const EVIDENCE_PATH =
  args.get('--evidence') ?? 'artifacts/architecture/phase-12l-runtime-observability-proof.json';
const REPORT_PATH = args.get('--report') ?? 'docs/architecture/phase-12l-observability-closure.md';

const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'Bearer ',
  '.eyJ',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'nats://',
];

const REQUIRED_EXACT_BLOCKERS = [];

const REQUIRED_REPORT_FRAGMENTS = [
  '## reproducible runtime proof refresh',
  '`phase-12l-runtime-observability-proof.json`',
  'runtimeProofAdvancedBeyondCatalog=true',
  'operations-ledger PodMonitoring proof passed because the active veyviz-qa namespace contains `podmonitoring.monitoring.googleapis.com/operations-ledger-service`',
  'operations-ledger alert Rules proof passed because the active veyviz-qa namespace contains `rules.monitoring.googleapis.com/operations-ledger-runtime-contract`',
  'Managed Prometheus backend scrape proof passed through the Cloud Monitoring Managed Prometheus REST query API',
  'alert expression evaluation proof passed through the Cloud Monitoring Managed Prometheus REST query API',
  'operations-ledger runtime emitted a tenant-safe Cloud Trace marker accepted by the Cloud Trace backend',
  'bounded Cloud Logging timestamp metadata query returned 5 operations-ledger entries',
  'runtime log proof passed using metadata-only Cloud Logging timestamp evidence',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12L runtime proof file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireValue(actual, expected, label) {
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function requireStringIncludes(actual, expected, label) {
  if (typeof actual !== 'string' || !actual.includes(expected)) {
    errors.push(`${label} must include ${JSON.stringify(expected)}.`);
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) {
      errors.push(`${label} must include ${JSON.stringify(value)}.`);
    }
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

const evidenceSource = readRequired(EVIDENCE_PATH);
const reportSource = readRequired(REPORT_PATH);
const evidence = readJson(EVIDENCE_PATH);

if (evidence) {
  requireValue(evidence.phase, '12L', 'phase');
  requireValue(evidence.statusClass, 'runtime-proof', 'statusClass');
  requireValue(
    evidence.objective,
    'runtime-observability-proof-refresh-with-reproducible-blockers',
    'objective',
  );
  requireValue(
    evidence.runtimeProofAdvancedBeyondCatalog,
    true,
    'runtimeProofAdvancedBeyondCatalog',
  );
  requireStringIncludes(evidence.activeClusterContext, 'veyviz-qa', 'activeClusterContext');
  requireValue(evidence.activeNamespace, 'veyviz-qa', 'activeNamespace');
  requireValue(evidence.projectId, 'veyviz-qa', 'projectId');
  requireValue(
    evidence.operationsLedger?.runtimeContractEndpoint?.proofPassed,
    true,
    'operationsLedger.runtimeContractEndpoint.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.metricsSourceEndpoint?.proofPassed,
    true,
    'operationsLedger.metricsSourceEndpoint.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.podMonitoringResourcePresent,
    true,
    'operationsLedger.podMonitoringResourcePresent',
  );
  requireValue(
    evidence.operationsLedger?.rulesResourcePresent,
    true,
    'operationsLedger.rulesResourcePresent',
  );
  requireValue(
    evidence.operationsLedger?.managedPrometheusBackendScrape?.proofPassed,
    true,
    'operationsLedger.managedPrometheusBackendScrape.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.managedPrometheusBackendScrape?.attempted,
    true,
    'operationsLedger.managedPrometheusBackendScrape.attempted',
  );
  for (const metricName of [
    'operations_ledger_observability_contract_source_ready',
    'operations_ledger_observability_live_proof_passed',
    'operations_ledger_observability_tenant_safe_attributes_only',
  ]) {
    requireValue(
      evidence.operationsLedger?.managedPrometheusBackendScrape?.queryResultCounts?.[metricName],
      1,
      `operationsLedger.managedPrometheusBackendScrape.queryResultCounts.${metricName}`,
    );
  }
  requireValue(
    evidence.operationsLedger?.alertEvaluation?.proofPassed,
    true,
    'operationsLedger.alertEvaluation.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.alertEvaluation?.attempted,
    true,
    'operationsLedger.alertEvaluation.attempted',
  );
  for (const alertName of [
    'OperationsLedgerRuntimeContractMissing',
    'OperationsLedgerReadyDeepHealthFailing',
    'OperationsLedgerPrivateDbPingLatencyHigh',
  ]) {
    requireValue(
      evidence.operationsLedger?.alertEvaluation?.expressionResultCounts?.[alertName],
      0,
      `operationsLedger.alertEvaluation.expressionResultCounts.${alertName}`,
    );
  }
  requireValue(
    evidence.operationsLedger?.traceExport?.attempted,
    true,
    'operationsLedger.traceExport.attempted',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.proofPassed,
    true,
    'operationsLedger.traceExport.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.attempted,
    true,
    'operationsLedger.traceExport.runtimeMarkerEndpoint.attempted',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.proofPassed,
    true,
    'operationsLedger.traceExport.runtimeMarkerEndpoint.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.traceBackendStatus,
    'accepted',
    'operationsLedger.traceExport.runtimeMarkerEndpoint.traceBackendStatus',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.tenantSafeAttributesOnly,
    true,
    'operationsLedger.traceExport.runtimeMarkerEndpoint.tenantSafeAttributesOnly',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.rawTenantPayloadLoggingAllowed,
    false,
    'operationsLedger.traceExport.runtimeMarkerEndpoint.rawTenantPayloadLoggingAllowed',
  );
  requireValue(
    evidence.operationsLedger?.traceExport?.runtimeMarkerEndpoint?.credentialLoggingAllowed,
    false,
    'operationsLedger.traceExport.runtimeMarkerEndpoint.credentialLoggingAllowed',
  );
  requireValue(
    evidence.operationsLedger?.runtimeLogs?.attempted,
    true,
    'operationsLedger.runtimeLogs.attempted',
  );
  requireValue(
    evidence.operationsLedger?.runtimeLogs?.proofPassed,
    true,
    'operationsLedger.runtimeLogs.proofPassed',
  );
  requireValue(
    evidence.operationsLedger?.runtimeLogs?.metadataQueryPassed,
    true,
    'operationsLedger.runtimeLogs.metadataQueryPassed',
  );
  requireValue(
    evidence.operationsLedger?.runtimeLogs?.metadataEntryCount,
    5,
    'operationsLedger.runtimeLogs.metadataEntryCount',
  );
  requireValue(
    evidence.tenantSafeEvidence?.noRawLogsCommitted,
    true,
    'tenantSafeEvidence.noRawLogsCommitted',
  );
  requireValue(
    evidence.tenantSafeEvidence?.noTenantPayloadsCommitted,
    true,
    'tenantSafeEvidence.noTenantPayloadsCommitted',
  );
  requireValue(
    evidence.tenantSafeEvidence?.noTokensOrSecretsPrinted,
    true,
    'tenantSafeEvidence.noTokensOrSecretsPrinted',
  );
  requireValue(
    evidence.tenantSafeEvidence?.onlyAllowlistedMarkersCaptured,
    true,
    'tenantSafeEvidence.onlyAllowlistedMarkersCaptured',
  );
  requireValue(evidence.exactBlockers?.length, 0, 'exactBlockers.length');
  requireArrayIncludes(
    evidence.validationCommands,
    [
      'kubectl config current-context',
      'kubectl get ns veyviz-qa veyviz-prod --ignore-not-found',
      'kubectl -n veyviz-qa get podmonitoring,rules -l observability.veyviz.com/service-name=operations-ledger-service -o name',
      'Cloud Monitoring Managed Prometheus REST GET /v1/projects/veyviz-qa/location/global/prometheus/api/v1/query for operations-ledger source metrics',
      'Cloud Monitoring Managed Prometheus REST GET /v1/projects/veyviz-qa/location/global/prometheus/api/v1/query for operations-ledger alert expressions',
      'kubectl exec operations-ledger-service /observability/trace-marker tenant-safe status-only Cloud Trace marker write',
      'gcloud logging read operations-ledger-service bounded timestamp metadata only',
      'node --test tools/architecture/check-phase-12l-runtime-observability-proof.test.mjs',
      'node tools/architecture/check-phase-12l-runtime-observability-proof.mjs',
    ],
    'validationCommands',
  );
  requireArrayIncludes(
    evidence.tenantSafeEvidence?.allowlistedMarkers,
    ['Cloud Trace marker count', 'Cloud Logging timestamp count'],
    'tenantSafeEvidence.allowlistedMarkers',
  );
  if (!Array.isArray(evidence.commandObservations) || evidence.commandObservations.length < 5) {
    errors.push('commandObservations must include sanitized command status markers.');
  } else {
    const traceObservation = evidence.commandObservations.find((observation) =>
      String(observation.command ?? '').includes('fetch trace marker endpoint'),
    );
    let marker;
    try {
      marker = JSON.parse(traceObservation?.stdoutMarker ?? '{}');
    } catch {
      errors.push('trace marker commandObservation stdoutMarker must be JSON.');
    }
    if (marker?.rawTenantPayloadLoggingAllowed === true) {
      errors.push(
        'commandObservations must not report rawTenantPayloadLoggingAllowed=true; use rawTenantPayloadLoggingBlocked=true for the sanitized marker.',
      );
    }
    if (marker?.credentialLoggingAllowed === true) {
      errors.push(
        'commandObservations must not report credentialLoggingAllowed=true; use credentialLoggingBlocked=true for the sanitized marker.',
      );
    }
    requireValue(
      marker?.rawTenantPayloadLoggingBlocked,
      true,
      'commandObservations.rawTenantPayloadLoggingBlocked',
    );
    requireValue(
      marker?.credentialLoggingBlocked,
      true,
      'commandObservations.credentialLoggingBlocked',
    );
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(EVIDENCE_PATH, evidenceSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12L runtime observability proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12L runtime observability proof check passed.');
