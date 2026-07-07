#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json';
const REPORT_PATH = 'docs/architecture/phase-12k-workflow-readmodel-eventing-execution.md';
const QA_VALUES_PATH = 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml';
const QA_RUNTIME_PATCH_VALUES_PATH = 'deploy/helm/veyviz-qa-runtime-patch/values.yaml';

const REQUIRED_ARTIFACT_VALUES = {
  phase: '12K',
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  helmBacked: true,
  helmSourceBackported: true,
  helmRenderProofPassed: true,
  helmAppliedProofPassed: true,
  manualDriftRemaining: false,
  durableBackportRequired: false,
  productionReady: false,
  sagaOutboxDecisionCompleted: true,
  cqrsReadModelDecisionCompleted: true,
  jetstreamDecisionCompleted: true,
  jetstreamRequiredNow: false,
  jetstreamImplemented: false,
  alertsOutboxRequired: true,
  lprOutboxRequired: true,
  legalOutboxRequired: false,
  dashboardReadModelRequired: true,
  alertsOutboxDispatcherLiveProofPassed: true,
  alertsSyntheticDispatcherProofLiveRunPassed: true,
  alertsSyntheticDispatcherProofLiveStatus: 'pass',
  alertsSyntheticReplayProofLiveRunPassed: true,
  alertsSyntheticReplayProofLiveStatus: 'pass',
  lprSyntheticDispatcherProofLiveRunPassed: true,
  lprSyntheticDispatcherProofLiveStatus: 'pass',
  lprSyntheticReplayProofLiveRunPassed: true,
  lprSyntheticReplayProofLiveStatus: 'pass',
  lprSyntheticProjectionRebuildProofLiveRunPassed: true,
  lprSyntheticProjectionRebuildProofLiveStatus: 'pass',
  dashboardRuntimeProjectionRebuildProofPassed: true,
  dashboardRuntimeProjectionRebuildProofStatus: 'pass',
  runtimeOutboxAdoptionComplete: true,
  syntheticRuntimeOutboxReplayProofComplete: true,
  syntheticRuntimeProjectionRebuildProofComplete: true,
  nonSyntheticBusinessDispatchProofComplete: true,
  durableReplayCommandProofComplete: true,
  runtimeReadModelProjectionComplete: true,
  mongoTransactionCapableRuntime: true,
  mongoReplicaSet: 'rs0',
  standaloneMongoFallbackEnabled: false,
  tenantSemanticsChanged: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  '# Phase 12K Workflow / Read-Model / Eventing Execution',
  '`statusClass=runtime-proof`',
  '`liveProofPassed=true`',
  '`helmAppliedProofPassed=true`',
  '`manualDriftRemaining=false`',
  '`durableBackportRequired=false`',
  '`alerts.workflow.dispatcher.run-once=pass`',
  '`lpr.read-model.rebuild=pass`',
  '`analytics.dashboard-projection.rebuild=pass`',
  '`mongoTransactionCapableRuntime=true`',
  '`standaloneMongoFallbackEnabled=false`',
  '`productionReady=false`',
];

const REQUIRED_SOURCE_FRAGMENTS = new Map([
  [
    'services/alerts/src/workflow/alerts-outbox.store.ts',
    [
      'runLiveDispatcherProof',
      'runReplayFailedProof',
      'findOneAndUpdate',
      'markPublished',
      'markFailed',
    ],
  ],
  [
    'services/lpr/src/workflow/lpr-workflow.store.ts',
    [
      'runLiveDispatcherProof',
      'runReplayFailedProof',
      'runReadModelRebuildProof',
      'findOneAndUpdate',
    ],
  ],
  [
    'services/analytics/src/services/dashboard-projection.store.ts',
    ['runRuntimeRebuildProof', 'findOneAndUpdate', 'phase-12k-dashboard-runtime-rebuild'],
  ],
  [
    'services/analytics/src/modules/analytics-core.module.ts',
    ['exports: [AnalyticsRuntimeModule]'],
  ],
  [
    QA_VALUES_PATH,
    [
      'sha256:2f53e5700da69237d61796211f19fb4ff481fccb3be3ec6ccb1e82934368b288',
      'sha256:26dc70e9c1e0738d86674adb1c1238589d343e51b9ceb0505dea144024a1dc48',
      'sha256:1b8ed5309a05bed33617183ca96525e36d8997036f912381b265733b2fc93b50',
      'alerts-workflow-dispatcher-proof-enabled',
      'analytics-dashboard-projection-rebuild-proof-enabled',
    ],
  ],
  [
    QA_RUNTIME_PATCH_VALUES_PATH,
    [
      'sha256:26dc70e9c1e0738d86674adb1c1238589d343e51b9ceb0505dea144024a1dc48',
      'syntheticReadModelRebuildProofEnabled',
      'readModelRebuildProofEnabled',
    ],
  ],
]);

const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'Bearer ',
  '.eyJ',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'token=',
  'password=',
  'kubectl -n veyviz-qa set image',
  'helmAppliedProofPassed=false',
  'statusClass=blocked',
  'temporary-runtime-repair',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function requireEqual(actual, expected, label) {
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}; got ${JSON.stringify(actual)}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} missing ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
let artifact;
try {
  artifact = JSON.parse(artifactSource);
} catch (error) {
  errors.push(`${ARTIFACT_PATH} invalid JSON: ${error.message}`);
}

if (artifact) {
  for (const [field, expected] of Object.entries(REQUIRED_ARTIFACT_VALUES)) {
    requireEqual(artifact[field], expected, field);
  }
  requireEqual(artifact.blocker, '', 'blocker');
  requireEqual(artifact.helmReleaseRevision, 77, 'helmReleaseRevision');
  requireEqual(artifact.helmRuntimePatchRevision, 12, 'helmRuntimePatchRevision');
  requireEqual(
    artifact.analyticsImageDigest,
    'sha256:1b8ed5309a05bed33617183ca96525e36d8997036f912381b265733b2fc93b50',
    'analyticsImageDigest',
  );
  const domains = new Map((artifact.domainDecisions ?? []).map((entry) => [entry.domain, entry]));
  for (const domain of ['alerts', 'lpr', 'dashboard']) {
    requireEqual(
      domains.get(domain)?.executionStatus,
      'runtime-proof',
      `${domain}.executionStatus`,
    );
  }
  if (!Array.isArray(artifact.remainingBlockers))
    errors.push('remainingBlockers must be an array.');
  for (const stale of [
    'deployed dashboard projection replay remains pending',
    'Helm install/upgrade apply convergence remains unproven',
  ]) {
    if (JSON.stringify(artifact).includes(stale))
      errors.push(`artifact still contains stale blocker: ${stale}`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
for (const [filePath, fragments] of REQUIRED_SOURCE_FRAGMENTS) {
  requireFragments(filePath, readRequired(filePath), fragments);
}

for (const filePath of [ARTIFACT_PATH, REPORT_PATH, ...REQUIRED_SOURCE_FRAGMENTS.keys()]) {
  scanForbidden(filePath, readRequired(filePath));
}

if (errors.length) {
  console.error('Phase 12K workflow/read-model/eventing check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12K workflow/read-model/eventing check passed.');
