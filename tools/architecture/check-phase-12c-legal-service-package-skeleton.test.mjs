import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12c-legal-service-package-skeleton.mjs';
const artifactPath = 'artifacts/architecture/phase-12c-legal-service-package-skeleton.json';
const reportPath = 'docs/architecture/phase-12c-legal-service-package-skeleton.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function copyFileIntoFixture(fixture, filePath) {
  const target = join(fixture.dir, filePath);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, readFileSync(filePath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12c-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  for (const filePath of [
    'services/legal/package.json',
    'services/legal/README.md',
    'services/legal/tsconfig.json',
    'services/legal/tsconfig.build.json',
    'services/legal/src/index.ts',
    'services/legal/src/legal-service-skeleton.ts',
  ]) {
    copyFileIntoFixture({ dir }, filePath);
  }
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

test('Phase 12C files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    'services/legal/package.json',
    'services/legal/README.md',
    'services/legal/src/legal-service-skeleton.ts',
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12C legal service package skeleton', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12C legal service package skeleton check passed/);
});

test('artifact records required Phase 12C evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12C');
  assert.equal(artifact.legalServiceSkeletonCreated, true);
  assert.equal(artifact.runtimeTrafficSwitched, false);
  assert.equal(artifact.topologyCompatibilityPreserved, true);
  assert.equal(artifact.apiGatewayChanged, false);
  assert.equal(artifact.dbMigrationPerformed, false);
  assert.equal(artifact.legalCommandsDocumented, true);
  assert.equal(artifact.policyAuditDependencyPreserved, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact documents legal commands and keeps models in topology', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.commands, [
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ]);
  assert.deepEqual(
    artifact.dataModels.map((model) => [model.name, model.currentOwner, model.movedInThisPhase]),
    [
      ['LegalDocumentEntity', 'topology-service', false],
      ['LegalAcceptanceEntity', 'topology-service', false],
    ],
  );
  assert.equal(artifact.policyAuditDependency.preserved, true);
  assert.equal(artifact.policyAuditDependency.futureOwner, 'policy-audit-service');
});

test('checker rejects runtime, gateway, migration, policy-audit, and readiness drift', () => {
  for (const key of [
    'runtimeTrafficSwitched',
    'apiGatewayChanged',
    'dbMigrationPerformed',
    'productionReady',
    'liveMutationPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.topologyCompatibilityPreserved = false;
      }),
    'topologyCompatibilityPreserved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.policyAuditDependency.preserved = false;
      }),
    'policyAuditDependency',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.dataModels[0].movedInThisPhase = true;
      }),
    'dataModels',
  );
});

test('checker rejects report gaps, secret fragments, and runtime skeleton growth', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Package Skeleton', 'Notes')),
    'Package Skeleton',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    writeFileSync(join(fixture.dir, 'services/legal/src/main.ts'), 'export {}\n');
  }, 'runtime entrypoint');
  expectFailure((fixture) => {
    writeFileSync(join(fixture.dir, 'services/legal/Dockerfile'), 'FROM node:22\n');
  }, 'deployable legal image');
  expectFailure((fixture) => {
    writeFileSync(
      join(fixture.dir, 'services/legal/src/legal-service-skeleton.ts'),
      `${readFileSync('services/legal/src/legal-service-skeleton.ts', 'utf8')}\n@MessagePattern({ cmd: 'legal.documents.current' })\n`,
    );
  }, '@MessagePattern');
});
