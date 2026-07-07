import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { buildRedisPublisherEvidenceWorkflowPlan } from './redis-publisher-evidence-workflow.mjs';

const safeConnectivityArtifact =
  'artifacts/redis-publisher/release-run/redis-publisher-external-connectivity-proof.json';

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), 'redis-publisher-evidence-workflow-'));
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function writeConnectivityProof(filePath) {
  writeJson(filePath, {
    suite: 'redis-publisher-external-connectivity-proof',
    ok: true,
    checkedAtUtc: '2026-06-27T00:00:00.000Z',
    target: {
      host: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
      port: '16379',
      username: 'redis_test_writer',
      db: '0',
    },
    checks: [{ name: 'external Redis PING through Tailnet', ok: true, detail: 'ping=PONG' }],
    ping: 'PONG',
  });
}

function writeFinalEvidence(filePath, artifact = safeConnectivityArtifact) {
  writeJson(filePath, {
    generatedBy: 'tools/quality/redis-publisher-evidence-finalize.mjs',
    externalConnectivityProof: {
      status: 'passed',
      artifact,
    },
    tenantIsolationCanaryRequirements: [
      { id: 'kgf-valid-lnpr-write', name: 'KGF valid LNPR write' },
      { id: 'pukalakkatt-valid-occupancy-write', name: 'Pukalakkatt valid occupancy write' },
      { id: 'wrong-tenant-redis-acl-denial', name: 'Wrong tenant Redis ACL denial' },
      { id: 'raw-stream-redis-acl-denial', name: 'Raw stream Redis ACL denial' },
      { id: 'bridge-payload-tenant-rejection', name: 'Bridge payload tenant rejection' },
      { id: 'dashboard-api-tenant-visibility-proof', name: 'Dashboard/API visibility proof' },
    ],
    tenantIsolationCanaries: {
      'kgf-valid-lnpr-write': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/kgf-valid-lnpr-write',
      },
      'pukalakkatt-valid-occupancy-write': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/pukalakkatt-valid-occupancy-write',
      },
      'wrong-tenant-redis-acl-denial': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/wrong-tenant-redis-acl-denial',
      },
      'raw-stream-redis-acl-denial': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/raw-stream-redis-acl-denial',
      },
      'bridge-payload-tenant-rejection': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/bridge-payload-tenant-rejection',
      },
      'dashboard-api-tenant-visibility-proof': {
        status: 'passed',
        evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
      },
    },
    externalLoadProof: {
      status: 'passed',
      evidenceRef: 'evidence://ops/redis/release-run/external-load-proof',
    },
  });
}

test('Redis publisher evidence workflow reports missing inputs without leaking env values', () => {
  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL:
        'rediss://redis_kgf_writer:super-secret@example.test:16379/0',
    },
    evidenceRef: '',
  });

  assert.equal(result.ok, false);
  assert.equal(result.suite, 'redis-publisher-evidence-workflow');
  assert.deepEqual(
    result.stages.map((stage) => stage.id),
    [
      'external-connectivity-proof',
      'live-canary',
      'dashboard-visibility-proof',
      'external-load-proof',
      'finalize-evidence',
      'activation-preflight-with-evidence',
    ],
  );
  assert.match(
    result.missingInputs.join('\n'),
    /VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE/u,
  );
  assert.match(result.missingInputs.join('\n'), /dashboard evidence ref/u);
  assert.match(
    result.stages.find((stage) => stage.id === 'live-canary').command,
    /check:redis-publisher-live-canary -- --run-live/u,
  );

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /super-secret/u);
  assert.doesNotMatch(serialized, /rediss:\/\//u);
  assert.doesNotMatch(serialized, /example\.test/u);
});

test('Redis publisher evidence workflow is ready when operator inputs and artifacts exist', () => {
  const dir = tempDir();
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const kgfResponsePath = path.join(dir, 'kgf-dashboard.json');
  const pukResponsePath = path.join(dir, 'puk-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeConnectivityProof(externalConnectivityProofResultPath);
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'release-run',
    dashboardProofTokens: {
      kgf: { canaryToken: 'kgf-source-1' },
      pukalakkatt: { canaryToken: 'puk-source-1' },
    },
  });
  writeJson(kgfResponsePath, { rows: [{ sourceMessageId: 'kgf-source-1' }] });
  writeJson(pukResponsePath, { rows: [{ sourceMessageId: 'puk-source-1' }] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/external-load-proof',
  });
  writeFinalEvidence(finalEvidencePath);

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    externalConnectivityProofResultPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, true);
  assert.equal(result.missingInputs.length, 0);
  assert.equal(result.stages.every((stage) => stage.ready), true);
  assert.match(
    result.stages.find((stage) => stage.id === 'dashboard-visibility-proof').command,
    /--live-canary-result/u,
  );
  assert.match(
    result.stages.find((stage) => stage.id === 'finalize-evidence').command,
    new RegExp(finalEvidencePath.replaceAll('\\', '\\\\').replaceAll('.', '\\.')),
  );
  assert.match(
    result.stages.find((stage) => stage.id === 'finalize-evidence').command,
    /--external-connectivity-proof-artifact artifacts\/redis-publisher\/release-run\/redis-publisher-external-connectivity-proof\.json/u,
  );
});

test('Redis publisher evidence workflow keeps preflight blocked until final evidence exists', () => {
  const dir = tempDir();
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const kgfResponsePath = path.join(dir, 'kgf-dashboard.json');
  const pukResponsePath = path.join(dir, 'puk-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeConnectivityProof(externalConnectivityProofResultPath);
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'release-run',
  });
  writeJson(kgfResponsePath, { rows: [{ sourceMessageId: 'kgf-source-1' }] });
  writeJson(pukResponsePath, { rows: [{ sourceMessageId: 'puk-source-1' }] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/external-load-proof',
  });

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    externalConnectivityProofResultPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, false);
  assert.equal(result.stages.find((stage) => stage.id === 'finalize-evidence').ready, true);
  assert.equal(
    result.stages.find((stage) => stage.id === 'activation-preflight-with-evidence').ready,
    false,
  );
  assert.match(result.missingInputs.join('\n'), /final evidence file missing/u);
});

test('Redis publisher evidence workflow blocks unsafe or incomplete final evidence', () => {
  const dir = tempDir();
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const kgfResponsePath = path.join(dir, 'kgf-dashboard.json');
  const pukResponsePath = path.join(dir, 'puk-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeConnectivityProof(externalConnectivityProofResultPath);
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'release-run',
  });
  writeJson(kgfResponsePath, { rows: [{ sourceMessageId: 'kgf-source-1' }] });
  writeJson(pukResponsePath, { rows: [{ sourceMessageId: 'puk-source-1' }] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/external-load-proof',
  });
  writeJson(finalEvidencePath, {
    generatedBy: 'tools/quality/redis-publisher-evidence-finalize.mjs',
    externalConnectivityProof: {
      status: 'missing',
      artifact: 'https://evidence.example.test/redis/connectivity?token=secret',
    },
    tenantIsolationCanaryRequirements: [
      { id: 'kgf-valid-lnpr-write', name: 'KGF valid LNPR write' },
      { id: 'pukalakkatt-valid-occupancy-write', name: 'Pukalakkatt valid occupancy write' },
    ],
    tenantIsolationCanaries: {
      'kgf-valid-lnpr-write': {
        status: 'pending',
        evidenceRef: 'https://evidence.example.test/redis/kgf?token=secret',
      },
    },
    externalLoadProof: {
      status: 'missing',
      evidenceRef: 'https://evidence.example.test/redis/load?token=secret',
    },
  });

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    externalConnectivityProofResultPath,
    externalConnectivityProofArtifact: safeConnectivityArtifact,
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, false);
  assert.equal(result.stages.find((stage) => stage.id === 'finalize-evidence').ready, true);
  assert.equal(
    result.stages.find((stage) => stage.id === 'activation-preflight-with-evidence').ready,
    false,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file externalConnectivityProof.status must be passed/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file externalConnectivityProof.artifact is unsafe/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file tenantIsolationCanaries\.kgf-valid-lnpr-write\.status must be passed/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file tenantIsolationCanaries\.kgf-valid-lnpr-write\.evidenceRef is unsafe/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file tenantIsolationCanaries\.pukalakkatt-valid-occupancy-write is required/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file externalLoadProof.status must be passed/u,
  );
  assert.match(
    result.missingInputs.join('\n'),
    /final evidence file externalLoadProof.evidenceRef is unsafe/u,
  );
  assert.doesNotMatch(JSON.stringify(result), /token=secret/u);
});

test('Redis publisher evidence workflow blocks failed result artifacts before finalization', () => {
  const dir = tempDir();
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const kgfResponsePath = path.join(dir, 'kgf-dashboard.json');
  const pukResponsePath = path.join(dir, 'puk-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeJson(externalConnectivityProofResultPath, {
    suite: 'redis-publisher-external-connectivity-proof',
    ok: false,
    checks: [{ name: 'external Redis PING through Tailnet', ok: false, detail: 'timeout' }],
  });
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'release-run',
  });
  writeJson(kgfResponsePath, { rows: [] });
  writeJson(pukResponsePath, { rows: [] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: false,
    evidenceRef: null,
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: false,
    evidenceRef: null,
  });

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    externalConnectivityProofResultPath,
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, false);
  assert.match(result.missingInputs.join('\n'), /external connectivity proof result did not pass/u);
  assert.match(result.missingInputs.join('\n'), /dashboard proof result did not pass/u);
  assert.match(result.missingInputs.join('\n'), /load proof result did not pass/u);
  assert.equal(
    result.stages.find((stage) => stage.id === 'external-connectivity-proof').ready,
    false,
  );
  assert.equal(result.stages.find((stage) => stage.id === 'finalize-evidence').ready, false);
});

test('Redis publisher evidence workflow blocks unsafe external connectivity artifact refs', () => {
  const dir = tempDir();
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const kgfResponsePath = path.join(dir, 'kgf-dashboard.json');
  const pukResponsePath = path.join(dir, 'puk-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeConnectivityProof(externalConnectivityProofResultPath);
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'release-run',
  });
  writeJson(kgfResponsePath, { rows: [] });
  writeJson(pukResponsePath, { rows: [] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/release-run/external-load-proof',
  });

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'release-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    externalConnectivityProofResultPath,
    externalConnectivityProofArtifact:
      'https://evidence.example.test/redis/connectivity?token=secret',
    liveCanaryResultPath,
    kgfResponsePath,
    pukalakkattResponsePath: pukResponsePath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/release-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, false);
  assert.match(result.missingInputs.join('\n'), /external connectivity proof artifact is unsafe/u);
  assert.doesNotMatch(JSON.stringify(result), /token=secret/u);
  assert.match(
    result.stages.find((stage) => stage.id === 'finalize-evidence').command,
    /--external-connectivity-proof-artifact <safe-artifact-path-or-ref>/u,
  );
});

test('Redis publisher evidence workflow accepts a generic tenant matrix', () => {
  const dir = tempDir();
  const tenantMatrixPath = path.join(dir, 'tenant-matrix.json');
  const externalConnectivityProofResultPath = path.join(
    dir,
    'redis-publisher-external-connectivity-proof.json',
  );
  const liveCanaryResultPath = path.join(dir, 'redis-publisher-live-canary-result.json');
  const tenantOneResponsePath = path.join(dir, 'tenant-one-dashboard.json');
  const tenantTwoResponsePath = path.join(dir, 'tenant-two-dashboard.json');
  const dashboardProofResultPath = path.join(dir, 'redis-publisher-dashboard-proof-result.json');
  const loadProofResultPath = path.join(dir, 'redis-publisher-load-proof-result.json');
  const finalEvidencePath = path.join(dir, 'redis-publisher-evidence-final.json');

  writeJson(tenantMatrixPath, {
    tenants: [
      {
        key: 'tenantOne',
        label: 'Tenant One',
        tenantId: 'tenant-one',
        redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL',
        stream: 'analytics:lnpr',
        validCanaryId: 'tenant-one-valid-lnpr-write',
        responsePath: tenantOneResponsePath,
      },
      {
        key: 'tenantTwo',
        label: 'Tenant Two',
        tenantId: 'tenant-two',
        redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL',
        stream: 'img:stream',
        validCanaryId: 'tenant-two-valid-occupancy-write',
        responsePath: tenantTwoResponsePath,
      },
    ],
  });
  writeConnectivityProof(externalConnectivityProofResultPath);
  writeJson(liveCanaryResultPath, {
    suite: 'redis-publisher-live-canary',
    runId: 'matrix-run',
    dashboardProofTokens: {
      tenantOne: { canaryToken: 'tenant-one-source-1' },
      tenantTwo: { canaryToken: 'tenant-two-source-1' },
    },
  });
  writeJson(tenantOneResponsePath, { rows: [{ sourceMessageId: 'tenant-one-source-1' }] });
  writeJson(tenantTwoResponsePath, { rows: [{ sourceMessageId: 'tenant-two-source-1' }] });
  writeJson(dashboardProofResultPath, {
    suite: 'redis-publisher-dashboard-visibility-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/matrix-run/dashboard-api-tenant-visibility-proof',
  });
  writeJson(loadProofResultPath, {
    suite: 'redis-publisher-load-proof',
    ok: true,
    evidenceRef: 'evidence://ops/redis/matrix-run/external-load-proof',
  });
  writeFinalEvidence(
    finalEvidencePath,
    'artifacts/redis-publisher/matrix-run/redis-publisher-external-connectivity-proof.json',
  );

  const result = buildRedisPublisherEvidenceWorkflowPlan({
    runId: 'matrix-run',
    env: {
      VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: 'set',
      VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'set',
      VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL: 'set',
    },
    tenantMatrixFile: tenantMatrixPath,
    externalConnectivityProofResultPath,
    externalConnectivityProofArtifact:
      'artifacts/redis-publisher/matrix-run/redis-publisher-external-connectivity-proof.json',
    liveCanaryResultPath,
    dashboardProofResultPath,
    loadProofResultPath,
    finalEvidencePath,
    evidenceRef: 'evidence://ops/redis/matrix-run/dashboard-api-tenant-visibility-proof',
  });

  assert.equal(result.ok, true);
  assert.equal(result.missingInputs.length, 0);
  assert.deepEqual(
    result.requiredEnv.externalConnectivity.map((entry) => entry.name),
    [
      'VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL',
      'VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE',
    ],
  );
  assert.deepEqual(
    result.requiredEnv.liveCanary.map((entry) => entry.name),
    [
      'VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL',
      'VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL',
      'VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL',
      'VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL',
    ],
  );
  assert.match(
    result.stages.find((stage) => stage.id === 'live-canary').command,
    /--tenant-matrix-file/u,
  );
  assert.match(
    result.stages.find((stage) => stage.id === 'dashboard-visibility-proof').command,
    /--tenant-response tenantOne=/u,
  );
  assert.doesNotMatch(JSON.stringify(result.requiredEnv), /KGF|PUKALAKKATT/u);
});

test('Redis publisher evidence workflow CLI tolerates npm argument separator', () => {
  const result = spawnSync(
    process.execPath,
    ['tools/quality/redis-publisher-evidence-workflow.mjs', '--', '--json'],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {},
    },
  );

  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.suite, 'redis-publisher-evidence-workflow');
  assert.equal(parsed.ok, false);
  assert.doesNotMatch(result.stderr, /unknown argument/u);
});
