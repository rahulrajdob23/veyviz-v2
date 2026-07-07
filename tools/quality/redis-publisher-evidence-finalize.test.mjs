import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { finalizeRedisPublisherEvidence } from './redis-publisher-evidence-finalize.mjs';
import { parseRedisPublisherEvidenceFile } from './redis-publisher-activation-preflight.mjs';

const requiredCanaryIds = [
  'kgf-valid-lnpr-write',
  'pukalakkatt-valid-occupancy-write',
  'wrong-tenant-redis-acl-denial',
  'raw-stream-redis-acl-denial',
  'bridge-payload-tenant-rejection',
  'dashboard-api-tenant-visibility-proof',
];
const safeConnectivityArtifact =
  'artifacts/redis-publisher/canary-run/redis-publisher-external-connectivity-proof.json';

function tempPath(name) {
  const dir = mkdtempSync(path.join(tmpdir(), 'redis-publisher-evidence-finalize-'));
  return path.join(dir, name);
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function successfulCanaryResult() {
  return {
    suite: 'redis-publisher-live-canary',
    ok: false,
    runId: 'canary-run',
    checks: [
      {
        ok: true,
        name: 'KGF valid analytics:lnpr write forwarded internally',
        detail: 'source_message_id=kgf-source-1 visible on internal analytics:lnpr',
        evidenceId: 'kgf-valid-lnpr-write',
      },
      {
        ok: true,
        name: 'Pukalakkatt valid img:stream write forwarded internally',
        detail: 'source_message_id=pukalakkatt-source-1 visible on internal img:stream',
        evidenceId: 'pukalakkatt-valid-occupancy-write',
      },
      {
        ok: true,
        name: 'wrong-tenant Redis ACL denial',
        detail: 'KGF credentials were denied for a Pukalakkatt tenant-prefixed stream.',
        evidenceId: 'wrong-tenant-redis-acl-denial',
      },
      {
        ok: true,
        name: 'raw stream Redis ACL denial',
        detail: 'KGF credentials were denied for raw analytics:lnpr.',
        evidenceId: 'raw-stream-redis-acl-denial',
      },
      {
        ok: true,
        name: 'bridge rejects payload tenant mismatch',
        detail: 'source_message_id=mismatch-1 dead-lettered with payload_tenant_mismatch',
        evidenceId: 'bridge-payload-tenant-rejection',
      },
    ],
    evidenceRefs: {
      'kgf-valid-lnpr-write': 'evidence://ops/redis/canary-run/kgf-valid-lnpr-write',
      'pukalakkatt-valid-occupancy-write':
        'evidence://ops/redis/canary-run/pukalakkatt-valid-occupancy-write',
      'wrong-tenant-redis-acl-denial':
        'evidence://ops/redis/canary-run/wrong-tenant-redis-acl-denial',
      'raw-stream-redis-acl-denial': 'evidence://ops/redis/canary-run/raw-stream-redis-acl-denial',
      'bridge-payload-tenant-rejection':
        'evidence://ops/redis/canary-run/bridge-payload-tenant-rejection',
    },
  };
}

function successfulExternalConnectivityProofResult() {
  return {
    suite: 'redis-publisher-external-connectivity-proof',
    ok: true,
    checkedAtUtc: '2026-06-27T00:00:00.000Z',
    target: {
      host: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
      port: '16379',
      username: 'redis_test_writer',
      db: '0',
    },
    checks: [
      { name: 'external Redis PING through Tailnet', ok: true, detail: 'ping=PONG' },
    ],
    ping: 'PONG',
  };
}

function successfulLoadProofResult() {
  return {
    suite: 'redis-publisher-load-proof',
    ok: true,
    runId: 'load-run',
    evidenceRef: 'evidence://ops/redis/load-run/external-load-proof',
    checks: [
      { name: 'publish-to-visibility latency within target', ok: true },
      { name: 'external publisher load proof error rate within target', ok: true },
    ],
    summary: {
      eventCount: 1000,
      batchSize: 100,
      cameraCount: 100,
      observedVisible: 1000,
      errorRate: 0,
    },
  };
}

function successfulDashboardProofResult() {
  return {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    liveCanaryRunId: 'canary-run',
    evidenceRef: 'evidence://ops/redis/dashboard-run/dashboard-api-tenant-visibility-proof',
    checks: [
      { name: 'KGF dashboard/API sees KGF Redis-origin canary only', ok: true },
      { name: 'Pukalakkatt dashboard/API sees Pukalakkatt Redis-origin canary only', ok: true },
      { name: 'Dashboard/API cross-tenant canary absence proved', ok: true },
    ],
  };
}

function successfulMatrixCanaryResult() {
  return {
    suite: 'redis-publisher-live-canary',
    ok: true,
    runId: 'matrix-canary-run',
    checks: [
      {
        ok: true,
        name: 'Tenant One valid analytics:lnpr write forwarded internally',
        detail: 'source_message_id=tenant-one-source-1 visible on internal analytics:lnpr',
        evidenceId: 'tenant-one-valid-lnpr-write',
      },
      {
        ok: true,
        name: 'Tenant Two valid img:stream write forwarded internally',
        detail: 'source_message_id=tenant-two-source-1 visible on internal img:stream',
        evidenceId: 'tenant-two-valid-occupancy-write',
      },
      {
        ok: true,
        name: 'wrong-tenant Redis ACL denial',
        detail: 'Tenant One credentials were denied for a Tenant Two tenant-prefixed stream.',
        evidenceId: 'wrong-tenant-redis-acl-denial',
      },
      {
        ok: true,
        name: 'raw stream Redis ACL denial',
        detail: 'Tenant One credentials were denied for raw analytics:lnpr.',
        evidenceId: 'raw-stream-redis-acl-denial',
      },
      {
        ok: true,
        name: 'bridge rejects payload tenant mismatch',
        detail: 'source_message_id=mismatch-1 dead-lettered with payload_tenant_mismatch',
        evidenceId: 'bridge-payload-tenant-rejection',
      },
    ],
    evidenceRefs: {
      'tenant-one-valid-lnpr-write':
        'evidence://ops/redis/matrix-canary-run/tenant-one-valid-lnpr-write',
      'tenant-two-valid-occupancy-write':
        'evidence://ops/redis/matrix-canary-run/tenant-two-valid-occupancy-write',
      'wrong-tenant-redis-acl-denial':
        'evidence://ops/redis/matrix-canary-run/wrong-tenant-redis-acl-denial',
      'raw-stream-redis-acl-denial':
        'evidence://ops/redis/matrix-canary-run/raw-stream-redis-acl-denial',
      'bridge-payload-tenant-rejection':
        'evidence://ops/redis/matrix-canary-run/bridge-payload-tenant-rejection',
    },
  };
}

test('Redis publisher evidence finalizer merges canary, dashboard, and load proof refs', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  const outPath = tempPath('redis-publisher-evidence.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
    outPath,
  });

  assert.equal(result.ok, true);
  assert.equal(result.evidencePath, outPath);
  for (const id of requiredCanaryIds) {
    assert.equal(result.evidence.tenantIsolationCanaries[id].status, 'passed');
    assert.match(result.evidence.tenantIsolationCanaries[id].evidenceRef, /^(evidence:\/\/|OPS-1234$)/u);
  }
  assert.equal(result.evidence.externalLoadProof.status, 'passed');
  assert.equal(result.evidence.externalConnectivityProof.status, 'passed');
  assert.equal(
    result.evidence.externalConnectivityProof.artifact,
    safeConnectivityArtifact,
  );
  assert.equal(
    result.evidence.externalLoadProof.evidenceRef,
    'evidence://ops/redis/load-run/external-load-proof',
  );

  const parsed = parseRedisPublisherEvidenceFile(readFileSync(outPath, 'utf8'), outPath);
  assert.deepEqual(parsed.tenantIsolationCanaryEvidenceInputErrors, []);
  assert.deepEqual(parsed.externalLoadProofInputErrors, []);
  assert.deepEqual(Object.keys(parsed.tenantIsolationCanaryEvidenceRefs).sort(), [
    ...requiredCanaryIds,
  ].sort());
  assert.equal(
    parsed.externalLoadProofEvidenceRef,
    'evidence://ops/redis/load-run/external-load-proof',
  );
});

test('Redis publisher evidence finalizer refuses failed load proof result', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, {
    ...successfulLoadProofResult(),
    ok: false,
    evidenceRef: null,
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /load proof result did not pass/u);
  assert.match(result.errors.join('\n'), /external load proof evidenceRef is required/u);
});

test('Redis publisher evidence finalizer rejects claimed-passing proof artifacts with failed checks', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, {
    ...successfulExternalConnectivityProofResult(),
    checks: [{ name: 'external Redis PING through Tailnet', ok: false, detail: 'timeout' }],
  });
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, {
    ...successfulLoadProofResult(),
    checks: [],
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.errors.join('\n'),
    /external connectivity proof result checks did not all pass/u,
  );
  assert.match(result.errors.join('\n'), /load proof result checks did not all pass/u);
});

test('Redis publisher evidence finalizer rejects live canary refs without passed checks', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, {
    ...successfulCanaryResult(),
    checks: [
      {
        ok: false,
        name: 'KGF valid analytics:lnpr write forwarded internally',
        detail: 'source_message_id=kgf-source-1 was not visible',
        evidenceId: 'kgf-valid-lnpr-write',
      },
    ],
  });
  writeJson(loadPath, successfulLoadProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /kgf-valid-lnpr-write live canary check did not pass/u);
  assert.match(
    result.errors.join('\n'),
    /pukalakkatt-valid-occupancy-write live canary check is required/u,
  );
  assert.match(
    result.errors.join('\n'),
    /wrong-tenant-redis-acl-denial live canary check is required/u,
  );
});

test('Redis publisher evidence finalizer rejects wrong live canary and load proof suites', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, {
    ...successfulCanaryResult(),
    suite: 'redis-publisher-dashboard-visibility-proof',
  });
  writeJson(loadPath, {
    ...successfulLoadProofResult(),
    suite: 'redis-publisher-live-canary',
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /live canary result suite must be redis-publisher-live-canary/u);
  assert.match(result.errors.join('\n'), /load proof result suite must be redis-publisher-load-proof/u);
});

test('Redis publisher evidence finalizer refuses failed external connectivity proof', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, {
    ...successfulExternalConnectivityProofResult(),
    ok: false,
    checks: [{ name: 'external Redis PING through Tailnet', ok: false, detail: 'timeout' }],
  });
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /external connectivity proof result did not pass/u);
});

test('Redis publisher evidence finalizer rejects unsafe external connectivity artifact refs', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact:
      'https://evidence.example.test/redis/connectivity?token=secret',
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'OPS-1234',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /external connectivity proof artifact is unsafe/u);
  assert.equal(result.evidence.externalConnectivityProof.artifact, '');
  assert.doesNotMatch(JSON.stringify(result), /token=secret/u);
});

test('Redis publisher evidence finalizer accepts a passed dashboard proof result', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  const dashboardPath = tempPath('redis-publisher-dashboard-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());
  writeJson(dashboardPath, successfulDashboardProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardProofResultPath: dashboardPath,
  });

  assert.equal(result.ok, true);
  assert.equal(
    result.evidence.tenantIsolationCanaries['dashboard-api-tenant-visibility-proof'].evidenceRef,
    'evidence://ops/redis/dashboard-run/dashboard-api-tenant-visibility-proof',
  );
});

test('Redis publisher evidence finalizer preserves generic tenant matrix requirements', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  const dashboardPath = tempPath('redis-publisher-dashboard-proof-result.json');
  const outPath = tempPath('redis-publisher-evidence.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulMatrixCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());
  writeJson(dashboardPath, {
    ...successfulDashboardProofResult(),
    checks: [
      { name: 'Tenant One dashboard/API sees Tenant One Redis-origin canary only', ok: true },
      { name: 'Tenant Two dashboard/API sees Tenant Two Redis-origin canary only', ok: true },
      { name: 'Tenant Two dashboard/API does not expose Tenant One Redis-origin canary', ok: true },
    ],
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardProofResultPath: dashboardPath,
    outPath,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.evidence.tenantIsolationCanaryRequirements.map((canary) => canary.id),
    [
      'tenant-one-valid-lnpr-write',
      'tenant-two-valid-occupancy-write',
      'wrong-tenant-redis-acl-denial',
      'raw-stream-redis-acl-denial',
      'bridge-payload-tenant-rejection',
      'dashboard-api-tenant-visibility-proof',
    ],
  );
  assert.equal(result.evidence.tenantIsolationCanaries['kgf-valid-lnpr-write'], undefined);
  assert.equal(
    result.evidence.tenantIsolationCanaries['tenant-one-valid-lnpr-write'].status,
    'passed',
  );

  const parsed = parseRedisPublisherEvidenceFile(readFileSync(outPath, 'utf8'), outPath);
  assert.deepEqual(
    parsed.tenantIsolationCanaryRequirements.map((canary) => canary.id),
    result.evidence.tenantIsolationCanaryRequirements.map((canary) => canary.id),
  );
});

test('Redis publisher evidence finalizer rejects failed dashboard proof result', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  const dashboardPath = tempPath('redis-publisher-dashboard-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());
  writeJson(dashboardPath, {
    ...successfulDashboardProofResult(),
    ok: false,
    evidenceRef: '',
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardProofResultPath: dashboardPath,
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /dashboard proof result did not pass/u);
  assert.match(result.errors.join('\n'), /dashboard evidence ref is required/u);
});

test('Redis publisher evidence finalizer rejects dashboard proof result with failed checks', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  const dashboardPath = tempPath('redis-publisher-dashboard-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());
  writeJson(dashboardPath, {
    ...successfulDashboardProofResult(),
    checks: [
      { name: 'KGF dashboard/API sees KGF Redis-origin canary only', ok: true },
      { name: 'Pukalakkatt dashboard/API sees Pukalakkatt Redis-origin canary only', ok: false },
    ],
  });

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardProofResultPath: dashboardPath,
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /dashboard proof result checks did not all pass/u);
});

test('Redis publisher evidence finalizer rejects unsafe dashboard evidence refs', () => {
  const connectivityPath = tempPath('redis-publisher-external-connectivity-proof.json');
  const canaryPath = tempPath('redis-publisher-live-canary-result.json');
  const loadPath = tempPath('redis-publisher-load-proof-result.json');
  writeJson(connectivityPath, successfulExternalConnectivityProofResult());
  writeJson(canaryPath, successfulCanaryResult());
  writeJson(loadPath, successfulLoadProofResult());

  const result = finalizeRedisPublisherEvidence({
    externalConnectivityProofResultPath: connectivityPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath: canaryPath,
    loadProofResultPath: loadPath,
    dashboardEvidenceRef: 'https://evidence.example.test/view?token=secret',
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /dashboard evidence ref is unsafe/u);
  assert.doesNotMatch(JSON.stringify(result), /token=secret/u);
});
