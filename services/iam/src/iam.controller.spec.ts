import { IamController } from './iam.controller';
import { AuthorizationSnapshotSigner } from './domain/authorization-snapshot-signer';

describe('IamController owner boundary', () => {
  const originalToken = process.env.IAM_INTERNAL_SERVICE_TOKEN;
  const iam = {
    resolvePrincipalPermissions: jest.fn(),
    resolveAllowedCameraIdsForPermission: jest.fn(),
    listRoles: jest.fn(),
    bootstrapDemoAccess: jest.fn(),
    reconcileDeviceRuntimeAccess: jest.fn(),
  };
  const revocations = {
    revokeMany: jest.fn(),
    invalidatePrincipal: jest.fn(),
    revokeTenantSessions: jest.fn(),
  };
  const cameraReferences = {
    list: jest.fn(),
    toPermissionCameras: jest.fn(),
  };
  const keycloak = {
    listUsers: jest.fn(),
    discoverTenantsByUserEmail: jest.fn(),
    resolveUserDisplayName: jest.fn(),
    listUserSessions: jest.fn(),
    logoutOwnSessions: jest.fn(),
    logoutUserSessions: jest.fn(),
    logoutAllSessions: jest.fn(),
    disableUser: jest.fn(),
    deleteUser: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterAll(() => {
    process.env.IAM_INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('emits the concrete snapshot signer token for Nest runtime injection', () => {
    const parameterTypes = Reflect.getMetadata('design:paramtypes', IamController) as unknown[];

    expect(parameterTypes[4]).toBe(AuthorizationSnapshotSigner);
  });

  it('preserves tenant scoping for human role reads', async () => {
    iam.listRoles.mockResolvedValue({ data: [] });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await controller.listRoles({ tenantId: 'tenant-a', internalToken: 'internal-token' });

    expect(iam.listRoles).toHaveBeenCalledWith('tenant-a');
  });

  it('routes system-managed device runtime reconciliation through the IAM owner', async () => {
    iam.reconcileDeviceRuntimeAccess.mockResolvedValue({ data: { enabled: true } });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await controller.reconcileDeviceRuntime({
      tenantId: 'tenant-a',
      requestId: 'event-a',
      internalToken: 'internal-token',
      body: { deviceId: 'device-a', enabled: true },
    });

    expect(iam.reconcileDeviceRuntimeAccess).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      deviceId: 'device-a',
      enabled: true,
      requestId: 'event-a',
    });
  });

  it('resolves permissions with principal id before principal type', async () => {
    iam.resolvePrincipalPermissions.mockResolvedValue({ data: ['topology.sites.write'] });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await controller.resolvePermissions({
      tenantId: 'tenant-a',
      requestId: 'request-1',
      internalToken: 'internal-token',
      body: {
        principalType: 'user',
        principalId: 'user-1',
        context: { siteId: 'site-a' },
      },
    });

    expect(iam.resolvePrincipalPermissions).toHaveBeenCalledWith(
      'tenant-a',
      'user-1',
      'user',
      { siteId: 'site-a' },
      'request-1',
    );
  });

  it('owns the complete demo-access bootstrap command', async () => {
    iam.bootstrapDemoAccess.mockResolvedValue({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await controller.bootstrapDemoAccess({
      tenantId: 'tenant-a',
      actorId: 'admin-1',
      internalToken: 'internal-token',
      body: {
        permissions: [],
        roles: [{ id: 'viewer', name: 'viewer' }],
        bindings: [{ id: 'binding-1', principalId: 'user-1' }],
      },
    });

    expect(iam.bootstrapDemoAccess).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      actorId: 'admin-1',
      permissions: [],
      roles: [{ id: 'viewer', name: 'viewer' }],
      bindings: [{ id: 'binding-1', principalId: 'user-1' }],
    });
  });

  it('evaluates topology-supplied camera references without a recursive topology call', async () => {
    iam.resolveAllowedCameraIdsForPermission.mockResolvedValue(new Set(['camera-1']));
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await expect(
      controller.resolveAllowedCameras({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: {
          principalType: 'user',
          principalIds: ['user-1'],
          permissionId: 'camera.streams.read',
          cameras: [{ cameraId: 'camera-1', siteId: 'site-a' }],
        },
      }),
    ).resolves.toEqual({ data: ['camera-1'] });

    expect(cameraReferences.list).not.toHaveBeenCalled();
    expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameras: [{ cameraId: 'camera-1', siteId: 'site-a' }],
      }),
    );
  });

  it('owns Keycloak user and session administration commands', async () => {
    keycloak.listUsers.mockResolvedValue({ data: [] });
    keycloak.logoutOwnSessions.mockImplementation(
      async (_tenantId, _userId, _mode, _sessionId, beforeDelete) => {
        await beforeDelete(['other-session']);
        return { success: true, deletedSessionCount: 1, revokedSessionCount: 1 };
      },
    );
    revocations.revokeMany.mockResolvedValue({ revokedSessionCount: 1 });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );
    const envelope = { tenantId: 'tenant-a', internalToken: 'internal-token' };

    await controller.listUsers({
      ...envelope,
      body: { query: 'alice', limit: 12 },
    });
    await controller.logoutOwnSessions({
      ...envelope,
      body: {
        userId: 'user-1',
        mode: 'others',
        sessionId: 'current-session',
      },
    });

    expect(keycloak.listUsers).toHaveBeenCalledWith('tenant-a', 'alice', 12);
    expect(keycloak.logoutOwnSessions).toHaveBeenCalledWith(
      'tenant-a',
      'user-1',
      'others',
      'current-session',
      expect.any(Function),
    );
    expect(revocations.revokeMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sessionIds: ['other-session'],
      revokedBy: 'user-1',
      reason: 'mobile_logout_others',
    });
  });

  it('durably invalidates Live Reader authorization before privileged Keycloak mutations', async () => {
    revocations.invalidatePrincipal.mockResolvedValue({ eventId: 'event-user' });
    revocations.revokeTenantSessions.mockResolvedValue({ eventId: 'event-tenant' });
    keycloak.logoutUserSessions.mockResolvedValue({ success: true });
    keycloak.logoutAllSessions.mockResolvedValue({ success: true });
    keycloak.disableUser.mockResolvedValue({ success: true });
    keycloak.deleteUser.mockResolvedValue({ success: true });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );
    const envelope = { tenantId: 'tenant-a', internalToken: 'internal-token' };

    await controller.logoutUserSessions({ ...envelope, body: { userId: 'user-1' } });
    await controller.logoutAllSessions(envelope);
    await controller.disableUser({ ...envelope, body: { userId: 'user-2' } });
    await controller.deleteUser({ ...envelope, body: { userId: 'user-3' } });

    expect(revocations.invalidatePrincipal).toHaveBeenNthCalledWith(1, {
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'user-1',
      reason: 'admin_user_sessions_logout',
    });
    expect(revocations.revokeTenantSessions).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      reason: 'admin_tenant_sessions_logout',
    });
    expect(revocations.invalidatePrincipal).toHaveBeenNthCalledWith(2, {
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'user-2',
      reason: 'admin_user_disabled',
    });
    expect(revocations.invalidatePrincipal).toHaveBeenNthCalledWith(3, {
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'user-3',
      reason: 'admin_user_deleted',
    });
    expect(revocations.invalidatePrincipal.mock.invocationCallOrder[0]).toBeLessThan(
      keycloak.logoutUserSessions.mock.invocationCallOrder[0],
    );
    expect(revocations.revokeTenantSessions.mock.invocationCallOrder[0]).toBeLessThan(
      keycloak.logoutAllSessions.mock.invocationCallOrder[0],
    );
    expect(revocations.invalidatePrincipal.mock.invocationCallOrder[1]).toBeLessThan(
      keycloak.disableUser.mock.invocationCallOrder[0],
    );
    expect(revocations.invalidatePrincipal.mock.invocationCallOrder[2]).toBeLessThan(
      keycloak.deleteUser.mock.invocationCallOrder[0],
    );
  });

  it('fails closed before a Keycloak mutation when durable invalidation is unavailable', async () => {
    revocations.invalidatePrincipal.mockRejectedValueOnce(
      new Error('security enforcement incomplete'),
    );
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await expect(
      controller.disableUser({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: { userId: 'user-1' },
      }),
    ).rejects.toThrow('security enforcement incomplete');
    expect(keycloak.disableUser).not.toHaveBeenCalled();
  });

  it('rejects invalid owner command input before Keycloak administration', async () => {
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
    );

    await expect(
      controller.logoutOwnSessions({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: { userId: 'user-1', mode: 'some' },
      }),
    ).rejects.toThrow('invalid session logout mode');
    expect(keycloak.logoutOwnSessions).not.toHaveBeenCalled();
  });
});
