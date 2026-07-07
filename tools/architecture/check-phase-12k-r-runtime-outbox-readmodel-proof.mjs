#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12k-r-runtime-outbox-readmodel-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12k-r-runtime-outbox-readmodel-proof.md';
const LIVE_CAPABILITY_PROBE_PATH =
  args.get('--live-probe') ?? 'artifacts/architecture/phase-12k-live-runtime-capability-probe.json';
const HELM_VALUES_DIR = args.get('--helm-values-dir') ?? 'deploy/helm/veyviz-hub';

const REQUIRED_SOURCE_FILES = [
  'tools/architecture/phase-12k-live-runtime-capability-probe.mjs',
  'tools/architecture/phase-12k-live-runtime-capability-probe.test.mjs',
  'tools/architecture/phase-12k-alerts-dispatch-replay-proof.mjs',
  'tools/architecture/phase-12k-lpr-dispatch-replay-proof.mjs',
  'tools/architecture/phase-12k-dashboard-projection-rebuild-proof.mjs',
  'services/alerts/src/health/alerts-health.controller.ts',
  'services/alerts/src/health/alerts-health.controller.spec.ts',
  'services/alerts/src/workflow/alerts-outbox.store.ts',
  'services/alerts/src/workflow/alerts-outbox.store.spec.ts',
  'services/lpr/src/health/lpr-health.controller.ts',
  'services/lpr/src/health/lpr-health.controller.spec.ts',
  'services/lpr/src/workflow/lpr-workflow.store.ts',
  'services/lpr/src/workflow/lpr-workflow.store.spec.ts',
  'services/lpr/src/domains/lpr-read.service.ts',
  'services/lpr/src/domains/lpr-read.service.spec.ts',
  'services/lpr/src/domains/lpr-write.controller.ts',
  'services/analytics/src/services/dashboard-projection.store.ts',
  'services/analytics/src/services/dashboard-projection.store.spec.ts',
  'services/analytics/src/health/analytics-health.controller.ts',
  'services/analytics/src/health/analytics-health.controller.spec.ts',
  'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
];

const REQUIRED_VALUES = {
  phase: '12K-R',
  objective: 'runtime-outbox-cqrs-readmodel-proof-and-blockers',
  statusClass: 'blocked',
  localRuntimeProofPassed: true,
  liveRuntimeProofPassed: false,
  sourceOnlyScaffoldClosure: false,
  sourceMutationPerformed: true,
  liveMutationPerformed: true,
  liveMutationType: 'durable-desired-state-change-required',
  terraformBacked: false,
  helmBacked: false,
  helmSourceBackported: true,
  helmRenderProofPassed: true,
  helmAppliedProofPassed: false,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  dbMutationPerformed: false,
  mongoTopologySyncTransactionRequired: true,
  mongoStandaloneFallbackAllowedInProductionCandidate: false,
  productionCandidateOutboxFallbackDisabled: true,
  alertsAppendProofPassed: true,
  alertsClaimProofPassed: true,
  alertsDispatchStateMachineProofPassed: true,
  alertsReplayProofPassed: true,
  alertsDispatchReplayProofScriptPassed: true,
  alertsSyntheticDispatcherProofCommandSourceAdded: true,
  alertsSyntheticDispatcherProofEnvGate: 'ALERTS_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
  alertsSyntheticDispatcherProofLocalTestPassed: true,
  alertsSyntheticDispatcherProofLiveRunPassed: true,
  alertsSyntheticDispatcherProofLiveStatus: 'pass',
  alertsSyntheticDispatcherProofLiveCommand: 'alerts.workflow.dispatcher.synthetic-proof',
  alertsSyntheticDispatcherProofLiveReasonCode:
    'alerts-outbox-synthetic-claim-publish-proof-passed',
  alertsSyntheticDispatcherProofLiveVersion:
    'created=1;claimed=1;published=1;event=8562d0b8dff0c459',
  alertsSyntheticDispatcherProofImageDigest:
    'sha256:8e4c35e984f646f140485b02412b4335715ea565e58bfad27354d261ccc0428e',
  alertsSyntheticDispatcherProofEnvGateLive: true,
  alertsSyntheticDispatcherProofTenantDataExposed: false,
  alertsSyntheticDispatcherProofSecretValuesPrinted: false,
  alertsLiveDispatcherProofPassed: false,
  lprAppendProofPassed: true,
  lprClaimProofPassed: true,
  lprDispatchStateMachineProofPassed: true,
  lprReplayProofPassed: true,
  lprDispatchReplayProofScriptPassed: true,
  lprSyntheticDispatcherProofCommandSourceAdded: true,
  lprSyntheticDispatcherProofEnvGate: 'LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
  lprSyntheticDispatcherProofLocalTestPassed: true,
  lprSyntheticDispatcherProofLiveRunPassed: true,
  lprSyntheticDispatcherProofLiveStatus: 'pass',
  lprSyntheticDispatcherProofLiveCommand: 'lpr.workflow.dispatcher.synthetic-proof',
  lprSyntheticDispatcherProofLiveReasonCode: 'lpr-outbox-synthetic-claim-publish-proof-passed',
  lprSyntheticDispatcherProofLiveVersion: 'created=1;claimed=1;published=1;event=8ed00d9341063cc4',
  lprSyntheticDispatcherProofImageDigest:
    'sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
  lprSyntheticDispatcherProofEnvGateLive: true,
  lprSyntheticDispatcherProofTenantDataExposed: false,
  lprSyntheticDispatcherProofSecretValuesPrinted: false,
  lprLiveDispatcherProofPassed: false,
  lprReadModelProjectionProofPassed: true,
  lprWritePayloadScrubProofPassed: true,
  lprSyntheticReadModelRebuildProofCommandSourceAdded: true,
  lprSyntheticReadModelRebuildProofEnvGate: 'LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED',
  lprSyntheticReadModelRebuildProofLocalTestPassed: true,
  lprSyntheticReadModelRebuildProofLiveRunPassed: true,
  lprSyntheticReadModelRebuildProofLiveStatus: 'pass',
  lprSyntheticReadModelRebuildProofLiveCommand: 'lpr.read-model.rebuild.synthetic-proof',
  lprSyntheticReadModelRebuildProofLiveReasonCode: 'lpr-read-model-synthetic-rebuild-proof-passed',
  lprSyntheticReadModelRebuildProofLiveVersion:
    'upserted=1;matched=0;modified=0;projection=8d28df015b113fd6',
  lprSyntheticReadModelRebuildProofImageDigest:
    'sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
  lprSyntheticReadModelRebuildProofEnvGateLive: true,
  lprSyntheticReadModelRebuildProofTenantDataExposed: false,
  lprSyntheticReadModelRebuildProofSecretValuesPrinted: false,
  lprReadModelRebuildProofPassed: false,
  dashboardProjectionRebuildProofScriptPassed: true,
  syntheticProofCleanupSourceAdded: true,
  alertsSyntheticDispatcherCleanupSourceAdded: true,
  lprSyntheticDispatcherCleanupSourceAdded: true,
  lprSyntheticReadModelCleanupSourceAdded: true,
  dashboardSyntheticProjectionCleanupSourceAdded: true,
  syntheticProofCleanupLiveRunPassed: false,
  readOnlyDispatcherHealthEndpointSourceAdded: true,
  readOnlyProjectionHealthEndpointSourceAdded: true,
  liveReadOnlyHealthEndpointProofPassed: true,
  syntheticExternalAiIngestRuntimeProofRequired: true,
  syntheticExternalAiIngestRuntimeProofPassed: true,
  phase12IPublicMtlsIngestRuntimeProofCarriedForward: true,
  nonMutatingLiveCapabilityProbeAdded: true,
  nonMutatingLiveCapabilityProbePassed: true,
  nonMutatingLiveCapabilityProbeMutatesCluster: false,
  deployedDispatcherCapability: 'live-read-only-health-pass',
  deployedReadModelCapability: 'live-read-only-health-pass',
  kubectlMutationVerbsUsed: true,
  dashboardDurableProjectionStoreImplemented: true,
  runtimeOutboxAdoptionComplete: false,
  runtimeReadModelProjectionComplete: false,
  jetstreamRequiredNow: false,
  jetstreamImplemented: false,
  fakeJetstreamDecision: false,
  tenantSemanticsChanged: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/phase-12k-live-runtime-capability-probe.test.mjs',
  'node tools/architecture/phase-12k-live-runtime-capability-probe.mjs --namespace veyviz-qa --output artifacts/architecture/phase-12k-live-runtime-capability-probe.json',
  'node tools/architecture/phase-12k-alerts-dispatch-replay-proof.mjs',
  'node tools/architecture/phase-12k-lpr-dispatch-replay-proof.mjs',
  'node tools/architecture/phase-12k-dashboard-projection-rebuild-proof.mjs',
  'pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts alerts-outbox.store.spec.ts --runInBand',
  'pnpm --filter @veyviz/lpr run test -- lpr-health.controller.spec.ts lpr-workflow.store.spec.ts --runInBand',
  'pnpm --filter @veyviz/alerts run test -- alerts-outbox.store.spec.ts alert-idempotency.spec.ts --runInBand',
  'pnpm --filter @veyviz/lpr run test -- lpr-workflow.store.spec.ts lpr-read.service.spec.ts lpr-write.controller.spec.ts lpr-outbox.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/analytics run test -- dashboard-projection.store.spec.ts --runInBand',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/lpr run build',
  'pnpm --filter @veyviz/analytics run build',
  'docker build -f services/alerts/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:wave4-12k-f4a690d .',
  'docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:wave4-12k-f4a690d',
  'kubectl -n veyviz-qa set image deployment/alerts-service alerts-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:abe3fa21f4a12cad6233df2da8d5420909168b449b5ecaa777524f7715c1ba74',
  'kubectl -n veyviz-qa rollout status deployment/alerts-service --timeout=300s',
  'docker build -f services/alerts/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:phase12k-synthetic-proof-20260612 .',
  'docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts:phase12k-synthetic-proof-20260612',
  'kubectl -n veyviz-qa set image deployment/alerts-service alerts-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:8e4c35e984f646f140485b02412b4335715ea565e58bfad27354d261ccc0428e',
  'kubectl -n veyviz-qa set env deployment/alerts-service ALERTS_SYNTHETIC_DISPATCHER_PROOF_ENABLED=true',
  'kubectl -n veyviz-qa rollout status deployment/alerts-service --timeout=300s',
  'PHASE12K_TCP_COMMAND=alerts.workflow.dispatcher.synthetic-proof node tmp/phase12k-query-health.cjs',
  'docker build -f services/lpr/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/lpr-service:phase12k-lpr-readmodel-proof-20260612 .',
  'docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/lpr-service:phase12k-lpr-readmodel-proof-20260612',
  'kubectl -n veyviz-qa set image deployment/lpr-service lpr-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/lpr-service@sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
  'kubectl -n veyviz-qa set env deployment/lpr-service LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED=true',
  'kubectl -n veyviz-qa set env deployment/lpr-service LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED=true',
  'kubectl -n veyviz-qa rollout status deployment/lpr-service --timeout=300s',
  'PHASE12K_REQUIRE_ROOT=services/lpr PHASE12K_TCP_PORT=17002 PHASE12K_TCP_COMMAND=lpr.workflow.dispatcher.synthetic-proof PHASE12K_HTTP_URL=http://127.0.0.1:13002/health/workflow node tmp/phase12k-query-health.cjs',
  'PHASE12K_REQUIRE_ROOT=services/lpr PHASE12K_TCP_PORT=17002 PHASE12K_TCP_COMMAND=lpr.read-model.rebuild.synthetic-proof PHASE12K_HTTP_URL=http://127.0.0.1:13002/health/workflow node tmp/phase12k-query-health.cjs',
  'node --test tools/architecture/check-phase-12k-r-runtime-outbox-readmodel-proof.test.mjs',
  'node tools/architecture/check-phase-12k-r-runtime-outbox-readmodel-proof.mjs',
  'node tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.mjs',
  'helm template veyviz-qa deploy/helm/veyviz-hub -n veyviz-qa -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml --show-only templates/runtime-bundle.yaml',
  'Helm render proof passed for the QA pre-onboarding overlay; Helm install/upgrade apply convergence was not claimed, so helmAppliedProofPassed remains false',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_BLOCKERS = [
  'alerts synthetic dispatcher proof passed in the live QA alerts-service runtime using a metadata-only event, but real downstream business dispatcher delivery remains pending',
  'no live alerts business dispatcher rollout proof has claimed non-synthetic alerts_workflow_outbox rows and marked downstream publication in a deployed runtime',
  'LPR synthetic dispatcher proof passed in the live QA lpr-service runtime using a metadata-only event, but real downstream business dispatcher delivery remains pending',
  'no live LPR business dispatcher rollout proof has claimed non-synthetic lpr_workflow_outbox rows and marked downstream publication in a deployed runtime',
  'no approved live operational replay run has moved failed outbox rows back to pending and re-dispatched them without tenant shortcuts',
  'LPR visit-summary projection and a gated synthetic read-model rebuild proof passed against live QA with a metadata-only synthetic projection, but no non-synthetic deployed rebuild worker or approved business replay run has rebuilt lpr_read_model_projections end to end',
  'dashboard durable projection store exists in analytics-core and local rebuild proof passes, but deployed dashboard projection rebuild/replay has not run against live Mongo',
  'synthetic proof cleanup is source/test proven for alerts, LPR, and dashboard metadata-only proof rows, but cleanup-enabled proof has not been rolled out and rerun live',
  'live read-only dispatcher/projection health endpoints now prove aggregate deployed endpoint availability only; they do not prove dispatcher claim-publish behavior, operational replay, or projection rebuild',
  'alerts-service synthetic proof image was rolled out by direct kubectl image/env patch for this pre-onboarding proof; QA Helm source now carries the immutable alerts digest and LPR digest and QA Helm render proof passes, but Helm install/upgrade apply convergence proof remains required before this proof is durable',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12K-R Runtime Outbox/Read-Model Proof',
  '`localRuntimeProofPassed=true`',
  '`liveRuntimeProofPassed=false`',
  '`sourceOnlyScaffoldClosure=false`',
  '`jetstreamImplemented=false`',
  '`readOnlyDispatcherHealthEndpointSourceAdded=true`',
  '`readOnlyProjectionHealthEndpointSourceAdded=true`',
  '`liveReadOnlyHealthEndpointProofPassed=true`',
  '`alertsSyntheticDispatcherProofCommandSourceAdded=true`',
  '`alertsDispatchReplayProofScriptPassed=true`',
  '`alertsSyntheticDispatcherProofLiveRunPassed=true`',
  '`alertsSyntheticDispatcherProofLiveStatus=pass`',
  '`alertsSyntheticDispatcherProofLiveCommand=alerts.workflow.dispatcher.synthetic-proof`',
  '`alertsSyntheticDispatcherProofImageDigest=sha256:8e4c35e984f646f140485b02412b4335715ea565e58bfad27354d261ccc0428e`',
  '`lprSyntheticDispatcherProofCommandSourceAdded=true`',
  '`lprDispatchReplayProofScriptPassed=true`',
  '`lprSyntheticDispatcherProofLocalTestPassed=true`',
  '`lprSyntheticDispatcherProofLiveRunPassed=true`',
  '`lprSyntheticDispatcherProofLiveStatus=pass`',
  '`lprSyntheticDispatcherProofLiveCommand=lpr.workflow.dispatcher.synthetic-proof`',
  '`lprSyntheticDispatcherProofImageDigest=sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70`',
  '`lprSyntheticDispatcherProofEnvGate=LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED`',
  '`lprSyntheticReadModelRebuildProofCommandSourceAdded=true`',
  '`lprSyntheticReadModelRebuildProofLocalTestPassed=true`',
  '`lprSyntheticReadModelRebuildProofLiveRunPassed=true`',
  '`lprSyntheticReadModelRebuildProofLiveCommand=lpr.read-model.rebuild.synthetic-proof`',
  '`lprSyntheticReadModelRebuildProofImageDigest=sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70`',
  '`dashboardDurableProjectionStoreImplemented=true`',
  '`dashboardProjectionRebuildProofScriptPassed=true`',
  '`syntheticProofCleanupSourceAdded=true`',
  '`syntheticProofCleanupLiveRunPassed=false`',
  '`syntheticExternalAiIngestRuntimeProofPassed=true`',
  '`phase12IPublicMtlsIngestRuntimeProofCarriedForward=true`',
  '`nonMutatingLiveCapabilityProbeAdded=true`',
  '`deployedDispatcherCapability=live-read-only-health-pass`',
  '`deployedReadModelCapability=live-read-only-health-pass`',
  '`helmSourceBackported=true`',
  '`helmRenderProofPassed=true`',
  '`helmAppliedProofPassed=false`',
  '`mongoTopologySyncTransactionRequired=true`',
  '`mongoStandaloneFallbackAllowedInProductionCandidate=false`',
  '`productionCandidateOutboxFallbackDisabled=true`',
  '`runtimeOutboxAdoptionComplete=false`',
  '`runtimeReadModelProjectionComplete=false`',
  'No tenant shortcut, auth bypass, secret print, customer data mutation, or JetStream enablement is claimed.',
  'LPR native write payloads recursively scrub token-like fields before outbox persistence.',
  'Deterministic local proof scripts cover alerts dispatch replay, LPR dispatch replay, and dashboard projection rebuild without live secrets or tenant payload output.',
  'Analytics-core now owns `dashboard_read_model_projections` as a durable tenant-scoped projection store.',
  'Alerts now also exposes `alerts.workflow.dispatcher.run-once` and `alerts.workflow.replay-failed` as explicit QA-gated runtime proof commands that operate on bounded non-synthetic outbox rows and return hashes/counts only.',
  'LPR now also exposes `lpr.workflow.dispatcher.run-once`, `lpr.workflow.replay-failed`, and `lpr.read-model.rebuild` as explicit QA-gated runtime proof commands over bounded non-synthetic outbox/projection source rows.',
  'Analytics exposes `analytics.dashboard-projection.rebuild` as an explicit QA-gated dashboard projection runtime rebuild proof command over `dashboard_read_model_projections`.',
  'Alerts synthetic dispatcher proof is source/local-test proven and passed in the live QA alerts-service runtime through the gated `alerts.workflow.dispatcher.synthetic-proof` command.',
  'Alerts exposes `alerts.workflow.dispatcher.synthetic-proof` as an explicit QA-gated proof command that creates, claims, and marks published one synthetic metadata-only outbox event.',
  'LPR exposes `lpr.workflow.dispatcher.synthetic-proof` as an explicit QA-gated proof command that creates, claims, and marks published one synthetic metadata-only outbox event.',
  'LPR now also exposes `lpr.read-model.rebuild.synthetic-proof` as an explicit QA-gated command that upserts one synthetic metadata-only projection and returned `pass` in live QA.',
  'Synthetic proof source now deletes its own metadata-only proof rows/projections after the claim-publish or rebuild assertion for alerts, LPR, and dashboard projections.',
  'Read-only dispatcher/projection health endpoints now pass in the live `veyviz-qa` runtime:',
  'This proves deployed read-only aggregate health availability plus live alerts and LPR synthetic claim/publish paths. It does not prove non-synthetic downstream business delivery, operational replay, or read-model rebuild execution.',
  'Synthetic external AI ingest is accounted for as a separate real service-client event path, not as a substitute for 12K dispatcher/rebuild proof.',
  '12I public mTLS ingest app-path proof is now carried forward as runtime-proven. It is no longer a 12K blocker.',
  'The live capability probe uses only `kubectl get` and prints sanitized metadata only.',
  'QA Helm source now contains the alerts and LPR immutable digests',
  'Production-candidate Helm values keep `TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK=false`; final architecture requires MongoDB transaction-capable topology sync or primary idempotent outbox writes, not standalone Mongo fallback.',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'secretPayload',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'private_key',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://:',
  'rediss://:',
  'nats://',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required 12K-R runtime proof file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function listHelmValuesFiles(dirPath) {
  if (!existsSync(dirPath)) {
    errors.push(`Missing Helm values directory: ${dirPath}`);
    return [];
  }
  return readdirSync(dirPath)
    .filter((entry) => /^values.*\.ya?ml$/i.test(entry))
    .map((entry) => join(dirPath, entry).replace(/\\/g, '/'));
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
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

for (const filePath of REQUIRED_SOURCE_FILES) readRequired(filePath);

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const liveProbeSource = readRequired(LIVE_CAPABILITY_PROBE_PATH);
const artifact = readJson(ARTIFACT_PATH);
const liveProbe = readJson(LIVE_CAPABILITY_PROBE_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    requireValue(artifact[key], expected, key);
  }
  requireArrayIncludes(artifact.sourceFiles, REQUIRED_SOURCE_FILES, 'sourceFiles');
  requireArrayIncludes(
    artifact.validationCommands,
    REQUIRED_VALIDATION_COMMANDS,
    'validationCommands',
  );
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');

  const localProofs = artifact.localProofs ?? {};
  requireValue(
    localProofs.alertsOutboxAppendClaimFailReplay,
    true,
    'localProofs.alertsOutboxAppendClaimFailReplay',
  );
  requireValue(
    localProofs.lprOutboxAppendClaimFailReplay,
    true,
    'localProofs.lprOutboxAppendClaimFailReplay',
  );
  requireValue(
    localProofs.lprVisitSummaryProjectionUpsert,
    true,
    'localProofs.lprVisitSummaryProjectionUpsert',
  );
  requireValue(
    localProofs.lprNativeWritePayloadScrub,
    true,
    'localProofs.lprNativeWritePayloadScrub',
  );
  requireValue(localProofs.syntheticProofCleanup, true, 'localProofs.syntheticProofCleanup');
}

if (liveProbe) {
  requireValue(liveProbe.phase, '12K', 'liveCapabilityProbe.phase');
  requireValue(
    liveProbe.objective,
    'non-mutating-live-runtime-capability-probe',
    'liveCapabilityProbe.objective',
  );
  requireValue(liveProbe.liveMutationPerformed, false, 'liveCapabilityProbe.liveMutationPerformed');
  requireValue(liveProbe.dbMutationPerformed, false, 'liveCapabilityProbe.dbMutationPerformed');
  requireValue(
    liveProbe.kubectlMutationVerbsUsed,
    false,
    'liveCapabilityProbe.kubectlMutationVerbsUsed',
  );
  requireValue(liveProbe.secretValuesPrinted, false, 'liveCapabilityProbe.secretValuesPrinted');
  requireValue(liveProbe.tokensPrinted, false, 'liveCapabilityProbe.tokensPrinted');
  requireValue(liveProbe.authDisabled, false, 'liveCapabilityProbe.authDisabled');
  requireValue(liveProbe.productionReady, false, 'liveCapabilityProbe.productionReady');
  requireValue(
    liveProbe.liveRuntimeProofPassed,
    false,
    'liveCapabilityProbe.liveRuntimeProofPassed',
  );
  requireArrayIncludes(liveProbe.kubectlVerbsUsed, ['get'], 'liveCapabilityProbe.kubectlVerbsUsed');
  requireArrayIncludes(
    liveProbe.remainingBlockers,
    [
      'non-mutating Kubernetes metadata can show deployed services, but cannot prove alerts/LPR dispatcher claim-publish behavior without a live DB write or a deployed queried read-only dispatcher health endpoint',
      'non-mutating Kubernetes metadata can show LPR service readiness, but cannot prove lpr_read_model_projections rebuild without a live DB write or a deployed queried read-only projection health endpoint',
    ],
    'liveCapabilityProbe.remainingBlockers',
  );
}

const alertsOutbox = readRequired('services/alerts/src/workflow/alerts-outbox.store.ts');
requireFragments('services/alerts/src/workflow/alerts-outbox.store.ts', alertsOutbox, [
  'readDispatcherHealth',
  'countDocuments',
  'duePendingCount',
  'runLiveDispatcherProof',
  'claimDueBusinessRows',
  "eventType: { $ne: 'alerts.workflow.synthetic-dispatcher-proof' }",
  'runReplayFailedProof',
  'tenantHash',
]);

const lprWorkflow = readRequired('services/lpr/src/workflow/lpr-workflow.store.ts');
requireFragments('services/lpr/src/workflow/lpr-workflow.store.ts', lprWorkflow, [
  'claimDue',
  'findOneAndUpdate',
  'markPublished',
  'markFailed',
  'replayFailed',
  'readRuntimeHealth',
  'runSyntheticDispatcherProof',
  'runLiveDispatcherProof',
  'runReplayFailedProof',
  'runReadModelRebuildProof',
  'lpr.workflow.synthetic-dispatcher-proof',
  "eventType: { $ne: 'lpr.workflow.synthetic-dispatcher-proof' }",
  'phase-12k-lpr-read-model-runtime-rebuild',
  'payloadPersistedAsDigestOnly: true',
  'publishedAt',
  'cleanedCount',
  'deleteMany',
]);

const alertsHealthController = readRequired(
  'services/alerts/src/health/alerts-health.controller.ts',
);
requireFragments('services/alerts/src/health/alerts-health.controller.ts', alertsHealthController, [
  'alerts.workflow.dispatcher.health',
  'dispatcherHealth',
  'alerts.outbox.dispatcher.readiness',
  'mongodb-read-only-counts',
]);

const lprHealthController = readRequired('services/lpr/src/health/lpr-health.controller.ts');
requireFragments('services/lpr/src/health/lpr-health.controller.ts', lprHealthController, [
  '/health/workflow',
  'lpr.workflow.runtime.health',
  'lpr.workflow.dispatcher.synthetic-proof',
  'lpr.workflow.dispatcher.run-once',
  'lpr.workflow.replay-failed',
  'lpr.read-model.rebuild',
  'LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
  'LPR_WORKFLOW_DISPATCHER_PROOF_ENABLED',
  'LPR_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED',
  'LPR_READ_MODEL_REBUILD_PROOF_ENABLED',
  'lpr-outbox-synthetic-claim-publish-proof-passed',
  'lpr-outbox-dispatcher-run-once-proof-passed',
  'lpr-outbox-replay-failed-proof-passed',
  'lpr-read-model-runtime-rebuild-proof-passed',
  'cleaned=',
  'lpr.outbox.dispatcher.readiness',
  'lpr.read-model.projection.readiness',
  'mongodb-read-only-counts',
]);

const lprWorkflowSpec = readRequired('services/lpr/src/workflow/lpr-workflow.store.spec.ts');
requireFragments('services/lpr/src/workflow/lpr-workflow.store.spec.ts', lprWorkflowSpec, [
  'atomically claims bounded due LPR workflow events only from pending status',
  'marks claimed LPR workflow events as published',
  'runs a synthetic dispatcher proof without returning payload or tenant data',
  'requeues failed LPR workflow events until max attempts then marks terminal failure',
  'replays terminal failed LPR workflow events by returning them to pending',
]);

const lprWriteController = readRequired('services/lpr/src/domains/lpr-write.controller.ts');
requireFragments('services/lpr/src/domains/lpr-write.controller.ts', lprWriteController, [
  'SENSITIVE_PAYLOAD_KEYS',
  'scrubSensitivePayload',
  'client_secret',
  'refresh_token',
]);

const lprWriteControllerSpec = readRequired(
  'services/lpr/src/domains/lpr-write.controller.spec.ts',
);
requireFragments('services/lpr/src/domains/lpr-write.controller.spec.ts', lprWriteControllerSpec, [
  'scrubs token-like fields from native write payloads before persisting outbox records',
]);

const qaHelmValues = readRequired('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml');
requireFragments('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml', qaHelmValues, [
  'alerts-service:',
  'repository: asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts',
  'digest: sha256:8e4c35e984f646f140485b02412b4335715ea565e58bfad27354d261ccc0428e',
  'lpr-service:',
  'repository: asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/lpr-service',
  'digest: sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
]);

for (const filePath of listHelmValuesFiles(HELM_VALUES_DIR)) {
  const source = readRequired(filePath);
  if (/topology-sync-outbox-non-transactional-fallback:\s*['"]?true['"]?/i.test(source)) {
    errors.push(`${filePath} must not enable standalone Mongo topology outbox fallback.`);
  }
  if (/TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK[^\n\r]+true/i.test(source)) {
    errors.push(`${filePath} must not set TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK=true.`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments('services/alerts/src/health/alerts-health.controller.ts', alertsHealthController, [
  'alerts.workflow.dispatcher.synthetic-proof',
  'alerts.workflow.dispatcher.run-once',
  'alerts.workflow.replay-failed',
  'ALERTS_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
  'ALERTS_WORKFLOW_DISPATCHER_PROOF_ENABLED',
  'ALERTS_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED',
  'alerts-outbox-synthetic-claim-publish-proof-passed',
  'alerts-outbox-dispatcher-run-once-proof-passed',
  'alerts-outbox-replay-failed-proof-passed',
  'cleaned=',
]);
requireFragments('services/alerts/src/workflow/alerts-outbox.store.ts', alertsOutbox, [
  'runSyntheticDispatcherProof',
  'runLiveDispatcherProof',
  'runReplayFailedProof',
  'alerts.workflow.synthetic-dispatcher-proof',
  'payloadPersistedAsDigestOnly: true',
  'cleanedCount',
  'deleteMany',
]);

const dashboardProjectionStore = readRequired(
  'services/analytics/src/services/dashboard-projection.store.ts',
);
requireFragments(
  'services/analytics/src/services/dashboard-projection.store.ts',
  dashboardProjectionStore,
  [
    "collection: 'dashboard_read_model_projections'",
    'DashboardProjectionStore',
    'runSyntheticRebuildProof',
    'runRuntimeRebuildProof',
    'phase-12k-dashboard-projection-rebuild',
    'phase-12k-dashboard-runtime-rebuild',
    'payloadPersistedAsDigestOnly: true',
    'cleanedCount',
    'deleteMany',
  ],
);
const analyticsHealthController = readRequired(
  'services/analytics/src/health/analytics-health.controller.ts',
);
requireFragments(
  'services/analytics/src/health/analytics-health.controller.ts',
  analyticsHealthController,
  [
    'analytics.dashboard-projection.rebuild',
    'ANALYTICS_DASHBOARD_PROJECTION_REBUILD_PROOF_ENABLED',
    'dashboard-projection-runtime-rebuild-proof-passed',
    'dashboard_read_model_projections',
  ],
);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);
scanForbidden(LIVE_CAPABILITY_PROBE_PATH, liveProbeSource);
scanForbidden('services/lpr/src/workflow/lpr-workflow.store.ts', lprWorkflow);
scanForbidden('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml', qaHelmValues);

if (errors.length) {
  console.error('Phase 12K-R runtime outbox/read-model proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12K-R runtime outbox/read-model proof check passed.');
