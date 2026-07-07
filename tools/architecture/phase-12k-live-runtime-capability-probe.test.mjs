import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const runner = 'tools/architecture/phase-12k-live-runtime-capability-probe.mjs';

function withFixture(payload, callback) {
  const dir = mkdtempSync(join(tmpdir(), 'phase-12k-live-probe-'));
  const input = join(dir, 'input.json');
  writeFileSync(input, `${JSON.stringify(payload, null, 2)}\n`);
  try {
    return callback(input);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runProbe(input) {
  const result = spawnSync(
    process.execPath,
    [runner, '--input', input, '--namespace', 'veyviz-prod'],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function runProbeWithDefaultNamespace(input) {
  const result = spawnSync(process.execPath, [runner, '--input', input], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('reports live capability blocker without leaking env values', () => {
  const payload = {
    deployments: {
      'alerts-service': {
        metadata: { name: 'alerts-service' },
        spec: {
          replicas: 1,
          template: {
            spec: {
              containers: [
                {
                  name: 'alerts-service',
                  image:
                    'repo/alerts-service@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                  env: [
                    { name: 'INTERNAL_SERVICE_TOKEN', value: 'do-not-print' },
                    {
                      name: 'MONGO_URL',
                      valueFrom: { secretKeyRef: { name: 'runtime', key: 'MONGO_URL' } },
                    },
                  ],
                },
              ],
            },
          },
        },
        status: { readyReplicas: 1, availableReplicas: 1, observedGeneration: 3 },
      },
      'lpr-service': {
        metadata: { name: 'lpr-service' },
        spec: {
          replicas: 1,
          template: {
            spec: {
              containers: [
                {
                  name: 'lpr-service',
                  image:
                    'repo/lpr-service@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                  env: [{ name: 'INTERNAL_SERVICE_TOKEN', value: 'also-do-not-print' }],
                },
              ],
            },
          },
        },
        status: { readyReplicas: 1, availableReplicas: 1, observedGeneration: 7 },
      },
    },
    services: {
      'lpr-service': {
        metadata: { name: 'lpr-service' },
        spec: { type: 'ClusterIP', ports: [{ port: 4011 }] },
      },
    },
  };

  const proof = withFixture(payload, runProbe);

  assert.equal(proof.phase, '12K');
  assert.equal(proof.liveMutationPerformed, false);
  assert.equal(proof.dbMutationPerformed, false);
  assert.equal(proof.kubectlMutationVerbsUsed, false);
  assert.equal(proof.secretValuesPrinted, false);
  assert.equal(proof.deployedServices.alerts.ready, true);
  assert.equal(proof.deployedServices.lpr.ready, true);
  assert.equal(proof.deployedServices.lpr.serviceType, 'ClusterIP');
  assert.equal(proof.deployedDispatcherCapability, 'blocked-no-non-mutating-proof-surface');
  assert.equal(proof.deployedReadModelCapability, 'blocked-no-non-mutating-proof-surface');
  assert.ok(
    proof.remainingBlockers.some((blocker) =>
      blocker.includes('deployed queried read-only dispatcher health endpoint'),
    ),
  );

  const serialized = JSON.stringify(proof);
  assert.doesNotMatch(
    serialized,
    /do-not-print|also-do-not-print|INTERNAL_SERVICE_TOKEN|MONGO_URL/,
  );
});

test('defaults to the QA pre-onboarding namespace', () => {
  const proof = withFixture({ deployments: {}, services: {} }, runProbeWithDefaultNamespace);

  assert.equal(proof.namespace, 'veyviz-qa');
});

test('records absent deployments as blockers instead of overclaiming proof', () => {
  const proof = withFixture({ deployments: {}, services: {} }, runProbe);

  assert.equal(proof.liveRuntimeProofPassed, false);
  assert.equal(proof.deployedServices.alerts.ready, false);
  assert.equal(proof.deployedServices.lpr.ready, false);
  assert.ok(proof.remainingBlockers.includes('alerts-service deployment was not observable'));
  assert.ok(proof.remainingBlockers.includes('lpr-service deployment was not observable'));
});
