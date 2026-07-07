import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11e-lpr-live-health-rollout.mjs';
const artifactPath = 'artifacts/architecture/phase-11e-lpr-live-health-rollout.json';
const reportPath = 'docs/architecture/phase-11e-lpr-live-health-rollout.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11E files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11E live health rollout evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11E LPR live health rollout check passed/);
});

test('artifact records the required Phase 11E rollout fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11E');
  assert.equal(artifact.lprImageBuiltAndPushed, true);
  assert.equal(artifact.lprDeploymentCreated, true);
  assert.equal(artifact.lprServiceType, 'ClusterIP');
  assert.equal(artifact.lprRolloutReady, true);
  assert.equal(artifact.lprHealthLive, 'pass');
  assert.equal(artifact.lprHealthReady, 'pass');
  assert.equal(artifact.runtimeTrafficSwitched, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.productionReady, false);
  assert.match(artifact.image.digest, /^sha256:[a-f0-9]{64}$/);
});

test('artifact records private QA-only rollout and health proof details', () => {
  const artifact = readArtifact();
  assert.equal(artifact.targetEnvironment.projectId, 'veyviz-qa');
  assert.equal(artifact.targetEnvironment.namespace, 'veyviz-qa');
  assert.equal(artifact.kubernetes.deployment, 'lpr-service');
  assert.equal(artifact.kubernetes.service, 'lpr-service');
  assert.equal(artifact.kubernetes.serviceType, 'ClusterIP');
  assert.equal(artifact.kubernetes.apiTrafficSwitched, false);
  assert.deepEqual(
    artifact.healthProof.endpoints.map((endpoint) => endpoint.path),
    ['/health/live', '/health/ready', '/health/deep'],
  );
});

test('checker rejects switched traffic, non-ClusterIP service, and failed health', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.runtimeTrafficSwitched = true;
      }),
    'runtimeTrafficSwitched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.lprServiceType = 'LoadBalancer';
      }),
    'lprServiceType',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.lprHealthReady = 'fail';
      }),
    'lprHealthReady',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('runtimeTrafficSwitched=false', 'runtimeTrafficSwitched=true'),
      ),
    'runtimeTrafficSwitched=false',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
