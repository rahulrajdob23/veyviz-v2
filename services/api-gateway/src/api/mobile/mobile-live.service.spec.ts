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

const MANAGED_ENV_KEYS = [
  'LIVE_VIEWER_DELIVERY_POLICY',
  'MEDIA_MTX_WHEP_BASE',
  'MEDIA_MTX_CONTROL_API_BASE',
  'MOBILE_LIVE_SIGNALING_PUBLIC_URL',
  'TURN_EXTERNAL_IP',
  'TURN_STATIC_AUTH_SECRET',
  'TURN_STATIC_AUTH_SECRET_FILE',
  'TURN_USER',
  'TURN_PASS',
  'TURN_PASS_FILE',
  'APP_HOST',
] as const;

describe('MobileLiveService', () => {
  const originalEnv = Object.fromEntries(
    MANAGED_ENV_KEYS.map((key) => [key, process.env[key]]),
  );

  beforeEach(() => {
    for (const key of MANAGED_ENV_KEYS) delete process.env[key];
    process.env.MEDIA_MTX_WHEP_BASE = 'http://mediamtx:8889';
    process.env.MEDIA_MTX_CONTROL_API_BASE = 'http://mediamtx:9997';
    process.env.MOBILE_LIVE_SIGNALING_PUBLIC_URL =
      'wss://hub.veyviz.com/ws/live';
    process.env.TURN_EXTERNAL_IP = '34.14.194.77';
    process.env.TURN_STATIC_AUTH_SECRET = 'turn-secret';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    for (const key of MANAGED_ENV_KEYS) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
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

  it('negotiates detailed health without breaking strict legacy mobile contracts', async () => {
    const {service,live}=createService();
    live.listCameras.mockResolvedValue([{id:'r',agentId:'a',cameraId:'c',name:'Camera',status:'online',healthState:'idle'}] as never);
    const legacy=await service.listCameras('kgf',user,undefined);
    expect(legacy[0]).not.toHaveProperty('healthState');
    const current=await service.listCameras('kgf',user,undefined,undefined,true);
    expect(current[0]).toEqual(expect.objectContaining({healthState:'idle',capabilities:expect.objectContaining({live:true})}));
  });

  it('requires separate frame opt-in even for installed detailed-health clients', async () => {
    const { service, live } = createService();
    const lastFrameAt = '2026-07-20T10:00:00.123Z';
    live.listCameras.mockResolvedValue([{ id: 'r', agentId: 'a', cameraId: 'c', name: 'Camera',
      status: 'offline', healthState: 'offline', lastFrameAt }] as never);
    const legacy = await service.listCameras('kgf', user, undefined, undefined, true);
    expect(legacy[0]).not.toHaveProperty('lastFrameAt');
    expect(Object.keys(legacy[0]).sort()).toEqual([
      'availability', 'capabilities', 'freshness', 'healthState', 'identity', 'location', 'sourceStatus',
    ]);
    const current = await service.listCameras('kgf', user, '203.0.113.10', 'site-1', true, true);
    expect(current[0]).toMatchObject({ identity: { resourceId: 'r', cameraId: 'c', agentId: 'a' },
      sourceStatus: 'offline', lastFrameAt });
    expect(live.listCameras).toHaveBeenLastCalledWith('kgf', user, '203.0.113.10', { siteId: 'site-1' });
  });

  it.each([undefined, null])('omits legacy owner receipt %p even after opt-in', async (lastFrameAt) => {
    const { service, live } = createService();
    live.listCameras.mockResolvedValue([{ id: 'r', agentId: 'a', cameraId: 'c', name: 'Camera', lastFrameAt }] as never);
    const rows = await service.listCameras('kgf', user, undefined, undefined, true, true);
    expect(rows[0]).not.toHaveProperty('lastFrameAt');
  });

  it.each(['invalid', '2026-02-30T10:00:00.000Z', '2026-07-20T10:00:00Z'])(
    'rejects malformed owner receipt %p at the opted-in mobile boundary', async (lastFrameAt) => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([{ id: 'r', agentId: 'a', cameraId: 'c', name: 'Camera', lastFrameAt }] as never);
      await expect(service.listCameras('kgf', user, undefined, undefined, true, true)).rejects.toThrow();
    },
  );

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
      viewerLease: {
        expiresAtMs: expect.any(Number),
        maxDurationMs: 5 * 60 * 1_000,
      },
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
        maxDurationMs: 5 * 60 * 1_000,
      });
    });
  });

  // The half that was missing: the number above was reported and nothing acted
  // on it. These pin that the server ENDS the session, that it ends exactly one
  // viewer's session, and that the phone can tell "your relay time is up" from
  // "the stream broke".
  describe('relay session cap enforcement', () => {
    const SESSION_ID = '11111111-2222-4333-8444-555555555555';
    const SESSION_PATH = `tenants/kgf/agents/agent-1/camera-1/sd/whep/${SESSION_ID}`;

    async function createRelaySession(service: MobileLiveService) {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response('v=0\r\n', {
          status: 201,
          headers: { location: `http://mediamtx:8889/${SESSION_PATH}` },
        }),
      );
      await service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/kgf/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST', body: Buffer.from('v=0\r\n') },
      );
      fetchSpy.mockClear();
      return fetchSpy;
    }

    it('ends exactly one viewer WebRTC session when the cap expires', async () => {
      // The scope assertion is the point. The last attempt at a viewer cap
      // gated a stream SINK the hub itself consumes, which would have taken the
      // camera dark for recording and AI. This kicks one WebRTC READER by the
      // id MediaMTX gave that one phone: no path, no publisher, no other
      // viewer of the same camera is addressed.
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);
      fetchSpy.mockResolvedValue(new Response(null, { status: 200 }));

      expect(fetchSpy).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(5 * 60 * 1_000);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const kickUrl = String(fetchSpy.mock.calls[0]?.[0]);
      expect(kickUrl).toBe(
        `http://mediamtx:9997/v3/webrtcsessions/kick/${SESSION_ID}`,
      );
      expect(kickUrl).not.toMatch(/rtspsessions|\/v3\/paths|\/v3\/config/);
      expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('POST');
    });

    it('does not end the session one tick early', async () => {
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);

      await jest.advanceTimersByTimeAsync(5 * 60 * 1_000 - 1);

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('tells the phone its relay time is up, not that the stream broke', async () => {
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);
      fetchSpy.mockResolvedValue(new Response(null, { status: 200 }));
      await jest.advanceTimersByTimeAsync(5 * 60 * 1_000);
      fetchSpy.mockClear();

      await expect(
        service.proxyWhep(
          'kgf',
          user,
          undefined,
          SESSION_PATH,
          'short-lived-media-ticket',
          { method: 'PATCH', body: Buffer.from('a=candidate\r\n') },
        ),
      ).rejects.toMatchObject({
        status: 410,
        message: expect.stringContaining('relay session time limit reached'),
      });
      // Refused here, so MediaMTX is never asked to keep the session alive.
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('answers a hang-up on an already ended session as done', async () => {
      // The phone tearing down a session the cap already ended is tidy-up, not
      // an error. Refusing it leaves the phone retrying a session that is gone.
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);
      fetchSpy.mockResolvedValue(new Response(null, { status: 200 }));
      await jest.advanceTimersByTimeAsync(5 * 60 * 1_000);
      fetchSpy.mockClear();

      const result = await service.proxyWhep(
        'kgf',
        user,
        undefined,
        SESSION_PATH,
        'short-lived-media-ticket',
        { method: 'DELETE' },
      );

      expect(result.status).toBe(204);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('stops the cap when the phone hangs up first', async () => {
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);
      fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));

      await service.proxyWhep(
        'kgf',
        user,
        undefined,
        SESSION_PATH,
        'short-lived-media-ticket',
        { method: 'DELETE' },
      );
      fetchSpy.mockClear();
      await jest.advanceTimersByTimeAsync(10 * 60 * 1_000);

      // Only the phone's own DELETE went upstream; no kick followed it.
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('caps only the session it created, leaving other viewers alone', async () => {
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = await createRelaySession(service);
      fetchSpy.mockResolvedValue(new Response(null, { status: 200 }));
      await jest.advanceTimersByTimeAsync(5 * 60 * 1_000);
      fetchSpy.mockClear();

      // A different phone on the same camera is untouched by the first one's
      // expiry: its own session id was never registered, so nothing refuses it.
      const other = `tenants/kgf/agents/agent-1/camera-1/sd/whep/99999999-2222-4333-8444-555555555555`;
      fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
      const result = await service.proxyWhep(
        'kgf',
        user,
        undefined,
        other,
        'short-lived-media-ticket',
        { method: 'PATCH' },
      );

      expect(result.status).toBe(204);
    });

    it('promises no cap it cannot enforce', async () => {
      // MediaMTX assigns the session id and answers 400 on /kick for anything
      // that is not a UUID. Registering an unkickable id would report a cap
      // that could never fire.
      jest.useFakeTimers();
      const { service } = createService();
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
        new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              'http://mediamtx:8889/tenants/kgf/agents/agent-1/camera-1/sd/whep/not-a-uuid',
          },
        }),
      );
      await service.proxyWhep(
        'kgf',
        user,
        undefined,
        'tenants/kgf/agents/agent-1/camera-1/sd/whep',
        'short-lived-media-ticket',
        { method: 'POST', body: Buffer.from('v=0\r\n') },
      );
      fetchSpy.mockClear();

      await jest.advanceTimersByTimeAsync(10 * 60 * 1_000);

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('connector peer discovery', () => {
    it.each([{ sd: ['p2p'] }, { sd: ['turn'] }, { sd: ['cloud'] }, { sd: ['p2p', 'cloud'] }])(
      'does not advertise legacy mixed-ICE peer when SD policy excludes a required route: %j', async ({ sd }) => {
        process.env.LIVE_VIEWER_DELIVERY_POLICY = JSON.stringify({
          revision: 2, peerAttemptMs: 3000, fallbackDelayMs: 0, startupDeadlineMs: 15000,
          variants: { sd, hd_source: ['p2p', 'cloud'] },
        });
        const { service, live } = createService();
        live.listCameras.mockResolvedValue([cameraRow({ running: true })]);
        const result = await service.resolveLivePeer('kgf', user, undefined, 'camera-1');
        expect(result.connector).toEqual({ available: false, reason: 'connector_policy_requires_explicit_route' });
        expect(live.listCameras).toHaveBeenCalledWith('kgf', user, undefined);
      },
    );

    it('keeps legacy peer discovery available when product policy permits both ICE routes', async () => {
      process.env.LIVE_VIEWER_DELIVERY_POLICY = JSON.stringify({
        revision: 3, peerAttemptMs: 3000, fallbackDelayMs: 0, startupDeadlineMs: 15000,
        variants: { sd: ['p2p', 'turn'], hd_source: ['p2p'] },
      });
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([cameraRow({ running: true })]);
      await expect(service.resolveLivePeer('kgf', user, undefined, 'camera-1'))
        .resolves.toMatchObject({ connector: { available: true } });
    });

    it('fails closed when the product viewer policy is invalid', async () => {
      process.env.LIVE_VIEWER_DELIVERY_POLICY = 'invalid-policy';
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([cameraRow({ running: true })]);
      await expect(service.resolveLivePeer('kgf', user, undefined, 'camera-1'))
        .rejects.toMatchObject({ status: 503, message: 'viewer delivery policy unavailable' });
    });
    it('does not advertise viewer P2P from AI listener readiness', async () => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([
        {
          id: 'registry-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
          streamRuntime: { directFeed: { running: true } },
        },
      ]);
      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).resolves.toMatchObject({
        connector: { available: false, reason: 'connector_not_reporting' },
      });
    });
    function cameraRow(directFeed?: Record<string, unknown>) {
      return {
        id: 'registry-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        name: 'Entrance',
        ...(directFeed
          ? {
              streamRuntime: {
                viewerPeer: {
                  ready: true,
                  reportedAt: Date.now(),
                  ...directFeed,
                },
              },
            }
          : {}),
      };
    }

    it('offers the camera own connector, in the room signalling computes', async () => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([
        cameraRow({
          running: true,
          bindHost: '100.83.4.11',
          rtspPort: 8554,
        }),
      ]);

      const result = await service.resolveLivePeer('kgf', user, undefined, {
        resourceId: 'registry-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
      });

      // Byte-identical to resolveConnectorPeer in the signalling service. A
      // room this gateway invents is a room no connector ever joins.
      expect(result.connector).toEqual({
        available: true,
        room: 'connector:kgf:registry-camera-1',
        signalingUrl: 'wss://hub.veyviz.com/ws/live',
      });
      // The connector's address is never on the wire: the phone is introduced,
      // it does not dial. Leaking it would disclose the customer's LAN.
      expect(JSON.stringify(result)).not.toMatch(/100\.83\.4\.11|:8554/);
    });

    it('refuses stale viewer readiness even when the listener last reported running', async () => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([
        cameraRow({ running: true, reportedAt: Date.now() - 46_000 }),
      ]);
      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).resolves.toMatchObject({
        connector: {
          available: false,
          reason: 'connector_listener_not_running',
        },
      });
    });

    it('says why there is no connector rather than returning a bare no', async () => {
      const { service, live } = createService();

      live.listCameras.mockResolvedValue([cameraRow()]);
      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).resolves.toMatchObject({
        connector: { available: false, reason: 'connector_not_reporting' },
      });

      live.listCameras.mockResolvedValue([cameraRow({ running: false })]);
      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).resolves.toMatchObject({
        connector: {
          available: false,
          reason: 'connector_listener_not_running',
        },
      });

      live.listCameras.mockResolvedValue([cameraRow({ running: true })]);
      delete process.env.MOBILE_LIVE_SIGNALING_PUBLIC_URL;
      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).resolves.toMatchObject({
        connector: { available: false, reason: 'signaling_not_configured' },
      });
    });

    it('refuses to advertise a room signalling would reject', async () => {
      // Gateway ids may carry a colon; signalling room names are colon
      // delimited and its authority refuses them. Advertising one anyway is a
      // stall the operator reads as a broken camera.
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([
        {
          id: 'registry-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera:1',
          streamRuntime: {
            viewerPeer: { running: true, ready: true, reportedAt: Date.now() },
          },
        },
      ]);

      const result = await service.resolveLivePeer(
        'kgf',
        user,
        undefined,
        'camera:1',
      );

      expect(result.connector).toEqual({
        available: false,
        reason: 'connector_room_id_unsupported',
      });
    });

    it('hands out our own STUN and TURN, never a public third party', async () => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([cameraRow({ running: true })]);

      const result = await service.resolveLivePeer(
        'kgf',
        user,
        undefined,
        'camera-1',
      );

      const urls = result.iceServers.flatMap((server) => server.urls);
      expect(urls).toContain('stun:34.14.194.77:3478');
      expect(urls).toContain('turn:34.14.194.77:3478?transport=udp');
      expect(urls).toContain('turn:34.14.194.77:3478?transport=tcp');
      expect(urls.some((url) => url.includes('google'))).toBe(false);
      expect(result.iceServers[1]).toMatchObject({
        username: expect.stringMatching(/^\d+:viewer-1$/),
        credential: expect.any(String),
      });
      expect(result.turnCredentialExpiresAt).toEqual(expect.any(Number));
      expect(result.relay).toEqual({ maxDurationMs: 5 * 60 * 1_000 });
    });

    it('fails loudly when the relay credentials are missing', async () => {
      // An empty ICE list is the silent no-video path this product has shipped
      // before: the phone fails several seconds later with a generic error that
      // reads as a bad customer network.
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([cameraRow({ running: true })]);
      delete process.env.TURN_STATIC_AUTH_SECRET;

      await expect(
        service.resolveLivePeer('kgf', user, undefined, 'camera-1'),
      ).rejects.toMatchObject({
        status: 503,
        message: expect.stringContaining('live relay credentials'),
      });
    });

    it('never resolves a camera outside the caller tenant inventory', async () => {
      const { service, live } = createService();
      live.listCameras.mockResolvedValue([]);

      await expect(
        service.resolveLivePeer('kgf', user, '203.0.113.10', 'other-camera'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(live.listCameras).toHaveBeenCalledWith(
        'kgf',
        user,
        '203.0.113.10',
      );
    });
  });
});

describe('mobile pre-media viewer demand', () => {
  it('resolves canonical target and does not request a compatibility transcode', async () => {
    const { service, sdH264Leases } = createService();
    await service.createViewerDemand('kgf', user, undefined, {cameraId:'camera-1',agentId:'agent-1',resourceId:'registry-camera-1',surfaceId:'mobile-live'}, 'viewer-request');
    expect(sdH264Leases.createLease).toHaveBeenCalledWith({cameraId:'camera-1',agentId:'agent-1',surfaceId:'mobile-live',idempotencyKey:'viewer-request'},'kgf',user,undefined,true);
    expect(sdH264Leases.waitForPlaybackReady).not.toHaveBeenCalled();
  });
  it('denies a forged canonical camera before lease creation', async () => {
    const { service, sdH264Leases } = createService();
    await expect(service.createViewerDemand('kgf',user,undefined,{cameraId:'camera-1',agentId:'agent-2',resourceId:'registry-camera-1'})).rejects.toThrow();
    expect(sdH264Leases.createLease).not.toHaveBeenCalled();
  });
});

describe('mobile P2P preparation', () => {
  it('does not allocate a compatibility publisher before a cloud route is chosen', async () => {
    const { service, sdH264Leases } = createService();
    await service.issueWhepSession('kgf',user,undefined,{cameraId:'camera-1', prepareOnly:true});
    expect(sdH264Leases.createLease).not.toHaveBeenCalled();
    expect(sdH264Leases.waitForPlaybackReady).not.toHaveBeenCalled();
  });
});
