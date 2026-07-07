import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9c-internal-rpc-circuit-breaker-foundation.mjs';
const artifactPath =
  'artifacts/architecture/phase-9c-internal-rpc-circuit-breaker-foundation.json';
const reportPath = 'docs/architecture/phase-9c-internal-rpc-circuit-breaker-foundation.md';
const internalRpcRoot = 'libs/internal-rpc/src';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9c-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  for (const fileName of ['index.ts', 'types.ts', 'errors.ts', 'circuit-breaker.ts', 'execute.ts']) {
    writeFileSync(join(dir, 'src', fileName), readFileSync(`${internalRpcRoot}/${fileName}`, 'utf8'));
  }
  return { dir, artifact, report, sourceRoot: join(dir, 'src') };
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
      '--internal-rpc-root',
      fixture.sourceRoot,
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

test('Phase 9C files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9C foundation evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9C internal RPC circuit breaker foundation check passed/);
});

test('artifact records source-only foundation flags and no live mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9C');
  assert.equal(artifact.internalRpcCircuitBreakerFoundationAdded, true);
  assert.equal(artifact.timeoutPolicyDefined, true);
  assert.equal(artifact.retryBudgetDefined, true);
  assert.equal(artifact.circuitBreakerStateDefined, true);
  assert.equal(artifact.typedErrorEnvelopeDefined, true);
  assert.equal(artifact.traceMetadataDefined, true);
  assert.equal(artifact.runtimeAdoptionPerformed, false);
  assert.equal(artifact.liveMutationPerformed, false);
});

test('checker rejects missing required evidence flags', () => {
  for (const key of [
    'internalRpcCircuitBreakerFoundationAdded',
    'timeoutPolicyDefined',
    'retryBudgetDefined',
    'circuitBreakerStateDefined',
    'typedErrorEnvelopeDefined',
    'traceMetadataDefined',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects runtime adoption and live mutation evidence drift', () => {
  for (const key of ['runtimeAdoptionPerformed', 'liveMutationPerformed']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker requires timeout, retry, circuit breaker, error envelope, and trace source', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        join(fixture.sourceRoot, 'execute.ts'),
        readFileSync(join(fixture.sourceRoot, 'execute.ts'), 'utf8').replaceAll(
          'sendWithTimeout',
          'send',
        ),
      ),
    'sendWithTimeout',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        join(fixture.sourceRoot, 'errors.ts'),
        readFileSync(join(fixture.sourceRoot, 'errors.ts'), 'utf8').replaceAll(
          'RpcErrorEnvelope',
          'ErrorEnvelope',
        ),
      ),
    'RpcErrorEnvelope',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        join(fixture.sourceRoot, 'types.ts'),
        readFileSync(join(fixture.sourceRoot, 'types.ts'), 'utf8').replaceAll(
          'traceparent',
          'traceId',
        ),
      ),
    'traceparent',
  );
});
