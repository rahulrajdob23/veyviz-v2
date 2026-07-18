jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: {
    create: jest.fn(() => ({
      send: jest.fn(),
    })),
  },
  Transport: {
    TCP: 'TCP',
  },
}));

import { ClientProxyFactory } from '@nestjs/microservices';
import { NEVER, of, throwError } from 'rxjs';
import {
  IamPermissionsUnavailableError,
  PermissionsResolverService,
} from './permissions-resolver.service';

describe('PermissionsResolverService audit ownership', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_SERVICE_HOST: 'iam.internal',
      IAM_SERVICE_PORT: '7013',
      POLICY_AUDIT_SERVICE_HOST: 'policy-audit.internal',
      POLICY_AUDIT_SERVICE_PORT: '7011',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('records audit events directly through policy-audit-service', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    const policyAuditClient = (ClientProxyFactory.create as jest.Mock).mock
      .results[1].value;
    policyAuditClient.send.mockReturnValue(of({ success: true }));

    await service.recordAuditEvent({
      tenantId: 'demo',
      actorId: 'user-1',
      action: 'iam.roles.list',
      decision: 'allow',
      reason: 'authorized',
      context: { cameraId: 'camera-1' },
      requestId: 'request-1',
      sourceIp: '10.0.0.1',
      userAgent: 'jest',
      writeSource: 'api-gateway',
    });

    expect(policyAuditClient.send).toHaveBeenCalledWith(
      { cmd: 'policy-audit.record' },
      {
        tenantId: 'demo',
        requestId: 'request-1',
        sourceIp: '10.0.0.1',
        userAgent: 'jest',
        writeSource: 'api-gateway',
        body: {
          actorId: 'user-1',
          action: 'iam.roles.list',
          decision: 'allow',
          reason: 'authorized',
          context: { cameraId: 'camera-1' },
        },
        internalToken: 'internal-token',
      },
    );
    expect(iamClient.send).not.toHaveBeenCalled();
    expect(ClientProxyFactory.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        options: expect.objectContaining({ host: 'iam.internal', port: 7013 }),
      }),
    );
    expect(ClientProxyFactory.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        options: expect.objectContaining({
          host: 'policy-audit.internal',
          port: 7011,
        }),
      }),
    );
  });

  it('does not block authorization when policy-audit transport fails', async () => {
    const service = new PermissionsResolverService();
    const policyAuditClient = (ClientProxyFactory.create as jest.Mock).mock
      .results[1].value;
    policyAuditClient.send.mockReturnValue(
      throwError(() => new Error('connection refused')),
    );

    await expect(
      service.recordPolicyDecision({
        tenantId: 'demo',
        actorId: 'user-1',
        action: 'alerts.read',
        decision: 'allow',
      }),
    ).resolves.toBeUndefined();
  });
});

describe('PermissionsResolverService IAM error semantics', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_SERVICE_HOST: 'iam.internal',
      IAM_SERVICE_PORT: '7013',
      POLICY_AUDIT_SERVICE_HOST: 'policy-audit.internal',
      POLICY_AUDIT_SERVICE_PORT: '7011',
      IAM_RPC_TIMEOUT_MS: '250',
    };
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('preserves a valid empty allow set as a real deny without retrying', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    iamClient.send.mockReturnValue(of({ data: [] }));

    await expect(
      service.hasAnyScopedPermission('demo', 'user', 'user-1', ['alerts.read']),
    ).resolves.toBe(false);
    expect(iamClient.send).toHaveBeenCalledTimes(1);
  });

  it.each(['mutation', 'admin'] as const)(
    'never requires or reuses authorization snapshots for %s operations',
    async (operation) => {
      process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'true';
      process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET =
        'authorization-snapshot-test-secret-32-bytes-minimum';
      const service = new PermissionsResolverService();
      const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
        .value;
      iamClient.send.mockReturnValue(of({ data: ['alerts.read'] }));

      const cacheIdentity = {
        operation,
        sessionId: 'session-1',
        sessionKind: 'sid' as const,
        sessionVersion: 1,
      };
      await expect(
        service.resolvePermissions(
          'demo',
          'user',
          'user-1',
          undefined,
          'request-1',
          cacheIdentity,
        ),
      ).resolves.toEqual(['alerts.read']);
      await expect(
        service.resolvePermissions(
          'demo',
          'user',
          'user-1',
          undefined,
          'request-2',
          cacheIdentity,
        ),
      ).resolves.toEqual(['alerts.read']);

      expect(iamClient.send).toHaveBeenCalledTimes(2);
    },
  );

  it('retries one safe read after a transport failure and returns the owner result', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    iamClient.send
      .mockReturnValueOnce(throwError(() => new Error('connection refused')))
      .mockReturnValueOnce(of({ data: ['alerts.read'] }));

    await expect(
      service.resolvePermissions('demo', 'user', 'user-1'),
    ).resolves.toEqual(['alerts.read']);
    expect(iamClient.send).toHaveBeenCalledTimes(2);
  });

  it('throws typed IAM unavailability after repeated transport failure', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    iamClient.send.mockReturnValue(
      throwError(() => new Error('connection refused')),
    );

    await expect(
      service.hasAnyScopedPermission('demo', 'user', 'user-1', ['alerts.read']),
    ).rejects.toMatchObject({
      name: 'IamPermissionsUnavailableError',
      code: 'IAM_UNAVAILABLE',
      reason: 'transport',
      command: 'iam.permissions.resolve_allowed_in_any_scope',
    });
    expect(iamClient.send).toHaveBeenCalledTimes(2);
  });

  it('throws typed timeout unavailability instead of returning a deny', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    iamClient.send.mockReturnValue(NEVER);

    const error = await service
      .resolvePermissions('demo', 'user', 'user-1')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(IamPermissionsUnavailableError);
    expect(error).toMatchObject({
      code: 'IAM_UNAVAILABLE',
      reason: 'timeout',
      command: 'iam.permissions.resolve',
    });
    expect(iamClient.send).toHaveBeenCalledTimes(2);
  });

  it('throws typed unavailability for a malformed owner response', async () => {
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;
    iamClient.send.mockReturnValue(of({ data: { permission: 'alerts.read' } }));

    await expect(
      service.resolveAllowedCameraIds(
        'demo',
        'user',
        ['user-1'],
        'cameras.read',
      ),
    ).rejects.toMatchObject({
      code: 'IAM_UNAVAILABLE',
      reason: 'malformed_response',
      command: 'iam.allowed_cameras.resolve',
    });
    expect(iamClient.send).toHaveBeenCalledTimes(2);
  });

  it('reports missing IAM owner configuration as unavailable without calling the owner', async () => {
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    const service = new PermissionsResolverService();
    const iamClient = (ClientProxyFactory.create as jest.Mock).mock.results[0]
      .value;

    await expect(
      service.resolvePermissions('demo', 'user', 'user-1'),
    ).rejects.toMatchObject({
      code: 'IAM_UNAVAILABLE',
      reason: 'missing_configuration',
      command: 'iam.permissions.resolve',
    });
    expect(iamClient.send).not.toHaveBeenCalled();
  });
});
