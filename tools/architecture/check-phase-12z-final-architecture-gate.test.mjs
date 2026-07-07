#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12z-final-architecture-gate.mjs';
const artifactPath = 'artifacts/architecture/phase-12z-final-architecture-gate.json';

test('Phase 12Z files exist', () => {
  for (const file of [
    checkerPath,
    artifactPath,
    'docs/architecture/phase-12z-final-architecture-gate.md',
  ]) {
    assert.equal(existsSync(file), true, `${file} must exist`);
  }
});

test('checker passes current 12Z final gate', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Phase 12Z final architecture gate check passed/);
});

test('artifact sets final readiness only after upstream proof', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.statusClass, 'production-gate-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.productionReady, true);
  assert.equal(artifact.productArchitectureReworkFullyComplete, true);
  assert.equal(artifact.productionPromotionApproved, true);
  assert.equal(artifact.remainingBlockers.length, 0);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.authDisabled, false);
  assert.equal(artifact.tenantSemanticShortcutAdded, false);
});
