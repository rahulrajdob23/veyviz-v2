import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8m-backup-restore-dr-validation-packet.mjs';
const artifactPath = 'artifacts/architecture/phase-8m-backup-restore-dr-validation-packet.json';
const reportPath = 'docs/architecture/phase-8m-backup-restore-dr-validation-packet.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8m-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [
      checkerPath,
      '--artifact',
      fixture.artifact,
      '--report',
      fixture.report,
      '--protected-root',
      fixture.dir,
    ],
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

test('Phase 8M files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8M packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8M backup restore DR validation packet check passed/);
});

test('artifact records blocked packet-only boundaries', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8M');
  assert.equal(artifact.objective, 'backup-restore-and-dr-validation-packet');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionMutationPerformed, false);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.backupRestoreExecuted, false);
  assert.equal(artifact.drValidationExecuted, false);
  assert.equal(artifact.executionStatus, 'blocked');
  assert.equal(artifact.executionBlocker, 'approved disposable backup/restore target unavailable');
  assert.equal(artifact.productionTargetExplicitlyForbidden, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact records required plans, risks, and validation artifacts', () => {
  const artifact = readArtifact();
  for (const key of [
    'backupPlanDefined',
    'restorePlanDefined',
    'drPlanDefined',
    'rollbackPlanDefined',
    'serviceDbBoundariesDocumented',
    'reportsDbRecoveryIncluded',
    'recordingsDbRecoveryIncluded',
    'sharedMongoRiskDocumented',
    'recordingsLeastPrivilegeResidualRiskDocumented',
    'qaMongoEmptyDirRiskDocumented',
    'natsPilotRecoveryDecisionDocumented',
  ]) {
    assert.equal(artifact[key], true, `${key} must be true`);
  }
  assert.deepEqual(artifact.validationArtifactsPlanned, [
    'backup command dry-run or plan',
    'restore target isolation proof',
    'restore health proof',
    'tenant-negative check after restore',
    'rollback proof',
    'DR runbook',
  ]);
});

test('checker rejects mutation, secret, destructive, and production drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionMutationPerformed',
    'dbMutationPerformed',
    'backupRestoreExecuted',
    'drValidationExecuted',
    'secretRotationRequiredForRestore',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawBackupDataCommitted',
    'tenantPayloadsCommitted',
    'destructiveCommandsExecuted',
    'dropDatabaseExecuted',
    'deleteNamespaceExecuted',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects missing plan/risk flags and blocker drift', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.executionStatus = 'blocked';
        artifact.executionBlocker = '';
      }),
    'executionBlocker',
  );
  for (const key of [
    'productionTargetExplicitlyForbidden',
    'backupPlanDefined',
    'restorePlanDefined',
    'drPlanDefined',
    'rollbackPlanDefined',
    'reportsDbRecoveryIncluded',
    'recordingsDbRecoveryIncluded',
    'sharedMongoRiskDocumented',
    'recordingsLeastPrivilegeResidualRiskDocumented',
    'qaMongoEmptyDirRiskDocumented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('forbidden destructive commands', 'forbidden commands'),
      ),
    'forbidden destructive commands',
  );
  for (const fragment of [
    'mongodb://example',
    'redis://example',
    'nats://example',
    'password=secret',
    'Bearer token',
    'BEGIN PRIVATE KEY',
  ]) {
    expectFailure(
      (fixture) => writeFileSync(fixture.report, `${readReport()}\n${fragment}\n`),
      'forbidden fragment',
    );
  }
});
