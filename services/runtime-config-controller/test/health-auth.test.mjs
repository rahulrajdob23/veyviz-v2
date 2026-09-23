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

// The tenant-purge door. `services/topology` is the only caller (see src/tenant-purge.ts), and the
// two things worth pinning are that an unauthenticated caller cannot reach a delete at all, and that
// a refusal comes back INSIDE a 200 body — the purge step has to tell "this store refused" apart from
// "this controller is unreachable", and an HTTP fault would collapse the two.
async function startPurgeServer(t, purgeTenant) {
  const server = createHealthServer({
    startedAt: new Date().toISOString(),
    lastStatus: null,
    internalToken: 'internal-test-token',
    reconcileNow: async () => undefined,
    controller: { purgeTenant },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  );
  return async (body, { authenticate = true } = {}) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/runtime-config/tenant-purge`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(authenticate ? { 'x-veyviz-internal-token': 'internal-test-token' } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, body: await response.json() };
  };
}

test('tenant-purge fails closed without the internal token, and never reaches the store', async (t) => {
  const seen = [];
  const post = await startPurgeServer(t, async (tenantId) => {
    seen.push(tenantId);
    return { ok: true, deleted: {} };
  });

  const denied = await post({ tenantId: 'kgf-studio' }, { authenticate: false });
  assert.equal(denied.status, 401);
  assert.deepEqual(seen, [], 'an unauthenticated caller must not reach a delete');

  const allowed = await post({ tenantId: 'kgf-studio' });
  assert.equal(allowed.status, 200);
  assert.deepEqual(seen, ['kgf-studio']);
});

test('tenant-purge relays a refusal in a 200 body rather than as an HTTP fault', async (t) => {
  const post = await startPurgeServer(t, async () => ({
    ok: false,
    reason: 'runtime_config_purge_store_unavailable: connection refused',
    retryable: true,
  }));

  const response = await post({ tenantId: 'kgf-studio' });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.ok, false);
  assert.equal(response.body.result.retryable, true);
});

test('tenant-purge forwards a missing tenantId as an empty string, and the store decides', async (t) => {
  const seen = [];
  const post = await startPurgeServer(t, async (tenantId) => {
    seen.push(tenantId);
    return { ok: false, reason: 'runtime_config_purge_tenant_id_required' };
  });

  await post({});
  assert.deepEqual(seen, [''], 'no guessing at the door — one validator, in the purge function');
});

test('SD wake endpoint only accepts the signaling token and reads demand through the controller', async (t) => {
  let ticks = 0;
  const server = createHealthServer({ startedAt: '', lastStatus: null, internalToken: 'owner-token', sdDemandInternalToken: 'signaling-token', sdDemandTickNow: async () => { ticks++; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  const url = `http://127.0.0.1:${server.address().port}/runtime-config/sd-demand/reconcile`;
  assert.equal((await fetch(url, { method: 'POST', headers: { 'x-veyviz-internal-token': 'owner-token' } })).status, 401);
  assert.equal(ticks, 0);
  assert.equal((await fetch(url, { method: 'POST', headers: { 'x-veyviz-internal-token': 'signaling-token' } })).status, 200);
  assert.equal(ticks, 1);
});
