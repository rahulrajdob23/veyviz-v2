import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9b-api-gateway-thinning-continuation.mjs';
const artifactPath = 'artifacts/architecture/phase-9b-api-gateway-thinning-continuation.json';
const reportPath = 'docs/architecture/phase-9b-api-gateway-thinning-continuation.md';
const routeGuardrailPath =
  'services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts';
const controllerPath = 'services/api-gateway/src/api/alert-types/alert-types.controller.ts';
const contractPath = 'services/api-gateway/src/api/alert-types/alert-types.service-contract.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9b-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const routeGuardrail = join(dir, 'alert-types.controller.spec.ts');
  const controller = join(dir, 'alert-types.controller.ts');
  const contract = join(dir, 'alert-types.service-contract.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  writeFileSync(routeGuardrail, readFileSync(routeGuardrailPath, 'utf8'));
  writeFileSync(controller, readFileSync(controllerPath, 'utf8'));
  writeFileSync(contract, readFileSync(contractPath, 'utf8'));
  return { dir, artifact, report, routeGuardrail, controller, contract };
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
      '--route-guardrail',
      fixture.routeGuardrail,
      '--controller',
      fixture.controller,
      '--service-contract',
      fixture.contract,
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

test('Phase 9B files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    routeGuardrailPath,
    controllerPath,
    contractPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9B thinning continuation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9B API gateway thinning continuation check passed/);
});

test('artifact records stable public URLs, tenant semantics, and no live mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9B');
  assert.equal(artifact.objective, 'api-gateway-thinning-continuation');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.publicUrlChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.authMiddlewareChanged, false);
  assert.equal(artifact.tenantMiddlewareChanged, false);
  assert.equal(artifact.productionReady, false);
  assert.ok(artifact.routeGroupGuardrails.length >= 2);
  assert.ok(artifact.serviceBackedContracts.length >= 1);
  assert.ok(artifact.directBusinessLogicGuardrails.length >= 1);
});

test('checker rejects mutation, auth, URL, and tenant semantic drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'publicUrlChanged',
    'tenantSemanticsChanged',
    'authMiddlewareChanged',
    'tenantMiddlewareChanged',
    'packageJsonChanged',
    'deployChanged',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker requires the service-backed alert-types contract and route guardrail evidence', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.contract,
        readFileSync(fixture.contract, 'utf8').replace('loadDefaults', 'resetDefaults'),
      ),
    'loadDefaults',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.routeGuardrail,
        readFileSync(fixture.routeGuardrail, 'utf8').replace(
          'keeps public route metadata and tenant forwarding pinned to the service contract',
          'keeps public route metadata pinned',
        ),
      ),
    'tenant forwarding',
  );
});

test('checker hard-blocks direct gateway business logic in the alert-types controller', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.controller,
        `${readFileSync(fixture.controller, 'utf8')}\nconst forbidden = { cmd: 'alert-types.load-defaults' };\n`,
      ),
    'alert-types.load-defaults',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.controller,
        `${readFileSync(fixture.controller, 'utf8')}\nconst forbidden = firstValueFrom(null);\n`,
      ),
    'firstValueFrom',
  );
});

test('checker verifies the report records the 9B continuation boundary', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Service-Backed Contract', 'Gateway Contract'),
      ),
    'Service-Backed Contract',
  );
});
