import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_CONFIG_MAP,
  STATUS_CONFIG_MAP,
  buildControllerHealth,
  parseRuntimeConfigRequestConfigMap,
  planRuntimeConfigRender,
} from '../dist/index.js';

test('parseRuntimeConfigRequestConfigMap validates request JSON from ConfigMap data', () => {
  const result = parseRuntimeConfigRequestConfigMap({
    metadata: { name: REQUEST_CONFIG_MAP.name, namespace: 'tenant-demo' },
    data: {
      [REQUEST_CONFIG_MAP.key]: JSON.stringify({
        generation: 9,
        targets: ['acl', 'processor'],
        requestedAt: '2026-04-24T00:00:00.000Z',
        requestedByActions: ['device-camera-bound'],
        mode: 'enforce',
      }),
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.request.targets, ['acl', 'processor']);
  assert.equal(result.request.mode, 'enforce');
});

test('parseRuntimeConfigRequestConfigMap returns degraded status for invalid targets', () => {
  const result = parseRuntimeConfigRequestConfigMap({
    data: {
      [REQUEST_CONFIG_MAP.key]: JSON.stringify({
        generation: 10,
        targets: ['acl', 'mediamtx'],
        requestedAt: '2026-04-24T00:00:00.000Z',
        requestedByActions: ['bad-test'],
        mode: 'enforce',
      }),
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.statusConfigMap.name, STATUS_CONFIG_MAP.name);
  assert.equal(
    JSON.parse(result.statusConfigMap.data[STATUS_CONFIG_MAP.key]).observedGeneration,
    10,
  );
  assert.equal(
    JSON.parse(result.statusConfigMap.data[STATUS_CONFIG_MAP.key]).targets.acl.state,
    'Degraded',
  );
});

test('planRuntimeConfigRender creates generated ConfigMap models without Kubernetes apply', () => {
  const plan = planRuntimeConfigRender({
    request: {
      generation: 7,
      targets: ['processor', 'transcoder'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['startup'],
      mode: 'enforce',
    },
    topology: {
      cameras: [
        { tenantId: 'demo', agentId: 'agent-1', cameraId: 'cam-1', permitted: true },
        { tenantId: 'demo', agentId: 'agent-1', cameraId: 'cam-2', permitted: false },
      ],
    },
    controllerVersion: 'test-controller',
  });

  assert.equal(plan.generatedConfigMaps.length, 2);
  assert.deepEqual(
    plan.generatedConfigMaps.map((item) => item.target),
    ['processor', 'transcoder'],
  );
  assert.equal(plan.status.observedGeneration, 7);
  assert.equal(plan.status.appliedGeneration, 0);
  assert.equal(plan.status.targets.processor.state, 'Rendering');
  assert.equal(plan.status.targets.transcoder.state, 'Rendering');
  assert.equal(plan.status.targets.acl, undefined);
});

test('buildControllerHealth reports status ConfigMap readiness without cluster access', () => {
  const health = buildControllerHealth({
    startedAt: '2026-04-24T00:00:00.000Z',
    now: '2026-04-24T00:00:05.000Z',
    lastStatus: {
      observedGeneration: 3,
      appliedGeneration: 3,
      mode: 'enforce',
      lastReconcileAt: '2026-04-24T00:00:04.000Z',
      targets: {
        acl: { state: 'Applied', hash: 'sha256:test', message: 'ok' },
      },
      conditions: [{ type: 'Ready', status: 'True', reason: 'AllTargetsApplied' }],
    },
  });

  assert.equal(health.ok, true);
  assert.equal(health.uptimeMs, 5000);
  assert.equal(health.observedGeneration, 3);
  assert.equal(health.appliedGeneration, 3);
});

test('buildControllerHealth reports controller loop errors over stale ready status', () => {
  const health = buildControllerHealth({
    startedAt: '2026-04-24T00:00:00.000Z',
    now: '2026-04-24T00:00:05.000Z',
    lastFailureAt: '2026-04-24T00:00:04.000Z',
    lastFailureReason: 'Kubernetes API unavailable',
    lastStatus: {
      observedGeneration: 3,
      appliedGeneration: 3,
      mode: 'enforce',
      lastReconcileAt: '2026-04-24T00:00:03.000Z',
      targets: {
        acl: { state: 'Applied', hash: 'sha256:test', message: 'ok' },
      },
      conditions: [{ type: 'Ready', status: 'True', reason: 'AllTargetsApplied' }],
    },
  });

  assert.equal(health.ok, false);
  assert.equal(health.reason, 'ControllerError');
  assert.equal(health.lastFailureReason, 'Kubernetes API unavailable');
  assert.equal(health.observedGeneration, 3);
});
