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
  it('binds viewer admission to canonical camera and denies machine identities', async () => {
    const issuer = {
      issueViewerPeerTicket: jest.fn().mockResolvedValue({ ticket: 'signed' }),
    };
    const service = new LiveService(issuer as never);
    jest
      .spyOn(service, 'listAuthorizedCameras')
      .mockResolvedValue([
        { id: 'canonical', agentId: 'agent', cameraId: 'cam' },
      ] as never);
    const target = {
      agentId: 'agent',
      cameraId: 'cam',
      resourceId: 'canonical',
      sessionId: 'session',
    };
    await expect(
      service.issueViewerPeerAccess('demo', baseUser(), undefined, target),
    ).resolves.toEqual({
      ticket: 'signed',
      target: { agentId: 'agent', cameraId: 'cam', resourceId: 'canonical' },
    });
    expect(issuer.issueViewerPeerTicket).toHaveBeenCalledWith({
      ...target,
      tenantId: 'demo',
      subject: 'user-sub',
    });
    await expect(
      service.issueViewerPeerAccess('demo', baseUser(), undefined, {
        ...target,
        resourceId: 'other',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.issueViewerPeerAccess(
        'demo',
        baseUser({ principalType: 'client' }),
        undefined,
        target,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(issuer.issueViewerPeerTicket).toHaveBeenCalledTimes(1);
  });

  function createService() {
    return new LiveService({
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    } as never);
  }

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('returns a stable client subject and confirms access to a bound camera', async () => {
    const service = createService();
    const listSpy = jest
      .spyOn(service, 'listAuthorizedCameras')
      .mockResolvedValue([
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
        sid: 'parent-session',
        jti: 'parent-token',
        raw: { authorizationRevision: 9 },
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
    const listSpy = jest.spyOn(service, 'listAuthorizedCameras');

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
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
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

  it('authorizes from topology without consulting readiness', async () => {
    const readiness = {
      readiness: jest.fn().mockRejectedValue(new Error('offline')),
    };
    const service = new LiveService(
      { issueReadTicket: jest.fn() } as never,
      undefined,
      readiness as never,
    );
    jest
      .spyOn(service, 'listAuthorizedCameras')
      .mockResolvedValue([
        { agentId: 'agent-1', cameraId: 'camera-1' },
      ] as never);

    await expect(
      service.authorizeStreamAccess('demo', baseUser(), undefined, {
        agentId: 'agent-1',
        cameraId: 'camera-1',
      }),
    ).resolves.toMatchObject({ agentId: 'agent-1', cameraId: 'camera-1' });
    expect(readiness.readiness).not.toHaveBeenCalled();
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
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    ] as never);
    jest
      .spyOn(service, 'listAuthoritativeStreamPolicies')
      .mockResolvedValue([
        { id: 'agent-1-camera-1', streamPolicy: { aiHdEnabled: true } },
      ]);

    const result = await service.issueRtspReadAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
        sid: 'parent-session',
        jti: 'parent-token',
        raw: { authorizationRevision: 9 },
      }),
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        protocol: 'rtsp',
      },
    );

    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        subject: 'ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service', 'ai-service'],
        parentSid: 'parent-session',
        parentJti: 'parent-token',
        authorizationRevision: 9,
        protocol: 'rtsp',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
      }),
    );
    expect(rtspAuth.issueReadTicket.mock.calls[0][0]).not.toHaveProperty(
      'readerQuota',
    );
    expect(rtspAuth.issueReadTicket.mock.calls[0][0]).not.toHaveProperty(
      'directFeed',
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
      protocol: 'rtsp',
    });
  });

  it('takes the cloud path when the authority has not flipped the camera to direct', async () => {
    const rtspAuth = { issueReadTicket: jest.fn().mockResolvedValue({}) };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamRuntime: {
          directFeed: { running: true, bindHost: '100.64.0.9', rtspPort: 8555 },
        },
      },
    ] as never);
    jest
      .spyOn(service, 'listAuthoritativeStreamPolicies')
      .mockResolvedValue([
        { id: 'agent-1-camera-1', streamPolicy: { aiHdDelivery: 'cloud' } },
      ]);

    await service.issueRtspReadAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service'],
      }),
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        protocol: 'rtsp',
      },
    );

    expect(rtspAuth.issueReadTicket.mock.calls[0][0]).not.toHaveProperty(
      'directFeed',
    );
  });

  it('does not read the policy authority for a non-ai variant', async () => {
    const rtspAuth = { issueReadTicket: jest.fn().mockResolvedValue({}) };
    const service = new LiveService(rtspAuth as never);
    jest
      .spyOn(service, 'listAuthorizedCameras')
      .mockResolvedValue([
        { id: 'agent-1-camera-1', agentId: 'agent-1', cameraId: 'camera-1' },
      ] as never);
    const policies = jest
      .spyOn(service, 'listAuthoritativeStreamPolicies')
      .mockResolvedValue([]);

    await service.issueRtspReadAccess('demo', baseUser(), '203.0.113.10', {
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      protocol: 'rtsp',
    });

    expect(policies).not.toHaveBeenCalled();
  });

  it('hands the ticket minter the direct listener a direct-delivery camera reports', async () => {
    const rtspAuth = {
      issueReadTicket: jest.fn().mockResolvedValue({
        token: 'signed-ticket',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        readUrl:
          'rtsp://100.64.0.9:8555/tenants/demo/agents/agent-1/camera-1/hd_ai',
        baseUrl: 'rtsp://100.64.0.9:8555',
        username: 'jwt',
        password: 'signed-ticket',
        delivery: 'direct',
        expiresAt: '2026-03-26T00:00:00.000Z',
        expiresInSec: 30,
      }),
    };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streamRuntime: {
          directFeed: { running: true, bindHost: '100.64.0.9', rtspPort: 8555 },
        },
      },
    ] as never);
    jest
      .spyOn(service, 'listAuthoritativeStreamPolicies')
      .mockResolvedValue([
        { cameraId: 'camera-1', streamPolicy: { aiHdDelivery: 'direct' } },
      ]);

    const result = await service.issueRtspReadAccess(
      'demo',
      baseUser({
        sub: 'service-account-ai-service',
        principalType: 'client',
        principalIds: ['service-account-ai-service'],
      }),
      '203.0.113.10',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        protocol: 'rtsp',
      },
    );

    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        directFeed: {
          delivery: 'direct',
          running: true,
          bindHost: '100.64.0.9',
          rtspPort: 8555,
        },
      }),
    );
    expect(result).toMatchObject({
      delivery: 'direct',
      rtspUrl:
        'rtsp://100.64.0.9:8555/tenants/demo/agents/agent-1/camera-1/hd_ai',
    });
  });

  it.each(['sd', 'hd_ai'] as const)('resolves a registry ID to the source alias for %s tickets', async (variant) => {
    const rtspAuth = { issueReadTicket: jest.fn().mockResolvedValue({}) };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      { id: 'agent-1-camera-1', agentId: 'agent-1', cameraId: 'camera-1' },
    ] as never);
    jest.spyOn(service, 'listAuthoritativeStreamPolicies').mockResolvedValue([
      { id: 'agent-1-camera-1', streamPolicy: { aiHdEnabled: true, aiHdDelivery: 'cloud' } },
    ]);
    const user = baseUser({ principalType: 'client', sub: 'ai' });
    await service.issueRtspReadAccess('demo', user, undefined, {
      agentId: 'agent-1', cameraId: 'agent-1-camera-1', variant, protocol: 'rtsp',
    });
    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'agent-1', cameraId: 'camera-1', path: `tenants/demo/agents/agent-1/camera-1/${variant}`,
    }));
    rtspAuth.issueReadTicket.mockClear();
    await expect(service.issueRtspReadAccess('demo', user, undefined, {
      agentId: 'wrong-agent', cameraId: 'agent-1-camera-1', variant, protocol: 'rtsp',
    })).rejects.toBeInstanceOf(ForbiddenException);
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it('refuses an authorized registry row without source identity rather than signing its registry name', async () => {
    const rtspAuth = { issueReadTicket: jest.fn() };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      { id: 'registered', agentId: 'agent-1' },
    ] as never);
    await expect(service.issueRtspReadAccess('demo', baseUser(), undefined, {
      agentId: 'agent-1', cameraId: 'registered', variant: 'sd', protocol: 'rtsp',
    })).rejects.toThrow('camera source identity unavailable');
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it('does not issue a scoped RTSP ticket when a service client requests an unbound camera', async () => {
    const rtspAuth = {
      issueReadTicket: jest.fn(),
      listReadyPublishPaths: jest.fn().mockResolvedValue(new Set()),
    };
    const service = new LiveService(rtspAuth as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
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
          protocol: 'rtsp',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it('passes authorized inventory and caller identity to the signaling projection owner', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const ownerProjection = [
      {
        id: 'owner-projected-camera',
        status: 'online',
        streams: { sd: 'owner/path' },
        streamCapabilities: { sd: { preferredPlayback: 'owner-policy' } },
      },
    ];
    const liveControl = {
      identity: jest.fn().mockReturnValue({
        tenantId: 'demo',
        ownerSubject: 'user-sub',
        principalType: 'user',
      }),
      project: jest.fn().mockResolvedValue(ownerProjection),
    };
    const service = new LiveService(
      { issueReadTicket: jest.fn() } as never,
      undefined,
      liveControl as never,
    );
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
    (service as any).topologyClient = {
      send: jest.fn(() => of({ data: [] })),
    };
    (service as any).incidentsClient = {
      send: jest.fn(() => of({ counts: [] })),
    };

    await expect(
      service.listCameras('demo', baseUser(), '203.0.113.10'),
    ).resolves.toEqual([
      { ...ownerProjection[0], activeIncidentCountToday: null },
    ]);
    expect(liveControl.identity).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'user-sub' }),
    );
    expect(liveControl.project).toHaveBeenCalledWith(
      {
        tenantId: 'demo',
        ownerSubject: 'user-sub',
        principalType: 'user',
      },
      [
        {
          id: 'full_screen_cinemas_ground-Gate-cam-01',
          agentId: 'full_screen_cinemas_ground',
          cameraId: 'Gate-cam-01',
          status: 'offline',
        },
      ],
    );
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

  it('pages fresh authorized camera identities without crossing tenant or site scope', async () => {
    const service = createService();
    const rows = Array.from({ length: 1001 }, (_, i) => ({ id: `camera-${String(i).padStart(4, '0')}` }));
    const authorized = jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([...rows].reverse() as never);
    const filters = { siteId: 'site-a', includeIncidentCounts: false };
    const first = await service.listCameraPage('demo', baseUser(), undefined, filters);
    expect(first.data).toHaveLength(1000);
    expect(first.data[0].id).toBe('camera-0000');
    expect(first.data[999].id).toBe('camera-0999');
    expect(first.nextCursor).toBeDefined();
    const second = await service.listCameraPage('demo', baseUser(), undefined, { ...filters, cursor: first.nextCursor });
    expect(second.data.map((row) => row.id)).toEqual(['camera-1000']);
    expect(second.nextCursor).toBeUndefined();
    authorized.mockResolvedValue(rows.slice(0, 1000) as never);
    expect((await service.listCameraPage('demo', baseUser(), undefined, { ...filters, cursor: first.nextCursor })).data).toEqual([]);
    expect(authorized).toHaveBeenCalledTimes(3);
    await expect(service.listCameraPage('other', baseUser(), undefined, { ...filters, cursor: first.nextCursor })).rejects.toThrow('cursor');
    await expect(service.listCameraPage('demo', baseUser(), undefined, { ...filters, siteId: 'site-b', cursor: first.nextCursor })).rejects.toThrow('cursor');
    await expect(service.listCameraPage('demo', baseUser(), undefined, { ...filters, cursor: '%%%'})).rejects.toThrow('cursor');
    authorized.mockResolvedValue(rows as never);
    await expect(service.listCameras('demo', baseUser(), undefined, filters)).rejects.toThrow('pagination');
  });

  it('fails closed on ambiguous camera identities and invalid page limits', async () => {
    const service = createService();
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([{ id: 'same' }, { id: 'same' }] as never);
    await expect(service.listCameraPage('demo', baseUser())).rejects.toThrow('identity');
    await expect(service.listCameraPage('demo', baseUser(), undefined, { limit: 1001 })).rejects.toThrow('limit');
  });

  it('returns useful inventory without waiting for incident badges when omitted', async () => {
    const service = createService();
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      { id: 'camera-a', cameraId: 'cam-a' },
    ] as never);
    const topologySend = jest.fn(() => { throw new Error('badge read must not start'); });
    (service as any).topologyClient = { send: topologySend };
    await expect(service.listCameras('demo', baseUser(), undefined, {
      includeIncidentCounts: false,
    })).resolves.toEqual([{ id: 'camera-a', cameraId: 'cam-a', activeIncidentCountToday: null }]);
    expect(topologySend).not.toHaveBeenCalled();
  });

  it('adds site-day active incident counts only to authorized camera rows', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const service = createService();
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([
      { id: 'camera-record-a', cameraId: 'cam-a', site: 'site-a' },
      { id: 'camera-record-b', cameraId: 'cam-b', site: 'site-b' },
    ] as never);
    const topologySend = jest.fn(() =>
      of({
        data: [
          {
            id: 'site-a',
            reportingTimePolicy: {
              ianaTimezone: 'Asia/Kolkata',
              businessDayStartsAt: '07:00',
            },
          },
          {
            id: 'site-b',
            reportingTimePolicy: {
              ianaTimezone: 'UTC',
              businessDayStartsAt: '00:00',
            },
          },
        ],
      }),
    );
    const countSend = jest.fn(() =>
      of({
        counts: [
          { cameraId: 'cam-a', count: 2 },
          { cameraId: 'cam-b', count: 0 },
        ],
      }),
    );
    (service as any).topologyClient = { send: topologySend };
    (service as any).incidentsClient = { send: countSend };
    (service as any).liveControl = {
      identity: jest.fn().mockReturnValue({ tenantId: 'demo' }),
      project: jest.fn((_identity: unknown, cameras: unknown[]) => cameras),
    };

    const cameras = await service.listCameras('demo', baseUser());

    expect(cameras).toEqual([
      {
        id: 'camera-record-a',
        cameraId: 'cam-a',
        site: 'site-a',
        activeIncidentCountToday: 2,
      },
      {
        id: 'camera-record-b',
        cameraId: 'cam-b',
        site: 'site-b',
        activeIncidentCountToday: 0,
      },
    ]);
    expect(countSend).toHaveBeenCalledWith(
      { cmd: 'alerts.incidents.camera_counts' },
      expect.objectContaining({
        tenantId: 'demo',
        cameraDays: expect.arrayContaining([
          expect.objectContaining({ cameraId: 'cam-a' }),
          expect.objectContaining({ cameraId: 'cam-b' }),
        ]),
      }),
    );
    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'sites.list' },
      expect.objectContaining({ tenantId: 'demo' }),
    );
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
