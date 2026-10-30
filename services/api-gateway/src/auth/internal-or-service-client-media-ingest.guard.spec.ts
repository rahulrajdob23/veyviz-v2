import { InternalOrServiceClientMediaIngestGuard } from './internal-or-service-client-media-ingest.guard';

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
      { cameraId: 'floor-a-cam-01', siteId: undefined },
    );
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'client',
      ['ai-lpr-worker'],
      'lpr.recognitions.ingest',
    );
  });

  it('requires alerts ingest permission for alert media upload-url requests', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue(['alerts.ingest.write']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/media/alerts/upload-url',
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
      undefined,
    );
  });

  it('requires recordings ingest permission for recording media upload-url requests', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['recordings.ingest.write']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const guard = new InternalOrServiceClientMediaIngestGuard(
      permissionsResolver as never,
    );
    const request: Record<string, unknown> = {
      path: '/api/media/recordings/upload-url',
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
      undefined,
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
      { cameraId: 'full-screen-cinemas-ground-cam-01', siteId: undefined },
    );
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'pukalakkatt-builders',
      'client',
      ['pukalakkattil-test'],
      'lpr.recognitions.ingest',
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
