#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12k-r-runtime-outbox-readmodel-proof.mjs';
const artifactPath = 'artifacts/architecture/phase-12k-r-runtime-outbox-readmodel-proof.json';
const reportPath = 'docs/architecture/phase-12k-r-runtime-outbox-readmodel-proof.md';
const requiredProofScripts = [
  'tools/architecture/phase-12k-alerts-dispatch-replay-proof.mjs',
  'tools/architecture/phase-12k-lpr-dispatch-replay-proof.mjs',
  'tools/architecture/phase-12k-dashboard-projection-rebuild-proof.mjs',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function runChecker(args = []) {
  return spawnSync(process.execPath, [checkerPath, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

function withTempArtifact(mutator) {
  const dir = join(tmpdir(), `phase-12k-r-runtime-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  mutator(JSON.parse(readFileSync(artifact, 'utf8')), artifact);
  return {
    artifact,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('12K-R runtime proof files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, ...requiredProofScripts]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('artifact records deterministic proof scripts for dispatch replay and dashboard rebuild', () => {
  const artifact = readArtifact();
  for (const filePath of requiredProofScripts) {
    assert.ok(artifact.sourceFiles.includes(filePath), `${filePath} must be tracked as source`);
    assert.ok(
      artifact.validationCommands.includes(`node ${filePath}`),
      `${filePath} must be runnable validation evidence`,
    );
  }
  assert.equal(artifact.alertsDispatchReplayProofScriptPassed, true);
  assert.equal(artifact.lprDispatchReplayProofScriptPassed, true);
  assert.equal(artifact.dashboardProjectionRebuildProofScriptPassed, true);
  assert.equal(artifact.dashboardDurableProjectionStoreImplemented, true);
});

test('checker passes current 12K-R runtime proof evidence', () => {
  const result = runChecker();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12K-R runtime outbox\/read-model proof check passed/);
});

test('artifact records synthetic live proof without readiness overclaim', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12K-R');
  assert.equal(artifact.statusClass, 'blocked');
  assert.equal(artifact.localRuntimeProofPassed, true);
  assert.equal(artifact.liveRuntimeProofPassed, false);
  assert.equal(artifact.sourceOnlyScaffoldClosure, false);
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.liveMutationType, 'durable-desired-state-change-required');
  assert.equal(artifact.terraformBacked, false);
  assert.equal(artifact.helmBacked, false);
  assert.equal(artifact.helmRenderProofPassed, true);
  assert.equal(artifact.manualDriftRemaining, true);
  assert.equal(artifact.durableBackportRequired, true);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.mongoTopologySyncTransactionRequired, true);
  assert.equal(artifact.mongoStandaloneFallbackAllowedInProductionCandidate, false);
  assert.equal(artifact.productionCandidateOutboxFallbackDisabled, true);
  assert.equal(artifact.jetstreamImplemented, false);
  assert.equal(artifact.fakeJetstreamDecision, false);
  assert.equal(artifact.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.lprWritePayloadScrubProofPassed, true);
  assert.equal(artifact.readOnlyDispatcherHealthEndpointSourceAdded, true);
  assert.equal(artifact.readOnlyProjectionHealthEndpointSourceAdded, true);
  assert.equal(artifact.liveReadOnlyHealthEndpointProofPassed, true);
  assert.equal(artifact.alertsSyntheticDispatcherProofLiveRunPassed, true);
  assert.equal(artifact.alertsSyntheticDispatcherProofLiveStatus, 'pass');
  assert.equal(
    artifact.alertsSyntheticDispatcherProofLiveCommand,
    'alerts.workflow.dispatcher.synthetic-proof',
  );
  assert.equal(
    artifact.alertsSyntheticDispatcherProofLiveReasonCode,
    'alerts-outbox-synthetic-claim-publish-proof-passed',
  );
  assert.equal(artifact.alertsSyntheticDispatcherProofEnvGateLive, true);
  assert.equal(artifact.alertsSyntheticDispatcherProofTenantDataExposed, false);
  assert.equal(artifact.alertsSyntheticDispatcherProofSecretValuesPrinted, false);
  assert.equal(artifact.alertsLiveDispatcherProofPassed, false);
  assert.equal(artifact.lprSyntheticDispatcherProofCommandSourceAdded, true);
  assert.equal(
    artifact.lprSyntheticDispatcherProofEnvGate,
    'LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED',
  );
  assert.equal(artifact.lprSyntheticDispatcherProofLocalTestPassed, true);
  assert.equal(artifact.lprSyntheticDispatcherProofLiveRunPassed, true);
  assert.equal(artifact.lprSyntheticDispatcherProofLiveStatus, 'pass');
  assert.equal(
    artifact.lprSyntheticDispatcherProofLiveCommand,
    'lpr.workflow.dispatcher.synthetic-proof',
  );
  assert.equal(
    artifact.lprSyntheticDispatcherProofLiveReasonCode,
    'lpr-outbox-synthetic-claim-publish-proof-passed',
  );
  assert.equal(artifact.lprSyntheticDispatcherProofEnvGateLive, true);
  assert.equal(artifact.lprSyntheticDispatcherProofTenantDataExposed, false);
  assert.equal(artifact.lprSyntheticDispatcherProofSecretValuesPrinted, false);
  assert.equal(artifact.lprLiveDispatcherProofPassed, false);
  assert.equal(artifact.lprSyntheticReadModelRebuildProofCommandSourceAdded, true);
  assert.equal(
    artifact.lprSyntheticReadModelRebuildProofEnvGate,
    'LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED',
  );
  assert.equal(artifact.lprSyntheticReadModelRebuildProofLocalTestPassed, true);
  assert.equal(artifact.lprSyntheticReadModelRebuildProofLiveRunPassed, true);
  assert.equal(artifact.lprSyntheticReadModelRebuildProofLiveStatus, 'pass');
  assert.equal(
    artifact.lprSyntheticReadModelRebuildProofLiveCommand,
    'lpr.read-model.rebuild.synthetic-proof',
  );
  assert.equal(
    artifact.lprSyntheticReadModelRebuildProofLiveReasonCode,
    'lpr-read-model-synthetic-rebuild-proof-passed',
  );
  assert.equal(
    artifact.lprSyntheticReadModelRebuildProofLiveVersion,
    'upserted=1;matched=0;modified=0;projection=8d28df015b113fd6',
  );
  assert.equal(
    artifact.lprSyntheticReadModelRebuildProofImageDigest,
    'sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70',
  );
  assert.equal(artifact.lprSyntheticReadModelRebuildProofEnvGateLive, true);
  assert.equal(artifact.lprSyntheticReadModelRebuildProofTenantDataExposed, false);
  assert.equal(artifact.lprSyntheticReadModelRebuildProofSecretValuesPrinted, false);
  assert.equal(artifact.syntheticExternalAiIngestRuntimeProofRequired, true);
  assert.equal(artifact.syntheticExternalAiIngestRuntimeProofPassed, true);
  assert.equal(artifact.phase12IPublicMtlsIngestRuntimeProofCarriedForward, true);
  assert.equal(artifact.syntheticProofCleanupSourceAdded, true);
  assert.equal(artifact.syntheticProofCleanupLiveRunPassed, false);
  assert.equal(artifact.nonMutatingLiveCapabilityProbeAdded, true);
  assert.equal(artifact.nonMutatingLiveCapabilityProbePassed, true);
  assert.equal(artifact.deployedDispatcherCapability, 'live-read-only-health-pass');
  assert.equal(artifact.deployedReadModelCapability, 'live-read-only-health-pass');
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.productArchitectureReworkFullyComplete, false);
});

test('checker rejects fake runtime completion and missing blockers', () => {
  for (const [field, value] of [
    ['liveRuntimeProofPassed', true],
    ['runtimeOutboxAdoptionComplete', true],
    ['runtimeReadModelProjectionComplete', true],
    ['sourceOnlyScaffoldClosure', true],
    ['liveMutationPerformed', false],
    ['terraformBacked', true],
    ['helmBacked', true],
    ['helmRenderProofPassed', false],
    ['alertsSyntheticDispatcherProofLiveRunPassed', false],
    ['alertsSyntheticDispatcherProofLiveStatus', 'fail'],
    ['alertsSyntheticDispatcherProofEnvGateLive', false],
    ['alertsSyntheticDispatcherProofTenantDataExposed', true],
    ['alertsSyntheticDispatcherProofSecretValuesPrinted', true],
    ['alertsLiveDispatcherProofPassed', true],
    ['lprSyntheticDispatcherProofCommandSourceAdded', false],
    ['lprSyntheticDispatcherProofLocalTestPassed', false],
    ['lprSyntheticDispatcherProofLiveRunPassed', false],
    ['lprSyntheticDispatcherProofLiveStatus', 'fail'],
    ['lprSyntheticDispatcherProofEnvGateLive', false],
    ['lprSyntheticDispatcherProofTenantDataExposed', true],
    ['lprSyntheticDispatcherProofSecretValuesPrinted', true],
    ['lprLiveDispatcherProofPassed', true],
    ['lprSyntheticReadModelRebuildProofCommandSourceAdded', false],
    ['lprSyntheticReadModelRebuildProofLocalTestPassed', false],
    ['lprSyntheticReadModelRebuildProofLiveRunPassed', false],
    ['lprSyntheticReadModelRebuildProofLiveStatus', 'blocked'],
    ['lprSyntheticReadModelRebuildProofEnvGateLive', false],
    ['lprSyntheticReadModelRebuildProofTenantDataExposed', true],
    ['lprSyntheticReadModelRebuildProofSecretValuesPrinted', true],
    ['manualDriftRemaining', false],
    ['durableBackportRequired', false],
    ['dbMutationPerformed', true],
    ['mongoTopologySyncTransactionRequired', false],
    ['mongoStandaloneFallbackAllowedInProductionCandidate', true],
    ['productionCandidateOutboxFallbackDisabled', false],
    ['jetstreamImplemented', true],
    ['fakeJetstreamDecision', true],
    ['liveReadOnlyHealthEndpointProofPassed', false],
    ['syntheticExternalAiIngestRuntimeProofPassed', false],
    ['phase12IPublicMtlsIngestRuntimeProofCarriedForward', false],
    ['syntheticProofCleanupSourceAdded', false],
    ['syntheticProofCleanupLiveRunPassed', true],
    ['tenantSemanticShortcutAdded', true],
    ['secretValuesPrinted', true],
    ['nonMutatingLiveCapabilityProbeAdded', false],
    ['nonMutatingLiveCapabilityProbePassed', false],
    ['productionReady', true],
    ['productArchitectureReworkFullyComplete', true],
  ]) {
    const temp = withTempArtifact((artifact, artifactFile) => {
      artifact[field] = value;
      writeFileSync(artifactFile, `${JSON.stringify(artifact, null, 2)}\n`);
    });
    try {
      const result = runChecker(['--artifact', temp.artifact, '--report', reportPath]);
      assert.notEqual(result.status, 0, `${field} drift should fail`);
      assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(field));
    } finally {
      temp.cleanup();
    }
  }

  const temp = withTempArtifact((artifact, artifactFile) => {
    artifact.remainingBlockers = [];
    writeFileSync(artifactFile, `${JSON.stringify(artifact, null, 2)}\n`);
  });
  try {
    const result = runChecker(['--artifact', temp.artifact, '--report', reportPath]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /remainingBlockers/);
  } finally {
    temp.cleanup();
  }
});

test('checker rejects forbidden topology outbox fallback in any Helm values file', () => {
  const dir = join(tmpdir(), `phase-12k-values-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'values-prod-final.yaml'),
    "runtimeConfig:\n  topology-sync-outbox-non-transactional-fallback: 'true'\n",
  );

  try {
    const result = runChecker([
      '--artifact',
      artifactPath,
      '--report',
      reportPath,
      '--helm-values-dir',
      dir,
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must not enable standalone Mongo topology outbox fallback/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
