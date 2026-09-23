import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createViewerReaderRouter, createViewerSecurityDrainRouter } from './viewer-reader-http.ts';

describe('viewer reader internal HTTP authority', () => {
  let baseUrl = '';
  const renewals: Array<Record<string, unknown>> = [];
  const closes: Array<Record<string, unknown>> = [];
  const registrations: Array<Record<string, unknown>> = [];
  let drains = 0;
  let demandNotifications = 0;
  const app = express();
  app.use(express.json());
  app.use(
    '/internal/live-control',
    createViewerReaderRouter(
      {
        register: async (body: Record<string, unknown>) => {
          if (body.readerId === '00000000-0000-4000-8000-000000000002') {
            throw Object.assign(new Error('capacity reached'), {
              status: 429,
              code: 'viewer_human_subject_capacity',
            });
          }
          registrations.push(body);
          return { registered: true, readerId: body.readerId };
        },
        renew: async (body: Record<string, unknown>) => {
          renewals.push(body);
          return { renewed: true, readerId: body.readerId };
        },
        close: async (body: Record<string, unknown>) => {
          closes.push(body);
          return { closed: true, readerId: body.readerId };
        },
        drainExpired: async () => ({ selected: 0, terminated: 0 }),
        reconcile: async () => ({ discovered: 0, selected: 0, terminated: 0 }),
      } as never,
      'signaling-internal-token',
      async () => { demandNotifications += 1; },
    ),
  );
  app.use(
    '/internal/live-reader',
    createViewerSecurityDrainRouter(
      {
        drain: async () => {
          drains += 1;
          return { received: 0, applied: 0, rejected: 0 };
        },
      } as never,
      'signaling-internal-token',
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

  it('rejects reader registration without the existing internal-service token', async () => {
    const response = await fetch(`${baseUrl}/internal/live-control/readers/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ readerId: 'hidden' }),
    });
    assert.equal(response.status, 401);
    assert.equal(registrations.length, 0);
  });

  it('accepts the finalized Gateway contract without returning its internal token', async () => {
    const body = {
      tenantId: 'tenant-a',
      subjectHash: 'a'.repeat(64),
      principalType: 'user',
      parentSidHash: 'b'.repeat(64),
      parentJtiHash: 'c'.repeat(64),
      authorizationRevision: 4,
      grantJti: '00000000-0000-4000-8000-000000000010',
      expiresAt: '2027-01-01T00:00:00.000Z',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'sd',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
      protocol: 'webrtc',
      clientSurface: 'web',
      readerId: '00000000-0000-4000-8000-000000000001',
    };
    const response = await fetch(`${baseUrl}/internal/live-control/readers/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'signaling-internal-token',
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    assert.ok(demandNotifications > 0);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const responseText = await response.text();
    assert.deepEqual(JSON.parse(responseText), {
      data: { registered: true, readerId: body.readerId },
    });
    assert.deepEqual(registrations, [body]);
    assert.equal(responseText.includes('signaling-internal-token'), false);
  });

  it('returns a typed capacity response with Retry-After', async () => {
    const response = await fetch(`${baseUrl}/internal/live-control/readers/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'signaling-internal-token',
      },
      body: JSON.stringify({ readerId: '00000000-0000-4000-8000-000000000002' }),
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '5');
    assert.deepEqual(await response.json(), {
      error: 'capacity reached',
      code: 'viewer_human_subject_capacity',
      retryAfterSec: 5,
    });
  });

  it('forwards authenticated renew and close lifecycle commands with the exact reader id', async () => {
    const readerId = '00000000-0000-4000-8000-000000000001';
    const identity = { tenantId: 'tenant-a', subjectHash: 'a'.repeat(64) };
    const renewed = await fetch(`${baseUrl}/internal/live-control/readers/${readerId}/renew`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'signaling-internal-token',
      },
      body: JSON.stringify(identity),
    });
    assert.equal(renewed.status, 200);
    assert.deepEqual(renewals, [{ ...identity, readerId }]);

    const closed = await fetch(`${baseUrl}/internal/live-control/readers/${readerId}`, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': 'signaling-internal-token',
      },
      body: JSON.stringify(identity),
    });
    assert.equal(closed.status, 200);
    assert.deepEqual(closes, [{ ...identity, readerId }]);
  });

  it('drains only signed stream events behind the same internal-service boundary', async () => {
    const response = await fetch(`${baseUrl}/internal/live-reader/security-events/drain`, {
      method: 'POST',
      headers: { 'x-internal-service-token': 'signaling-internal-token' },
    });
    assert.equal(response.status, 200);
    assert.equal(drains, 1);
  });
});
