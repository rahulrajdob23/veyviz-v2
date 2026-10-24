import {
  BadGatewayException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { LiveControlClient } from './live-control.client';

describe('LiveControlClient', () => {
  const original = {
    token: process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN,
    base: process.env.SIGNALING_INTERNAL_BASE_URL,
    allowed: process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS,
    retries: process.env.LIVE_CONTROL_INTERNAL_RETRIES,
  };

  beforeEach(() => {
    process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN =
      'test-internal-token';
    process.env.SIGNALING_INTERNAL_BASE_URL = 'http://signaling:5000';
    process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS = 'http://signaling:5000';
    process.env.LIVE_CONTROL_INTERNAL_RETRIES = '1';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    restore('SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN', original.token);
    restore('SIGNALING_INTERNAL_BASE_URL', original.base);
    restore('SIGNALING_INTERNAL_ALLOWED_BASE_URLS', original.allowed);
    restore('LIVE_CONTROL_INTERNAL_RETRIES', original.retries);
  });

  it('retries a transient owner failure and preserves tenant/owner context', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { leaseId: 'vhd_1' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    const client = new LiveControlClient();

    await expect(
      client.createHd({
        tenantId: 'tenant-a',
        ownerSubject: 'viewer-a',
        principalType: 'user',
        agentId: 'agent-a',
        cameraId: 'cam-a',
      }),
    ).resolves.toEqual({ leaseId: 'vhd_1' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [url, init] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('http://signaling:5000/internal/live-control/hd/leases');
    expect(JSON.parse(String(init.body))).toMatchObject({
      tenantId: 'tenant-a',
      ownerSubject: 'viewer-a',
      agentId: 'agent-a',
      cameraId: 'cam-a',
    });
  });

  it('maps owner mismatch to a fail-closed forbidden response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'lease owner mismatch' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const client = new LiveControlClient();
    await expect(
      client.leaseContext('hd', 'tenant-a', 'vhd_1', 'viewer-b'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads only the exact SD fallback count from the authenticated owner', async () => {
    const entry = { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a' };
    const data = { entries: [{ ...entry, fallbackClients: 1, demand: 99, viewers: 98 }] };
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data })));
    await expect(new LiveControlClient().sdDemand([entry])).resolves.toEqual(data);
    expect(fetchSpy).toHaveBeenCalledWith('http://signaling:5000/internal/live-control/sd/demand', expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ 'x-internal-token': 'test-internal-token' }),
      body: JSON.stringify({ entries: [entry] }),
    }));
  });

  it.each([
    { entries: [] },
    { entries: [{ tenantId: 'tenant-b', agentId: 'agent-a', cameraId: 'camera-a', fallbackClients: 1 }] },
    { entries: [{ tenantId: 'tenant-a', agentId: 'agent-b', cameraId: 'camera-a', fallbackClients: 1 }] },
    { entries: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-b', fallbackClients: 1 }] },
    { entries: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a', fallbackClients: '1' }] },
    { entries: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a', fallbackClients: -1 }] },
    { entries: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a', demand: 100 }] },
  ])('rejects an incomplete or mismatched fallback authority response %p', async ({ entries }) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { entries } })));
    await expect(new LiveControlClient().sdDemand([
      { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a' },
    ])).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('fails closed when the signaling target is outside the allowlist', async () => {
    process.env.SIGNALING_INTERNAL_BASE_URL = 'http://unexpected:5000';
    const client = new LiveControlClient();
    await expect(client.demand('hd', [])).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('preserves an AI owner target-conflict code', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ code: 'ai_session_target_conflict' }), {
        status: 409, headers: { 'content-type': 'application/json' },
      }),
    );
    const client = new LiveControlClient();
    await expect(client.aiSession('prepare', { tenantId: 'tenant-a', clientId: 'ai', sessionId: 'id' })).rejects.toThrow('ai_session_target_conflict');
  });

  it('parses the signaling readiness owner response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            readyPaths: ['tenants/a/agents/one/cam/sd'],
            detailsByPath: {
              'tenants/a/agents/one/cam/sd': {
                tracks: ['H264'],
                codec: 'h264',
                browserPlayable: true,
              },
            },
            controlUnavailable: false,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(
      new LiveControlClient().readiness(['tenants/a/agents/one/cam/sd']),
    ).resolves.toMatchObject({
      readyPaths: ['tenants/a/agents/one/cam/sd'],
      controlUnavailable: false,
    });
  });

  it('rejects a malformed readiness owner response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { readyPaths: 'invalid' } }), {
        status: 200,
      }),
    );

    await expect(new LiveControlClient().readiness([])).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('translates readiness owner unavailability', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ error: 'MediaMTX control API unavailable' }),
          { status: 503 },
        ),
      );

    await expect(new LiveControlClient().readiness([])).rejects.toMatchObject({
      status: 503,
      message: 'MediaMTX control API unavailable',
    });
  });

  it('passes inventory and identity to the projection owner', async () => {
    const projection = [{ id: 'camera-a', status: 'online' }];
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: projection }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const identity = {
      tenantId: 'tenant-a',
      ownerSubject: 'viewer-a',
      principalType: 'user' as const,
    };
    const inventory = [
      { id: 'camera-a', agentId: 'agent-a', cameraId: 'cam-a' },
    ];

    await expect(
      new LiveControlClient().project(identity, inventory),
    ).resolves.toEqual(projection);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      'http://signaling:5000/internal/live-control/projection',
    );
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ identity, inventory });
  });

  it('rejects a malformed projection owner response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { cameras: [] } }), {
        status: 200,
      }),
    );

    await expect(
      new LiveControlClient().project(
        {
          tenantId: 'tenant-a',
          ownerSubject: 'viewer-a',
          principalType: 'user',
        },
        [],
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('registers the exact reader UUID without retrying one-time claims', async () => {
    const input = {
      tenantId: 'tenant-a',
      subjectHash: 'a'.repeat(64),
      principalType: 'user' as const,
      grantJti: '4f52ab6d-b261-47a8-98a2-558a159fd8f7',
      expiresAt: '2026-07-17T00:00:00.000Z',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'sd',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
      protocol: 'webrtc' as const,
      clientSurface: 'web' as const,
      readerId: 'fa4e2eb7-5963-4b8c-9ca8-c36df5ee25e7',
    };
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: { registered: true, readerId: input.readerId },
        }),
        { status: 200 },
      ),
    );

    await expect(
      new LiveControlClient().registerReader(input),
    ).resolves.toEqual({ registered: true, readerId: input.readerId });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'http://signaling:5000/internal/live-control/readers/register',
    );
    expect(JSON.parse(String(init.body))).toEqual(input);
  });

  it('fails closed on a mismatched registration response UUID', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            registered: true,
            readerId: '74312e9f-34c4-41f2-b9cf-60de0e9a86fd',
          },
        }),
        { status: 200 },
      ),
    );
    await expect(
      new LiveControlClient().registerReader({
        tenantId: 'tenant-a',
        subjectHash: 'a'.repeat(64),
        principalType: 'user',
        grantJti: '4f52ab6d-b261-47a8-98a2-558a159fd8f7',
        expiresAt: '2026-07-17T00:00:00.000Z',
        agentId: 'agent-a',
        cameraId: 'camera-a',
        variant: 'sd',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
        protocol: 'webrtc',
        clientSurface: 'web',
        readerId: 'fa4e2eb7-5963-4b8c-9ca8-c36df5ee25e7',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('does not retry a rejected one-time reader claim', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'owner unavailable' }), {
        status: 503,
      }),
    );
    await expect(
      new LiveControlClient().registerReader({
        tenantId: 'tenant-a',
        subjectHash: 'a'.repeat(64),
        principalType: 'user',
        grantJti: '4f52ab6d-b261-47a8-98a2-558a159fd8f7',
        expiresAt: '2026-07-17T00:00:00.000Z',
        agentId: 'agent-a',
        cameraId: 'camera-a',
        variant: 'sd',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
        protocol: 'webrtc',
        clientSurface: 'web',
        readerId: 'fa4e2eb7-5963-4b8c-9ca8-c36df5ee25e7',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

function restore(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
