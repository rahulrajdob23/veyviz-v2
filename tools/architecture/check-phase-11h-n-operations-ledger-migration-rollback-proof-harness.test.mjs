import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-proof-harness.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-n-operations-ledger-migration-rollback-proof-harness.json';
const reportPath =
  'docs/architecture/phase-11h-n-operations-ledger-migration-rollback-proof-harness.md';

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-n-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 11H-N files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current operations-ledger migration rollback proof harness', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.statusClass, 'source-ready');
  assert.equal(artifact.liveProofPassed, false);

  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 11H-N operations-ledger migration rollback proof harness check passed/,
  );
});

test('checker rejects fake migration, rollback, outbox, and readiness completion', () => {
  for (const [field, value] of [
    ['liveProofPassed', true],
    ['liveMutationPerformed', true],
    ['dbMutationPerformed', true],
    ['migrationExecutionPerformed', true],
    ['rollbackExecutionPerformed', true],
    ['dataRecoveryExecutionPerformed', true],
    ['operationsLedgerDataMigrationPerformed', true],
    ['operationsLedgerOutboxImplemented', true],
    ['operationsLedgerRollbackRehearsed', true],
    ['operationsLedgerTrafficSwitchChanged', true],
    ['productionReady', true],
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[field] = value)),
      field,
    );
  }
});

test('checker requires named owners and explicit operator approval', () => {
  for (const field of ['migrationOwner', 'rollbackOwner', 'recoveryOwner']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[field] = '')),
      field,
    );
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.requiresExplicitOperatorApproval = false;
      }),
    'requiresExplicitOperatorApproval',
  );
});

test('checker requires complete evidence-before-unblock list', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.evidenceRequiredBeforeUnblock = artifact.evidenceRequiredBeforeUnblock.filter(
          (entry) => !entry.includes('rollback rehearsal'),
        );
      }),
    'rollback rehearsal',
  );
});

test('checker requires non-destructive operations-ledger source proof plan', () => {
  const source = readFileSync('services/operations-ledger/src/migration-rollback-proof.ts', 'utf8');

  assert.match(source, /pre-onboarding-non-destructive/);
  assert.match(source, /dataMigrationPerformed: false/);
  assert.match(source, /outboxImplemented: false/);
  assert.match(source, /rollbackRehearsalPerformed: false/);
  assert.match(source, /destructiveCommandsAllowed: false/);
});

test('checker rejects unsafe fragments in report evidence', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, `${readFileSync(fixture.report, 'utf8')}\nBearer secret\n`),
    'forbidden fragment',
  );
});
