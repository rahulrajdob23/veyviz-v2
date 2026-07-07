import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-5c-recordings-db-user-secret-plan.mjs';
const artifactPath = 'artifacts/architecture/phase-5c-recordings-db-user-secret-plan.json';
const reportPath = 'docs/architecture/phase-5c-recordings-db-user-secret-plan.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5c-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5C plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5C plan', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5C recordings DB user and secret plan check passed/);
});

test('artifact records exact QA target and plan-only scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5C');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.planOnly, true);
  assert.equal(artifact.liveMutationPerformed, false);
  assert.deepEqual(artifact.qaResourcesAllowedToMutate, []);
});

test('checker rejects live, production, tenant, and external drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects DB, secret, IAM, deployment, source, and image mutation flags', () => {
  for (const key of [
    'databaseCreated',
    'databaseDeleted',
    'dbMigrationPerformed',
    'dbUserCreated',
    'dbUserDeleted',
    'secretCreatedOrChanged',
    'secretPopulated',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretManagerAccessed',
    'iamChanged',
    'deploymentChanged',
    'deploymentManifestChanged',
    'serviceSourceChanged',
    'packageLockChanged',
    'imageBuiltOrPushed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects tenant data and deferred-track mutation flags', () => {
  for (const key of [
    'tenantDataQueried',
    'tenantDataMoved',
    'tenantDataSeeded',
    'tenantDataDeleted',
    'tenantDataExported',
    'natsOrServiceMeshAdded',
    'cqrsOrObservabilityAdded',
    'cleanupOrTeardownPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces planned secret names, keys, and runtime env references', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.plannedSecretNames = ['veyviz-qa-recordings-mongo-user']),
      ),
    'plannedSecretNames',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.plannedSecretKeys = ['username'])),
    'plannedSecretKeys',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.plannedRuntimeEnvReferences = ['RECORDINGS_MONGO_DB']),
      ),
    'plannedRuntimeEnvReferences',
  );
});

test('checker enforces nested tenant and external safety fields', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.tenantSafety.tenantDataInspectionRequired = true),
      ),
    'tenantSafety',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.externalContractSafety.publicExposureChanged = true),
      ),
    'externalContractSafety',
  );
});

test('checker rejects secret-looking fragments and protected-path plan markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\npassword=value\n`),
    'password=',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'veyviz-qa-recordings-mongo-user\n');
  }, 'veyviz-qa-recordings-mongo-user');
});
