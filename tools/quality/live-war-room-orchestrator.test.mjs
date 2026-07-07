import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildLiveWarRoomOrchestrationPlan,
  formatOrchestrationPlan,
  runLiveWarRoomOrchestrator,
} from './live-war-room-orchestrator.mjs';

const FAILED_PREFLIGHT = {
  suite: 'live-war-room-access-preflight',
  ok: false,
  checks: {
    billingMetadata: { ok: true, detail: 'billing ok' },
    containerApi: { ok: false, detail: 'container api billing error' },
    helmReachability: { ok: false, detail: 'cluster 34.47.153.164:443 unreachable' },
    publicRuntimeSmoke: { ok: true, detail: 'health=200 login=307' },
    visualProofMatrix: {
      ok: false,
      detail: 'Set VEYVIZ_VISUAL_PROOF_TENANTS_JSON or VEYVIZ_VISUAL_PROOF_TENANTS_FILE.',
      tenants: [],
    },
    dataPlaneProofMatrix: {
      ok: false,
      detail: 'Set VEYVIZ_DATA_PLANE_PROOF_TENANTS_JSON or VEYVIZ_DATA_PLANE_PROOF_TENANTS_FILE.',
      tenants: [],
    },
  },
};

const PASSED_PREFLIGHT = {
  suite: 'live-war-room-access-preflight',
  ok: true,
  project: 'vevyiz-tenants',
  namespace: 'vevyiz-tenants',
  release: 'vevyiz-tenants',
  checks: {
    billingMetadata: { ok: true, detail: 'billing ok' },
    containerApi: { ok: true, detail: 'container api ok' },
    helmReachability: { ok: true, detail: 'helm ok' },
    publicRuntimeSmoke: { ok: true, detail: 'health=200 login=307' },
    visualProofMatrix: {
      ok: true,
      detail: 'visual matrix ok',
      tenants: ['tenant-one', 'tenant-two'],
    },
    dataPlaneProofMatrix: {
      ok: true,
      detail: 'data-plane matrix ok',
      tenants: ['tenant-one', 'tenant-two'],
    },
  },
};

test('blocks all downstream live proof stages when access preflight fails', () => {
  const plan = buildLiveWarRoomOrchestrationPlan({
    env: {},
    preflightReport: FAILED_PREFLIGHT,
    generatedAtUtc: '2026-06-29T00:00:00.000Z',
  });

  assert.equal(plan.ok, false);
  assert.equal(plan.stages.find((stage) => stage.id === 'access-preflight')?.status, 'failed');

  const downstream = plan.stages.filter((stage) => stage.requiresPreflight === true);
  assert.ok(downstream.length >= 4);
  assert.deepEqual([...new Set(downstream.map((stage) => stage.status))], ['blocked']);
  assert.match(
    downstream.find((stage) => stage.id === 'product-visual-live-proof')?.reason ?? '',
    /cluster 34\.47\.153\.164:443 unreachable/u,
  );
});

test('uses generic tenant matrix evidence and does not hardcode release tenants', () => {
  const plan = buildLiveWarRoomOrchestrationPlan({
    env: {},
    preflightReport: PASSED_PREFLIGHT,
    generatedAtUtc: '2026-06-29T00:00:00.000Z',
  });

  assert.equal(plan.ok, true);
  assert.deepEqual(plan.tenants.visual, ['tenant-one', 'tenant-two']);
  assert.deepEqual(plan.tenants.dataPlane, ['tenant-one', 'tenant-two']);
  assert.equal(plan.tenants.visual.includes('kgf-studio'), false);
  assert.equal(plan.tenants.dataPlane.includes('pukalakkatt-builders'), false);
  assert.equal(
    plan.stages.find((stage) => stage.id === 'product-visual-live-proof')?.status,
    'run',
  );
  assert.equal(
    plan.stages.find((stage) => stage.id === 'product-data-plane-dependency-proof')?.status,
    'run',
  );
});

test('formats orchestration plan without leaking credentials or credential-bearing URLs', () => {
  const plan = buildLiveWarRoomOrchestrationPlan({
    env: {
      E2E_PROD_ADMIN_PASSWORD: 'admin-secret',
      VEYVIZ_API_TOKEN: 'token-secret',
      VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL: 'rediss://redis_user:redis-secret@example.test:16379/0',
      VEYVIZ_VISUAL_PROOF_TENANTS_JSON:
        '[{"tenantId":"tenant-one","username":"user-one","password":"tenant-secret"}]',
    },
    preflightReport: PASSED_PREFLIGHT,
    generatedAtUtc: '2026-06-29T00:00:00.000Z',
  });

  const formatted = formatOrchestrationPlan(plan);

  assert.match(formatted, /product-visual-live-proof/u);
  assert.doesNotMatch(formatted, /admin-secret|token-secret|redis-secret|tenant-secret/u);
  assert.doesNotMatch(formatted, /rediss:\/\/redis_user:/u);
  assert.match(formatted, /VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL=<redacted>/u);
});

test('runtime runner does not execute downstream commands after failed preflight', async () => {
  const calls = [];
  const result = await runLiveWarRoomOrchestrator({
    env: {},
    preflightReport: FAILED_PREFLIGHT,
    generatedAtUtc: '2026-06-29T00:00:00.000Z',
    runStage: async (stage) => {
      calls.push(stage.id);
      return { status: 0 };
    },
  });

  assert.equal(result.ok, false);
  assert.deepEqual(calls, []);
  assert.equal(result.executedStages.length, 0);
  assert.match(result.plan.blockerSummary, /container api billing error/u);
});
