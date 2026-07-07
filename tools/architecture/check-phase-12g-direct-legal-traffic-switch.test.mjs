import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12g-direct-legal-traffic-switch.mjs';
const artifactPath = 'artifacts/architecture/phase-12g-direct-legal-traffic-switch.json';
const reportPath = 'docs/architecture/phase-12g-direct-legal-traffic-switch.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12g-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 12G files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12G direct legal traffic switch evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12G direct legal traffic switch check passed/);
});

test('artifact records required legal traffic switch proof', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof-migration-rollback-blocked');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.terraformBacked, false);
  assert.equal(artifact.helmBacked, false);
  assert.equal(artifact.manualDriftRemaining, true);
  assert.equal(artifact.durableBackportRequired, true);
  assert.equal(artifact.liveMutationType, 'diagnostic-convergence-step');
  assert.equal(artifact.phase, '12G');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.legalTrafficSwitched, true);
  assert.equal(artifact.legalServiceTargetUsed, true);
  assert.equal(artifact.legalPrivateDbUsed, true);
  assert.equal(artifact.topologyCompatibilityPreserved, true);
  assert.equal(artifact.topologyLegalCodeDeleted, false);
  assert.equal(artifact.legalSchemaMigrationPerformed, true);
  assert.equal(artifact.defaultLegalDocumentsSeeded, true);
  assert.equal(artifact.legalDataMigrationPerformed, false);
  assert.equal(artifact.legalDataMigrationStatus, 'not-proven-no-customer-data-assumed');
  assert.equal(artifact.legalRollbackRehearsed, false);
  assert.equal(artifact.legalDataRecoveryRehearsed, false);
  assert.equal(artifact.legalRollbackOwner, 'Stream B legal data owner');
  assert.equal(artifact.policyAuditBehaviorPreserved, true);
  assert.equal(artifact.tenantAuthPreserved, true);
  assert.equal(artifact.legalRouteSmokeStatus, 'pass');
  assert.equal(artifact.legalHealthLive, 'pass');
  assert.equal(artifact.legalHealthReady, 'pass');
  assert.equal(artifact.legalHealthDeep, 'pass');
  assert.equal(artifact.productionReady, false);
});

test('checker rejects missing live route and health proof', () => {
  for (const [key, value] of [
    ['legalTrafficSwitched', false],
    ['legalServiceTargetUsed', false],
    ['legalPrivateDbUsed', false],
    ['legalRouteSmokeStatus', 'partial'],
    ['legalHealthLive', 'warn'],
    ['legalHealthReady', 'warn'],
    ['legalHealthDeep', 'warn'],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker rejects unsafe drift', () => {
  for (const [key, value] of [
    ['topologyCompatibilityPreserved', false],
    ['topologyLegalCodeDeleted', true],
    ['policyAuditBehaviorPreserved', false],
    ['tenantAuthPreserved', false],
    ['secretValuesPrinted', true],
    ['secretValuesCommitted', true],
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
        artifact.legalDataMigrationPerformed = true;
      }),
    'legalDataMigrationPerformed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.legalRollbackRehearsed = true;
      }),
    'legalRollbackRehearsed',
  );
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
        artifact.liveEvidence.legalHealth.deepReasonCodes =
          artifact.liveEvidence.legalHealth.deepReasonCodes.filter(
            (code) => code !== 'legal-traffic-switched-to-legal-service',
          );
      }),
    'legal-traffic-switched-to-legal-service',
  );
});

test('checker requires non-destructive legal source proof plan', () => {
  const source = readFileSync('services/legal/src/migration-rollback-proof.ts', 'utf8');

  assert.match(source, /pre-onboarding-non-destructive/);
  assert.match(source, /customerDataMigrationPerformed: false/);
  assert.match(source, /rollbackRehearsalPerformed: false/);
  assert.match(source, /dataRecoveryRehearsalPerformed: false/);
  assert.match(source, /destructiveCommandsAllowed: false/);
  assert.match(source, /requiresExplicitOperatorApproval: true/);
  assert.match(source, /productionReady: false/);
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
