#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function runChecker() {
  return spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
}

test('Phase 12K evidence files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    'docs/architecture/phase-12k-workflow-readmodel-eventing-execution.md',
    'services/alerts/src/workflow/alerts-outbox.store.ts',
    'services/lpr/src/workflow/lpr-workflow.store.ts',
    'services/analytics/src/services/dashboard-projection.store.ts',
    'services/analytics/src/modules/analytics-core.module.ts',
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12K runtime proof', () => {
  const result = runChecker();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Phase 12K workflow\/read-model\/eventing check passed/);
});

test('artifact records runtime proof without production readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.helmBacked, true);
  assert.equal(artifact.helmAppliedProofPassed, true);
  assert.equal(artifact.manualDriftRemaining, false);
  assert.equal(artifact.durableBackportRequired, false);
  assert.equal(artifact.blocker, '');
  assert.equal(artifact.alertsOutboxDispatcherLiveProofPassed, true);
  assert.equal(artifact.runtimeOutboxAdoptionComplete, true);
  assert.equal(artifact.runtimeReadModelProjectionComplete, true);
  assert.equal(artifact.dashboardRuntimeProjectionRebuildProofPassed, true);
  assert.equal(artifact.mongoTransactionCapableRuntime, true);
  assert.equal(artifact.standaloneMongoFallbackEnabled, false);
  assert.equal(artifact.productionReady, false);
});

test('artifact has no stale blocked acceptance language', () => {
  const text = readFileSync(artifactPath, 'utf8');
  assert.doesNotMatch(text, /statusClass": "blocked"/);
  assert.doesNotMatch(text, /helmAppliedProofPassed": false/);
  assert.doesNotMatch(text, /deployed dashboard projection replay remains pending/);
  assert.doesNotMatch(text, /kubectl -n veyviz-qa set image/);
});

test('checker rejects old blocked status', () => {
  const dir = join(tmpdir(), `phase-12k-reject-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  try {
    const backup = readFileSync(artifactPath, 'utf8');
    const artifact = JSON.parse(backup);
    artifact.statusClass = 'blocked';
    artifact.liveProofPassed = false;
    artifact.helmAppliedProofPassed = false;
    writeFileSync(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = runChecker();
    assert.notEqual(result.status, 0, 'checker should reject stale blocked status');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /statusClass|liveProofPassed|helmAppliedProofPassed/,
    );
    writeFileSync(join(dir, 'restore.json'), backup);
  } finally {
    const restorePath = join(dir, 'restore.json');
    if (existsSync(restorePath)) writeFileSync(artifactPath, readFileSync(restorePath, 'utf8'));
    rmSync(dir, { recursive: true, force: true });
  }
});
