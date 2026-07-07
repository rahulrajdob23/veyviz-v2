import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9a-api-gateway-thinning-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-9a-api-gateway-thinning-foundation.json';
const reportPath = 'docs/architecture/phase-9a-api-gateway-thinning-foundation.md';
const routeGuardrailPath =
  'services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9a-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const routeGuardrail = join(dir, 'alert-types.controller.spec.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  writeFileSync(routeGuardrail, readFileSync(routeGuardrailPath, 'utf8'));
  return { dir, artifact, report, routeGuardrail };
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

test('Phase 9A files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, routeGuardrailPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9A thinning foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9A API gateway thinning foundation check passed/);
});

test('artifact records a non-mutating foundation with stable URLs and tenant semantics', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9A');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.publicUrlChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.authMiddlewareChanged, false);
  assert.equal(artifact.productionReady, false);
  assert.ok(artifact.thinGatewayGuardrails.length >= 4);
  assert.ok(artifact.routeGroupGuardrails.length >= 1);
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

test('checker rejects missing guardrail evidence and report gaps', () => {
  for (const key of [
    'thinGatewayAllowedResponsibilities',
    'thinGatewayGuardrails',
    'routeGroupGuardrails',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => delete artifact[key]), key);
  }
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Thin Gateway Guardrails', 'Gateway Guardrails'),
      ),
    'Thin Gateway Guardrails',
  );
});

test('checker verifies the route guardrail pins tenant forwarding and public route metadata', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.routeGuardrail,
        readFileSync(fixture.routeGuardrail, 'utf8').replace(
          'api/alert-types',
          'api/alert-taxonomy',
        ),
      ),
    'api/alert-types',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.routeGuardrail,
        readFileSync(fixture.routeGuardrail, 'utf8').replaceAll(
          'service.loadDefaults',
          'service.resetDefaults',
        ),
      ),
    'service.loadDefaults',
  );
});
