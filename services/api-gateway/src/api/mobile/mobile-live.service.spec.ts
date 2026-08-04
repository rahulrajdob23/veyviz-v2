import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { MobileLiveService } from './mobile-live.service';

const user = {
  sub: 'viewer-1',
  principalType: 'user' as const,
  tenantId: 'kgf',
  roles: ['viewer'],
  permissions: ['camera.streams.read'],
  raw: {},
};

function createService() {
  const live = {
    listCameras: jest.fn().mockResolvedValue([
      {
        id: 'registry-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        name: 'Entrance',
        site: 'site-1',
        floorLabel: 'First floor',
        zoneId: 'zone-1',
        zoneLabel: 'Entrance',
        status: 'online',
        fps: 15,
        alertCount: 2,
        streams: { sd: 'private-stream-path' },
        rtspUrl: 'rtsp://private.invalid/stream',
      },
    ]),
    listAuthorizedCameras: jest
      .fn()
      .mockResolvedValue([
        { id: 'camera-1', agentId: 'agent-1', cameraId: 'camera-1' },
      ]),
    issueRtspReadAccess: jest.fn().mockResolvedValue({
      password: 'short-lived-media-ticket',
      expiresAt: '2026-07-13T00:01:00.000Z',
      expiresInSec: 60,
      rtspUrl: 'rtsp://internal.invalid/never-returned',
      baseUrl: 'rtsp://internal.invalid',
    }),
    authorizeStreamAccess: jest.fn().mockResolvedValue({
      tenantId: 'kgf',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      subject: 'viewer-1',
    }),
  };
  const rtspAuth = {
    authorizeMediamtxRequest: jest.fn().mockResolvedValue({ ok: true }),
  };
  const sdH264Leases = {
    createLease: jest.fn().mockResolvedValue({
      leaseId: 'sdh_1',
      expiresAt: '2026-07-13T00:01:30.000Z',
      renewAfterMs: 45_000,
      playback: {
        targetPath: 'tenants/kgf/agents/agent-1/camera-1/sd_h264',
      },
    }),
    waitForPlaybackReady: jest.fn().mockResolvedValue(undefined),
    renewLease: jest.fn().mockResolvedValue({
      leaseId: 'sdh_1',
      state: 'active',
      expiresAt: '2026-07-13T00:02:00.000Z',
      renewAfterMs: 45_000,
      playback: { targetPath: 'private-path' },
    }),
    releaseLease: jest.fn().mockResolvedValue({
      leaseId: 'sdh_1',
      state: 'released',
      playback: { targetPath: 'private-path' },
    }),
  };
  return {
    service: new MobileLiveService(
      live as never,
      rtspAuth as never,
      sdH264Leases as never,
    ),
    live,
    rtspAuth,
    sdH264Leases,
  };
}

describe('MobileLiveService', () => {
  const originalWhepBase = process.env.MEDIA_MTX_WHEP_BASE;

  beforeEach(() => {
    process.env.MEDIA_MTX_WHEP_BASE = 'http://mediamtx:8889';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalWhepBase === undefined) delete process.env.MEDIA_MTX_WHEP_BASE;
    else process.env.MEDIA_MTX_WHEP_BASE = originalWhepBase;
  });

  it('projects authorized live telemetry without exposing owner stream coordinates', async () => {
    const { service, live } = createService();

    const result = await service.listCameras(
      'kgf',
      user,
      '203.0.113.10',
      'site-1',
    );

    expect(live.listCameras).toHaveBeenCalledWith('kgf', user, '203.0.113.10', {
      siteId: 'site-1',
    });
    expect(result).toEqual([
      expect.objectContaining({
        identity: expect.objectContaining({
          resourceId: 'registry-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
          siteId: 'site-1',
          zoneId: 'zone-1',
        }),
        location: expect.objectContaining({
          cameraName: 'Entrance',
          floorName: 'First floor',
          zoneName: 'Entrance',
        }),
        sourceStatus: 'online',
        availability: 'available',
        capabilities: expect.objectContaining({
          live: true,
          qualitySelection: false,
        }),
      }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /streams|rtsp|private-stream-path/i,
    );
  });

  it('preserves unknown source status and cameras whose resource and transport IDs share a value', async () => {
    const { service, live } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'registry-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        name: 'Entrance',
        siteId: 'site-1',
        status: 'unexpected',
      },
      {
        id: 'camera-2',
        agentId: 'agent-1',
        cameraId: 'camera-2',
        name: 'Same ID',
      },
      { id: 'registry-camera-3', agentId: 'agent-1', cameraId: 'camera-3' },
    ]);

    const result = await service.listCameras('kgf', user, undefined, 'site-1');

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(
      expect.objectContaining({
        sourceStatus: 'unknown',
        availability: 'stale',
        reasonCode: 'live_status_unknown',
        capabilities: expect.objectContaining({ live: false }),
      }),
    );
    expect(result[1]).toEqual(
      expect.objectContaining({
        identity: expect.objectContaining({
          resourceId: 'camera-2',
          cameraId: 'camera-2',
          agentId: 'agent-1',
        }),
        location: expect.objectContaining({ cameraName: 'Same ID' }),
      }),
    );
  });

  it('issues only an SD app WHEP descriptor after resolving authorized camera ownership', async () => {
    const { service, live } = createService();

    const result = await service.issueWhepSession(
      'kgf',
      user,
      '203.0.113.10',
      'camera-1',
    );

    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd',
        protocol: 'webrtc',
        clientSurface: 'mobile',
      },
    );
    expect(result).toEqual({
      resourceId: 'registry-camera-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      transport: 'whep',
      variant: 'sd',
      codec: 'unknown',
      selectionReason: 'direct_source_codec',
      decoderFallback: 'none',
      whepEndpoint:
        '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep',
      streamToken: 'short-lived-media-ticket',
      expiresAt: '2026-07-13T00:01:00.000Z',
      expiresInSec: 60,
      // Still an exact shape assertion: nothing beyond these fields may leak.
      // The cap itself is pinned against a frozen clock further down.
      viewerLease: { expiresAtMs: expect.any(Number) },
    });
    expect(JSON.stringify(result)).not.toMatch(/rtsp:|internal\.invalid/i);
  });

  it('selects duplicate transport camera ids only by the exact authorized triple', async () => {
    const { service, live } = createService();
    live.listCameras.mockResolvedValue([
      { id: 'resource-a', agentId: 'agent-a', cameraId: 'cam-01' },
      { id: 'resource-b', agentId: 'agent-b', cameraId: 'cam-01' },
    ]);

    const result = await service.issueWhepSession('kgf', user, undefined, {
      resourceId: 'resource-b',
      agentId: 'agent-b',
      cameraId: 'cam-01',
    });

    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      undefined,
      {
        agentId: 'agent-b',
        cameraId: 'cam-01',
        variant: 'sd',
        protocol: 'webrtc',
        clientSurface: 'mobile',
      },
    );
    expect(result).toMatchObject({
      resourceId: 'resource-b',
      agentId: 'agent-b',
      cameraId: 'cam-01',
    });
  });

  it('denies ambiguous legacy ids and conflicting exact identities', async () => {
    const { service, live } = createService();
    live.listCameras.mockResolvedValue([
      { id: 'resource-a', agentId: 'agent-a', cameraId: 'cam-01' },
      { id: 'resource-b', agentId: 'agent-b', cameraId: 'cam-01' },
    ]);

    await expect(
      service.issueWhepSession('kgf', user, undefined, 'cam-01'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.issueWhepSession('kgf', user, undefined, {
        resourceId: 'resource-a',
        agentId: 'agent-b',
        cameraId: 'cam-01',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('rejects a camera absent from the caller-authorized inventory', async () => {
    const { service, live } = createService();
    live.listCameras.mockResolvedValue([]);

    await expect(
      service.issueWhepSession('kgf', user, undefined, 'camera-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('creates a tenant-authorized H264 compatibility lease for an H265 camera', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'H265' } },
      },
    ]);

    const result = await service.issueWhepSession('kgf', user, '203.0.113.10', {
      resourceId: 'camera-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      surfaceId: 'mobile-fullscreen:camera-1:7',
    });

    expect(sdH264Leases.createLease).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        cameraId: 'camera-1',
        surfaceId: 'mobile-fullscreen:camera-1:7',
      }),
      'kgf',
      user,
      '203.0.113.10',
    );
    expect(sdH264Leases.waitForPlaybackReady).toHaveBeenCalledWith(
      'tenants/kgf/agents/agent-1/camera-1/sd_h264',
    );
    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd_h264',
        protocol: 'webrtc',
        clientSurface: 'mobile',
      },
    );
    expect(result).toMatchObject({
      variant: 'sd_h264',
      whepEndpoint:
        '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
      compatibilityLease: {
        leaseId: 'sdh_1',
        renewAfterMs: 45_000,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/targetPath|sourcePath/i);
  });

  it('passes H265 through directly when the phone advertises an H265 decoder', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'HEVC' } },
      },
    ]);

    const result = await service.issueWhepSession('kgf', user, undefined, {
      resourceId: 'camera-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      playbackCapabilities: {
        transport: 'webrtc',
        videoCodecs: ['h265', 'h264'],
        adaptiveDecoderFallback: true,
      },
    });

    expect(sdH264Leases.createLease).not.toHaveBeenCalled();
    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      undefined,
      expect.objectContaining({ variant: 'sd', protocol: 'webrtc' }),
    );
    expect(result).toMatchObject({
      variant: 'sd',
      codec: 'h265',
      selectionReason: 'direct_source_codec',
      decoderFallback: 'hardware_then_software',
      whepEndpoint:
        '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep',
    });
    expect(result).not.toHaveProperty('compatibilityLease');
  });

  it('passes H264 through directly without allocating a transcoder', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'H264' } },
      },
    ]);

    const result = await service.issueWhepSession('kgf', user, undefined, {
      resourceId: 'camera-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      playbackCapabilities: {
        transport: 'webrtc',
        videoCodecs: ['h264'],
        adaptiveDecoderFallback: true,
      },
    });

    expect(sdH264Leases.createLease).not.toHaveBeenCalled();
    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      undefined,
      expect.objectContaining({ variant: 'sd', protocol: 'webrtc' }),
    );
    expect(result).toMatchObject({
      variant: 'sd',
      codec: 'h264',
      selectionReason: 'direct_source_codec',
      decoderFallback: 'none',
    });
  });

  it('uses the shared H264 compatibility output when an H265 phone lacks H265', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'H265' } },
      },
    ]);

    const result = await service.issueWhepSession('kgf', user, undefined, {
      resourceId: 'camera-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      playbackCapabilities: {
        transport: 'webrtc',
        videoCodecs: ['h264'],
        adaptiveDecoderFallback: true,
      },
    });

    expect(sdH264Leases.createLease).toHaveBeenCalledTimes(1);
    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      undefined,
      expect.objectContaining({ variant: 'sd_h264', protocol: 'webrtc' }),
    );
    expect(result).toMatchObject({
      variant: 'sd_h264',
      codec: 'h264',
      selectionReason: 'h264_compatibility',
      decoderFallback: 'none',
    });
  });

  it('fails explicitly when the source and phone have no compatible video codec', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'H265' } },
      },
    ]);

    await expect(
      service.issueWhepSession('kgf', user, undefined, {
        resourceId: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        playbackCapabilities: {
          transport: 'webrtc',
          videoCodecs: ['vp8'],
          adaptiveDecoderFallback: true,
        },
      }),
    ).rejects.toThrow('no compatible mobile video codec');
    expect(sdH264Leases.createLease).not.toHaveBeenCalled();
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('releases the compatibility lease when readiness fails', async () => {
    const { service, live, sdH264Leases } = createService();
    live.listCameras.mockResolvedValue([
      {
        id: 'camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamCapabilities: { sd: { codec: 'hevc' } },
      },
    ]);
    sdH264Leases.waitForPlaybackReady.mockRejectedValue(new Error('not ready'));

    await expect(
      service.issueWhepSession('kgf', user, undefined, 'camera-1'),
    ).rejects.toThrow('not ready');
    expect(sdH264Leases.releaseLease).toHaveBeenCalledWith(
      'sdh_1',
      { reason: 'playback_failed' },
      'kgf',
      user,
      undefined,
    );
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('renews and releases compatibility demand without exposing stream coordinates', async () => {
    const { service } = createService();

    const renewed = await service.renewCompatibilityLease(
      'kgf',
      user,
      undefined,
      'sdh_1',
    );
    const released = await service.releaseCompatibilityLease(
      'kgf',
      user,
      undefined,
      'sdh_1',
      'route_changed',
    );

    expect(renewed).toEqual({
      leaseId: 'sdh_1',
      state: 'active',
      expiresAt: '2026-07-13T00:02:00.000Z',
      renewAfterMs: 45_000,
    });
    expect(released).toEqual({ leaseId: 'sdh_1', state: 'released' });
    expect(JSON.stringify({ renewed, released })).not.toMatch(/path|playback/i);
  });

  it('proxies only the same tenant SD stream and strips MediaMTX locations', async () => {
    const { service, live, rtspAuth } = createService();
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response('v=0\r\n', {
        status: 201,
        headers: {
          'content-type': 'application/sdp',
          location:
            'http://mediamtx:8889/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1?jwt=upstream-secret',
        },
      }),
    );

    const result = await service.proxyWhep(
      'kgf',
      user,
      '203.0.113.10',
      'tenants/kgf/agents/agent-1/camera-1/sd/whep',
      'short-lived-media-ticket',
      { method: 'POST', body: Buffer.from('v=0\r\n') },
    );

    expect(live.authorizeStreamAccess).toHaveBeenCalledWith(
      'kgf',
      user,
      '203.0.113.10',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(rtspAuth.authorizeMediamtxRequest).toHaveBeenCalledWith({
      action: 'read',
      path: 'tenants/kgf/agents/agent-1/camera-1/sd',
      token: 'short-lived-media-ticket',
      protocol: 'webrtc',
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).not.toContain(
      'short-lived-media-ticket',
    );
    expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: `Basic ${Buffer.from('jwt:short-lived-media-ticket').toString('base64')}`,
    });
    expect(result.location).toBe(
      '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1',
    );
    expect(JSON.stringify(result)).not.toMatch(
      /mediamtx|upstream-secret|rtsp:/i,
    );
  });

  it('rejects a cross-tenant proxy path before contacting MediaMTX', async () => {
    const { service, rtspAuth } = createService();

    await expect(
      service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/other/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rtspAuth.authorizeMediamtxRequest).not.toHaveBeenCalled();
  });

  it('proxies the authorized H264 compatibility variant without cross-variant rewrites', async () => {
    const { service, rtspAuth } = createService();
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response('v=0\r\n', {
        status: 201,
        headers: {
          location:
            '/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-2',
        },
      }),
    );

    const result = await service.proxyWhep(
      'kgf',
      user,
      undefined,
      'tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
      'short-lived-media-ticket',
      { method: 'POST', body: Buffer.from('v=0\r\n') },
    );

    expect(rtspAuth.authorizeMediamtxRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'tenants/kgf/agents/agent-1/camera-1/sd_h264',
      }),
    );
    expect(result.location).toBe(
      '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-2',
    );
  });

  // Two assertions, and the second one is the point. Refusing to rewrite an
  // untrusted location is the security half; failing the request is the honesty
  // half. This used to return the upstream's 201 with the location simply
  // missing, which is a created session the phone cannot PATCH ICE onto and
  // cannot DELETE - live video that dies with a success status and no log.
  it('fails the WHEP request rather than returning a session whose location it cannot proxy', async () => {
    const { service } = createService();
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response('v=0\r\n', {
        status: 201,
        headers: {
          location:
            'https://untrusted.invalid/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1',
        },
      }),
    );

    await expect(
      service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/kgf/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST' },
      ),
    ).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('cannot be proxied'),
    });
  });

  // The sibling case above covers a location we refuse to rewrite. This one is
  // the same broken session reached from the other side: a 201 with no location
  // header at all. Returning it would tell the phone a session was created and
  // give it no address to send ICE to or to hang up on.
  it('fails a created WHEP session that carries no location at all', async () => {
    const { service } = createService();
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('v=0\r\n', { status: 201 }));

    await expect(
      service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/kgf/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST' },
      ),
    ).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('without a location'),
    });
  });

  // The other half of the same rule: only session creation must produce a
  // location. Holding PATCH or an upstream error to it would break trickle ICE
  // and hide the real upstream status behind a 502.
  it('leaves a PATCH and a failed POST alone when they carry no location', async () => {
    const { service } = createService();
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));

    const patched = await service.proxyWhep(
      'kgf',
      user,
      undefined,
      'tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1',
      'short-lived-media-ticket',
      { method: 'PATCH' },
    );
    expect(patched.status).toBe(204);

    fetchSpy.mockResolvedValue(new Response('no such stream', { status: 404 }));
    const rejected = await service.proxyWhep(
      'kgf',
      user,
      undefined,
      'tenants/kgf/agents/agent-1/camera-1/sd/whep',
      'short-lived-media-ticket',
      { method: 'POST' },
    );
    expect(rejected.status).toBe(404);
  });

  it('returns a WHEP response unchanged when the upstream sends no location', async () => {
    const { service } = createService();
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));

    const result = await service.proxyWhep(
      'kgf',
      user,
      undefined,
      'tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1',
      'short-lived-media-ticket',
      { method: 'DELETE' },
    );

    expect(result.status).toBe(204);
    expect(result.location).toBeUndefined();
  });

  it('rejects an oversized upstream response without returning its body', async () => {
    const { service } = createService();
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(Buffer.alloc(1_000_001), {
        status: 200,
        headers: { 'content-length': '1000001' },
      }),
    );

    await expect(
      service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/kgf/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST' },
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  describe('relay session caps', () => {
    it('caps a relayed HD session at three minutes', () => {
      const { service } = createService();

      const lease = service.resolveViewerLease({
        route: 'relay',
        quality: 'hd',
        nowMs: 1_000,
      });

      expect(lease.expiresAtMs).toBe(1_000 + 3 * 60 * 1_000);
    });

    it('caps a relayed SD session at five minutes', () => {
      const { service } = createService();

      const lease = service.resolveViewerLease({
        route: 'relay',
        quality: 'sd',
        nowMs: 1_000,
      });

      expect(lease.expiresAtMs).toBe(1_000 + 5 * 60 * 1_000);
    });

    it('does not cap a direct session', () => {
      // A direct session costs us nothing. Capping it would make the cheaper
      // path feel worse than the expensive one.
      const { service } = createService();

      const lease = service.resolveViewerLease({
        route: 'host',
        quality: 'hd',
        nowMs: 1_000,
      });

      expect(lease.expiresAtMs).toBeNull();
    });

    it('does not cap a hole-punched session either', () => {
      const { service } = createService();

      const lease = service.resolveViewerLease({
        route: 'srflx',
        quality: 'sd',
        nowMs: 1_000,
      });

      expect(lease.expiresAtMs).toBeNull();
    });

    it('caps an unknown route, because unknown may be relayed', () => {
      const { service } = createService();

      const lease = service.resolveViewerLease({
        route: 'unknown',
        quality: 'sd',
        nowMs: 1_000,
      });

      expect(lease.expiresAtMs).toBe(1_000 + 5 * 60 * 1_000);
    });

    it('caps every session issued on the cloud WHEP path, which is relayed by construction', async () => {
      // This gateway path proxies to the cloud MediaMTX, whose local WebRTC
      // addresses are pinned blank by a committed build gate, so it can never
      // offer a host candidate and every one of its sessions is relayed. The
      // cap therefore has to appear here, or the only mobile live path in the
      // product is the one path that is never capped.
      const { service } = createService();
      jest.spyOn(Date, 'now').mockReturnValue(1_000);

      const result = await service.issueWhepSession(
        'kgf',
        user,
        undefined,
        'camera-1',
      );

      expect(result.viewerLease).toEqual({
        expiresAtMs: 1_000 + 5 * 60 * 1_000,
      });
    });
  });
});
