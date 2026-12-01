import { InternalOrServiceClientMediaIngestGuard,consumeAlertIngestMode } from './internal-or-service-client-media-ingest.guard';

describe('InternalOrServiceClientMediaIngestGuard', () => {
  const originalInternalServiceToken = process.env.INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalServiceToken;
    jest.clearAllMocks();
  });

  function createContext(req: Record<string, unknown>) {
    return {
      switchToHttp: () => ({
        getRequest: () => req,
      }),
    };
  }

  it('classifies only the real guarded alert request for later canonical-camera admission',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='test-internal-token';const resolver={resolvePermissions:jest.fn(),resolveAllowedCameraIds:jest.fn()};const guard=new InternalOrServiceClientMediaIngestGuard(resolver as never);
    const client={path:'/api/media/alerts',headers:{'x-machine-ingress-kind':'service-client'},user:{sub:'client',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',permissions:['alerts.ingest.write']},body:{camera:{id:'short'}}};
    await expect(guard.canActivate(createContext(client) as never)).resolves.toBe(true);expect(consumeAlertIngestMode(client)).toEqual({kind:'client',tenantId:'tenant-a',principalId:'client'});expect(consumeAlertIngestMode(client)).toBeUndefined();expect(resolver.resolvePermissions).not.toHaveBeenCalled();
    const forged={...client,user:{...client.user,authnMethod:'bearer'}};await expect(guard.canActivate(createContext(forged) as never)).rejects.toThrow('alert_ingest_forbidden');expect(consumeAlertIngestMode(forged)).toBeUndefined();
    const mixed={...client,body:{camera:{id:'foreign'},registryId:'allowed'}};await expect(guard.canActivate(createContext(mixed) as never)).rejects.toThrow('alert_ingest_identity_conflict');expect(consumeAlertIngestMode(mixed)).toBeUndefined();
    const benign={...client,body:{camera:{id:'short'},unrelated:'ignored'}};await expect(guard.canActivate(createContext(benign) as never)).resolves.toBe(true);expect(consumeAlertIngestMode(benign)).toEqual({kind:'client',tenantId:'tenant-a',principalId:'client'});
    const internal={path:'/api/media/alerts',headers:{'x-internal-token':'test-internal-token'},body:{}};await expect(guard.canActivate(createContext(internal) as never)).resolves.toBe(true);expect(consumeAlertIngestMode(internal)).toEqual({kind:'trusted-internal'});expect(consumeAlertIngestMode({})).toBeUndefined();
  });

  it.each([
    ['/api/media/alerts/upload-url', 'alerts.ingest.write'],
    ['/ingest-api/api/media/recordings/upload-url', 'recordings.ingest.write'],
    ['/api/media/recordings', 'recordings.ingest.write'],
    ['/api/lpr/snapshot-uploads', 'lpr.recognitions.ingest'],
    ['/ingest-api/api/lpr/recognitions', 'lpr.recognitions.ingest'],
  ])('binds machine media capture to fresh permission and the exact canonical camera: %s', async (path, permission) => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue([permission]), resolveAllowedCameraIds: jest.fn().mockResolvedValue(['canonical-camera']) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    const request = { path, headers: {}, ip: '10.1.2.3', body: { camera: { id: 'canonical-camera' }, floor: { id: 'agent' } },
      user: { sub: 'worker', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls', permissions: [permission], principalIds: ['foreign-client'] } };
    await expect(guard.canActivate(createContext(request) as never)).resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'client', 'worker', { cameraId: 'canonical-camera', sourceIp: '10.1.2.3' }, undefined, { operation: 'mutation' });
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'client', ['worker'], permission, '10.1.2.3', undefined, { operation: 'mutation' });
    resolver.resolvePermissions.mockResolvedValueOnce([]);
    await expect(guard.canActivate(createContext(request) as never)).rejects.toThrow('service client media permission denied');
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(1);
    resolver.resolveAllowedCameraIds.mockResolvedValueOnce(['camera']);
    await expect(guard.canActivate(createContext(request) as never)).rejects.toThrow('service client media camera scope denied');
    resolver.resolvePermissions.mockRejectedValueOnce(new Error('current IAM unavailable'));
    await expect(guard.canActivate(createContext(request) as never)).rejects.toThrow('current IAM unavailable');
    const before = resolver.resolvePermissions.mock.calls.length;
    await expect(guard.canActivate(createContext({ ...request, headers: { 'x-machine-ingress-kind': 'service-client' },
      user: { ...request.user, authnMethod: 'bearer' } }) as never)).rejects.toThrow('current service client mTLS media authority required');
    expect(resolver.resolvePermissions).toHaveBeenCalledTimes(before);
  });

  it.each([
    {}, { registryId: 'canonical-camera' }, { camera: { id: 'canonical-camera', cameraId: 'other' } },
    { camera: { id: 'canonical-camera' }, cameraId: 'other' }, { camera: { id: 'x'.repeat(161) } },
  ])('rejects missing, aliased or conflicting media capture identity before owner authorization: %j', async body => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const resolver = { resolvePermissions: jest.fn(), resolveAllowedCameraIds: jest.fn() };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    await expect(guard.canActivate(createContext({ path: '/api/media/recordings/upload-url', headers: {}, body,
      user: { sub: 'worker', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls' } }) as never)).rejects.toMatchObject({ name: 'BadRequestException' });
    expect(resolver.resolvePermissions).not.toHaveBeenCalled(); expect(resolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it.each([
    ['/api/topology/measurement-frames/v2/capture-challenge', { registryId: 'camera-a' }],
    ['/ingest-api/api/topology/measurement-frames/v2/assigned/fresh', { frame: { registryId: 'camera-a' } }],
  ])('requires current machine permission and exact camera for capture path %s', async (path, body) => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['topology.ai_rule_measurements.ingest']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    const user = { sub:'worker', tenantId:'tenant-a', principalType:'client', authnMethod:'service-client-mtls',
      permissions:['topology.ai_rule_measurements.ingest'] };
    const request = {path, body, headers:{'x-internal-token':'test-internal-token','x-machine-ingress-kind':'service-client'}, user};
    await expect(guard.canActivate(createContext(request) as never)).resolves.toBe(true);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a','client','worker',{cameraId:'camera-a',siteId:undefined});
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','client',['worker'],'topology.ai_rule_measurements.ingest');
    resolver.resolvePermissions.mockResolvedValueOnce([]);
    await expect(guard.canActivate(createContext(request) as never)).rejects.toThrow('service client permission denied');
    resolver.resolveAllowedCameraIds.mockResolvedValueOnce(['foreign']);
    await expect(guard.canActivate(createContext(request) as never)).rejects.toThrow('service client camera scope denied');
    await expect(guard.canActivate(createContext({...request,user:undefined}) as never)).rejects.toThrow('internal service token or service client ingress required');
    await expect(guard.canActivate(createContext({...request,user:{...user,authnMethod:'bearer'}}) as never)).rejects.toThrow('internal service token or service client ingress required');
    await expect(guard.canActivate(createContext({...request,body:{}}) as never)).rejects.toThrow('service client camera scope required');
  });

  it.each([
    ['allowed', 'client', 'service-client-mtls', ['camera-a'], ['topology.ai_rule_measurements.ingest'], true],
    ['other camera', 'client', 'service-client-mtls', ['camera-b'], ['topology.ai_rule_measurements.ingest'], false],
    ['no camera grant', 'client', 'service-client-mtls', [], ['topology.ai_rule_measurements.ingest'], false],
    ['wrong permission', 'client', 'service-client-mtls', ['camera-a'], ['alerts.ingest.write'], false],
    ['human', 'user', 'bearer', ['camera-a'], ['topology.ai_rule_measurements.ingest'], false],
    ['client bearer plus forged ingress marker', 'client', 'bearer', ['camera-a'], ['topology.ai_rule_measurements.ingest'], false],
    ['internal token alone', undefined, undefined, ['camera-a'], ['topology.ai_rule_measurements.ingest'], false],
  ])('enforces crossing machine permission and camera scope: %s', async (_label, principalType, authnMethod, cameras, permissions, accepted) => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(permissions),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(cameras) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    const req = { path: '/ingest-api/api/topology/crossing-observations/v1',
      headers: { 'x-internal-token': 'test-internal-token', 'x-machine-ingress-kind': 'service-client' },
      user: principalType ? { sub: 'worker', tenantId: 'tenant-a', principalType, authnMethod, permissions: [] } : undefined,
      body: { registryId: 'camera-a' } };
    const result = guard.canActivate(createContext(req) as never);
    if (accepted) {
      await expect(result).resolves.toBe(true);
      expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'client', 'worker',
        { cameraId: 'camera-a', siteId: undefined });
      expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'client', ['worker'],
        'topology.ai_rule_measurements.ingest');
    } else await expect(result).rejects.toThrow();
  });

  it('refuses crossing intake without a camera even for a valid tenant-wide machine permission', async () => {
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['topology.ai_rule_measurements.ingest']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    await expect(guard.canActivate(createContext({ path: '/api/topology/crossing-observations/v1',
      headers: {}, user: { sub: 'worker', tenantId: 'tenant-a', principalType: 'client',
        authnMethod: 'service-client-mtls', permissions: [] }, body: {} }) as never)).rejects.toThrow();
  });

  it.each([
    ['allowed', 'client', 'service-client-mtls', ['camera-a'], true],
    ['other camera', 'client', 'service-client-mtls', ['camera-b'], false],
    ['no camera binding', 'client', 'service-client-mtls', [], false],
    ['human', 'user', 'bearer', ['camera-a'], false],
    ['client bearer', 'client', 'bearer', ['camera-a'], false],
    ['internal token', undefined, undefined, ['camera-a'], false],
  ])('enforces V2 machine camera scope: %s', async (_label, principalType, authnMethod, cameras, accepted) => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['topology.ai_rule_measurements.ingest']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(cameras),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    const request = {
      path: '/api/topology/measurement-frames/v2',
      headers: { 'x-internal-token': 'test-internal-token' },
      user: principalType ? { sub: 'worker', tenantId: 'tenant-a', principalType, authnMethod, permissions: [] } : undefined,
      body: { registryId: 'camera-a' },
    };
    const result = guard.canActivate(createContext(request) as never);
    if (accepted) {
      await expect(result).resolves.toBe(true);
      expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'client', ['worker'], 'topology.ai_rule_measurements.ingest');
    } else await expect(result).rejects.toThrow();
  });

  it('accepts a service-client principal authenticated by mTLS even when the static ingress marker is absent', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['lpr.recognitions.ingest']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['floor-a-cam-01']),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/lpr/recognitions',
      headers: {},
      user: {
        sub: 'ai-lpr-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-lpr-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
      body: {
        camera: {
          id: 'cam-01',
        },
        agent: {
          id: 'floor-a',
        },
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      'ai-lpr-worker',
      { cameraId: 'floor-a-cam-01' },
      undefined, { operation: 'mutation' },
    );
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      ['ai-lpr-worker'],
      'lpr.recognitions.ingest',
      undefined, undefined, { operation: 'mutation' },
    );
  });

  it('requires alerts ingest permission for alert media upload-url requests', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['alerts.ingest.write']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['canonical-camera']),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/media/alerts/upload-url',
      body: { camera: { id: 'canonical-camera' } },
      headers: {},
      user: {
        sub: 'ai-alert-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-alert-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      'ai-alert-worker',
      { cameraId: 'canonical-camera' }, undefined, { operation: 'mutation' },
    );
  });

  it('requires recordings ingest permission for recording media upload-url requests', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['recordings.ingest.write']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['canonical-camera']),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/media/recordings/upload-url',
      body: { camera: { id: 'canonical-camera' } },
      headers: {},
      user: {
        sub: 'ai-recording-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-recording-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      'ai-recording-worker',
      { cameraId: 'canonical-camera' }, undefined, { operation: 'mutation' },
    );
  });

  it('denies recording media upload-url requests without recordings ingest permission', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['alerts.ingest.write']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/media/recordings/upload-url',
      body: { camera: { id: 'canonical-camera' } },
      headers: {},
      user: {
        sub: 'ai-alert-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-alert-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('does not accept bearer client credentials without trusted service-client ingress', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/lpr/recognitions',
      headers: {},
      user: {
        sub: 'api-client',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: ['lpr.recognitions.ingest'],
        principalIds: ['api-client'],
        authnMethod: 'bearer',
        raw: {},
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('requires the AI rule measurement ingest permission for topology callbacks', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['topology.ai_rule_measurements.ingest']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/topology/ai-rule-measurements',
      headers: {},
      user: {
        sub: 'ai-rule-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-rule-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
      body: {
        registryId: 'agent-1-cam-01',
        cameraId: 'camera-1',
        siteId: 'site-1',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      'ai-rule-worker',
      { cameraId: 'agent-1-cam-01', siteId: 'site-1' },
    );
  });

  it('denies AI rule measurement callbacks when the scoped service client lacks the target camera binding', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/topology/ai-rule-measurements',
      headers: {},
      user: {
        sub: 'ai-rule-worker',
        principalType: 'client',
        tenantId: 'tenant-a',
        roles: ['client'],
        permissions: [],
        principalIds: ['ai-rule-worker'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
      body: {
        registryId: 'agent-2-cam-99',
        cameraId: 'camera-99',
        siteId: 'site-2',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      'ai-rule-worker',
      { cameraId: 'agent-2-cam-99', siteId: 'site-2' },
    );
  });

  it('does not allow AI rule measurement callbacks with only the internal service token', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/topology/ai-rule-measurements',
      headers: {
        'x-internal-token': 'test-internal-token',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
    expect(permissionsResolver.resolvePermissions).not.toHaveBeenCalled();
  });

  it('denies LPR recognition ingest when the requested camera is outside the service-client tenant scope', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['lpr.recognitions.ingest']),
      resolveAllowedCameraIds: jest
        .fn()
        .mockResolvedValue(['pukalakkatt-builders-edappally-cam-01']),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/lpr/recognitions',
      headers: {},
      user: {
        sub: 'pukalakkattil-test',
        principalType: 'client',
        tenantId: 'pukalakkatt-builders',
        roles: ['client'],
        permissions: [],
        principalIds: ['pukalakkattil-test'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
      body: {
        camera: {
          id: 'cam-01',
        },
        agent: {
          id: 'full-screen-cinemas-ground',
        },
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'pukalakkatt-builders',
      'client',
      'pukalakkattil-test',
      { cameraId: 'full-screen-cinemas-ground-cam-01' },
      undefined, { operation: 'mutation' },
    );
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'pukalakkatt-builders',
      'client',
      ['pukalakkattil-test'],
      'lpr.recognitions.ingest',
      undefined, undefined, { operation: 'mutation' },
    );
  });

  it('denies LPR recognition ingest when no target camera is supplied', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['lpr.recognitions.ingest']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/lpr/recognitions',
      headers: {},
      user: {
        sub: 'pukalakkattil-test',
        principalType: 'client',
        tenantId: 'pukalakkatt-builders',
        roles: ['client'],
        permissions: [],
        principalIds: ['pukalakkattil-test'],
        authnMethod: 'service-client-mtls',
        raw: {},
      },
      body: {},
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });
});


describe('batch camera authority before any owner effect', () => {
  const item = (registryId: string) => ({
    frame: { schemaVersion: 2, eventId: 'event-' + registryId, sourceInstanceId: 'source-a', sequence: 1,
      occurredAt: '2026-11-02T00:00:00.000Z', emittedAt: '2026-11-02T00:00:00.000Z', registryId,
      calibrationVersion: 1, projectionSeq: 1, deliveryMode: 'live', observations: [{ geometryId: 'geometry',
        measurementBindingId: 'binding', bindingRevisionId: 'revision', bindingHash: 'sha256:' + 'a'.repeat(64),
        objectClass: 'person', measurementKind: 'occupancy', occupancy: 0 }] },
    workClaim: { version: 1, assignmentId: 'assignment', workGeneration: 1, installationRef: 'install',
      sessionEpoch: 1, sourceInstanceId: 'source-a' },
  });
  const request = (items: unknown[]) => Object.defineProperty({ headers: {}, user: { sub: 'worker', tenantId: 'tenant-a',
    principalType: 'client', authnMethod: 'service-client-mtls', permissions: ['topology.ai_rule_measurements.ingest'] },
    body: { version: 1, items } }, 'path', { get: () => '/api/topology/measurement-frames/v2/batch' });
  const context = (req: unknown) => ({ switchToHttp: () => ({ getRequest: () => req }) });
  it('checks every distinct valid camera with current permissions even when request path is a non-enumerable getter', async () => {
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['topology.ai_rule_measurements.ingest']),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a', 'camera-b']) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    await expect(guard.canActivate(context(request([item('camera-a'), { invalid: true }, item('camera-a'), item('camera-b')])) as never)).resolves.toBe(true);
    expect(resolver.resolvePermissions.mock.calls.map(call => call[3].cameraId)).toEqual(['camera-a', 'camera-b']);
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    resolver.resolveAllowedCameraIds.mockResolvedValue(['camera-a']);
    await expect(guard.canActivate(context(request([item('camera-a'), item('camera-b')])) as never)).rejects.toThrow();
  });
  it('does not substitute token permissions, internal token or a forged ingress marker for current mTLS camera authority', async () => {
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue([]), resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']) };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never), req = request([item('camera-a')]);
    await expect(guard.canActivate(context(req) as never)).rejects.toThrow();
    req.user.authnMethod = 'bearer';
    Object.assign(req.headers, { 'x-machine-ingress-kind': 'service-client', 'x-internal-token': 'token' });
    resolver.resolvePermissions.mockClear();
    await expect(guard.canActivate(context(req) as never)).rejects.toThrow();
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
  });
  it('stops admission after its bounded deadline without starting a later camera read', async () => {
    jest.useFakeTimers();
    const resolver = { resolvePermissions: jest.fn(() => new Promise<string[]>(() => {})), resolveAllowedCameraIds: jest.fn() };
    const guard = new InternalOrServiceClientMediaIngestGuard(resolver as never);
    try {
      const result = guard.canActivate(context(request([item('camera-a'), item('camera-b')])) as never);
      const assertion = expect(result).rejects.toThrow('Batch camera authority unavailable');
      await jest.advanceTimersByTimeAsync(5000); await assertion;
      expect(resolver.resolvePermissions).toHaveBeenCalledTimes(1);
      expect(resolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });
});
