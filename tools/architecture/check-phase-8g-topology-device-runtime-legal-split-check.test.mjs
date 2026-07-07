import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8g-topology-device-runtime-legal-split-check.mjs';
const artifactPath =
  'artifacts/architecture/phase-8g-topology-device-runtime-legal-split-check.json';
const reportPath = 'docs/architecture/phase-8g-topology-device-runtime-legal-split-check.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8g-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8G files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8G split check', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8G topology device runtime legal split check passed/);
});

test('artifact records required split targets and first extraction candidate', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8G');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.firstExtractionCandidate, 'legal-service');
  assert.deepEqual(artifact.targetServices, [
    'topology-inventory-service',
    'device-identity-service',
    'runtime-config-service',
    'legal-service',
    'policy-audit-service',
  ]);
});

test('artifact records security-sensitive responsibilities separately from current ownership', () => {
  const artifact = readArtifact();
  assert(artifact.currentResponsibilities.length >= 8);
  assert(artifact.securitySensitiveResponsibilities.includes('device certificate authority'));
  assert(artifact.securitySensitiveResponsibilities.includes('service-client certificate authority'));
  assert.equal(artifact.certificateOwnership.currentOwner, 'topology-service');
  assert.equal(artifact.serviceClientOwnership.targetOwner, 'device-identity-service');
  assert.equal(artifact.runtimeConfigOwnership.targetOwner, 'runtime-config-service');
  assert.equal(artifact.legalPolicyAuditOwnership.legalTargetOwner, 'legal-service');
  assert.equal(artifact.drawingCalibrationOwnership.targetOwner, 'topology-inventory-service');
});

test('checker rejects live mutation, readiness drift, missing ownership, and target drift', () => {
  for (const key of ['liveMutationPerformed', 'productionReady']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.currentResponsibilities = [])),
    'currentResponsibilities',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.securitySensitiveResponsibilities = [])),
    'securitySensitiveResponsibilities',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.targetServices = [])),
    'targetServices',
  );
});

test('checker rejects ownership reassignment without an explicit future-only split', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.certificateOwnership.currentOwner = 'device-identity-service'),
      ),
    'certificateOwnership.currentOwner',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.runtimeConfigOwnership.currentOwner = 'runtime-config-service'),
      ),
    'runtimeConfigOwnership.currentOwner',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.firstExtractionCandidate = '')),
    'firstExtractionCandidate',
  );
});

test('checker rejects report gaps, secret fragments, and forbidden protected-source markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Certificate Ownership', 'Certificate Notes'),
      ),
    'Certificate Ownership',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'services/topology/src');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'mutated.ts'), '8G_TOPOLOGY_SPLIT_MUTATION\n');
  }, '8G_TOPOLOGY_SPLIT_MUTATION');
});
