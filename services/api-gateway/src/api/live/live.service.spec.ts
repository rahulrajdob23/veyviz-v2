import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { of } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { LiveService } from './live.service';

function baseUser(input?: Partial<RequestUser>): RequestUser {
  return {
    sub: input?.sub ?? 'user-sub',
    principalType: input?.principalType ?? 'user',
    tenantId: input?.tenantId ?? 'demo',
    roles: input?.roles ?? ['viewer'],
    permissions: input?.permissions ?? [],
    principalIds: input?.principalIds,
    email: input?.email,
    sid: input?.sid,
    jti: input?.jti,
    raw: input?.raw ?? {},
  };
}

describe('LiveService authorizeStreamAccess', () => {
  function createService() {
    return new LiveService({
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    } as never);
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns a stable client subject and confirms access to a bound camera', async () => {
    const service = createService();
    const listSpy = jest.spyOn(service, 'listCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    ] as never);

    const result = await service.authorizeStreamAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
      }),
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    );

    expect(listSpy).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({
        principalType: 'client',
      }),
      '203.0.113.10',
    );
    expect(result).toMatchObject({
      subject: 'ai-service',
      tenantId: 'demo',
      principalType: 'client',
      principalIds: ['service-account-ai-service', 'ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
  });

  it('returns normalized caller context without fetching cameras when no target is provided', async () => {
    const service = createService();
    const listSpy = jest.spyOn(service, 'listCameras');

    const result = await service.authorizeStreamAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
      }),
    );

    expect(listSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      subject: 'ai-service',
      tenantId: 'demo',
      principalType: 'client',
      principalIds: ['service-account-ai-service', 'ai-service'],
    });
  });

  it('rejects a camera that is not returned from the accessible camera set', async () => {
    const service = createService();
    jest.spyOn(service, 'listCameras').mockResolvedValue([
      {
        id: 'agent-2-camera-2',
        agentId: 'agent-2',
        cameraId: 'camera-2',
      },
    ] as never);

    await expect(
      service.authorizeStreamAccess('demo', baseUser(), undefined, {
        agentId: 'agent-1',
        cameraId: 'camera-1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects missing user context', async () => {
    const service = createService();

    await expect(
      service.authorizeStreamAccess('demo', undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('issues a scoped RTSP access ticket after authorizing the camera', async () => {
    const rtspAuth = {
      issueReadTicket: jest.fn().mockResolvedValue({
        token: 'signed-ticket',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        readUrl:
          'rtsp://hub.tailnet.ts.net:8554/tenants/demo/agents/agent-1/camera-1/hd_ai',
        baseUrl: 'rtsp://hub.tailnet.ts.net:8554',
        username: 'jwt',
        password: 'signed-ticket',
        expiresAt: '2026-03-26T00:00:00.000Z',
        expiresInSec: 60,
      }),
    };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    ] as never);

    const result = await service.issueRtspReadAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
      }),
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
      },
    );

    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        subject: 'ai-service',
        principalType: 'client',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
      }),
    );
    expect(result).toMatchObject({
      transport: 'rtsp',
      networkScope: 'private',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
      baseUrl: 'rtsp://hub.tailnet.ts.net:8554',
      rtspUrl:
        'rtsp://hub.tailnet.ts.net:8554/tenants/demo/agents/agent-1/camera-1/hd_ai',
      username: 'jwt',
      password: 'signed-ticket',
    });
  });

  it('does not issue a scoped RTSP ticket when a service client requests an unbound camera', async () => {
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    ] as never);

    await expect(
      service.issueRtspReadAccess(
        'demo',
        baseUser({
          sub: 'service-account-ai-service',
          principalType: 'client',
          principalIds: ['service-account-ai-service', 'ai-service'],
        }),
        '203.0.113.10',
        {
          agentId: 'agent-2',
          cameraId: 'camera-2',
          variant: 'hd_ai',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it('marks a camera online when MediaMTX reports a ready SD publish path', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest
        .fn()
        .mockResolvedValue(
          new Set([
            'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-01/sd',
          ]),
        ),
      listReadyPublishPathDetails: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-01/sd',
              { tracks: ['H265'] },
            ],
          ]),
        ),
    };
    const service = new LiveService(rtspAuth as never);
    const send = jest.fn(() =>
      of([
        {
          id: 'full_screen_cinemas_ground-Gate-cam-01',
          agentId: 'full_screen_cinemas_ground',
          cameraId: 'Gate-cam-01',
          status: 'offline',
        },
      ]),
    );

    (service as any).alertsClient = { send };

    await expect(
      service.listCameras('demo', baseUser(), '203.0.113.10'),
    ).resolves.toEqual([
      {
        id: 'full_screen_cinemas_ground-Gate-cam-01',
        agentId: 'full_screen_cinemas_ground',
        cameraId: 'Gate-cam-01',
        status: 'online',
        streams: {
          sd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-01/sd',
          hd: '',
        },
        streamCapabilities: {
          sd: {
            codec: 'h265',
            ready: true,
            browserPlayable: false,
            preferredPlayback: 'whep',
            fallbackPlayback: 'mqtt_jpeg',
            requiresPlaybackProbe: true,
          },
        },
      },
    ]);
  });

  it('forwards selected siteId when listing live cameras', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    };
    const service = new LiveService(rtspAuth as never);
    const send = jest.fn(() => of([]));

    (service as any).alertsClient = { send };

    await expect(
      (service.listCameras as any)('demo', baseUser(), '203.0.113.10', {
        siteId: 'site-a',
      }),
    ).resolves.toEqual([]);

    expect(send).toHaveBeenCalledWith(
      { cmd: 'live.cameras' },
      expect.objectContaining({
        tenantId: 'demo',
        siteId: 'site-a',
        authContext: expect.objectContaining({
          principalIds: ['user-sub'],
          permissionId: 'camera.streams.read',
          sourceIp: '203.0.113.10',
        }),
      }),
    );
  });

  it('advertises the HD path only after MediaMTX marks hd_hevc ready', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest
        .fn()
        .mockResolvedValue(
          new Set([
            'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/sd',
            'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/hd_hevc',
          ]),
        ),
    };
    const service = new LiveService(rtspAuth as never);
    const send = jest.fn(() =>
      of([
        {
          id: 'full_screen_cinemas_ground-Gate-cam-02',
          agentId: 'full_screen_cinemas_ground',
          cameraId: 'Gate-cam-02',
          status: 'offline',
          streams: {
            sd: '',
            hd: '',
          },
        },
      ]),
    );

    (service as any).alertsClient = { send };

    await expect(
      service.listCameras('demo', baseUser(), '203.0.113.10'),
    ).resolves.toEqual([
      {
        id: 'full_screen_cinemas_ground-Gate-cam-02',
        agentId: 'full_screen_cinemas_ground',
        cameraId: 'Gate-cam-02',
        status: 'online',
        streams: {
          sd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/sd',
          hd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/hd_hevc',
        },
      },
    ]);
  });

  it('does not leak a stale HD path before MediaMTX marks hd_hevc ready', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest
        .fn()
        .mockResolvedValue(
          new Set([
            'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/sd',
          ]),
        ),
    };
    const service = new LiveService(rtspAuth as never);
    const send = jest.fn(() =>
      of([
        {
          id: 'full_screen_cinemas_ground-Gate-cam-02',
          agentId: 'full_screen_cinemas_ground',
          cameraId: 'Gate-cam-02',
          status: 'offline',
          streams: {
            sd: '',
            hd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/hd_hevc',
          },
        },
      ]),
    );

    (service as any).alertsClient = { send };

    await expect(
      service.listCameras('demo', baseUser(), '203.0.113.10'),
    ).resolves.toEqual([
      {
        id: 'full_screen_cinemas_ground-Gate-cam-02',
        agentId: 'full_screen_cinemas_ground',
        cameraId: 'Gate-cam-02',
        status: 'online',
        streams: {
          sd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/sd',
          hd: '',
        },
      },
    ]);
  });
});

describe('LiveService requestHdForward', () => {
  function createService() {
    return new LiveService({
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    } as never);
  }

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.LIVE_HD_MAX_TTL_SEC;
  });

  it('clamps oversized HD TTL values before forwarding to mqtt-bridge', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.LIVE_HD_MAX_TTL_SEC = '300';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.requestHdForward(
        {
          agentId: 'agent-1',
          cameraId: 'camera-1',
          hdForward: true,
          ttlSec: 3600,
          reason: 'viewer_live',
        },
        'demo',
      ),
    ).resolves.toEqual({ ok: true });

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      tenantId: 'demo',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      hdForward: true,
      ttlSec: 300,
      reason: 'viewer_live',
    });
  });

  it('forces disable requests to send ttlSec=0', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const service = createService();

    await expect(
      service.requestHdForward(
        {
          agentId: 'agent-1',
          cameraId: 'camera-1',
          hdForward: false,
          reason: 'viewer_live',
        },
        'demo',
      ),
    ).resolves.toEqual({ ok: true });

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      tenantId: 'demo',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      hdForward: false,
      ttlSec: 0,
      reason: 'viewer_live',
    });
  });
});

describe('LiveService requestPtz', () => {
  function createService(allowedCameraIds: string[]) {
    const resolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(allowedCameraIds),
    };
    const service = new LiveService(
      {
        issueReadTicket: jest.fn(),
        listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
      } as never,
      resolver as never,
    );
    return { service, resolver };
  }

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('checks camera.ptz.control for the target camera before publishing to mqtt-bridge', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const { service, resolver } = createService(['agent-1-camera-1']);

    await expect(
      service.requestPtz(
        {
          agentId: 'agent-1',
          camId: 'camera-1',
          action: 'left',
        },
        'demo',
        baseUser({ roles: ['admin'] }),
        '203.0.113.10',
      ),
    ).resolves.toEqual({ ok: true });

    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'demo',
      'user',
      ['user-sub'],
      'camera.ptz.control',
      '203.0.113.10',
    );
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      tenantId: 'demo',
      agentId: 'agent-1',
      camId: 'camera-1',
      action: 'left',
    });
  });

  it('rejects PTZ commands for cameras outside the resolved scope before bridge publish', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const { service } = createService(['agent-2-camera-2']);

    await expect(
      service.requestPtz(
        {
          agentId: 'agent-1',
          camId: 'camera-1',
          action: 'left',
        },
        'demo',
        baseUser({ roles: ['admin'] }),
        '203.0.113.10',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
