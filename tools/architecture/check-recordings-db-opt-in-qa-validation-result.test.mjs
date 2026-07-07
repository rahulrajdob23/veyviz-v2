import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-recordings-db-opt-in-qa-validation-result.mjs';
const artifactPath =
  'artifacts/architecture/phase-5b-recordings-db-opt-in-qa-validation-result.json';
const reportPath = 'docs/architecture/phase-5b-recordings-db-opt-in-qa-validation-result.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5b-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5B validation files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5B evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5B recordings DB opt-in QA validation check passed/);
});

test('artifact records required target and mutation scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5B');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.mutationScope, 'qa-recordings-service-db-opt-in-validation-only');
  assert.equal(artifact.serviceValidated, 'recordings');
  assert.equal(artifact.deploymentPatched, 'recordings-service');
});

test('checker rejects image, rollout, opt-in, and latest-tag drift', () => {
  for (const key of [
    'imageBuiltAndPushed',
    'imagePinnedByDigest',
    'recordingsDeploymentPatched',
    'recordingsRolloutReady',
    'recordingsDbOptInEnabled',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.latestTagUsed = true)),
    'latestTagUsed',
  );
});

test('checker enforces secret handling and QA temporary DB caveat', () => {
  for (const key of [
    'secretKeyNamesInspectedOnly',
    'qaTemporaryMongoUsed',
    'futureLeastPrivilegeDbUserRequired',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  for (const key of [
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretCreatedOrChanged',
    'secretManagerAccessed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.secretKeysUsed = ['MONGO_URI'])),
    'MONGO_INITDB_ROOT_PASSWORD',
  );
});

test('checker enforces health status and safety fields', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.liveStatus = 'warn')),
    'liveStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.readyStatus = 'warn')),
    'readyStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.deepStatus = 'fail')),
    'deepStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsTcpHealth.tenantSafetyFalseFieldsPresent = false),
      ),
    'tenant safety',
  );
});

test('checker rejects forbidden drift flags', () => {
  for (const key of [
    'apiGatewayTouched',
    'reportsTouched',
    'topologyTouched',
    'alertsTouched',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'serviceSourceChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'dbMigrationPerformed',
    'dbUserCreated',
    'tenantDataMoved',
    'tenantDataSeeded',
    'tenantDataDeleted',
    'tenantDataExported',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'natsOrServiceMeshAdded',
    'rollbackPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects secret-looking fragments and protected production markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'redis://',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
