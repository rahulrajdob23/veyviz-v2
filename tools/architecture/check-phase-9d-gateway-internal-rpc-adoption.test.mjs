import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9d-gateway-internal-rpc-adoption.mjs';
const artifactPath =
  'artifacts/architecture/phase-9d-gateway-internal-rpc-adoption.json';
const reportPath = 'docs/architecture/phase-9d-gateway-internal-rpc-adoption.md';
const controllerPath = 'services/api-gateway/src/api/alert-types/alert-types.controller.ts';
const contractPath =
  'services/api-gateway/src/api/alert-types/alert-types.service-contract.ts';
const servicePath = 'services/api-gateway/src/services/alert-types.service.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9d-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(join(dir, 'api'), { recursive: true });
  mkdirSync(join(dir, 'services'), { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const controller = join(dir, 'api', 'controller.ts');
  const contract = join(dir, 'api', 'contract.ts');
  const service = join(dir, 'services', 'service.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  writeFileSync(controller, readFileSync(controllerPath, 'utf8'));
  writeFileSync(contract, readFileSync(contractPath, 'utf8'));
  writeFileSync(service, readFileSync(servicePath, 'utf8'));
  return { dir, artifact, report, controller, contract, service };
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
      '--controller',
      fixture.controller,
      '--contract',
      fixture.contract,
      '--service',
      fixture.service,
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

test('Phase 9D files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9D adoption evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9D gateway internal RPC adoption check passed/);
});

test('artifact records required Phase 9D evidence flags', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9D');
  assert.equal(artifact.gatewayPath, 'alert-types');
  assert.equal(artifact.internalRpcFoundationAdopted, true);
  assert.equal(artifact.timeoutPolicyUsed, true);
  assert.equal(artifact.typedErrorEnvelopeUsed, true);
  assert.equal(artifact.traceMetadataForwarded, true);
  assert.equal(artifact.circuitBreakerPolicyPrepared, true);
  assert.equal(artifact.publicUrlChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects required evidence drift', () => {
  for (const key of [
    'internalRpcFoundationAdopted',
    'timeoutPolicyUsed',
    'typedErrorEnvelopeUsed',
    'traceMetadataForwarded',
    'circuitBreakerPolicyPrepared',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  for (const key of ['publicUrlChanged', 'tenantSemanticsChanged', 'productionReady']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects route, tenant, and internal RPC source drift', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.controller,
        readFileSync(fixture.controller, 'utf8').replace('api/alert-types', 'api/taxonomy'),
      ),
    'api/alert-types',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.service,
        readFileSync(fixture.service, 'utf8').replaceAll('timeoutPolicy', 'legacyTimeout'),
      ),
    'timeoutPolicy',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.service,
        readFileSync(fixture.service, 'utf8').replaceAll('toRpcErrorEnvelope', 'toErrorEnvelope'),
      ),
    'toRpcErrorEnvelope',
  );
});
