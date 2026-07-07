import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12h-policy-audit-service-extraction.mjs';
const artifactPath = 'artifacts/architecture/phase-12h-policy-audit-service-extraction.json';
const reportPath = 'docs/architecture/phase-12h-policy-audit-service-extraction.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12h-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 12H policy-audit files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12H policy-audit extraction evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12H policy-audit service extraction check passed/);
});

test('artifact records live DB deployment and traffic switch without readiness claims', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12H');
  assert.equal(artifact.sourceMutationPerformed, true);
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.policyAuditServiceCreated, true);
  assert.equal(artifact.policyAuditTcpHandlersImplemented, true);
  assert.equal(artifact.policyAuditPostgresPersistenceImplemented, true);
  assert.equal(artifact.topologyPolicyAuditSwitchAdapterImplemented, true);
  assert.equal(artifact.policyAuditTrafficSwitchReady, true);
  assert.equal(artifact.policyAuditPrivateDbName, 'veyviz_policy_audit');
  assert.equal(artifact.policyAuditPrivateDbCreated, true);
  assert.equal(artifact.policyAuditDbUserCreated, true);
  assert.equal(artifact.policyAuditDeploymentReady, true);
  assert.equal(artifact.policyAuditTrafficSwitched, true);
  assert.equal(artifact.policyAuditSyntheticSmokePassed, true);
  assert.equal(artifact.policyAuditHealthDeep, 'pass');
  assert.equal(artifact.productionReady, false);
});

test('checker rejects live execution evidence drift', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', false],
    ['policyAuditPrivateDbCreated', false],
    ['policyAuditDbUserCreated', false],
    ['policyAuditDeploymentReady', false],
    ['policyAuditTrafficSwitched', false],
    ['policyAuditSyntheticSmokePassed', false],
    ['policyAuditDataMigrationPerformed', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker rejects unsafe drift', () => {
  for (const [key, value] of [
    ['topologyPolicyAuditCompatibilityPreserved', false],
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

test('checker requires native and compatibility command evidence', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.sourceEvidence.nativeCommands = artifact.sourceEvidence.nativeCommands.filter(
          (command) => command !== 'policy-audit.record',
        );
      }),
    'policy-audit.record',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.sourceEvidence.compatibilityCommands = [];
      }),
    'iam.audit.record',
  );
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
