import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const scriptPath = 'tools/deploy/check-redis-publisher-tailnet-tag.ps1';
const runbookPath = 'docs/redis-external-publisher-access.md';

function runHelper(input) {
  const dir = mkdtempSync(path.join(tmpdir(), 'redis-publisher-tailnet-'));
  const inputPath = path.join(dir, 'service.json');
  writeFileSync(inputPath, JSON.stringify(input), 'utf8');

  try {
    return spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-InputJsonPath',
        inputPath,
        '-Json',
      ],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('Redis publisher Tailnet helper reports rejected Redis publisher tag', () => {
  const result = runHelper({
    metadata: {
      namespace: 'vevyiz-tenants',
      name: 'redis-publisher-gateway-tailnet',
      annotations: {
        'tailscale.com/hostname': 'vevyiz-tenants-redis-publisher',
        'tailscale.com/tags': 'tag:veyviz-redis-publisher-prod',
      },
    },
    status: {
      conditions: [
        {
          type: 'TailscaleProxyReady',
          status: 'False',
          reason: 'ProxyFailed',
          message:
            'failed to provision: requested tags [tag:veyviz-redis-publisher-prod] are invalid or not permitted',
        },
      ],
      loadBalancer: {
        ingress: [],
      },
    },
  });

  assert.equal(result.status, 2);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'blocked');
  assert.equal(output.serviceExists, true);
  assert.equal(output.configuredTagMatchesExpected, true);
  assert.equal(output.tagPermissionRejected, true);
  assert.deepEqual(output.configuredTags, ['tag:veyviz-redis-publisher-prod']);
  assert.deepEqual(output.rejectedRequestedTags, ['tag:veyviz-redis-publisher-prod']);
  assert.match(output.nextAction, /Tailscale operator OAuth client/u);
  assert.match(output.nextAction, /tag:veyviz-redis-publisher-prod/u);
  assert.equal(output.serviceMetadataOnly, true);
});

test('Redis publisher Tailnet helper exits ready when proxy is ready with ingress', () => {
  const result = runHelper({
    metadata: {
      namespace: 'vevyiz-tenants',
      name: 'redis-publisher-gateway-tailnet',
      annotations: {
        'tailscale.com/hostname': 'vevyiz-tenants-redis-publisher',
        'tailscale.com/tags': 'tag:veyviz-redis-publisher-prod',
      },
    },
    status: {
      conditions: [
        {
          type: 'TailscaleProxyReady',
          status: 'True',
          reason: 'ProxyCreated',
          message: 'ProxyCreated',
        },
      ],
      loadBalancer: {
        ingress: [{ hostname: 'vevyiz-tenants-redis-publisher.tailnet.example' }],
      },
    },
  });

  assert.equal(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'ready');
  assert.equal(output.configuredTagMatchesExpected, true);
  assert.equal(output.tagPermissionRejected, false);
  assert.deepEqual(output.rejectedRequestedTags, []);
  assert.equal(output.ingressCount, 1);
});

test('Redis publisher Tailnet helper blocks tag drift before operator policy debugging', () => {
  const result = runHelper({
    metadata: {
      namespace: 'vevyiz-tenants',
      name: 'redis-publisher-gateway-tailnet',
      annotations: {
        'tailscale.com/hostname': 'vevyiz-tenants-redis-publisher',
        'tailscale.com/tags': 'tag:veyviz-machine-ingress-prod',
      },
    },
    status: {
      conditions: [
        {
          type: 'TailscaleProxyReady',
          status: 'True',
          reason: 'ProxyCreated',
          message: 'ProxyCreated',
        },
      ],
      loadBalancer: {
        ingress: [{ hostname: 'vevyiz-tenants-redis-publisher.tailnet.example' }],
      },
    },
  });

  assert.equal(result.status, 2);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'blocked');
  assert.equal(output.configuredTagMatchesExpected, false);
  assert.equal(output.tagPermissionRejected, false);
  assert.match(output.nextAction, /Update Helm values/u);
  assert.match(output.nextAction, /tag:veyviz-redis-publisher-prod/u);
});

test('Redis external publisher runbook points operators to the Tailnet tag helper', () => {
  const runbook = readFileSync(runbookPath, 'utf8');

  assert.match(runbook, /check-redis-publisher-tailnet-tag\.ps1/);
  assert.match(runbook, /tagPermissionRejected/);
  assert.match(runbook, /rejectedRequestedTags/);
  assert.match(runbook, /serviceMetadataOnly/);
});
