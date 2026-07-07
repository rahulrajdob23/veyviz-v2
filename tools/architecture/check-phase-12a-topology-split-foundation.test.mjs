import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12a-topology-split-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-12a-topology-split-foundation.json';
const reportPath = 'docs/architecture/phase-12a-topology-split-foundation.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 12A files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12A split foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12A topology split foundation check passed/);
});

test('artifact records the future-only extraction owners', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12A');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.externalRouteChanged, false);
  assert.equal(artifact.mtlsOrCertificateBehaviorChanged, false);
  assert.equal(artifact.firstExtractionCandidate, 'legal-service');
  assert.deepEqual(artifact.targetBoundaries, [
    'legal-service',
    'policy-audit-service',
    'device-identity-service',
    'runtime-config-service',
  ]);
});

test('artifact captures legal first and separates request authorities', () => {
  const artifact = readArtifact();
  assert.equal(artifact.boundaries.legal.currentOwner, 'topology-service');
  assert.equal(artifact.boundaries.legal.targetOwner, 'legal-service');
  assert.equal(artifact.boundaries.policyAudit.targetOwner, 'policy-audit-service');
  assert.equal(artifact.boundaries.deviceIdentity.targetOwner, 'device-identity-service');
  assert.equal(artifact.boundaries.runtimeConfig.targetOwner, 'runtime-config-service');
  assert.equal(artifact.boundaries.runtimeConfig.reconcilerOwner, 'runtime-config-controller');
  assert(artifact.boundaries.legal.modulePath.endsWith('legal-boundary.module.ts'));
  assert(
    artifact.boundaries.runtimeConfig.modulePath.endsWith('runtime-config-boundary.module.ts'),
  );
});

test('checker rejects live mutation, external route drift, mTLS drift, and target drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionReady',
    'externalRouteChanged',
    'mtlsOrCertificateBehaviorChanged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.targetBoundaries = [])),
    'targetBoundaries',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.firstExtractionCandidate = 'runtime-config-service'),
      ),
    'firstExtractionCandidate',
  );
});

test('checker rejects report gaps, secret fragments, forbidden source markers, and non-owned changes', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replace('Legal Boundary', 'Legal Notes')),
    'Legal Boundary',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'services/topology/src');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'mutated.ts'), 'PHASE_12A_LIVE_MUTATION\n');
  }, 'PHASE_12A_LIVE_MUTATION');
});
