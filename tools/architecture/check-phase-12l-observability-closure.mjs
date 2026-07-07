#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12l-observability-closure.json';
const REPORT_PATH = args.get('--report') ?? 'docs/architecture/phase-12l-observability-closure.md';
const SOURCE_PATH = args.get('--source') ?? 'libs/contracts/src/observability-boundary.ts';
const INDEX_PATH = args.get('--index') ?? 'libs/contracts/src/index.ts';
const HELM_OBSERVABILITY_PATH =
  args.get('--helm-observability') ??
  'deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml';
const HELM_VALUES_PATH = args.get('--helm-values') ?? 'deploy/helm/veyviz-hub/values.yaml';
const RUNTIME_PROOF_PATH =
  args.get('--runtime-proof') ??
  'artifacts/architecture/phase-12l-runtime-observability-proof.json';

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-12l-observability-closure.test.mjs',
  'node tools/architecture/check-phase-12l-observability-closure.mjs',
  'node --test tools/architecture/check-phase-12l-runtime-observability-proof.test.mjs',
  'node tools/architecture/check-phase-12l-runtime-observability-proof.mjs',
  'pnpm --filter @veyviz/alerts run test -- observability/alerts-log-safety.spec.ts --runInBand',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/contracts run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_SERVICES = new Map([
  ['api-gateway', 'live-evidence'],
  ['reports-service', 'live-evidence'],
  ['alerts-service', 'pending-runtime-rollout'],
  ['lpr-service', 'pending-runtime-rollout'],
  ['legal-service', 'pending-runtime-rollout'],
  ['policy-audit-service', 'pending-runtime-rollout'],
  ['runtime-config-controller', 'pending-runtime-rollout'],
  ['device-identity-service', 'pending-runtime-rollout'],
  ['operations-ledger-service', 'pending-runtime-rollout'],
  ['dashboard-read-model', 'pending-runtime-rollout'],
]);

const REQUIRED_BLOCKERS = [
  '12I external AI service-client harness audit, metrics, trace, and real public mTLS app-path proof is carried forward; broader platform observability remains blocked by the service-specific gaps below',
  'alerts-service tenant-safe logs metrics traces and alert rules need runtime rollout evidence',
  'lpr-service service-level telemetry and alert rules need runtime rollout evidence',
  'legal-service live health is pass; service-level logs metrics traces alert rules and legal traffic telemetry remain pending',
  'policy-audit-service audit telemetry and alert rules need runtime rollout evidence',
  'runtime-config-controller target-workload mutation telemetry waits for active consumers',
  'device-identity-service runtime deployment exists; private DB ownership, mTLS validation, metrics, traces, and alert rules remain pending',
  'operations-ledger-service source package exists and runtime health is pass; traffic migration, private DB runtime ownership, trace export, runtime log proof, and production rollout proof remain pending',
  'operations-ledger-service runtime telemetry source endpoint and metrics endpoint pass in reachable QA runtime; live QA PodMonitoring/Rules resources are present, Managed Prometheus REST backend scrape plus alert expression evaluation pass, bounded Cloud Trace returned zero trace markers, and bounded Cloud Logging metadata returned five entries, but trace export, raw runtime log safety proof, production rollout proof, and traffic migration remain pending',
  'dashboard-read-model durable projection telemetry and alerting are pending',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12L Observability Closure',
  '`observabilityDecisionCompleted=true`',
  '`serviceObservabilityCatalogCreated=true`',
  '`logsRequired=true`',
  '`metricsRequired=true`',
  '`tracesRequired=true`',
  '`alertsRequired=true`',
  '`runbooksRequired=true`',
  '`alertsTenantSafeLoggingSourceProofPassed=true`',
  '`alertsRiskyNotificationLogRedactionSourceAdded=true`',
  '`alertsRedisUrlLoggingRedacted=true`',
  '`alertsLogSafetyLocalTestPassed=true`',
  '`fullRuntimeObservabilityComplete=false`',
  '`observabilityAlertsRuntimeComplete=false`',
  '`productionReady=false`',
  'Reports-service has carried-forward Phase 6C/6D live evidence',
  'API Gateway has carried-forward Phase 6F/6G live evidence',
  'Tenant-safe runtime health evidence was collected for legal-service, LPR-service, policy-audit-service, operations-ledger-service, and runtime-config-controller.',
  'Device-identity-service runtime deployment evidence exists, but the raw TCP probe is not counted as fresh health proof.',
  'Operations-ledger-service source package exists and runtime health is pass; traffic migration, private DB runtime ownership, trace export, runtime log proof, and production rollout proof remain pending.',
  'Operations-ledger-service now has tenant-safe QA runtime proof for the observability contract endpoint and Prometheus metrics source endpoint.',
  'metric names `operations_ledger_observability_contract_source_ready`, `operations_ledger_observability_live_proof_passed`, and `operations_ledger_observability_tenant_safe_attributes_only`.',
  'The latest reproducible live refresh found operations-ledger `PodMonitoring` and `Rules` resources with the 12L observability label in the reachable QA namespace.',
  'operations-ledger PodMonitoring proof passed because the active veyviz-qa namespace contains `podmonitoring.monitoring.googleapis.com/operations-ledger-service`.',
  'operations-ledger alert Rules proof passed because the active veyviz-qa namespace contains `rules.monitoring.googleapis.com/operations-ledger-runtime-contract`.',
  '`phase-12l-runtime-observability-proof.json`',
  '`runtimeProofAdvancedBeyondCatalog=true`',
  'Managed Prometheus backend scrape proof passed through the Cloud Monitoring Managed Prometheus REST query API',
  'alert expression evaluation proof passed through the Cloud Monitoring Managed Prometheus REST query API',
  'bounded Cloud Trace query completed successfully but returned zero operations-ledger trace markers',
  'bounded Cloud Logging timestamp metadata query returned 5 operations-ledger entries',
  'runtime log proof remains blocked because raw runtime logs were intentionally not committed',
  'Production namespace proof was not available from the active QA cluster context.',
  'The compatibility `ServiceMonitor` selector is aligned with the deployed operations-ledger workload label `app.kubernetes.io/name: operations-ledger-service`, matching the GKE `PodMonitoring` selector.',
  'Alerts-service now has a local log-safety helper for observability logging.',
  '`services/alerts/src/services/watchlist.store.ts` no longer logs the resolved Redis URL after connecting.',
  '`services/alerts/src/notification.service.ts` no longer logs notification recipients, alert body text, email subjects, full snapshot URLs, or raw send-failure recipient identifiers.',
  'Alerts-service still needs live rollout, metrics, traces, alert rules, backend scrape, and alert evaluation before `alertsObservabilityRuntimeComplete` can become true.',
  'Phase 12M and Phase 12Z artifacts/checkers are present in this worktree, and both remain blocked.',
  '12I external AI service-client harness proof now carries forward audit, metrics, trace, and real public mTLS app-path evidence into this observability gate.',
  '`finalGateUpdated=false`',
  'Do not mark final gates passed until the upstream blocker artifacts are genuinely closed.',
];

const SECRET_LOOKING_FRAGMENTS = [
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

const errors = [];

const STATUS_CLASS_VALUES = new Set([
  'design-only',
  'source-ready',
  'durable-source-ready',
  'runtime-proof',
  'production-gate-proof',
  'blocked',
]);

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12L file: ${filePath}`);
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

function requireValue(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

function requireKindSelector(filePath, source, kind, selectorFragment) {
  const kindIndex = source.indexOf(`kind: ${kind}`);
  if (kindIndex === -1) {
    errors.push(`${filePath} must include kind: ${kind}`);
    return;
  }
  const nextDocumentIndex = source.indexOf('\n---', kindIndex + 1);
  const documentSource =
    nextDocumentIndex === -1 ? source.slice(kindIndex) : source.slice(kindIndex, nextDocumentIndex);
  const selectorIndex = documentSource.indexOf('selector:');
  if (selectorIndex === -1) {
    errors.push(`${filePath} ${kind} must include a selector.`);
    return;
  }
  const selectorSource = documentSource.slice(selectorIndex);
  if (!selectorSource.includes(selectorFragment)) {
    errors.push(`${filePath} ${kind} selector must include ${selectorFragment}.`);
  }
}

function getKindDocument(source, kind) {
  const kindIndex = source.indexOf(`kind: ${kind}`);
  if (kindIndex === -1) return '';
  const nextDocumentIndex = source.indexOf('\n---', kindIndex + 1);
  return nextDocumentIndex === -1
    ? source.slice(kindIndex)
    : source.slice(kindIndex, nextDocumentIndex);
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const sourceText = readRequired(SOURCE_PATH);
const indexText = readRequired(INDEX_PATH);
const alertsLogSafetyText = readRequired('services/alerts/src/observability/alerts-log-safety.ts');
const alertsLogSafetySpecText = readRequired(
  'services/alerts/src/observability/alerts-log-safety.spec.ts',
);
const alertsNotificationText = readRequired('services/alerts/src/notification.service.ts');
const alertsWatchlistText = readRequired('services/alerts/src/services/watchlist.store.ts');
const helmObservabilityText = readRequired(HELM_OBSERVABILITY_PATH);
const helmValuesText = readRequired(HELM_VALUES_PATH);
const runtimeProofSource = readRequired(RUNTIME_PROOF_PATH);
const artifact = readJson(ARTIFACT_PATH);
const runtimeProof = readJson(RUNTIME_PROOF_PATH);

if (artifact) {
  if (!STATUS_CLASS_VALUES.has(artifact.statusClass)) {
    errors.push('statusClass must use the Phase statusClass taxonomy.');
  }
  requireValue(artifact.statusClass, 'blocked', 'statusClass');
  requireValue(artifact.runtimeEndpointProofStatus, 'partial', 'runtimeEndpointProofStatus');
  requireValue(artifact.liveProofPassed, false, 'liveProofPassed');
  requireValue(artifact.phase, '12L', 'phase');
  requireValue(
    artifact.objective,
    'observability-closure-catalog-and-runtime-gap-evidence',
    'objective',
  );
  requireValue(artifact.liveMutationPerformed, false, 'liveMutationPerformed');
  requireValue(artifact.sourceMutationPerformed, true, 'sourceMutationPerformed');
  requireValue(artifact.observabilityDecisionCompleted, true, 'observabilityDecisionCompleted');
  requireValue(
    artifact.serviceObservabilityCatalogCreated,
    true,
    'serviceObservabilityCatalogCreated',
  );
  requireValue(artifact.logsRequired, true, 'logsRequired');
  requireValue(artifact.metricsRequired, true, 'metricsRequired');
  requireValue(artifact.tracesRequired, true, 'tracesRequired');
  requireValue(artifact.alertsRequired, true, 'alertsRequired');
  requireValue(artifact.runbooksRequired, true, 'runbooksRequired');
  requireValue(artifact.tenantSafeTelemetryRulesDefined, true, 'tenantSafeTelemetryRulesDefined');
  requireValue(
    artifact.externalAiSyntheticHarnessObservabilityEvidenceRequired,
    true,
    'externalAiSyntheticHarnessObservabilityEvidenceRequired',
  );
  requireValue(
    artifact.externalAiSyntheticHarnessAuditEvidenceProofPassed,
    true,
    'externalAiSyntheticHarnessAuditEvidenceProofPassed',
  );
  requireValue(
    artifact.externalAiSyntheticHarnessMetricsEvidenceProofPassed,
    true,
    'externalAiSyntheticHarnessMetricsEvidenceProofPassed',
  );
  requireValue(
    artifact.externalAiSyntheticHarnessTraceEvidenceProofPassed,
    true,
    'externalAiSyntheticHarnessTraceEvidenceProofPassed',
  );
  requireValue(
    artifact.externalAiSyntheticHarnessRealPublicMtlsAppPathProofPassed,
    true,
    'externalAiSyntheticHarnessRealPublicMtlsAppPathProofPassed',
  );
  requireValue(
    artifact.externalAiSyntheticHarnessHandshakeOnlyAcceptedForCompletion,
    false,
    'externalAiSyntheticHarnessHandshakeOnlyAcceptedForCompletion',
  );
  requireValue(artifact.redactionRulesDefined, true, 'redactionRulesDefined');
  requireValue(artifact.rawTenantPayloadLoggingAllowed, false, 'rawTenantPayloadLoggingAllowed');
  requireValue(artifact.credentialLoggingAllowed, false, 'credentialLoggingAllowed');
  requireValue(artifact.browserTokenLoggingAllowed, false, 'browserTokenLoggingAllowed');
  requireValue(artifact.storageStateLoggingAllowed, false, 'storageStateLoggingAllowed');
  requireValue(artifact.reportsObservabilityLiveEvidence, true, 'reportsObservabilityLiveEvidence');
  requireValue(
    artifact.apiGatewayObservabilityLiveEvidence,
    true,
    'apiGatewayObservabilityLiveEvidence',
  );
  requireValue(
    artifact.tenantSafeRuntimeHealthEvidenceCollected,
    true,
    'tenantSafeRuntimeHealthEvidenceCollected',
  );
  requireValue(
    artifact.runtimeHealthEvidenceScope,
    'tenant-safe live/ready/deep health probes and deployment metadata only; no raw logs, tenant payloads, tokens, cookies, or secret values committed',
    'runtimeHealthEvidenceScope',
  );
  requireValue(
    artifact.legalServiceRuntimeHealthEvidence,
    true,
    'legalServiceRuntimeHealthEvidence',
  );
  requireValue(artifact.lprServiceRuntimeHealthEvidence, true, 'lprServiceRuntimeHealthEvidence');
  requireValue(
    artifact.policyAuditServiceRuntimeHealthEvidence,
    true,
    'policyAuditServiceRuntimeHealthEvidence',
  );
  requireValue(
    artifact.operationsLedgerServiceRuntimeHealthEvidence,
    true,
    'operationsLedgerServiceRuntimeHealthEvidence',
  );
  requireValue(
    artifact.operationsLedgerRuntimeTelemetrySourceReady,
    true,
    'operationsLedgerRuntimeTelemetrySourceReady',
  );
  requireValue(
    artifact.operationsLedgerRuntimeTelemetryDurableSourceReady,
    true,
    'operationsLedgerRuntimeTelemetryDurableSourceReady',
  );
  requireValue(
    artifact.operationsLedgerRuntimeTelemetryHelmBacked,
    true,
    'operationsLedgerRuntimeTelemetryHelmBacked',
  );
  requireValue(
    artifact.operationsLedgerPrometheusOperatorSelectorAligned,
    true,
    'operationsLedgerPrometheusOperatorSelectorAligned',
  );
  requireValue(
    artifact.operationsLedgerRuntimeEndpointLiveProofPassed,
    true,
    'operationsLedgerRuntimeEndpointLiveProofPassed',
  );
  requireValue(
    artifact.operationsLedgerRuntimeMetricsEndpointProofPassed,
    true,
    'operationsLedgerRuntimeMetricsEndpointProofPassed',
  );
  requireValue(
    artifact.operationsLedgerRuntimeEndpointLiveProofEnvironment,
    'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 namespace veyviz-qa',
    'operationsLedgerRuntimeEndpointLiveProofEnvironment',
  );
  requireValue(
    artifact.operationsLedgerRuntimeEndpointLiveProofScope,
    'tenant-safe localhost port-forward to ClusterIP service only; checked HTTP status and allowlisted marker presence for service name, tenant safety object, and Prometheus metric names; no raw logs, tenant payloads, tokens, cookies, or secret values printed or committed',
    'operationsLedgerRuntimeEndpointLiveProofScope',
  );
  requireArrayIncludes(
    artifact.operationsLedgerRuntimeEndpointLiveProofMetricNames,
    [
      'operations_ledger_observability_contract_source_ready',
      'operations_ledger_observability_live_proof_passed',
      'operations_ledger_observability_tenant_safe_attributes_only',
    ],
    'operationsLedgerRuntimeEndpointLiveProofMetricNames',
  );
  requireValue(
    artifact.operationsLedgerPodMonitoringLiveResourceCount,
    1,
    'operationsLedgerPodMonitoringLiveResourceCount',
  );
  requireValue(
    artifact.operationsLedgerRulesLiveResourceCount,
    1,
    'operationsLedgerRulesLiveResourceCount',
  );
  requireValue(
    artifact.operationsLedgerMetricsBackendScrapeProofPassed,
    true,
    'operationsLedgerMetricsBackendScrapeProofPassed',
  );
  requireValue(
    artifact.operationsLedgerAlertRulePresenceLiveProofPassed,
    true,
    'operationsLedgerAlertRulePresenceLiveProofPassed',
  );
  requireValue(
    artifact.operationsLedgerAlertEvaluationProofPassed,
    true,
    'operationsLedgerAlertEvaluationProofPassed',
  );
  requireValue(
    artifact.operationsLedgerTraceQueryAttempted,
    true,
    'operationsLedgerTraceQueryAttempted',
  );
  requireValue(
    artifact.operationsLedgerTraceMarkerResultCount,
    0,
    'operationsLedgerTraceMarkerResultCount',
  );
  requireValue(
    artifact.operationsLedgerRuntimeLogMetadataQueryPassed,
    true,
    'operationsLedgerRuntimeLogMetadataQueryPassed',
  );
  requireValue(
    artifact.operationsLedgerRuntimeLogMetadataEntryCount,
    5,
    'operationsLedgerRuntimeLogMetadataEntryCount',
  );
  requireValue(
    artifact.operationsLedgerRuntimeTelemetryLiveProofPassed,
    false,
    'operationsLedgerRuntimeTelemetryLiveProofPassed',
  );
  requireValue(artifact.phase12MArtifactAvailable, true, 'phase12MArtifactAvailable');
  requireValue(artifact.phase12ZArtifactAvailable, true, 'phase12ZArtifactAvailable');
  requireValue(artifact.finalGateUpdated, false, 'finalGateUpdated');
  requireValue(
    artifact.finalGateUpdateBlockedReason,
    'Phase 12M and Phase 12Z artifacts/checkers are present but blocked; Phase 12L has QA runtime endpoint, PodMonitoring/Rules, Managed Prometheus backend scrape, alert expression evaluation proof, bounded zero-result Cloud Trace proof, and bounded Cloud Logging metadata proof for operations-ledger but still has pending trace export, raw runtime log safety proof, production rollout proof, traffic migration, and several service observability blockers.',
    'finalGateUpdateBlockedReason',
  );
  requireValue(
    artifact.runtimeConfigControllerRuntimeHealthEvidence,
    true,
    'runtimeConfigControllerRuntimeHealthEvidence',
  );
  requireValue(
    artifact.deviceIdentityRuntimeDeploymentEvidence,
    true,
    'deviceIdentityRuntimeDeploymentEvidence',
  );
  requireValue(
    artifact.deviceIdentityTcpHealthProbeStatus,
    'not-counted-raw-frame-timeout',
    'deviceIdentityTcpHealthProbeStatus',
  );
  requireValue(
    artifact.alertsTenantSafeLoggingSourceProofPassed,
    true,
    'alertsTenantSafeLoggingSourceProofPassed',
  );
  requireValue(
    artifact.alertsRiskyNotificationLogRedactionSourceAdded,
    true,
    'alertsRiskyNotificationLogRedactionSourceAdded',
  );
  requireValue(artifact.alertsRedisUrlLoggingRedacted, true, 'alertsRedisUrlLoggingRedacted');
  requireValue(artifact.alertsLogSafetyLocalTestPassed, true, 'alertsLogSafetyLocalTestPassed');
  requireValue(
    artifact.fullRuntimeObservabilityComplete,
    false,
    'fullRuntimeObservabilityComplete',
  );
  requireValue(
    artifact.observabilityAlertsRuntimeComplete,
    false,
    'observabilityAlertsRuntimeComplete',
  );
  requireValue(artifact.productionReady, false, 'productionReady');
  requireValue(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  requireValue(artifact.secretValuesDecoded, false, 'secretValuesDecoded');
  requireValue(artifact.tokensPrinted, false, 'tokensPrinted');
  requireValue(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  requireValue(artifact.rawLogsCommitted, false, 'rawLogsCommitted');
  requireValue(artifact.tenantPayloadsCommitted, false, 'tenantPayloadsCommitted');

  requireArrayIncludes(
    artifact.sourceFiles,
    ['libs/contracts/src/observability-boundary.ts', 'libs/contracts/src/index.ts'],
    'sourceFiles',
  );
  requireArrayIncludes(
    artifact.sourceFiles,
    [
      'services/alerts/src/observability/alerts-log-safety.ts',
      'services/alerts/src/observability/alerts-log-safety.spec.ts',
      'services/alerts/src/notification.service.ts',
      'services/alerts/src/services/watchlist.store.ts',
    ],
    'sourceFiles',
  );
  requireArrayIncludes(
    artifact.sourceFiles,
    ['services/operations-ledger/src/observability/operations-ledger-observability.controller.ts'],
    'sourceFiles',
  );
  requireArrayIncludes(
    artifact.sourceFiles,
    [
      'deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml',
      'deploy/helm/veyviz-hub/values.yaml',
      'artifacts/architecture/phase-12l-runtime-observability-proof.json',
      'tools/architecture/check-phase-12l-runtime-observability-proof.mjs',
      'tools/architecture/check-phase-12l-runtime-observability-proof.test.mjs',
    ],
    'sourceFiles',
  );
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');

  requireValue(
    artifact.existingEvidenceCarriedForward?.phase6CReportsTenantSafeTelemetryObserved,
    true,
    'phase6CReportsTenantSafeTelemetryObserved',
  );
  requireValue(
    artifact.existingEvidenceCarriedForward?.phase6FApiGatewayMetadataLive,
    true,
    'phase6FApiGatewayMetadataLive',
  );

  if (!Array.isArray(artifact.serviceRequirements)) {
    errors.push('serviceRequirements must be an array.');
  } else {
    for (const [service, runtimeStatus] of REQUIRED_SERVICES) {
      const entry = artifact.serviceRequirements.find((candidate) => candidate.service === service);
      if (!entry) {
        errors.push(`serviceRequirements must include ${service}.`);
        continue;
      }
      requireValue(entry.runtimeStatus, runtimeStatus, `${service}.runtimeStatus`);
      if (service === 'operations-ledger-service') {
        requireValue(
          entry.runtimeTelemetrySource,
          'durable-source-ready',
          'operations-ledger-service.runtimeTelemetrySource',
        );
        requireValue(
          entry.helmBacked,
          true,
          'operations-ledger-service.runtimeTelemetrySource.helmBacked',
        );
        requireValue(
          entry.runtimeEndpointLiveProof,
          'qa-endpoint-and-metrics-source-pass',
          'operations-ledger-service.runtimeEndpointLiveProof',
        );
        requireValue(
          entry.podMonitoringLiveResourceCount,
          1,
          'operations-ledger-service.podMonitoringLiveResourceCount',
        );
        requireValue(
          entry.rulesLiveResourceCount,
          1,
          'operations-ledger-service.rulesLiveResourceCount',
        );
        requireValue(
          entry.traceMarkerResultCount,
          0,
          'operations-ledger-service.traceMarkerResultCount',
        );
        requireValue(
          entry.runtimeLogMetadataEntryCount,
          5,
          'operations-ledger-service.runtimeLogMetadataEntryCount',
        );
      }
    }
  }
}

if (runtimeProof) {
  requireValue(runtimeProof.phase, '12L', 'runtimeProof.phase');
  requireValue(runtimeProof.statusClass, 'blocked', 'runtimeProof.statusClass');
  requireValue(
    runtimeProof.runtimeProofAdvancedBeyondCatalog,
    true,
    'runtimeProof.runtimeProofAdvancedBeyondCatalog',
  );
  requireValue(
    runtimeProof.operationsLedger?.runtimeContractEndpoint?.proofPassed,
    true,
    'runtimeProof.operationsLedger.runtimeContractEndpoint.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.metricsSourceEndpoint?.proofPassed,
    true,
    'runtimeProof.operationsLedger.metricsSourceEndpoint.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.managedPrometheusBackendScrape?.proofPassed,
    true,
    'runtimeProof.operationsLedger.managedPrometheusBackendScrape.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.alertEvaluation?.proofPassed,
    true,
    'runtimeProof.operationsLedger.alertEvaluation.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.traceExport?.attempted,
    true,
    'runtimeProof.operationsLedger.traceExport.attempted',
  );
  requireValue(
    runtimeProof.operationsLedger?.traceExport?.proofPassed,
    false,
    'runtimeProof.operationsLedger.traceExport.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.traceExport?.resultCount,
    0,
    'runtimeProof.operationsLedger.traceExport.resultCount',
  );
  requireValue(
    runtimeProof.operationsLedger?.runtimeLogs?.attempted,
    true,
    'runtimeProof.operationsLedger.runtimeLogs.attempted',
  );
  requireValue(
    runtimeProof.operationsLedger?.runtimeLogs?.proofPassed,
    false,
    'runtimeProof.operationsLedger.runtimeLogs.proofPassed',
  );
  requireValue(
    runtimeProof.operationsLedger?.runtimeLogs?.metadataQueryPassed,
    true,
    'runtimeProof.operationsLedger.runtimeLogs.metadataQueryPassed',
  );
  requireValue(
    runtimeProof.tenantSafeEvidence?.noRawLogsCommitted,
    true,
    'runtimeProof.tenantSafeEvidence.noRawLogsCommitted',
  );
  requireValue(
    runtimeProof.tenantSafeEvidence?.noTenantPayloadsCommitted,
    true,
    'runtimeProof.tenantSafeEvidence.noTenantPayloadsCommitted',
  );
  requireValue(
    runtimeProof.tenantSafeEvidence?.noTokensOrSecretsPrinted,
    true,
    'runtimeProof.tenantSafeEvidence.noTokensOrSecretsPrinted',
  );
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(SOURCE_PATH, sourceText, [
  'OBSERVABILITY_SERVICE_REQUIREMENTS',
  'OBSERVABILITY_RUNTIME_TELEMETRY_SLICES',
  "OBSERVABILITY_BOUNDARY_VERSION = '12L-observability-closure-v1'",
  "service: 'api-gateway'",
  "runtimeStatus: 'live-evidence'",
  "service: 'device-identity-service'",
  "runtimeStatus: 'pending-runtime-rollout'",
  'rawTenantPayloadLoggingAllowed: false',
  'credentialLoggingAllowed: false',
  'browserTokenLoggingAllowed: false',
  'storageStateLoggingAllowed: false',
  "service: 'operations-ledger-service'",
  "route: '/observability/runtime-contract'",
]);
requireFragments(INDEX_PATH, indexText, ["export * from './observability-boundary';"]);
requireFragments('services/alerts/src/observability/alerts-log-safety.ts', alertsLogSafetyText, [
  'summarizeRedisEndpoint',
  'summarizeRecipients',
  'summarizeRecipient',
  'summarizeSnapshotUrl',
  'sanitizeLogError',
  'createHash',
]);
requireFragments(
  'services/alerts/src/observability/alerts-log-safety.spec.ts',
  alertsLogSafetySpecText,
  [
    'summarizes Redis endpoints without credentials or full URL',
    'summarizes recipients as counts and hashes only',
    'summarizes snapshot URLs without query strings, credentials, or raw paths',
    'sanitizes errors by type only',
    'signed-value',
  ],
);
requireFragments('services/alerts/src/services/watchlist.store.ts', alertsWatchlistText, [
  'summarizeRedisEndpoint(this.redisUrl)',
]);
requireFragments('services/alerts/src/notification.service.ts', alertsNotificationText, [
  "summarizeRecipients('whatsapp', whatsappRecipients)",
  "summarizeRecipients('email', emailRecipients)",
  "summarizeRecipient('whatsapp', raw)",
  "summarizeRecipient('whatsapp', to)",
  "summarizeRecipient('email', to)",
  'summarizeSnapshotUrl(alert.snapshotUrl)',
  'summarizeSnapshotUrl(snapshotUrl)',
  'sanitizeLogError(error)',
]);
for (const forbidden of [
  'Watchlist Redis connected (${this.redisUrl})',
  'WhatsApp payload -> to=',
  'Email payload -> to=',
  'Skipping invalid email recipients: ${invalidEmailRecipients.join',
  'Skipping WhatsApp recipient with invalid number: ${raw}',
  'WhatsApp alert sent to ${to}',
  'WhatsApp send failed for ${to}:',
  'Email alert sent to ${to}',
  'Email send failed for ${to}:',
  'for ${snapshotUrl}',
]) {
  if (alertsNotificationText.includes(forbidden) || alertsWatchlistText.includes(forbidden)) {
    errors.push(`alerts log source must not include raw logging pattern: ${forbidden}`);
  }
}
requireFragments(HELM_OBSERVABILITY_PATH, helmObservabilityText, [
  'apiVersion: monitoring.googleapis.com/v1',
  'kind: PodMonitoring',
  'kind: Rules',
  'observability.veyviz.com/service-name: operations-ledger-service',
  'operations-ledger-service',
  'path: {{ $metricsPath | quote }}',
  'port: http',
  'observability.veyviz.com/runtime-contract-path: {{ $runtimeContractPath | quote }}',
  'OperationsLedgerRuntimeContractMissing',
  'OperationsLedgerReadyDeepHealthFailing',
  'OperationsLedgerPrivateDbPingLatencyHigh',
  'operations-ledger-runtime-contract',
  'prometheusOperator.enabled',
]);
requireKindSelector(
  HELM_OBSERVABILITY_PATH,
  helmObservabilityText,
  'PodMonitoring',
  'app.kubernetes.io/name: operations-ledger-service',
);
if (getKindDocument(helmObservabilityText, 'PodMonitoring').includes('scrapeTimeout')) {
  errors.push(
    `${HELM_OBSERVABILITY_PATH} PodMonitoring must not include scrapeTimeout; the live GKE Managed Prometheus CRD rejects that field.`,
  );
}
requireKindSelector(
  HELM_OBSERVABILITY_PATH,
  helmObservabilityText,
  'ServiceMonitor',
  'app.kubernetes.io/name: operations-ledger-service',
);
requireFragments(HELM_VALUES_PATH, helmValuesText, [
  'observability:',
  'operationsLedger:',
  'enabled: false',
  'provider: gke-managed-prometheus',
  'runtimeContractPath: /observability/runtime-contract',
  'metricsPath: /observability/metrics',
]);

if (
  helmObservabilityText.includes('kind: ServiceMonitor') &&
  !helmObservabilityText.includes('kind: PodMonitoring')
) {
  errors.push(
    `${HELM_OBSERVABILITY_PATH} must not claim GKE live compatibility with ServiceMonitor-only wiring.`,
  );
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);
scanForbidden(SOURCE_PATH, sourceText);
scanForbidden('services/alerts/src/observability/alerts-log-safety.ts', alertsLogSafetyText);
scanForbidden('services/alerts/src/notification.service.ts', alertsNotificationText);
scanForbidden(HELM_OBSERVABILITY_PATH, helmObservabilityText);
scanForbidden(HELM_VALUES_PATH, helmValuesText);
scanForbidden(RUNTIME_PROOF_PATH, runtimeProofSource);

if (errors.length) {
  console.error('Phase 12L observability closure check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12L observability closure check passed.');
