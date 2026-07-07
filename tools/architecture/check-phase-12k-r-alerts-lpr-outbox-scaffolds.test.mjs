import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const CHECKER = 'tools/architecture/check-phase-12k-r-alerts-lpr-outbox-scaffolds.mjs';
const ARTIFACT = 'artifacts/architecture/phase-12k-r-alerts-lpr-outbox-scaffolds.json';
const REPORT = 'docs/architecture/phase-12k-r-alerts-lpr-outbox-scaffolds.md';

function runChecker(args = []) {
  return spawnSync(process.execPath, [CHECKER, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

function withTempArtifact(mutator) {
  const dir = mkdtempSync(join(tmpdir(), 'phase-12k-r-'));
  const artifactPath = join(dir, 'artifact.json');
  const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
  mutator(artifact);
  writeFileSync(artifactPath, JSON.stringify(artifact, null, 2));
  return {
    artifactPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('checker passes current Phase 12K-R evidence', () => {
  const result = runChecker();
  assert.equal(result.status, 0, result.stderr);
});

test('checker rejects live mutation and readiness overclaims', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', true],
    ['dbMutationPerformed', true],
    ['alertsPrimaryIdempotentAppendProven', false],
    ['lprPrimaryIdempotentAppendProven', false],
    ['primaryIdempotentOutboxDesignProven', false],
    ['dispatchRuntimeEnabled', true],
    ['jetstreamImplemented', true],
    ['tenantSemanticsChanged', true],
    ['secretValuesPrinted', true],
    ['rawTenantPayloadsCommitted', true],
    ['productionReady', true],
    ['productArchitectureReworkFullyComplete', true],
  ]) {
    const temp = withTempArtifact((artifact) => {
      artifact[key] = value;
    });
    try {
      const result = runChecker(['--artifact', temp.artifactPath, '--report', REPORT]);
      assert.notEqual(result.status, 0, `${key} drift should fail`);
    } finally {
      temp.cleanup();
    }
  }
});

test('checker rejects missing scaffold flags and blockers', () => {
  const temp = withTempArtifact((artifact) => {
    artifact.alertsOutboxScaffoldImplemented = false;
    artifact.remainingBlockers = [];
  });
  try {
    const result = runChecker(['--artifact', temp.artifactPath, '--report', REPORT]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /alertsOutboxScaffoldImplemented/);
    assert.match(result.stderr, /remainingBlockers/);
  } finally {
    temp.cleanup();
  }
});
