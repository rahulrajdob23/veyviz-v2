#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12m-final-regression.mjs';
const artifactPath = 'artifacts/architecture/phase-12m-final-regression.json';

test('Phase 12M files exist', () => {
  for (const file of [
    checkerPath,
    artifactPath,
    'docs/architecture/phase-12m-final-regression.md',
  ]) {
    assert.equal(existsSync(file), true, `${file} must exist`);
  }
});

test('checker passes current 12M production-gate proof', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Phase 12M final regression check passed/);
});

test('artifact passes regression but does not set final production readiness', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.statusClass, 'production-gate-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.runtimeOutboxReplayProofPassed, true);
  assert.equal(artifact.runtimeReadModelProjectionProofPassed, true);
  assert.equal(artifact.runtimeLogsMetricsTracesAlertsProofPassed, true);
  assert.equal(artifact.terraformHelmDriftProofPassed, true);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.productArchitectureReworkFullyComplete, false);
});
