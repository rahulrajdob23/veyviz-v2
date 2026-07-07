import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9i-public-oidc-api-audience-alignment.mjs';
const artifactPath = 'artifacts/architecture/phase-9i-public-oidc-api-audience-alignment.json';
const reportPath = 'docs/architecture/phase-9i-public-oidc-api-audience-alignment.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function fixture() {
  const dir = join(tmpdir(), `phase-9i-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 9I files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9I evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9I public OIDC API audience alignment check passed/);
});

test('artifact records public OIDC alignment without false production readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9I');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.apiGatewayOidcUpdated, true);
  assert.equal(artifact.keycloakAudienceMapperConfigured, true);
  assert.equal(artifact.apiAudience, 'veyviz-api');
  assert.equal(artifact.webClient, 'hub-web');
  assert.equal(artifact.tenantAIssuerAccepted, true);
  assert.equal(artifact.tenantBIssuerAccepted, true);
  assert.equal(artifact.oidcMismatchObservedAfterChange, false);
  assert.equal(artifact.revocationCheckFailedAfterChange, false);
  assert.equal(artifact.authDisabled, false);
  assert.equal(artifact.tenantSemanticShortcutAdded, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects unsafe auth shortcuts and false success', () => {
  for (const key of ['apiGatewayOidcUpdated', 'keycloakAudienceMapperConfigured']) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = false)), key);
  }

  for (const key of [
    'authDisabled',
    'tenantSemanticShortcutAdded',
    'storageStatesCommitted',
    'secretValuesPrinted',
    'productionReady',
  ]) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects OIDC, revocation, and web-routing regressions', () => {
  expectFailure(
    (paths) => mutate(paths, (artifact) => (artifact.oidcMismatchObservedAfterChange = true)),
    'oidcMismatchObservedAfterChange',
  );
  expectFailure(
    (paths) => mutate(paths, (artifact) => (artifact.revocationCheckFailedAfterChange = true)),
    'revocationCheckFailedAfterChange',
  );
  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => (artifact.liveChecks.tenantAAlertTypes.statusCode = 401)),
    'tenantAAlertTypes.statusCode',
  );
  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => (artifact.liveChecks.tenantAAlertTypes.notWebHtml404 = false)),
    'tenantAAlertTypes.notWebHtml404',
  );
  expectFailure(
    (paths) => mutate(paths, (artifact) => (artifact.rollback.leak = 'Bearer hidden')),
    'Bearer ',
  );
});
