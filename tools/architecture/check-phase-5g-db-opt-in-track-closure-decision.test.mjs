import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-5g-db-opt-in-track-closure-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-5g-db-opt-in-track-closure-decision.json';
const reportPath = 'docs/architecture/phase-5g-db-opt-in-track-closure-decision.md';

const blockedServices = [
  'alerts',
  'topology',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5g-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5G closure files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5G closure decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5G DB opt-in track closure decision check passed/);
});

test('artifact records phase and hold decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5G');
  assert.equal(artifact.expansionStatus, 'hold');
  assert.equal(artifact.expansionApproved, false);
  assert.equal(artifact.nextDbOptInServiceApproved, null);
});

test('artifact records exact allowed and blocked services', () => {
  const artifact = readArtifact();
  assert.deepEqual([...artifact.allowedDbOptInRuntimeServices].sort(), ['recordings', 'reports']);
  assert.deepEqual([...artifact.blockedDbOptInRuntimeServices].sort(), [...blockedServices].sort());
});

test('checker rejects live mutation and forbidden drift flags', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'dbMigrationPerformed',
    'dbUserCreated',
    'secretCreatedOrChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'natsOrServiceMeshAdded',
    'cqrsOrObservabilityAdded',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretValuesPersistedInRepo',
    'dockerBuildOrPushPerformed',
    'kubernetesMutationPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces closure and hold contract', () => {
  for (const key of [
    'dbOptInTrackClosedForReportsAndRecordings',
    'reportsDbOptInApproved',
    'recordingsDbOptInApproved',
    'recordingsSourceOptInComplete',
    'recordingsQaRuntimeValidationComplete',
    'recordingsLeastPrivilegeSecretExecutionComplete',
    'recordingsRuntimeRevalidationComplete',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expansionStatus = 'approved')),
    'expansionStatus',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expansionApproved = true)),
    'expansionApproved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.nextDbOptInServiceApproved = 'alerts')),
    'nextDbOptInServiceApproved',
  );
});

test('checker enforces fallback and production blocks', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.sharedMongoFallbackRemoved = true)),
    'sharedMongoFallbackRemoved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.sharedMongoFallbackRemovalApproved = true)),
    'sharedMongoFallbackRemovalApproved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.productionPromotionApproved = true)),
    'productionPromotionApproved',
  );
});

test('checker rejects wrong service boundaries', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => artifact.allowedDbOptInRuntimeServices.push('alerts')),
    'allowedDbOptInRuntimeServices',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.blockedDbOptInRuntimeServices = ['alerts', 'topology']),
      ),
    'blockedDbOptInRuntimeServices',
  );
});

test('checker rejects missing report sections', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('## Tenant Safety', '')),
    'Tenant Safety',
  );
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
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/reports');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'configmap.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'reports-db-opt-in\n');
  }, 'reports-db-opt-in');
});
