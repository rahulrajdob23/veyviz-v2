import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8i-security-load-backup-dr-execution-packet.mjs';
const artifactPath = 'artifacts/architecture/phase-8i-security-load-backup-dr-execution-packet.json';
const reportPath = 'docs/architecture/phase-8i-security-load-backup-dr-execution-packet.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8i-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8I files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8I execution packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8I security load backup DR execution packet check passed/);
});

test('artifact records plan-only execution boundaries', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8I');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.executionPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.executionRequiresSeparateApproval, true);
});

test('artifact defines every required readiness plan', () => {
  const artifact = readArtifact();
  assert.equal(artifact.tenantNegativeTestPlanDefined, true);
  assert.equal(artifact.authPermissionRegressionPlanDefined, true);
  assert.equal(artifact.loadBaselinePlanDefined, true);
  assert.equal(artifact.soakBaselinePlanDefined, true);
  assert.equal(artifact.backupRestorePlanDefined, true);
  assert.equal(artifact.drPlanDefined, true);
  assert.equal(artifact.secretRotationPlanDefined, true);
  assert.equal(artifact.rollbackDrillPlanDefined, true);
  assert.equal(artifact.externalAiServiceClientContractRegressionPlanDefined, true);
});

test('artifact records exact readiness packet scope, blockers, and validation commands', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.readinessPacketScope, [
    'tenant-negative tests',
    'auth/permission regression',
    'load baseline',
    'soak baseline',
    'backup restore drill',
    'DR procedure',
    'secret rotation drill',
    'rollback drill',
    'external AI/service-client contract non-regression',
  ]);
  assert.deepEqual(artifact.currentBlockers, [
    'no execution approval',
    'no tenant-negative execution evidence',
    'no auth/permission regression execution evidence',
    'no load baseline execution evidence',
    'no soak baseline execution evidence',
    'no backup restore drill execution evidence',
    'no DR procedure validation evidence',
    'no secret rotation drill execution evidence',
    'no rollback drill execution evidence',
    'no external AI/service-client contract regression execution evidence',
  ]);
  assert.deepEqual(artifact.validationCommands, [
    'node --test tools/architecture/check-phase-8i-security-load-backup-dr-execution-packet.test.mjs',
    'node tools/architecture/check-phase-8i-security-load-backup-dr-execution-packet.mjs',
    'pnpm run contracts:check',
    'pnpm run contracts:test',
    'node tools/security/secret-hygiene-check.mjs',
    'node tools/security/docker-build-context-check.mjs',
    'git diff --check',
    'git diff --cached --check',
  ]);
});

test('checker rejects execution, production readiness, and missing plan flags', () => {
  for (const key of [
    'liveMutationPerformed',
    'executionPerformed',
    'productionReady',
    'executionRequiresSeparateApproval',
    'tenantNegativeTestPlanDefined',
    'authPermissionRegressionPlanDefined',
    'loadBaselinePlanDefined',
    'soakBaselinePlanDefined',
    'backupRestorePlanDefined',
    'drPlanDefined',
    'secretRotationPlanDefined',
    'rollbackDrillPlanDefined',
    'externalAiServiceClientContractRegressionPlanDefined',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => {
      artifact[key] = !artifact[key];
    }), key);
  }
});

test('checker rejects forbidden mutation, source, deploy, ingress, secret, and package drift', () => {
  for (const key of [
    'actualLoadTestPerformed',
    'backupRestorePerformed',
    'secretRotationPerformed',
    'productionMutationPerformed',
    'publicIngressCreated',
    'packageJsonChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects report gaps, scope drift, command drift, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.readinessPacketScope = [])),
    'readinessPacketScope',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.currentBlockers = [])),
    'currentBlockers',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.validationCommands = [])),
    'validationCommands',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('External AI/Service-Client Contract Plan', 'External Plan'),
      ),
    'External AI/Service-Client Contract Plan',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'phase-8i-public-ingress-created\n');
  }, 'phase-8i-public-ingress-created');
});
