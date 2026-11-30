import { ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { LiveService } from './live.service';
import { MobileLiveService } from '../mobile/mobile-live.service';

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
  it('resolves exact connector scope from the fresh camera grant and excludes unrelated owner fields', async () => {
    const target = { agentId: 'agent', cameraId: 'cam', resourceId: 'canonical' };
    const peer = { ready: true, running: true, reportedAt: 1000, signalingScope: 'camera' as const };
    const row = { id: target.resourceId, agentId: target.agentId, cameraId: target.cameraId, status: 'online',
      rtspUrl: 'rtsp://fixture.invalid', streamRuntime: { viewerPeer: peer, sdRunning: true } };
    const control = { identity: jest.fn(), project: jest.fn() };
    const service = new LiveService({} as never, undefined, control as never);
    const list = jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([row]);
    const user = baseUser();
    await expect(service.resolveConnectorCamera('demo', user, undefined, target)).resolves.toEqual({
      id: row.id, agentId: row.agentId, cameraId: row.cameraId, status: 'online', streamRuntime: { viewerPeer: peer },
    });
    expect(list).toHaveBeenCalledWith('demo', user, undefined);
    expect(control.project).not.toHaveBeenCalled();
    list.mockResolvedValueOnce([{ ...row, status: 'offline' }]);
    control.project.mockResolvedValueOnce([row]);
    await expect(service.resolveConnectorCamera('demo', user, undefined, target)).resolves.toMatchObject({
      status: 'online',
    });
    expect(control.project).toHaveBeenCalledWith(undefined, [expect.objectContaining({ id: row.id, status: 'offline' })]);
    expect(control.project.mock.calls[0][1][0]).not.toHaveProperty('rtspUrl');
    list.mockResolvedValueOnce([]);
    await expect(service.resolveConnectorCamera('demo', user, undefined, target)).rejects.toBeInstanceOf(ForbiddenException);
    list.mockResolvedValueOnce([row, { ...row, id: 'other' }]);
    await expect(service.resolveConnectorCamera('demo', user, undefined, target)).rejects.toBeInstanceOf(ForbiddenException);
  });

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

  it('uses current scoped registry membership for viewing leases without loading stream telemetry', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const service = createService();
    const camera = { id: 'canonical', agentId: 'agent', cameraId: 'cam' };
    const send = jest.fn().mockReturnValue(of({ items: [camera] }));
    (service as any).topologyClient = { send };
    const listLive = jest.spyOn(service, 'listAuthorizedCameras');
    const user = baseUser();
    const sourceIp = '198.51.100.10';
    const target = { agentId: 'agent', cameraId: 'cam' };

    await expect(service.authorizeStreamAccess('demo', user, sourceIp, target, 'registry'))
      .resolves.toMatchObject({ camera });
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.registry' }, {
      tenantId: 'demo',
      internalToken: 'test-token',
      authContext: {
        principalType: 'user', principalIds: ['user-sub'],
        permissionId: 'camera.streams.read', sourceIp,
      },
    });
    await expect(service.authorizeStreamAccess('demo', user, sourceIp, { ...target, agentId: 'wrong' }, 'registry'))
      .rejects.toBeInstanceOf(ForbiddenException);
    send.mockReturnValueOnce(of({ items: [] }));
    await expect(service.authorizeStreamAccess('demo', user, sourceIp, target, 'registry'))
      .rejects.toBeInstanceOf(ForbiddenException);
    send.mockReturnValueOnce(throwError(() => new Error('owner unavailable')));
    await expect(service.authorizeStreamAccess('demo', user, sourceIp, target, 'registry'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(listLive).not.toHaveBeenCalled();
  });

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

  it('removes upstream RTSP credentials from legacy, paged and mobile inventory even if projection reintroduces them', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const secret = 'rtsp://fake-user:fake-pass@fixture.invalid/source';
    const row = { id: 'registry-a', agentId: 'agent-a', cameraId: 'camera-a', name: 'Entrance', status: 'online', rtspUrl: secret };
    const project = jest.fn(async (_identity: unknown, cameras: Array<Record<string, unknown>>) =>
      cameras.map(camera => ({ ...camera, rtspUrl: secret })));
    const control = { identity: jest.fn().mockReturnValue({ tenantId: 'demo', ownerSubject: 'user-sub', principalType: 'user' }), project };
    const service = new LiveService({} as never, undefined, control as never);
    jest.spyOn(service, 'listAuthorizedCameras').mockResolvedValue([row]);
    (service as any).alertsClient = { send: jest.fn(() => of({ data: [row] })) };
    (service as any).topologyClient = { send: jest.fn(() => of({ data: [] })) };
    (service as any).incidentsClient = { send: jest.fn(() => of({ counts: [] })) };
    const legacy = await service.listCameras('demo', baseUser(), undefined, { includeIncidentCounts: false });
    const page = await service.listCameraPage('demo', baseUser(), undefined, { limit: 10, includeIncidentCounts: false });
    const mobile = await new MobileLiveService(service, {} as never, {} as never).listCameras('demo', baseUser(), undefined);
    expect(legacy[0]).toMatchObject({ id: 'registry-a', name: 'Entrance' });
    expect(page.data[0]).toMatchObject({ id: 'registry-a', name: 'Entrance' });
    expect((service as any).alertsClient.send).toHaveBeenCalledWith({ cmd: 'live.cameras' }, expect.objectContaining({
      tenantId: 'demo', page: { limit: 10 }, authContext: expect.objectContaining({ permissionId: 'camera.streams.read' }),
    }));
    expect(mobile[0]).toMatchObject({ identity: { resourceId: 'registry-a', cameraId: 'camera-a' } });
    expect(JSON.stringify({ legacy, page, mobile })).not.toContain(secret);
    expect(legacy[0]).not.toHaveProperty('rtspUrl');
    expect(page.data[0]).not.toHaveProperty('rtspUrl');
    for (const [, cameras] of project.mock.calls) expect(cameras[0]).not.toHaveProperty('rtspUrl');
    const noControl = new LiveService({} as never);
    jest.spyOn(noControl, 'listAuthorizedCameras').mockResolvedValue([row]);
    const direct = await noControl.listCameras('demo', baseUser(), undefined, { includeIncidentCounts: false });
    expect(direct[0]).toMatchObject({ id: 'registry-a', name: 'Entrance' });
    expect(direct[0]).not.toHaveProperty('rtspUrl');
    expect(JSON.stringify(direct)).not.toContain(secret);
    expect(row.rtspUrl).toBe(secret);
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

  it('forwards each page and preserves sparse continuation without a full-list fallback', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const service = createService();
    const send = jest.fn().mockReturnValueOnce(of({ data: [], nextCursor: 'next' }))
      .mockReturnValueOnce(of({ data: [{ id: 'last' }] }))
      .mockReturnValueOnce(of([]));
    (service as any).alertsClient = { send };
    const filters = { siteId: 'site-a', includeIncidentCounts: false, limit: 1000 };
    const first = await service.listCameraPage('demo', baseUser(), undefined, filters);
    expect(first).toEqual({ data: [], nextCursor: 'next' });
    expect((await service.listCameraPage('demo', baseUser(), undefined, { ...filters, cursor: first.nextCursor })).data)
      .toEqual([{ id: 'last', activeIncidentCountToday: null }]);
    expect(send).toHaveBeenLastCalledWith({ cmd: 'live.cameras' }, expect.objectContaining({
      tenantId: 'demo', siteId: 'site-a', page: { limit: 1000, cursor: 'next' },
      authContext: expect.objectContaining({ permissionId: 'camera.streams.read' }),
    }));
    await expect(service.listCameraPage('demo', baseUser(), undefined, filters)).rejects.toThrow('page unavailable');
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
