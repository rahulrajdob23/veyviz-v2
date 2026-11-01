import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClientProxyFactory } from '@nestjs/microservices';
import { NEVER, of, throwError } from 'rxjs';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
const originalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
const originalNodeEnv = process.env.NODE_ENV;
const originalDeviceIdentityToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
const originalDeviceIdentityTokenFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
const originalRpcTimeout = process.env.DEVICE_IDENTITY_TOPOLOGY_RPC_TIMEOUT_MS;

afterEach(() => {
  process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  process.env.INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
  process.env.NODE_ENV = originalNodeEnv;
  restoreEnv('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', originalDeviceIdentityToken);
  restoreEnv('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE', originalDeviceIdentityTokenFile);
  restoreEnv('DEVICE_IDENTITY_TOPOLOGY_RPC_TIMEOUT_MS', originalRpcTimeout);
});

test('sends tenant-scoped reference validation through the topology inventory contract', async () => {
  process.env.NODE_ENV = 'test';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  const calls: unknown[][] = [];
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => {
      calls.push(args);
      return of({ valid: true });
    },
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    await client.validateMappings(
      'tenant-a',
      ['agent-a'],
      [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    );
    assert.deepEqual(calls, [
      [
        { cmd: 'device-identity.references.validate' },
        {
          tenantId: 'tenant-a',
          internalToken: 'internal-token',
          body: {
            agents: ['agent-a'],
            cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
          },
        },
      ],
    ]);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('requests exact current measurement bindings and refuses mismatched owner proofs', async () => {
  process.env.NODE_ENV = 'test';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const scope = { tenantId: 'tenant-a', registryId: 'registry-a', measurementBindingIds: ['binding-a'] };
  const proof = { ...scope, cameraRef: 'registry-a', connectorAgentId: 'agent-a', siteId: 'site-a',
    calibrationVersion: 2, projectionSeq: 7, enabled: true };
  let reply: unknown = proof;
  const calls: unknown[][] = [];
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => { calls.push(args); return of(reply); }, close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    assert.deepEqual(await client.validateMeasurementWork({ ...scope, assignmentId: 'not-topology-authority' } as typeof scope), proof);
    assert.deepEqual(calls, [[{ cmd: 'device-identity.references.validate' }, {
      tenantId: scope.tenantId, internalToken: 'internal-token', body: { measurementWorkScope: scope },
    }]]);
    for (const invalid of [{ ...proof, tenantId: 'foreign' }, { ...proof, registryId: 'foreign' },
      { ...proof, measurementBindingIds: ['binding-b'] }, { ...proof, enabled: false }, { data: proof }]) {
      reply = invalid;
      await assert.rejects(client.validateMeasurementWork(scope));
    }
    await assert.rejects(client.validateMeasurementWork({ ...scope, measurementBindingIds: ['z', 'a'] }));
    reply = { ...proof, measurementBindingIds: [] };
    await assert.rejects(client.validateMeasurementWork({ ...scope, measurementBindingIds: [] }));
    assert.deepEqual(await client.validateMeasurementWork({ ...scope, measurementBindingIds: [] }, true), reply);
    assert.deepEqual(calls[calls.length - 1], [{ cmd: 'device-identity.references.validate' }, {
      tenantId: scope.tenantId, internalToken: 'internal-token', body: {
        measurementWorkScope: { ...scope, measurementBindingIds: [] }, measurementWorkCompleteCurrentSet: true,
      },
    }]);
    await client.onModuleDestroy();
  } finally { (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate; }
});

test('reads native tenant camera references using the same authenticated transport', async () => {
  process.env.NODE_ENV = 'test';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const originalCreate = ClientProxyFactory.create;
  const calls: unknown[][] = [];
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => { calls.push(args); return of({ data: [] }); },
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    assert.deepEqual(await client.listCameraReferences('tenant-a'), { data: [] });
    assert.deepEqual(calls, [[{ cmd: 'topology.iam-camera-references.list' },
      { tenantId: 'tenant-a', internalToken: 'internal-token' }]]);
    await client.onModuleDestroy();
  } finally { (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate; }
});

test('sends typed AI camera scope on the existing tenant-scoped topology validation command', async () => {
  process.env.NODE_ENV = 'test';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  const calls: unknown[][] = [];
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => {
      calls.push(args);
      return of({ valid: true, aiScopeValid: true });
    },
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    await client.validateMappings(
      'tenant-a',
      ['agent-a'],
      [{ cameraId: 'camera-a', agentId: 'agent-a' }],
      {
        cameraRef: 'camera-a',
        connectorAgentId: 'agent-a',
        scopeKind: 'zone',
        scopeRef: 'zone-a',
      },
    );
    assert.deepEqual(calls[0], [
      { cmd: 'device-identity.references.validate' },
      {
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: {
          agents: ['agent-a'],
          cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }],
          aiScopeCheck: {
            cameraRef: 'camera-a',
            connectorAgentId: 'agent-a',
            scopeKind: 'zone',
            scopeRef: 'zone-a',
          },
        },
      },
    ]);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('sends a tenant and event scoped runtime ACL projection request', async () => {
  process.env.NODE_ENV = 'test';
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'device-identity-token';
  const calls: unknown[][] = [];
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => {
      calls.push(args);
      return of({ data: { tenantId: 'tenant-a', eventId: 'event-a', generation: 7 } });
    },
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    await client.requestRuntimeConfigAclProjection('tenant-a', 'event-a');
    assert.deepEqual(calls, [
      [
        { cmd: 'runtime-config.acl.device-identity-projection' },
        {
          tenantId: 'tenant-a',
          internalToken: 'device-identity-token',
          body: { eventId: 'event-a' },
        },
      ],
    ]);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('bounds a stalled runtime projection RPC and retries the transport only once', async () => {
  process.env.NODE_ENV = 'test';
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'device-identity-token';
  process.env.DEVICE_IDENTITY_TOPOLOGY_RPC_TIMEOUT_MS = '10';
  let createCalls = 0;
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => {
    createCalls += 1;
    return { send: () => NEVER, close: async () => undefined };
  };
  try {
    const client = new TopologyIdentityDependenciesClient();
    await assert.rejects(
      client.requestRuntimeConfigAclProjection('tenant-a', 'event-a'),
      /Timeout has occurred/i,
    );
    assert.equal(createCalls, 2);
    await client.onModuleDestroy();
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('reads the outbound topology token from the mounted secret file', async () => {
  process.env.NODE_ENV = 'test';
  delete process.env.INTERNAL_SERVICE_TOKEN;
  const tokenPath = join(process.cwd(), 'topology-owner-token.test.tmp');
  writeFileSync(tokenPath, 'mounted-internal-token\n');
  process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenPath;
  const calls: unknown[][] = [];
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (...args: unknown[]) => {
      calls.push(args);
      return of({ valid: true });
    },
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    await client.validateMappings('tenant-a', ['agent-a'], []);
    assert.equal(
      (calls[0]?.[1] as { internalToken?: string }).internalToken,
      'mounted-internal-token',
    );
  } finally {
    unlinkSync(tokenPath);
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('exposes only narrow topology inventory validation', async () => {
  process.env.NODE_ENV = 'test';
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: () => of({}),
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient() as unknown as Record<string, unknown>;
    assert.equal(typeof client['validateMappings'], 'function');
    assert.equal(client['ensureDevicePermissions'], undefined);
    assert.equal(client['ensureServiceClientPermissions'], undefined);
    assert.equal(client['refreshRuntimeConfig'], undefined);
    assert.equal(client['deleteDeviceDependencies'], undefined);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('closes the topology integration RPC client during shutdown', async () => {
  process.env.NODE_ENV = 'test';
  let closeCalls = 0;
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: () => of({}),
    close: async () => {
      closeCalls += 1;
    },
  });
  try {
    const client = new TopologyIdentityDependenciesClient();
    await client.onModuleDestroy();
    assert.equal(closeCalls, 1);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('recreates the topology client once after a transport disconnect', async () => {
  process.env.NODE_ENV = 'test';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  let createCalls = 0;
  let closeCalls = 0;
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => {
    createCalls += 1;
    return {
      send: () =>
        createCalls === 1
          ? throwError(
              () =>
                new Error(
                  'Client network socket disconnected before secure TLS connection was established',
                ),
            )
          : of({ valid: true }),
      close: async () => {
        closeCalls += 1;
      },
    };
  };
  try {
    const client = new TopologyIdentityDependenciesClient();
    const result = await client.validateMappings(
      'tenant-a',
      ['agent-a'],
      [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    );
    assert.deepEqual(result, { valid: true });
    assert.equal(createCalls, 2);
    assert.equal(closeCalls, 1);
    await client.onModuleDestroy();
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

test('does not expose integration subscription delegation through topology', () => {
  process.env.NODE_ENV = 'test';
  const originalCreate = ClientProxyFactory.create;
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: () => of({}),
    close: async () => undefined,
  });
  try {
    const client = new TopologyIdentityDependenciesClient() as unknown as Record<string, unknown>;
    assert.equal(client['getIntegrationSubscription'], undefined);
    assert.equal(client['upsertIntegrationSubscription'], undefined);
    assert.equal(client['isWatchlistSyncEnabled'], undefined);
  } finally {
    (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
  }
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
