import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-8m-x-preonboarding-backup-restore-dr-execution.mjs';
const artifactPath =
  'artifacts/architecture/phase-8m-x-preonboarding-backup-restore-dr-execution.json';
const reportPath =
  'docs/architecture/phase-8m-x-preonboarding-backup-restore-dr-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8m-x-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(process.execPath, [
    checkerPath,
    '--artifact',
    fixture.artifact,
    '--report',
    fixture.report,
  ], { encoding: 'utf8' });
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

test('Phase 8M-X files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8M-X execution evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 8M-X preonboarding backup restore DR execution check passed/,
  );
});

test('artifact records required execution truth', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8M-X');
  assert.equal(artifact.clientDataPresent, false);
  assert.equal(artifact.preOnboardingProductionCandidate, true);
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.backupExecuted, true);
  assert.equal(artifact.restoreExecuted, true);
  assert.equal(artifact.restoreTargetType, 'disposable-db');
  assert.equal(artifact.productionReady, false);
});

test('artifact records scoped backup and disposable restore evidence', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.backupRestoreEvidence.sourceDatabases, [
    'veyviz_reports',
    'veyviz_recordings_health',
  ]);
  assert.deepEqual(artifact.backupRestoreEvidence.restoreDatabases, [
    'veyviz_reports_restore_smoke',
    'veyviz_recordings_restore_smoke',
  ]);
  assert.equal(artifact.backupRestoreEvidence.restoreSmokeDbsDropped, true);
  assert.deepEqual(artifact.backupRestoreEvidence.remainingRestoreSmokeDbs, []);
});

test('artifact records service health and least-privilege recordings recovery', () => {
  const artifact = readArtifact();
  assert.equal(artifact.serviceHealthAfterRestore.reports.readyStatus, 'pass');
  assert.equal(artifact.serviceHealthAfterRestore.recordings.readyStatus, 'pass');
  assert.equal(artifact.recordingsLeastPrivilegeUserEvidence.nonCustomerQaUserRecreated, true);
  assert.equal(artifact.recordingsLeastPrivilegeUserEvidence.recordingsAppUserReadOnlyAuth, 'pass');
});

test('checker rejects missing required booleans and production drift', () => {
  for (const key of [
    'clientDataPresent',
    'secretValuesPrinted',
    'secretValuesCommitted',
    'rawBackupDataCommitted',
    'tenantPayloadsCommitted',
    'dropLiveDatabaseExecuted',
    'deleteMainNamespaceExecuted',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  for (const key of [
    'backupExecuted',
    'restoreExecuted',
    'restoreTargetDisposable',
    'reportsDbRecoveryValidated',
    'recordingsDbRecoveryValidated',
    'serviceHealthAfterRestoreValidated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects unsafe restore target and missing cleanup', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.restoreTargetType = 'production-db';
      }),
    'restoreTargetType',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.backupRestoreEvidence.restoreDatabases = ['veyviz_reports'];
      }),
    'restoreDatabases',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.backupRestoreEvidence.remainingRestoreSmokeDbs = ['veyviz_reports_restore_smoke'];
      }),
    'remainingRestoreSmokeDbs',
  );
});

test('checker rejects failed health and missing recordings user recovery', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.serviceHealthAfterRestore.recordings.readyStatus = 'fail';
      }),
    'recordings.readyStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.recordingsLeastPrivilegeUserEvidence.recordingsAppUserReadOnlyAuth = 'fail';
      }),
    'recordingsAppUserReadOnlyAuth',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('destructive command scope', 'destructive scope'),
      ),
    'destructive command scope',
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
