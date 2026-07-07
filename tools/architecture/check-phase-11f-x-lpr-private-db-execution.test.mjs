import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11f-x-lpr-private-db-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-11f-x-lpr-private-db-execution.json';
const reportPath = 'docs/architecture/phase-11f-x-lpr-private-db-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

async function createFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'phase-11f-x-'));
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

test('Phase 11F-X private DB execution files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11F-X private DB execution evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11F-X LPR private DB execution check passed/);
});

test('artifact records required LPR private DB execution fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11F-X');
  assert.equal(artifact.lprPrivateDbCreated, true);
  assert.equal(artifact.lprDbUserCreated, true);
  assert.equal(artifact.lprServiceUsesPrivateDb, true);
  assert.equal(artifact.lprHealthLive, 'pass');
  assert.equal(artifact.lprHealthReady, 'pass');
  assert.match(artifact.lprHealthDeep, /^(pass|warn)$/);
  assert.equal(artifact.apiGatewayTrafficSwitched, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact documents least privilege and secret metadata only', () => {
  const artifact = readArtifact();
  assert.equal(artifact.database.dbName, 'veyviz_lpr');
  assert.equal(artifact.database.appUser, 'veyviz_lpr_app');
  assert.equal(artifact.database.roleScope, 'veyviz_lpr');
  assert.equal(artifact.database.legacyReportsAccessDenied, true);
  assert.deepEqual(artifact.secrets.gcpSecretManager.secretNames, [
    'veyviz-qa-lpr-mongo-uri',
    'veyviz-qa-lpr-mongo-password',
  ]);
  assert.equal(artifact.secrets.gcpSecretManager.payloadPrinted, false);
  assert.deepEqual(artifact.secrets.kubernetesSecret.keys, [
    'MONGO_DB',
    'MONGO_PASSWORD',
    'MONGO_URI',
    'MONGO_USER',
  ]);
});

test('checker rejects required field drift and forbidden action drift', async () => {
  for (const key of ['lprPrivateDbCreated', 'lprDbUserCreated', 'lprServiceUsesPrivateDb']) {
    await expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  await expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.productionReady = true)),
    'productionReady',
  );
  await expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.apiGatewayTrafficSwitched = true)),
    'apiGatewayTrafficSwitched',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.forbiddenActions.redisStreamChanged = true;
      }),
    'redisStreamChanged',
  );
});

test('checker rejects secret-looking fragments and report gaps', async () => {
  await expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Secret Wiring', 'Secret Notes')),
    'Secret Wiring',
  );
  await expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\npassword=not-allowed\n`),
    'forbidden fragment',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.secrets.gcpSecretManager.uri = 'mongodb://user:pass@example.invalid/db';
      }),
    'forbidden fragment',
  );
});
