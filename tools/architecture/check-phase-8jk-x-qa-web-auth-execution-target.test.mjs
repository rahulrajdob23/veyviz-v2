import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8jk-x-qa-web-auth-execution-target.mjs';
const artifactPath = 'artifacts/architecture/phase-8jk-x-qa-web-auth-execution-target.json';
const reportPath = 'docs/architecture/phase-8jk-x-qa-web-auth-execution-target.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8jk-x-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8JK-X files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8JK-X packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8JK-X QA web auth execution target check passed/);
});

test('artifact records blocked QA web and auth execution target', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8JK-X');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.qaWebTargetAvailable, false);
  assert.equal(artifact.qaAuthTenantPairAvailable, false);
  assert.equal(artifact.readyFor8J8K8LExecution, false);
  assert.match(artifact.executionBlocker, /no web Deployment\/Service\/image/);
  assert.match(artifact.executionBlocker, /no Keycloak\/admin/);
});

test('artifact records no storage state, no secrets, and no public ingress', () => {
  const artifact = readArtifact();
  assert.equal(artifact.tenantAReadOnlyStorageStateCreated, false);
  assert.equal(artifact.tenantBReadOnlyStorageStateCreated, false);
  assert.equal(artifact.storageStatesCommitted, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.publicIngressCreated, false);
  assert.deepEqual(artifact.storageStateStatus.localStorageStateFilesCreated, []);
  assert.deepEqual(artifact.liveReadOnlyEvidence.ingressObjectsObserved, []);
});

test('artifact captures live read-only evidence without web or keycloak target', () => {
  const artifact = readArtifact();
  assert.equal(artifact.qaWebTargetStatus.webDeploymentExists, false);
  assert.equal(artifact.qaWebTargetStatus.webServiceExists, false);
  assert.equal(artifact.qaWebTargetStatus.webImageFoundInQaArtifactRegistry, false);
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakDeploymentExists, false);
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakServiceExists, false);
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakAdminPathAvailable, false);
  assert.equal(artifact.liveReadOnlyEvidence.webPackageObserved, false);
  assert.equal(artifact.liveReadOnlyEvidence.deploymentsObserved.includes('web'), false);
  assert.equal(artifact.liveReadOnlyEvidence.artifactRegistryPackagesObserved.includes('web'), false);
  for (const serviceType of Object.values(artifact.liveReadOnlyEvidence.servicesObserved)) {
    assert.equal(serviceType, 'ClusterIP');
  }
});

test('checker rejects fake readiness, target drift, and forbidden mutation flags', () => {
  for (const key of [
    'liveMutationPerformed',
    'qaWebTargetAvailable',
    'qaAuthTenantPairAvailable',
    'tenantAReadOnlyStorageStateCreated',
    'tenantBReadOnlyStorageStateCreated',
    'storageStatesCommitted',
    'secretValuesPrinted',
    'publicIngressCreated',
    'readyFor8J8K8LExecution',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }

  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.forbiddenMutationStatus.dnsChanged = true;
      }),
    'dnsChanged',
  );
});

test('checker rejects web image claims, mutating commands, and secret-looking material', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.liveReadOnlyEvidence.artifactRegistryPackagesObserved.push('web');
      }),
    'artifactRegistryPackagesObserved must not include web',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.commandsExecuted.push('kubectl apply -f web.yaml');
      }),
    'mutating command',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
