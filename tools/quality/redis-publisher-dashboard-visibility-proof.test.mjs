import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { runRedisPublisherDashboardVisibilityProof } from './redis-publisher-dashboard-visibility-proof.mjs';

function tempPath(name) {
  const dir = mkdtempSync(path.join(tmpdir(), 'redis-publisher-dashboard-proof-'));
  return path.join(dir, name);
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

test('dashboard visibility proof records evidence when each tenant sees only its canary', () => {
  const kgfResponsePath = tempPath('kgf-dashboard.json');
  const pukResponsePath = tempPath('puk-dashboard.json');
  const outPath = tempPath('redis-publisher-dashboard-proof-result.json');
  writeJson(kgfResponsePath, {
    tenantId: 'kgf-studio',
    source: 'dashboard-summary',
    rows: [{ cameraId: 'redis-publisher-canary-lnpr', sourceMessageId: 'kgf-msg-1' }],
  });
  writeJson(pukResponsePath, {
    tenantId: 'pukalakkatt-builders',
    source: 'dashboard-summary',
    rows: [{ cameraId: 'redis-publisher-canary-occupancy', sourceMessageId: 'puk-msg-1' }],
  });

  const result = runRedisPublisherDashboardVisibilityProof({
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    kgfCanaryToken: 'kgf-msg-1',
    pukalakkattCanaryToken: 'puk-msg-1',
    evidenceRef: 'evidence://ops/redis/dashboard-run/dashboard-api-tenant-visibility-proof',
    liveCanaryRunId: 'canary-run',
    outPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.suite, 'redis-publisher-dashboard-visibility-proof');
  assert.equal(
    result.evidenceRef,
    'evidence://ops/redis/dashboard-run/dashboard-api-tenant-visibility-proof',
  );
  assert.equal(result.checks.every((check) => check.ok), true);
  assert.match(
    result.checks.map((check) => check.name).join('\n'),
    /KGF dashboard\/API sees KGF Redis-origin canary only/u,
  );
  assert.match(
    result.checks.map((check) => check.name).join('\n'),
    /Pukalakkatt dashboard\/API sees Pukalakkatt Redis-origin canary only/u,
  );
  assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).ok, true);
});

test('dashboard visibility proof can derive canary tokens from live canary result', () => {
  const kgfResponsePath = tempPath('kgf-dashboard.json');
  const pukResponsePath = tempPath('puk-dashboard.json');
  const liveCanaryResultPath = tempPath('redis-publisher-live-canary-result.json');
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    ok: false,
    runId: 'canary-run',
    dashboardProofTokens: {
      kgf: {
        tenantId: 'kgf-studio',
        canaryId: 'kgf-valid-lnpr-write',
        sourceMessageId: 'kgf-source-1',
        canaryToken: 'kgf-source-1',
      },
      pukalakkatt: {
        tenantId: 'pukalakkatt-builders',
        canaryId: 'pukalakkatt-valid-occupancy-write',
        sourceMessageId: 'puk-source-1',
        canaryToken: 'puk-source-1',
      },
    },
  });
  writeJson(kgfResponsePath, {
    tenantId: 'kgf-studio',
    rows: [{ sourceMessageId: 'kgf-source-1' }],
  });
  writeJson(pukResponsePath, {
    tenantId: 'pukalakkatt-builders',
    rows: [{ sourceMessageId: 'puk-source-1' }],
  });

  const result = runRedisPublisherDashboardVisibilityProof({
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    evidenceRef: 'evidence://ops/redis/canary-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, true);
  assert.equal(result.liveCanaryRunId, 'canary-run');
  assert.match(
    result.checks.map((check) => check.name).join('\n'),
    /live canary dashboard proof tokens loaded/u,
  );
});

test('dashboard visibility proof accepts an arbitrary tenant response matrix', () => {
  const tenantOneResponsePath = tempPath('tenant-one-dashboard.json');
  const tenantTwoResponsePath = tempPath('tenant-two-dashboard.json');
  const liveCanaryResultPath = tempPath('redis-publisher-live-canary-result.json');
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    ok: true,
    runId: 'matrix-run',
    dashboardProofTokens: {
      tenantOne: {
        tenantId: 'tenant-one',
        canaryId: 'tenant-one-valid-footfall-write',
        sourceMessageId: 'tenant-one-source-1',
        canaryToken: 'tenant-one-source-1',
      },
      tenantTwo: {
        tenantId: 'tenant-two',
        canaryId: 'tenant-two-valid-occupancy-write',
        sourceMessageId: 'tenant-two-source-1',
        canaryToken: 'tenant-two-source-1',
      },
    },
  });
  writeJson(tenantOneResponsePath, {
    tenantId: 'tenant-one',
    rows: [{ sourceMessageId: 'tenant-one-source-1' }],
  });
  writeJson(tenantTwoResponsePath, {
    tenantId: 'tenant-two',
    rows: [{ sourceMessageId: 'tenant-two-source-1' }],
  });

  const result = runRedisPublisherDashboardVisibilityProof({
    liveCanaryResultPath,
    tenantResponses: [
      { key: 'tenantOne', label: 'Tenant One', responsePath: tenantOneResponsePath },
      { key: 'tenantTwo', label: 'Tenant Two', responsePath: tenantTwoResponsePath },
    ],
    evidenceRef: 'evidence://ops/redis/matrix-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, true);
  assert.equal(result.liveCanaryRunId, 'matrix-run');
  assert.match(
    result.checks.map((check) => check.name).join('\n'),
    /Tenant One dashboard\/API sees Tenant One Redis-origin canary only/u,
  );
  assert.match(
    result.checks.map((check) => check.name).join('\n'),
    /Tenant Two dashboard\/API does not expose Tenant One Redis-origin canary/u,
  );
  assert.doesNotMatch(JSON.stringify(result), /kgf-studio|pukalakkatt-builders/u);
});

test('dashboard visibility proof fails closed when live canary result lacks tokens', () => {
  const kgfResponsePath = tempPath('kgf-dashboard.json');
  const pukResponsePath = tempPath('puk-dashboard.json');
  const liveCanaryResultPath = tempPath('redis-publisher-live-canary-result.json');
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    ok: false,
    runId: 'canary-run',
    dashboardProofTokens: {},
  });
  writeJson(kgfResponsePath, { rows: [{ sourceMessageId: 'kgf-source-1' }] });
  writeJson(pukResponsePath, { rows: [{ sourceMessageId: 'puk-source-1' }] });

  const result = runRedisPublisherDashboardVisibilityProof({
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    evidenceRef: 'evidence://ops/redis/canary-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /live canary dashboard proof tokens loaded/u,
  );
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /KGF Redis-origin canary token supplied/u,
  );
});

test('dashboard visibility proof fails when cross-tenant canary leaks into other response', () => {
  const kgfResponsePath = tempPath('kgf-dashboard.json');
  const pukResponsePath = tempPath('puk-dashboard.json');
  writeJson(kgfResponsePath, {
    tenantId: 'kgf-studio',
    rows: [
      { sourceMessageId: 'kgf-msg-1' },
      { sourceMessageId: 'puk-msg-1' },
    ],
  });
  writeJson(pukResponsePath, {
    tenantId: 'pukalakkatt-builders',
    rows: [{ sourceMessageId: 'puk-msg-1' }],
  });

  const result = runRedisPublisherDashboardVisibilityProof({
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    kgfCanaryToken: 'kgf-msg-1',
    pukalakkattCanaryToken: 'puk-msg-1',
    evidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /KGF dashboard\/API does not expose Pukalakkatt Redis-origin canary/u,
  );
});

test('dashboard visibility proof fails closed without inputs and redacts unsafe refs', () => {
  const result = runRedisPublisherDashboardVisibilityProof({
    evidenceRef: 'https://evidence.example.test/proof?token=secret',
  });

  assert.equal(result.ok, false);
  assert.match(result.failed.map((check) => check.name).join('\n'), /KGF dashboard\/API response file configured/u);
  assert.match(result.failed.map((check) => check.name).join('\n'), /safe evidence reference supplied/u);
  assert.doesNotMatch(JSON.stringify(result), /token=secret/u);
});
