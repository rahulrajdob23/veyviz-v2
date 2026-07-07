import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-5e-db-opt-in-expansion-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-5e-db-opt-in-expansion-decision.json';
const reportPath = 'docs/architecture/phase-5e-db-opt-in-expansion-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5E decision files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5E decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5E DB opt-in expansion decision check passed/);
});

test('artifact records hold decision explicitly', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5E');
  assert.equal(artifact.expansionDecision, 'hold');
  assert.equal(artifact.expansionApproved, false);
  assert.equal(artifact.expansionDeferred, true);
  assert.equal(artifact.expansionRejected, false);
  assert.equal(artifact.nextServiceApproved, null);
});

test('checker rejects live mutation and forbidden drift flags', () => {
  for (const key of [
    'liveMutationPerformed',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretValuesPersistedInRepo',
    'secretCreatedOrChanged',
    'dbMigrationPerformed',
    'dbSeedPerformed',
    'dbDeletePerformed',
    'dbUserCreatedOrChanged',
    'kubernetesApplyPatchDeletePerformed',
    'dockerBuildOrPushPerformed',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'sourceChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dnsOrTlsChanged',
    'iamChanged',
    'natsOrServiceMeshAdded',
    'cqrsAdded',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces expansion hold contract', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expansionApproved = true)),
    'expansionApproved',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expansionDeferred = false)),
    'expansionDeferred',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expansionRejected = true)),
    'expansionRejected',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.nextServiceApproved = 'alerts')),
    'nextServiceApproved',
  );
});

test('checker enforces allowed and blocked service sets', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) =>
        artifact.allowedDbOptInRuntimeServicesRemain.push('alerts'),
      ),
    'allowedDbOptInRuntimeServicesRemain',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.newDbOptInRuntimeServicesApproved = ['alerts']),
      ),
    'newDbOptInRuntimeServicesApproved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.blockedPendingSeparateApproval = ['alerts', 'topology']),
      ),
    'blockedPendingSeparateApproval',
  );
});

test('checker enforces multi-tenancy and no mutable QA resources', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.multiTenancyEnforced = false)),
    'multiTenancyEnforced',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.qaResourcesAllowedToMutate = ['secret/foo'])),
    'qaResourcesAllowedToMutate',
  );
});

test('checker rejects secret-looking fragments and protected-path markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'redis://',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'services/alerts/src');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'marker.ts'), 'expansionDecision\n');
  }, 'expansionDecision');
});
