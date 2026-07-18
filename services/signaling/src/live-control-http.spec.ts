import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createLiveControlRouter } from './live-control-http.ts';

describe('signaling live-control internal API', () => {
  let baseUrl = '';
  const calls: string[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    '/internal/live-control',
    createLiveControlRouter(
      {
        createHd: async () => {
          calls.push('createHd');
          return { leaseId: 'vhd_1', state: 'active' };
        },
      } as never,
      'internal-test-token',
      {
        readiness: async (paths: unknown) => ({
          readyPaths: Array.isArray(paths) ? paths : [],
          detailsByPath: {},
          controlUnavailable: false,
        }),
      } as never,
      undefined,
      {
        project: async (identity: unknown, inventory: unknown) => ({ identity, inventory }),
      } as never,
    ),
  );
  const server = createServer(app);

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });
  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('rejects requests without the internal token', async () => {
    const response = await fetch(`${baseUrl}/internal/live-control/hd/leases`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 401);
    assert.equal(calls.length, 0);
  });

  it('accepts a protected request without returning the token', async () => {
    const response = await fetch(`${baseUrl}/internal/live-control/hd/leases`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'internal-test-token',
      },
      body: JSON.stringify({
        tenantId: 'tenant-a',
        ownerSubject: 'viewer-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal((await response.text()).includes('internal-test-token'), false);
  });

  it('serves the protected canonical readiness response', async () => {
    const path = 'tenants/a/agents/one/cam/sd';
    const response = await fetch(`${baseUrl}/internal/live-control/readiness`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'internal-test-token',
      },
      body: JSON.stringify({ paths: [path] }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: {
        readyPaths: [path],
        detailsByPath: {},
        controlUnavailable: false,
      },
    });
  });

  it('passes identity and inventory to the protected projection owner', async () => {
    const identity = {
      tenantId: 'tenant-a',
      ownerSubject: 'viewer-a',
      principalType: 'user',
    };
    const inventory = [{ agentId: 'agent-a', cameraId: 'cam-a' }];
    const response = await fetch(`${baseUrl}/internal/live-control/projection`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'internal-test-token',
      },
      body: JSON.stringify({ identity, inventory }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: { identity, inventory } });
  });
});
