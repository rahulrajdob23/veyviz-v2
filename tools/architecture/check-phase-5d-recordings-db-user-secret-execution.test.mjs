import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-5d-recordings-db-user-secret-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-5d-recordings-db-user-secret-execution.json';
const reportPath = 'docs/architecture/phase-5d-recordings-db-user-secret-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5d-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5D execution files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5D evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5D recordings DB user secret execution check passed/);
});

test('artifact records exact live scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5D');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.deepEqual(artifact.servicesTouched, ['recordings-service']);
  assert.deepEqual(artifact.deploymentsTouched, ['recordings-service']);
  assert.deepEqual(artifact.namespacesTouched, ['veyviz-qa']);
});

test('checker rejects missing DB, secret, image, and deployment execution flags', () => {
  for (const key of [
    'dbUserCreatedOrUpdated',
    'secretCreatedOrChanged',
    'recordingsDbOptInEnabled',
    'recordingsMongoInlineTargetUsed',
    'recordingsMongoUriFileRemoved',
    'legacyRootMongoSecretMountRemoved',
    'imageBuilt',
    'imagePushed',
    'imagePinnedByDigest',
    'recordingsRolloutReady',
    'deploymentChanged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects forbidden production, public, tenant, and external drift', () => {
  for (const key of [
    'deploymentManifestChanged',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'tenantDataQueried',
    'tenantDataMoved',
    'tenantDataSeeded',
    'tenantDataDeleted',
    'tenantDataExported',
    'otherServicesTouched',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dnsOrTlsChanged',
    'iamChangedOutsideThisSecret',
    'natsOrServiceMeshAdded',
    'cqrsOrObservabilityAdded',
    'rollbackPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces secret metadata and no secret value handling', () => {
  for (const key of ['secretValuesDecoded', 'secretValuesPrinted', 'secretValuesPersistedInRepo']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.secretsTouched = ['veyviz-qa-recordings-mongo-user']),
      ),
    'secretsTouched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsMongoPasswordSecretRef.name = 'qa-reports-mongo-auth'),
      ),
    'recordingsMongoPasswordSecretRef',
  );
});

test('checker enforces health status contract', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.liveStatus = 'warn')),
    'health.live',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.readyStatus = 'warn')),
    'health.ready',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.deepStatus = 'fail')),
    'health.deep',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsTcpHealth.deepRequiredChecksPass = false),
      ),
    'required checks',
  );
});

test('checker rejects secret-looking fragments and protected-path markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nmongodb://example\n`),
    'mongodb://',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'veyviz-qa-recordings-mongo-user\n');
  }, 'veyviz-qa-recordings-mongo-user');
});
