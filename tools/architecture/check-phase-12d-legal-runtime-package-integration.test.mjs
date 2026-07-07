import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12d-legal-runtime-package-integration.mjs';
const artifactPath = 'artifacts/architecture/phase-12d-legal-runtime-package-integration.json';
const reportPath = 'docs/architecture/phase-12d-legal-runtime-package-integration.md';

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
  const dir = join(tmpdir(), `phase-12d-${process.pid}-${Date.now()}-${Math.random()}`);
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
    'services/legal/scripts/run-tests.mjs',
    'services/legal/src/index.ts',
    'services/legal/src/legal-service-skeleton.ts',
    'services/legal/src/legal.module.ts',
    'services/legal/src/contracts/legal-command-contracts.ts',
    'services/legal/src/contracts/legal-command-contracts.spec.ts',
    'services/legal/src/health/legal-health.controller.ts',
    'services/legal/src/health/legal-health.controller.spec.ts',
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

test('Phase 12D files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    'services/legal/package.json',
    'services/legal/src/legal.module.ts',
    'services/legal/src/contracts/legal-command-contracts.ts',
    'services/legal/src/health/legal-health.controller.ts',
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12D legal runtime package integration', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12D legal runtime package integration check passed/);
});

test('artifact records required Phase 12D evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12D');
  assert.equal(artifact.legalWorkspaceIntegrated, true);
  assert.equal(artifact.legalBuildPasses, true);
  assert.equal(artifact.legalTestsPass, true);
  assert.equal(artifact.runtimeTrafficSwitched, false);
  assert.equal(artifact.topologyCompatibilityPreserved, true);
  assert.equal(artifact.dbMigrationPerformed, false);
  assert.equal(artifact.policyAuditDependencyPreserved, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact documents runtime package surfaces and forbidden topology changes', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.commands, [
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ]);
  assert.deepEqual(artifact.package.runtimeFiles, [
    'services/legal/src/legal.module.ts',
    'services/legal/src/health/legal-health.controller.ts',
    'services/legal/src/contracts/legal-command-contracts.ts',
  ]);
  assert.equal(artifact.package.hasRuntimeEntrypoint, false);
  assert.equal(artifact.package.hasDockerfile, false);
  assert.equal(artifact.policyAuditDependency.preserved, true);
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
  for (const key of ['legalWorkspaceIntegrated', 'legalBuildPasses', 'legalTestsPass']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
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
});

test('checker rejects report gaps, secret fragments, and traffic-switch surfaces', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Runtime Package', 'Notes')),
    'Runtime Package',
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
      join(fixture.dir, 'services/legal/src/health/legal-health.controller.ts'),
      `${readFileSync('services/legal/src/health/legal-health.controller.ts', 'utf8')}\n@MessagePattern({ cmd: 'legal.documents.current' })\n`,
    );
  }, '@MessagePattern');
});
