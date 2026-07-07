import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9h-public-api-ingress-routing.mjs';
const artifactPath = 'artifacts/architecture/phase-9h-public-api-ingress-routing.json';
const reportPath = 'docs/architecture/phase-9h-public-api-ingress-routing.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function fixture() {
  const dir = join(tmpdir(), `phase-9h-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function runChecker(paths) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', paths.artifact, '--report', paths.report],
    { encoding: 'utf8' },
  );
}

function mutate(paths, mutator) {
  const artifact = JSON.parse(readFileSync(paths.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(paths.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expected) {
  const paths = fixture();
  try {
    mutator(paths);
    const result = runChecker(paths);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expected));
  } finally {
    rmSync(paths.dir, { recursive: true, force: true });
  }
}

test('Phase 9H files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9H evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9H public API ingress routing check passed/);
});

test('artifact records routed API and preserved auth/web paths', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9H');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.apiGatewayPublicRouteConfigured, true);
  assert.equal(artifact.nextAuthRoutePreserved, true);
  assert.equal(artifact.keycloakRoutePreserved, true);
  assert.equal(artifact.webRoutePreserved, true);
  assert.equal(artifact.alertTypesPublicRouteNoLongerWeb404, true);
  assert.equal(artifact.alertTypesPublicRouteStatus, '401');
  assert.equal(artifact.authDisabled, false);
  assert.equal(artifact.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.liveChecks.alertTypesUnauthenticated.service, 'api-gateway');
  assert.equal(artifact.liveChecks.alertTypesUnauthenticated.statusCode, 401);
  assert.equal(artifact.liveChecks.nextAuthProviders.statusCode, 200);
});

test('checker rejects unsafe or false-success drift', () => {
  for (const key of [
    'apiGatewayPublicRouteConfigured',
    'nextAuthRoutePreserved',
    'keycloakRoutePreserved',
    'webRoutePreserved',
    'alertTypesPublicRouteNoLongerWeb404',
  ]) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = false)), key);
  }

  for (const key of [
    'authDisabled',
    'tenantSemanticShortcutAdded',
    'secretValuesPrinted',
    'productionReady',
  ]) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects route regression and secret-looking evidence', () => {
  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => {
        artifact.pathRouting = artifact.pathRouting.filter(
          (item) => item !== '/api -> api-gateway:3001',
        );
      }),
    'pathRouting',
  );

  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => {
        artifact.liveChecks.alertTypesUnauthenticated.statusCode = 404;
      }),
    'alertTypesUnauthenticated.statusCode',
  );

  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => {
        artifact.rollback.leaked = 'Bearer secret';
      }),
    'Bearer ',
  );
});
