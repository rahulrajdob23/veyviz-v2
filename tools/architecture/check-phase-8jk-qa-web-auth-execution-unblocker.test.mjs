import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8jk-qa-web-auth-execution-unblocker.mjs';
const artifactPath = 'artifacts/architecture/phase-8jk-qa-web-auth-execution-unblocker.json';
const reportPath = 'docs/architecture/phase-8jk-qa-web-auth-execution-unblocker.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8jk-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8J/8K unblocker files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8J/8K unblocker packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8J\/8K QA web auth execution unblocker check passed/);
});

test('artifact records blocked non-mutating auth execution prep', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8JK');
  assert.equal(artifact.objective, 'qa-web-auth-execution-unblocker');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionMutationPerformed, false);
  assert.equal(artifact.keycloakMutationPerformed, false);
  assert.equal(artifact.secretMutationPerformed, false);
  assert.equal(artifact.userCreationPerformed, false);
  assert.equal(artifact.executionPrepStatus, 'blocked');
  assert.equal(
    artifact.executionBlocker,
    'operator QA base URL and tenant A/B read-only auth material unavailable',
  );
});

test('artifact defines base URL, tenant accounts, storage-state steps, and checklist', () => {
  const artifact = readArtifact();
  assert.equal(artifact.qaBaseUrlDetermination.requiredEnv, 'E2E_WEB_BASE_URL');
  assert.equal(artifact.qaBaseUrlDetermination.valueCommitted, false);
  assert.deepEqual(
    artifact.tenantReadOnlyAccountRequirements.map((entry) => entry.principal),
    ['tenant-a-read-only-user', 'tenant-b-read-only-user'],
  );
  assert.deepEqual(artifact.storageStateGeneration.storageStateFiles, [
    '.tmp-phase-8jk-auth/tenant-a.storage-state.json',
    '.tmp-phase-8jk-auth/tenant-b.storage-state.json',
  ]);
  const commands = artifact.storageStateGeneration.steps.map((step) => step.command).join('\n');
  for (const expected of [
    'E2E_WEB_BASE_URL',
    'E2E_PRODUCT_READINESS_RUN',
    'E2E_PRODUCT_READINESS_AUTH_READY',
    'E2E_NON_MUTATING_MODE',
    'E2E_TENANT_A_STORAGE_STATE_READY',
    'E2E_TENANT_B_STORAGE_STATE_READY',
    'E2E_TENANT_A_STORAGE_STATE',
    'E2E_TENANT_B_STORAGE_STATE',
    'product-wide-readiness.spec.ts',
    'tenant-negative-auth-regression.spec.ts',
  ]) {
    assert.match(commands, new RegExp(expected));
  }
});

test('checker rejects fake readiness, mutation drift, missing inputs, and secret-like material', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionMutationPerformed',
    'keycloakMutationPerformed',
    'secretMutationPerformed',
    'userCreationPerformed',
    'dbMutationPerformed',
    'appSourceChanged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.executionPrepStatus = 'pass';
      }),
    'executionPrepStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.operatorInputChecklist = [];
      }),
    'operatorInputChecklist',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

test('checker rejects user creation and secret mutation commands', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.storageStateGeneration.steps.push({
          name: 'bad',
          command: 'kcadm create user',
        });
      }),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.storageStateGeneration.steps.push({
          name: 'bad',
          command: 'gcloud secrets versions access some-secret',
        });
      }),
    'forbidden fragment',
  );
});
