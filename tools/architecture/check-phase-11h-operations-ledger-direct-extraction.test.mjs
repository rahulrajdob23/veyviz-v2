import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11h-operations-ledger-direct-extraction.mjs';
const artifactPath = 'artifacts/architecture/phase-11h-operations-ledger-direct-extraction.json';
const reportPath = 'docs/architecture/phase-11h-operations-ledger-direct-extraction.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H operations-ledger extraction evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H operations-ledger direct extraction check passed/);
});

test('artifact records required operations-ledger extraction proof', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11H');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.operationsLedgerServiceCreated, true);
  assert.equal(artifact.operationsLedgerPrivateDbCreated, true);
  assert.equal(artifact.operationsLedgerDbUserCreated, true);
  assert.equal(artifact.operationsLedgerDeploymentReady, true);
  assert.equal(artifact.operationsLedgerTrafficSwitched, true);
  assert.equal(artifact.analyticsCompatibilityPreserved, true);
  assert.equal(artifact.ledgerDataMigrationPerformed, true);
  assert.equal(artifact.tenantAuthPreserved, true);
  assert.equal(artifact.ledgerRouteSmokeStatus, 'pass');
  assert.equal(artifact.legacyAnalyticsLedgerCodeDeleted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects missing service, DB, switch, and health proof', () => {
  for (const [key, value] of [
    ['operationsLedgerServiceCreated', false],
    ['operationsLedgerPrivateDbCreated', false],
    ['operationsLedgerDbUserCreated', false],
    ['operationsLedgerDeploymentReady', false],
    ['operationsLedgerTrafficSwitched', false],
    ['ledgerRouteSmokeStatus', 'partial'],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker rejects unsafe drift', () => {
  for (const [key, value] of [
    ['analyticsCompatibilityPreserved', false],
    ['legacyAnalyticsLedgerCodeDeleted', true],
    ['tenantAuthPreserved', false],
    ['secretValuesPrinted', true],
    ['secretValuesCommitted', true],
    ['rawTenantPayloadsCommitted', true],
    ['authDisabled', true],
    ['tenantSemanticShortcutAdded', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker requires migration summary and deep reason codes', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.migrationSummary.customerDataPresent = true;
      }),
    'customerDataPresent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.liveEvidence.operationsLedgerHealth.deepReasonCodes =
          artifact.liveEvidence.operationsLedgerHealth.deepReasonCodes.filter(
            (code) => code !== 'operations-ledger-traffic-switched-to-owner-service',
          );
      }),
    'operations-ledger-traffic-switched-to-owner-service',
  );
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
