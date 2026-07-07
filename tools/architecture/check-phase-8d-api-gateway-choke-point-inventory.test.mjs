import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8d-api-gateway-choke-point-inventory.mjs';
const artifactPath = 'artifacts/architecture/phase-8d-api-gateway-choke-point-inventory.json';
const reportPath = 'docs/architecture/phase-8d-api-gateway-choke-point-inventory.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8d-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(process.execPath, [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report], {
    encoding: 'utf8',
  });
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

test('Phase 8D files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8D gateway choke inventory', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8D API gateway choke point inventory check passed/);
});

test('artifact records critical gateway choke posture without live mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8D');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.gatewayChokePointStatus, 'critical');
  assert.equal(artifact.productionReady, false);
  assert.deepEqual(artifact.thinGatewayAllowedResponsibilities, [
    'auth',
    'tenant resolution',
    'permission checks',
    'routing',
    'validation',
    'error translation',
  ]);
});

test('artifact inventories routes, direct sends, Mongo, Redis, and move candidates', () => {
  const artifact = readArtifact();
  assert.ok(artifact.routeGroups.length >= 8, 'routeGroups must inventory all API gateway groups');
  assert.ok(artifact.directBusinessControllers.length >= 5, 'directBusinessControllers must identify gateway logic');
  assert.ok(artifact.crossDomainImports.length >= 5, 'crossDomainImports must identify gateway coupling');
  assert.deepEqual(artifact.mongoModelsInGateway, []);
  assert.ok(artifact.redisPublishersInGateway.length >= 3, 'redisPublishersInGateway must inventory Redis use');
  assert.ok(artifact.directClientSends.length >= 3, 'directClientSends must inventory direct sends');
  assert.ok(artifact.domainLogicMoveCandidates.length >= 5, 'domainLogicMoveCandidates must be actionable');
  assert.ok(artifact.requiredRemediationPhases.length >= 3, 'requiredRemediationPhases must describe follow-up work');
});

test('checker rejects missing inventories, mutation drift, and production-ready drift', () => {
  for (const key of [
    'routeGroups',
    'directBusinessControllers',
    'crossDomainImports',
    'mongoModelsInGateway',
    'redisPublishersInGateway',
    'directClientSends',
    'domainLogicMoveCandidates',
    'requiredRemediationPhases',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => delete artifact[key]), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.productionReady = true)),
    'productionReady',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Gateway Choke Point Findings', 'Gateway Findings'),
      ),
    'Gateway Choke Point Findings',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) =>
        artifact.directClientSends.push({
          file: 'services/api-gateway/src/api/example.ts',
          line: 1,
          command: 'token=abc',
          responsibility: 'example',
          concern: 'example',
        }),
      ),
    'forbidden fragment',
  );
});
