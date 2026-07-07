import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11f-12f-private-db-ownership-plan.mjs';
const artifactPath = 'artifacts/architecture/phase-11f-12f-private-db-ownership-plan.json';
const reportPath = 'docs/architecture/phase-11f-12f-private-db-ownership-plan.md';

const requiredDbTargets = {
  lprDbTarget: 'veyviz_lpr',
  legalDbTarget: 'veyviz_legal',
  policyAuditDbTarget: 'veyviz_policy_audit',
  deviceIdentityDbTarget: 'veyviz_device_identity',
  runtimeConfigDbTarget: 'veyviz_runtime_config',
};

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

async function createFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'phase-11f-12f-'));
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

async function expectFailure(mutator, expectedFragment) {
  const fixture = await createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 11F-12F private DB ownership plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11F-12F private DB ownership plan', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11F-12F private DB ownership plan check passed/);
});

test('artifact records required non-mutating DB target fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11F-12F');
  assert.equal(artifact.privateDbSchemaPlanCreated, true);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.migrationExecutionApproved, false);
  assert.equal(artifact.productionReady, false);
  for (const [key, value] of Object.entries(requiredDbTargets)) {
    assert.equal(artifact[key], value);
  }
});

test('artifact documents exact service execution records', () => {
  const artifact = readArtifact();
  assert.deepEqual(
    artifact.services.map((service) => [service.service, service.dbTarget, service.executionState]),
    [
      ['lpr-service', 'veyviz_lpr', 'plan-only'],
      ['legal-service', 'veyviz_legal', 'plan-only'],
      ['policy-audit-service', 'veyviz_policy_audit', 'plan-only'],
      ['device-identity-service', 'veyviz_device_identity', 'plan-only'],
      ['runtime-config-service', 'veyviz_runtime_config', 'plan-only'],
    ],
  );
  assert.equal(artifact.rollbackPlan.requiresDataRestore, false);
});

test('checker rejects DB target drift, mutation approval, and production readiness drift', async () => {
  for (const key of Object.keys(requiredDbTargets)) {
    await expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = 'veyviz')), key);
  }
  for (const key of ['dbMutationPerformed', 'migrationExecutionApproved', 'productionReady']) {
    await expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  await expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.privateDbSchemaPlanCreated = false)),
    'privateDbSchemaPlanCreated',
  );
});

test('checker rejects report gaps and secret-looking fragments', async () => {
  await expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('No Live Mutation', 'Notes')),
    'No Live Mutation',
  );
  await expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\npassword=not-allowed\n`),
    'forbidden fragment',
  );
});
