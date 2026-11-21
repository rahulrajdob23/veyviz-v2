import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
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
import { createHmac } from 'node:crypto';
import {
  AuthorizationSnapshotCache,
  IamCircuitBreaker,
  canonicalAuthorizationSnapshot,
  opaqueAuthorizationHash,
  type SignedAuthorizationSnapshot,
} from './iam-authorization-cache';
import {
  IamPermissionsUnavailableError,
  PermissionsResolverService,
  type PermissionResolveContext,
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

describe('PermissionsResolverService topology-sensitive cache bypass', () => {
  const originalEnv = process.env;
  const secret = 'authorization-snapshot-test-secret-32-bytes-minimum';
  const identity = { operation: 'read' as const, sessionId: 'session-1', sessionKind: 'sid' as const, sessionVersion: 1 };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, IAM_INTERNAL_SERVICE_TOKEN: 'internal-token', IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED: 'true', IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET: secret, IAM_RPC_TIMEOUT_MS: '250' };
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = originalEnv; });

  function warm(context?: PermissionResolveContext, command = 'iam.permissions.resolve') {
    const service = new PermissionsResolverService(), internals = service as unknown as { authorizationCache: AuthorizationSnapshotCache; iamCircuitBreaker: IamCircuitBreaker };
    const scopes = (command === 'iam.allowed_cameras.resolve' ? ['permission:camera.registry.read', ...(context?.sourceIp ? [`source-ip:${context.sourceIp}`] : [])] : Object.entries(context ?? {}).map(([key, value]) => key === 'zoneCreation' ? `zone-creation-floor:${(value as { floorId: string }).floorId}` : `${key === 'sourceIp' ? 'source-ip' : key.replace('Id', '')}:${value}`)).sort();
    const binding = { command, tenantId: 'demo', principalType: 'user' as const, principalId: 'user-1', sessionId: identity.sessionId, sessionKind: identity.sessionKind, sessionVersion: identity.sessionVersion, scopes };
    const unsigned: Omit<SignedAuthorizationSnapshot, 'signature'> = { version: 1, algorithm: 'HS256', tenantHash: opaqueAuthorizationHash('demo'), principalType: 'user', principalHash: opaqueAuthorizationHash('user-1'), sessionKind: 'sid', sessionHash: opaqueAuthorizationHash(identity.sessionId), permissions: command === 'iam.allowed_cameras.resolve' ? ['camera-a'] : ['camera.registry.read'], scopes, authorizationVersion: 1, sessionVersion: 1, issuedAt: Date.now(), expiresAt: Date.now() + 15_000 };
    const response = { data: unsigned.permissions, authorizationSnapshot: { ...unsigned, signature: createHmac('sha256', secret).update(canonicalAuthorizationSnapshot(unsigned)).digest('base64url') } };
    internals.authorizationCache.setRevocationStreamHealthy(true);
    internals.authorizationCache.verifyAndStore(response, binding);
    expect(internals.authorizationCache.lookup(binding)).toMatchObject({ status: 'hit' });
    const lookup = jest.spyOn(internals.authorizationCache, 'lookup'), store = jest.spyOn(internals.authorizationCache, 'verifyAndStore');
    const client = (ClientProxyFactory.create as jest.Mock).mock.results[0].value;
    return { service, client, lookup, store, binding, ...internals };
  }

  it.each([
    { siteId: 'site-a' }, { zoneId: 'zone-a' }, { cameraId: 'camera-a' },
    { siteId: 'site-a', zoneId: 'zone-a', cameraId: 'camera-a', sourceIp: '127.0.0.1' },
  ])('reads fresh native deny after reassignment despite a warm allowed snapshot: %j', async (context) => {
    const { service, client, lookup, store } = warm(context);
    client.send.mockReturnValue(of({ data: [] }));
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).resolves.toEqual([]);
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledWith({ cmd: 'iam.permissions.resolve' }, expect.objectContaining({ tenantId: 'demo', requestId: 'request-1', body: { principalType: 'user', principalId: 'user-1', context, authorizationContext: { sessionId: 'session-1', sessionKind: 'sid', sessionVersion: 1 } } }));
    expect(lookup).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
  });

  it('preserves a fresh assigned-scope allow without requiring or storing a cache snapshot', async () => {
    const context = { cameraId: 'camera-a' }, { service, client, lookup, store } = warm(context);
    client.send.mockReturnValue(of({ data: ['camera.registry.read'] }));
    for (const request of ['first', 'second']) await expect(service.resolvePermissions('demo', 'user', 'user-1', context, request, identity)).resolves.toEqual(['camera.registry.read']);
    expect(client.send).toHaveBeenCalledTimes(2); expect(lookup).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
  });

  it('binds the trusted site-upsert intent separately from an ordinary site authorization', async () => {
    const context = { siteId: 'new-site', siteUpsert: true as const };
    const { service, client, lookup } = warm({ siteId: 'new-site' });
    const binding = jest.spyOn(service as any, 'authorizationBinding');
    client.send.mockReturnValue(of({ data: ['topology.sites.write'] }));
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).resolves.toEqual(['topology.sites.write']);
    expect(binding).toHaveBeenCalledWith('iam.permissions.resolve', 'demo', 'user', 'user-1', ['site:new-site', 'site-upsert'], identity);
    expect(client.send).toHaveBeenCalledWith({ cmd: 'iam.permissions.resolve' }, expect.objectContaining({ body: expect.objectContaining({ context }) }));
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([{ siteId: 'site-a' }, { zoneId: 'zone-a' }, { cameraId: 'camera-a' }, { zoneCreation: { floorId: 'floor-a' } }])('never substitutes a stale topology grant when fresh lookup fails: %j', async (context) => {
    const { service, client, lookup } = warm(context);
    jest.mocked(Date.now).mockReturnValue(1_800_000_015_001);
    client.send.mockReturnValue(throwError(() => new Error('native lookup unavailable')));
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).rejects.toMatchObject({ code: 'IAM_UNAVAILABLE', reason: 'transport' });
    expect(client.send).toHaveBeenCalledTimes(2); expect(lookup).not.toHaveBeenCalled();
  });

  it('binds zone creation to its floor and always requests current owner ancestry', async () => {
    const context = { zoneCreation: { floorId: 'floor-a' } };
    const { service, client, lookup, store } = warm(context);
    const binding = jest.spyOn(service as any, 'authorizationBinding');
    client.send.mockReturnValue(of({ data: ['topology.zones.write'] }));
    for (const floorId of ['floor-a', 'floor-b']) {
      await expect(service.resolvePermissions('demo', 'user', 'user-1', { zoneCreation: { floorId } }, 'request-1', identity))
        .resolves.toEqual(['topology.zones.write']);
      expect(binding).toHaveBeenLastCalledWith('iam.permissions.resolve', 'demo', 'user', 'user-1', [`zone-creation-floor:${floorId}`], identity);
    }
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(lookup).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
  });

  it('fails closed for scoped lookup with an open circuit and an otherwise usable stale grant', async () => {
    const context = { siteId: 'site-a' }, { service, client, lookup, iamCircuitBreaker } = warm(context);
    jest.mocked(Date.now).mockReturnValue(1_800_000_015_001);
    for (let i = 0; i < 3; i++) iamCircuitBreaker.recordFailure();
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).rejects.toMatchObject({ code: 'IAM_UNAVAILABLE', reason: 'circuit_open' });
    expect(client.send).not.toHaveBeenCalled(); expect(lookup).not.toHaveBeenCalled();
  });

  it.each([undefined, { sourceIp: '127.0.0.1' }])('retains signed cache hits for unscoped and source-IP-only requests: %j', async (context) => {
    const { service, client, lookup } = warm(context);
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).resolves.toEqual(['camera.registry.read']);
    expect(lookup).toHaveBeenCalledTimes(1); expect(client.send).not.toHaveBeenCalled();
  });

  it('retains bounded stale allowance for source-IP-only lookup outages', async () => {
    const context = { sourceIp: '127.0.0.1' }, { service, client, lookup } = warm(context);
    jest.mocked(Date.now).mockReturnValue(1_800_000_015_001);
    client.send.mockReturnValue(throwError(() => new Error('native lookup unavailable')));
    await expect(service.resolvePermissions('demo', 'user', 'user-1', context, 'request-1', identity)).resolves.toEqual(['camera.registry.read']);
    expect(client.send).toHaveBeenCalledTimes(2); expect(lookup).toHaveBeenLastCalledWith(expect.objectContaining({ scopes: ['source-ip:127.0.0.1'] }), true);
  });

  it.each([undefined, { sourceIp: '127.0.0.1' }])('refreshes ID/list camera ACL after reassignment despite cached camera membership: %j', async (context) => {
    const { service, client, lookup, store } = warm(context, 'iam.allowed_cameras.resolve');
    client.send.mockReturnValue(of({ data: [] }));
    await expect(service.resolveAllowedCameraIds('demo', 'user', ['user-1'], 'camera.registry.read', context?.sourceIp, 'request-1', identity)).resolves.toEqual([]);
    expect(client.send).toHaveBeenCalledTimes(1); expect(lookup).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
    expect(client.send).toHaveBeenCalledWith({ cmd: 'iam.allowed_cameras.resolve' }, expect.objectContaining({ body: { principalType: 'user', principalIds: ['user-1'], permissionId: 'camera.registry.read', sourceIp: context?.sourceIp, authorizationContext: { sessionId: 'session-1', sessionKind: 'sid', sessionVersion: 1 } } }));
  });

  it('keeps fresh camera ACL positives and all original principal aliases', async () => {
    const { service, client, lookup } = warm(undefined, 'iam.allowed_cameras.resolve');
    client.send.mockReturnValue(of({ data: ['camera-a'] }));
    for (const request of ['first', 'second']) await expect(service.resolveAllowedCameraIds('demo', 'user', ['user-1', 'group-a', 'user-1'], 'camera.registry.read', undefined, request, identity)).resolves.toEqual(['camera-a']);
    expect(client.send).toHaveBeenCalledTimes(2); expect(lookup).not.toHaveBeenCalled();
    expect(client.send.mock.calls[0][1].body.principalIds).toEqual(['user-1', 'group-a']);
  });

  it('fails closed when a fresh camera ACL owner is unavailable despite stale cached membership', async () => {
    const { service, client, lookup } = warm(undefined, 'iam.allowed_cameras.resolve');
    jest.mocked(Date.now).mockReturnValue(1_800_000_015_001);
    client.send.mockReturnValue(throwError(() => new Error('native topology lookup unavailable')));
    await expect(service.resolveAllowedCameraIds('demo', 'user', ['user-1'], 'camera.registry.read', undefined, 'request-1', identity)).rejects.toMatchObject({ code: 'IAM_UNAVAILABLE', reason: 'transport', command: 'iam.allowed_cameras.resolve' });
    expect(client.send).toHaveBeenCalledTimes(2); expect(lookup).not.toHaveBeenCalled();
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

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
