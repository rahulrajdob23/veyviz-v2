import { HEADERS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MobileLiveController } from './mobile-live.controller';

describe('MobileLiveController', () => {
  const wsTickets = () => ({ issue: jest.fn() });
  it('keeps native WHEP behind the mobile API namespace', () => {
    expect(Reflect.getMetadata(PATH_METADATA, MobileLiveController)).toBe(
      'api/mobile/v1/live',
    );
  });

  it('marks short-lived WHEP session credentials as non-cacheable', () => {
    expect(
      Reflect.getMetadata(
        HEADERS_METADATA,
        MobileLiveController.prototype.createSession,
      ),
    ).toEqual([{ name: 'Cache-Control', value: 'no-store' }]);
  });

  it('envelopes a short-lived WHEP session descriptor', async () => {
    const mobileLive = {
      listCameras: jest.fn(),
      issueWhepSession: jest.fn().mockResolvedValue({
        cameraId: 'camera-1',
        transport: 'whep',
        variant: 'sd',
        whepEndpoint:
          '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep',
        streamToken: 'short-lived-ticket',
        expiresInSec: 60,
      }),
    };
    const controller = new MobileLiveController(
      mobileLive as never,
      wsTickets() as never,
    );
    const result = await controller.createSession(
      { cameraId: 'camera-1' },
      'kgf',
      { user: { sub: 'viewer-1' }, id: 'request-1' } as never,
    );

    expect(mobileLive.issueWhepSession).toHaveBeenCalledWith(
      'kgf',
      { sub: 'viewer-1' },
      undefined,
      { cameraId: 'camera-1', agentId: undefined, resourceId: undefined },
    );
    expect(result.data).toMatchObject({
      cameraId: 'camera-1',
      transport: 'whep',
      variant: 'sd',
    });
    expect(JSON.stringify(result.data)).not.toMatch(/rtsp:|mediamtx/i);
  });

  it('envelopes the connector peer answer and never caches it', async () => {
    // The answer carries a TURN credential that expires in five minutes, and a
    // cached "no connector" would keep a site on the relay after its box
    // came back.
    const mobileLive = {
      resolveLivePeer: jest.fn().mockResolvedValue({
        cameraId: 'camera-1',
        connector: { available: false, reason: 'connector_not_reporting' },
        iceServers: [{ urls: ['stun:34.14.194.77:3478'] }],
        turnCredentialExpiresAt: 1_800_000_000,
        relay: { maxDurationMs: 300_000 },
      }),
    };
    const controller = new MobileLiveController(
      mobileLive as never,
      wsTickets() as never,
    );

    const result = await controller.peer(
      { cameraId: 'camera-1', agentId: 'agent-1', resourceId: 'resource-1' },
      'kgf',
      { user: { sub: 'viewer-1' }, id: 'request-1' } as never,
    );

    expect(mobileLive.resolveLivePeer).toHaveBeenCalledWith(
      'kgf',
      { sub: 'viewer-1' },
      undefined,
      { cameraId: 'camera-1', agentId: 'agent-1', resourceId: 'resource-1' },
    );
    expect(result.data).toMatchObject({
      connector: { available: false, reason: 'connector_not_reporting' },
    });
    expect(
      Reflect.getMetadata(
        HEADERS_METADATA,
        MobileLiveController.prototype.peer,
      ),
    ).toEqual([{ name: 'Cache-Control', value: 'no-store' }]);
  });

  it('envelopes tenant-scoped live camera telemetry', async () => {
    const mobileLive = {
      listCameras: jest
        .fn()
        .mockResolvedValue([
          { id: 'camera-1', cameraId: 'cam-01', status: 'online' },
        ]),
    };
    const controller = new MobileLiveController(
      mobileLive as never,
      wsTickets() as never,
    );

    const result = await controller.cameras({ siteId: 'site-1' }, 'kgf', {
      user: { sub: 'viewer-1' },
      id: 'request-1',
    } as never);

    expect(mobileLive.listCameras).toHaveBeenCalledWith(
      'kgf',
      { sub: 'viewer-1' },
      undefined,
      'site-1',
      false,
      false,
    );
    expect(result.data).toEqual([
      { id: 'camera-1', cameraId: 'cam-01', status: 'online' },
    ]);
  });

  it.each([
    [{ 'x-veyviz-camera-health-version': '1' }, true, false],
    [{ 'x-veyviz-camera-health-version': '1', 'x-veyviz-last-frame-version': '1' }, true, true],
    [{ 'x-veyviz-last-frame-version': '2' }, false, false],
  ])('negotiates the exact independent frame version header %p', async (headers, health, frame) => {
    const mobileLive = { listCameras: jest.fn().mockResolvedValue([]) };
    const controller = new MobileLiveController(mobileLive as never, wsTickets() as never);
    await controller.cameras({}, 'kgf', { user: { sub: 'viewer-1' }, headers } as never);
    expect(mobileLive.listCameras).toHaveBeenCalledWith('kgf', { sub: 'viewer-1' }, undefined, undefined, health, frame);
  });

  it('varies cached camera responses by both optional contract capabilities', () => {
    expect(Reflect.getMetadata(HEADERS_METADATA, MobileLiveController.prototype.cameras))
      .toEqual(expect.arrayContaining([
        { name: 'Vary', value: 'x-veyviz-camera-health-version, x-veyviz-last-frame-version' },
      ]));
  });

  it('renews and releases a tenant-scoped mobile compatibility lease', async () => {
    const mobileLive = {
      renewCompatibilityLease: jest
        .fn()
        .mockResolvedValue({ leaseId: 'sdh_1', state: 'active' }),
      releaseCompatibilityLease: jest
        .fn()
        .mockResolvedValue({ leaseId: 'sdh_1', state: 'released' }),
    };
    const controller = new MobileLiveController(
      mobileLive as never,
      wsTickets() as never,
    );
    const request = {
      user: { sub: 'viewer-1' },
      id: 'request-1',
      ip: '203.0.113.10',
    } as never;

    await controller.renewCompatibilityLease('sdh_1', 'kgf', request);
    await controller.releaseCompatibilityLease(
      'sdh_1',
      { reason: 'route_changed' },
      'kgf',
      request,
    );

    expect(mobileLive.renewCompatibilityLease).toHaveBeenCalledWith(
      'kgf',
      { sub: 'viewer-1' },
      '203.0.113.10',
      'sdh_1',
    );
    expect(mobileLive.releaseCompatibilityLease).toHaveBeenCalledWith(
      'kgf',
      { sub: 'viewer-1' },
      '203.0.113.10',
      'sdh_1',
      'route_changed',
    );
  });

  it('reads SDP from the request stream when Express initializes an empty body object', async () => {
    const mobileLive = {
      proxyWhep: jest.fn().mockResolvedValue({
        status: 201,
        body: Buffer.from('v=0\r\n'),
        contentType: 'application/sdp',
      }),
    };
    const controller = new MobileLiveController(
      mobileLive as never,
      wsTickets() as never,
    );
    const request = {
      method: 'POST',
      body: {},
      params: { 0: 'tenants/kgf/agents/agent-1/camera-1/sd/whep' },
      header: (name: string) =>
        name === 'accept' || name === 'content-type'
          ? 'application/sdp'
          : undefined,
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('v=0\r\n');
      },
    };
    const response = {
      status: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      send: jest.fn(),
    };

    await controller.proxyWhep(
      'kgf',
      request as never,
      response as never,
      'short-lived-ticket',
    );

    expect(mobileLive.proxyWhep).toHaveBeenCalledWith(
      'kgf',
      undefined,
      undefined,
      'tenants/kgf/agents/agent-1/camera-1/sd/whep',
      'short-lived-ticket',
      expect.objectContaining({ body: Buffer.from('v=0\r\n') }),
    );
    expect(response.status).toHaveBeenCalledWith(201);
  });

  it('issues a tenant-authorized SD preview ticket without exposing bridge details', async () => {
    const tickets = {
      issue: jest.fn().mockResolvedValue({
        ticket: 'bounded-preview-ticket',
        expiresInMs: 10_000,
      }),
    };
    const controller = new MobileLiveController({} as never, tickets as never);
    const user = { sub: 'viewer-1', tenantId: 'kgf' };
    const request = {
      user,
      id: 'request-1',
      ip: '203.0.113.10',
    } as unknown as Parameters<MobileLiveController['createPreviewTicket']>[1];

    const result = await controller.createPreviewTicket(
      { agentId: 'agent-1', cameraId: 'camera-1' },
      request,
    );

    expect(tickets.issue).toHaveBeenCalledWith(
      user,
      'sd',
      undefined,
      '203.0.113.10',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(result.data).toEqual({
      ticket: 'bounded-preview-ticket',
      expiresInMs: 10_000,
    });
    expect(JSON.stringify(result.data)).not.toMatch(/mqtt|bridge|url|token/i);
  });
});
