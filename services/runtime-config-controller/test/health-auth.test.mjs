import assert from 'node:assert/strict';
import test from 'node:test';
import { createHealthServer } from '../dist/index.js';

test('owner HTTP commands fail closed without the internal token', async (t) => {
  const server = createHealthServer({
    startedAt: new Date().toISOString(),
    lastStatus: null,
    internalToken: 'internal-test-token',
    controller: {
      getAuthoritativeStatus: async () => null,
      getAuthoritativeRequest: async () => null,
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  );
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const denied = await fetch(`${baseUrl}/runtime-config/status`);
  const allowed = await fetch(`${baseUrl}/runtime-config/status`, {
    headers: { 'x-veyviz-internal-token': 'internal-test-token' },
  });

  assert.equal(denied.status, 401);
  assert.equal(allowed.status, 200);
  await denied.text();
  await allowed.text();
});

test('camera stream-policy HTTP contract preserves the public camera response shape', async (t) => {
  const calls = [];
  let reconcileStarted = false;
  let releaseReconcile;
  const reconcileBlocked = new Promise((resolve) => {
    releaseReconcile = resolve;
  });
  const server = createHealthServer({
    startedAt: new Date().toISOString(),
    lastStatus: null,
    internalToken: 'internal-test-token',
    reconcileNow: async () => {
      reconcileStarted = true;
      await reconcileBlocked;
    },
    controller: {
      listCameraStreamPolicies: async (tenantId) => [
        {
          tenantId,
          cameraRecordId: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          sdEnabled: true,
          aiHdEnabled: true,
          version: 10,
          updatedAt: 1710000000010,
          updatedBy: 'admin-1',
          publication: {
            status: 'published',
            attempts: 1,
            publishedAt: '2026-07-22T00:00:00.000Z',
          },
        },
      ],
      setCameraStreamPolicy: async (input) => {
        calls.push(input);
        return {
          tenantId: input.tenantId,
          cameraRecordId: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          sdEnabled: true,
          aiHdEnabled: input.aiHdEnabled,
          version: 2,
          updatedAt: 1710000000000,
          updatedBy: input.actorId,
        };
      },
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  );
  const address = server.address();
  const queryResponse = await fetch(
    `http://127.0.0.1:${address.port}/runtime-config/camera-stream-policies/query`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-veyviz-internal-token': 'internal-test-token',
      },
      body: JSON.stringify({ tenantId: 'tenant-a' }),
    },
  );
  const queryBody = await queryResponse.json();
  assert.equal(queryResponse.status, 200);
  assert.deepEqual(queryBody.result[0], {
    id: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    streamPolicy: {
      sdEnabled: true,
      aiHdEnabled: true,
      version: 10,
      updatedAt: 1710000000010,
      updatedBy: 'admin-1',
      publication: {
        status: 'published',
        attempts: 1,
        publishedAt: '2026-07-22T00:00:00.000Z',
      },
    },
  });

  const responseStartedAt = Date.now();
  const reconciliationSafetyRelease = setTimeout(releaseReconcile, 500);
  const response = await fetch(
    `http://127.0.0.1:${address.port}/runtime-config/camera-stream-policies`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-veyviz-internal-token': 'internal-test-token',
      },
      body: JSON.stringify({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        aiHdEnabled: true,
        actorId: 'admin-1',
      }),
    },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.ok(Date.now() - responseStartedAt < 250, 'response waited for reconciliation');
  assert.deepEqual(body.result, {
    id: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    streamPolicy: {
      sdEnabled: true,
      aiHdEnabled: true,
      version: 2,
      updatedAt: 1710000000000,
      updatedBy: 'admin-1',
    },
  });
  assert.equal(reconcileStarted, true);
  clearTimeout(reconciliationSafetyRelease);
  releaseReconcile();
});

async function startPolicyServer(t, setCameraStreamPolicy) {
  const server = createHealthServer({
    startedAt: new Date().toISOString(),
    lastStatus: null,
    internalToken: 'internal-test-token',
    reconcileNow: async () => undefined,
    controller: { setCameraStreamPolicy },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  );
  return async (body) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/runtime-config/camera-stream-policies`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-veyviz-internal-token': 'internal-test-token',
        },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, body: await response.json() };
  };
}

test('the stream-policy write surface carries the ai_hd direct fields in and back out', async (t) => {
  const calls = [];
  const post = await startPolicyServer(t, async (input) => {
    calls.push(input);
    return {
      tenantId: input.tenantId,
      cameraRecordId: 'camera-record-1',
      cameraId: 'cam-1',
      agentId: 'agent-1',
      sdEnabled: true,
      aiHdEnabled: input.aiHdEnabled,
      aiHdDelivery: input.aiHdDelivery,
      aiHdAllowedClients: input.aiHdAllowedClients,
      version: 3,
      updatedAt: 1710000000000,
      updatedBy: input.actorId,
    };
  });

  const accepted = await post({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    // The retired peer-address surface. An old admin client can still send it; nothing
    // must forward it to the store or echo it back onto the wire.
    aiHdAllowedPeers: ['100.101.1.7'],
    aiHdDirectAddress: '100.101.1.9:8554',
    actorId: 'admin-1',
  });

  assert.equal(accepted.status, 200);
  assert.equal(calls[0].aiHdDelivery, 'direct');
  assert.deepEqual(calls[0].aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  assert.equal('aiHdAllowedPeers' in calls[0], false);
  assert.equal('aiHdDirectAddress' in calls[0], false);
  assert.deepEqual(accepted.body.result.streamPolicy, {
    sdEnabled: true,
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    version: 3,
    updatedAt: 1710000000000,
    updatedBy: 'admin-1',
  });

  const cloud = await post({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });

  assert.equal(cloud.status, 200);
  assert.equal('aiHdDelivery' in calls[1], false);
  assert.equal('aiHdDelivery' in cloud.body.result.streamPolicy, false);
});

test('a rejected ai_hd delivery value answers 400, not 503', async (t) => {
  const post = await startPolicyServer(t, async () => {
    throw new Error('runtime_config_aiHdDelivery_invalid');
  });

  const rejected = await post({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'tailnet',
    actorId: 'admin-1',
  });

  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, 'runtime_config_aiHdDelivery_invalid');
});
