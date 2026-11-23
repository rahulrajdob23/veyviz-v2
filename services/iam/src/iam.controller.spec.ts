import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { TcpContext } from '@nestjs/microservices';
import { IAM_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { IamController } from './iam.controller';
import { AuthorizationSnapshotSigner } from './domain/authorization-snapshot-signer';
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';
import { IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND } from './domain/operator-realm-bootstrap.service';

describe('IamController owner boundary', () => {
  const originalToken = process.env.IAM_INTERNAL_SERVICE_TOKEN;
  const iam = {
    resolvePrincipalPermissions: jest.fn(),
    resolveAllowedCameraIdsForPermission: jest.fn(),
    listRoles: jest.fn(),
    resolveTaskRoles: jest.fn(),
    bootstrapDemoAccess: jest.fn(),
    reconcileDeviceRuntimeAccess: jest.fn(),
  };
  const revocations = {
    isRevoked: jest.fn(),
    revokeMany: jest.fn(),
    invalidatePrincipal: jest.fn(),
    revokeTenantSessions: jest.fn(),
  };
  const cameraReferences = {
    list: jest.fn(),
    toPermissionCameras: jest.fn(),
  };
  const keycloak = {
    readStaffEnabled: jest.fn(),
    readStaffLabels: jest.fn(),
    listUsers: jest.fn(),
    discoverTenantsByUserEmail: jest.fn(),
    resolveUserDisplayName: jest.fn(),
    listUserSessions: jest.fn(),
    createUser: jest.fn(),
    logoutOwnSessions: jest.fn(),
    logoutUserSessions: jest.fn(),
    logoutAllSessions: jest.fn(),
    disableUser: jest.fn(),
    deleteUser: jest.fn(),
  };
  const keycloakProvisioner = {
    isEnabledTenantRealm: jest.fn(),
    ensureRealm: jest.fn(),
    ensureClients: jest.fn(),
    ensureRealmRoles: jest.fn(),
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

    expect(parameterTypes[4]).toBe(KeycloakProvisionerService);
    expect(parameterTypes[5]).toBe(AuthorizationSnapshotSigner);
  });

  it('preserves tenant scoping for human role reads', async () => {
    iam.listRoles.mockResolvedValue({ data: [] });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
      keycloakProvisioner as never,
    );

    await controller.listRoles({ tenantId: 'tenant-a', internalToken: 'internal-token' });

    expect(iam.listRoles).toHaveBeenCalledWith('tenant-a');
  });

  it('requires internal authentication and bounded explicit camera membership for task roles', () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    const body = { mode: 'membership', roleIds: ['role-a'], principalId: 'human-a', cameraId: 'camera-a', sourceIp: '203.0.113.2' };
    controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'internal-token', body });
    expect(iam.resolveTaskRoles).toHaveBeenCalledWith({ tenantId: 'tenant-a', roleIds: ['role-a'], principalId: 'human-a', cameraId: 'camera-a', sourceIp: '203.0.113.2' });
    expect(() => controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'wrong', body })).toThrow();
    expect(() => controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'internal-token', body: { ...body, cameraId: '' } })).toThrow();
    expect(iam.resolveTaskRoles).toHaveBeenCalledTimes(1);
  });

  it('accepts exact staff labels only through authenticated bounded tenant reads', () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    controller.staffLabels({ tenantId:'tenant-a',internalToken:'internal-token',body:{ids:['one','two']} });
    expect(keycloak.readStaffLabels).toHaveBeenCalledWith('tenant-a',['one','two']);
    expect(() => controller.staffLabels({tenantId:'tenant-a',internalToken:'wrong',body:{ids:['one']}})).toThrow();
    expect(() => controller.staffLabels({tenantId:'tenant-a',internalToken:'internal-token',body:{ids:['one','two','three']}})).toThrow();
    expect(keycloak.readStaffLabels).toHaveBeenCalledTimes(1);
  });

  it('restricts exact staff status reads to the trusted tenant envelope and two IDs', () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    controller.staffEnabled({ tenantId: 'tenant-a', internalToken: 'internal-token', body: { ids: ['one', 'two'] } });
    expect(keycloak.readStaffEnabled).toHaveBeenCalledWith('tenant-a', ['one', 'two']);
    expect(() => controller.staffEnabled({ tenantId: 'tenant-a', internalToken: 'wrong', body: { ids: ['one'] } })).toThrow();
    expect(() => controller.staffEnabled({ tenantId: 'tenant-a', internalToken: 'internal-token', body: { ids: ['one', 'two', 'three'] } })).toThrow();
    expect(() => controller.staffEnabled({ tenantId: 'tenant-a', internalToken: 'internal-token', body: { ids: ['one'], tenantId: 'other' } })).toThrow();
    expect(keycloak.readStaffEnabled).toHaveBeenCalledTimes(1);
  });

  it('limits the dedicated reader token to task role queries and retains owner access', () => {
    const directory = mkdtempSync(join(tmpdir(), 'iam-task-reader-'));
    const oldPath = process.env.IAM_TASK_ROLE_READER_TOKEN_FILE;
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    const body = { mode: 'membership', roleIds: ['role-a'], principalId: 'human-a', cameraId: 'camera-a' };
    try {
      const file = join(directory, 'reader');
      writeFileSync(file, 'synthetic-reader-only');
      process.env.IAM_TASK_ROLE_READER_TOKEN_FILE = file;
      controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'synthetic-reader-only', body });
      controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'internal-token', body });
      expect(() => controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'wrong', body })).toThrow();
      expect(() => controller.taskRoles({ tenantId: 'tenant-a', body })).toThrow();
      expect(() => controller.upsertRole({ tenantId: 'tenant-a', internalToken: 'synthetic-reader-only', body: {} })).toThrow();
      expect(() => controller.upsertBinding({ tenantId: 'tenant-a', internalToken: 'synthetic-reader-only', body: {} })).toThrow();
      expect(iam.resolveTaskRoles).toHaveBeenCalledTimes(2);
      process.env.IAM_TASK_ROLE_READER_TOKEN_FILE = join(directory, 'missing');
      expect(() => controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'synthetic-reader-only', body })).toThrow();
      controller.taskRoles({ tenantId: 'tenant-a', internalToken: 'internal-token', body });
    } finally {
      if (oldPath === undefined) delete process.env.IAM_TASK_ROLE_READER_TOKEN_FILE;
      else process.env.IAM_TASK_ROLE_READER_TOKEN_FILE = oldPath;
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('restricts Command Tower IAM scope to its TLS, tenant, token and exact camera decisions', async () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    const directory = mkdtempSync(join(tmpdir(), 'iam-command-tower-'));
    const file = join(directory, 'scope-token');
    const env = jest.replaceProperty(process, 'env', { ...process.env });
    const secureSocket = new TLSSocket(new Socket());
    const plainSocket = new Socket();
    const context = (netSocket: Socket) => new TcpContext([
      { netSocket } as ReturnType<TcpContext['getSocketRef']>, 'iam.command-tower.scope.resolve.v1',
    ]);
    const tls = context(secureSocket);
    const camera = { cameraId: 'registry-a', siteId: 'site-a', zoneId: 'zone-a' };
    const body = { subject: 'human-a', sid: 'session-a', siteId: 'site-a', cameras: [camera] };
    const carrier = { tenantId: 'tenant-a', internalToken: 'dedicated-scope-token', body };
    keycloakProvisioner.isEnabledTenantRealm.mockImplementation(async tenantId => ['tenant-a', 'tenant-b'].includes(tenantId));
    try {
      delete process.env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE;
      await expect(controller.resolveCommandTowerScope(carrier, tls)).rejects.toMatchObject({ status: 403 });
      process.env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE = file;
      writeFileSync(file, carrier.internalToken + '\n');
      await expect(controller.resolveCommandTowerScope({ ...carrier, internalToken: 'internal-token' }, tls))
        .rejects.toMatchObject({ status: 403 });
      await expect(controller.resolveCommandTowerScope(carrier, context(plainSocket))).rejects.toMatchObject({ status: 403 });
      for (const invalid of [{ ...body, permissionId: 'other' }, { ...body, cameras: [camera, camera] },
        { ...body, cameras: [{ ...camera, siteId: 'site-b' }] }]) {
        await expect(controller.resolveCommandTowerScope({ ...carrier, body: invalid }, tls)).rejects.toMatchObject({ status: 400 });
      }
      expect(keycloakProvisioner.isEnabledTenantRealm).not.toHaveBeenCalled();
      for (const tenantId of ['tenant-unknown', 'tenant-disabled']) {
        await expect(controller.resolveCommandTowerScope({ ...carrier, tenantId }, tls)).rejects.toMatchObject({ status: 403 });
        expect(keycloakProvisioner.isEnabledTenantRealm).toHaveBeenLastCalledWith(tenantId);
      }
      expect(revocations.isRevoked).not.toHaveBeenCalled();
      revocations.isRevoked.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      await expect(controller.resolveCommandTowerScope(carrier, tls)).resolves.toEqual({ revoked: true, allowedCameraIds: [] });
      expect(iam.resolveAllowedCameraIdsForPermission).not.toHaveBeenCalled();
      iam.resolveAllowedCameraIdsForPermission.mockResolvedValueOnce(new Set([camera.cameraId, 'outside']));
      await expect(controller.resolveCommandTowerScope(carrier, tls)).resolves.toEqual({
        revoked: false, allowedCameraIds: [camera.cameraId],
      });
      expect(revocations.isRevoked).toHaveBeenLastCalledWith('tenant-a', body.sid);
      expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith({
        tenantId: 'tenant-a', principalType: 'user', principalIds: [body.subject],
        permissionId: 'operations.ledger.read', cameras: [camera],
      });
      revocations.isRevoked.mockResolvedValueOnce(false);
      iam.resolveAllowedCameraIdsForPermission.mockResolvedValueOnce(new Set());
      await expect(controller.resolveCommandTowerScope({ ...carrier, tenantId: 'tenant-b' }, tls))
        .resolves.toEqual({ revoked: false, allowedCameraIds: [] });
      expect(revocations.isRevoked).toHaveBeenLastCalledWith('tenant-b', body.sid);
      expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenLastCalledWith({
        tenantId: 'tenant-b', principalType: 'user', principalIds: [body.subject],
        permissionId: 'operations.ledger.read', cameras: [camera],
      });
      writeFileSync(file, 'internal-token');
      await expect(controller.resolveCommandTowerScope({ ...carrier, internalToken: 'internal-token' }, tls))
        .rejects.toMatchObject({ status: 403 });
      expect(() => controller.listRoles({ tenantId: 'tenant-a', internalToken: carrier.internalToken })).toThrow();
    } finally {
      secureSocket.destroy();
      plainSocket.destroy();
      env.restore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('routes system-managed device runtime reconciliation through the IAM owner', async () => {
    iam.reconcileDeviceRuntimeAccess.mockResolvedValue({ data: { enabled: true } });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
      keycloakProvisioner as never,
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
      keycloakProvisioner as never,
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

  it('binds signed registration permission snapshots to the exact parent agent', () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    const scopes = (controller as unknown as { permissionContextScopes(context: unknown): string[] }).permissionContextScopes;
    expect(scopes.call(controller, { siteId: 'site-a', cameraId: 'new-camera', cameraRegistration: { agentId: 'agent-a' } })).toEqual(['site:site-a', 'camera:new-camera', 'camera-registration-agent:agent-a']);
    expect(scopes.call(controller, { siteId: 'new-site', siteUpsert: true })).toEqual(['site:new-site', 'site-upsert']);
    expect(scopes.call(controller, { zoneCreation: { floorId: 'floor-a' } })).toEqual(['zone-creation-floor:floor-a']);
    expect(scopes.call(controller, { siteId: 'site-a', cameraId: 'new-camera' })).toEqual(['site:site-a', 'camera:new-camera']);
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
      keycloakProvisioner as never,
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
      keycloakProvisioner as never,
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

  /**
   * HIGH: `iam.users.create` could answer SUCCESS while leaving privileges nobody requested.
   *
   * This half of it lived here. An omitted `roles` was turned into `[]` before it ever reached the
   * owner, and the owner then treated `[]` as "do nothing" — so a caller who specified no roles was
   * told the account's roles were exactly what it asked for while every existing one stayed on it.
   * `undefined` has to survive as `undefined`: it is what means "not specifying roles", and it is a
   * different request from "converge to none".
   */
  it('passes an omitted role list through as omitted, never as an empty set', async () => {
    keycloak.createUser.mockResolvedValue({ success: true, userId: 'user-1' });
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
      keycloakProvisioner as never,
    );
    const envelope = { tenantId: 'tenant-a', internalToken: 'internal-token' };

    await controller.createUser({ ...envelope, body: { email: 'first@acme.example' } });
    expect(keycloak.createUser).toHaveBeenCalledWith('tenant-a', {
      email: 'first@acme.example',
      firstName: undefined,
      lastName: undefined,
      realmRoles: undefined,
    });

    // And a list that WAS specified still arrives as the set that was asked for.
    await controller.createUser({
      ...envelope,
      body: { email: 'first@acme.example', roles: ['admin'] },
    });
    expect(keycloak.createUser).toHaveBeenLastCalledWith(
      'tenant-a',
      expect.objectContaining({ realmRoles: ['admin'] }),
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
      keycloakProvisioner as never,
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
      keycloakProvisioner as never,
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
      keycloakProvisioner as never,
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
      keycloakProvisioner as never,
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

  it('scopes the Keycloak provisioner commands to the envelope tenant', async () => {
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
      keycloakProvisioner as never,
    );
    keycloakProvisioner.ensureRealm.mockResolvedValue({ success: true });
    keycloakProvisioner.ensureClients.mockResolvedValue({ success: true });
    keycloakProvisioner.ensureRealmRoles.mockResolvedValue({ success: true });

    // Every body carries a hostile tenantId. The realm these commands converge is the
    // envelope tenant the internal-RPC adapter cross-checks, and a body field must never
    // be able to steer a converge at another customer's realm.
    const envelope = { tenantId: 'tenant-a', internalToken: 'internal-token' };
    await controller.ensureKeycloakRealm({
      ...envelope,
      body: { tenantId: 'tenant-b', displayName: 'Tenant A' },
    });
    await controller.ensureKeycloakClients({ ...envelope, body: { tenantId: 'tenant-b' } });
    await controller.ensureKeycloakRealmRoles({
      ...envelope,
      body: { tenantId: 'tenant-b', roles: ['admin'] },
    });

    expect(keycloakProvisioner.ensureRealm).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      displayName: 'Tenant A',
    });
    expect(keycloakProvisioner.ensureClients).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      nativeCredentialLoginEnabled: false,
    });
    expect(keycloakProvisioner.ensureRealmRoles).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      roles: ['admin'],
    });
  });

  it('refuses provisioner commands with no internal token, no tenant or no body', async () => {
    const controller = new IamController(
      iam as never,
      revocations as never,
      cameraReferences as never,
      keycloak as never,
      keycloakProvisioner as never,
    );

    // These refusals are synchronous by design: the payload is judged before any Keycloak
    // work is scheduled, so the provisioner is never reached at all.
    expect(() =>
      controller.ensureKeycloakRealm({ tenantId: 'tenant-a', body: { displayName: 'A' } }),
    ).toThrow('invalid internal token');
    expect(() =>
      controller.ensureKeycloakClients({ internalToken: 'internal-token', body: {} }),
    ).toThrow('tenantId is required');
    expect(() =>
      controller.ensureKeycloakRealm({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: {},
      }),
    ).toThrow('displayName is required');
    expect(() =>
      controller.ensureKeycloakRealmRoles({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: { roles: [] },
      }),
    ).toThrow('roles is required');

    expect(keycloakProvisioner.ensureRealm).not.toHaveBeenCalled();
    expect(keycloakProvisioner.ensureClients).not.toHaveBeenCalled();
    expect(keycloakProvisioner.ensureRealmRoles).not.toHaveBeenCalled();
  });

  describe('iam.tenant.bootstrap-roles', () => {
    const tenantRoles = { bootstrapRoles: jest.fn() };

    function bootstrapController() {
      return new IamController(
        iam as never,
        revocations as never,
        cameraReferences as never,
        keycloak as never,
        keycloakProvisioner as never,
        undefined as never,
        tenantRoles as never,
      );
    }

    it('forwards only the entitlement snapshot pointer, with the realm off the envelope', async () => {
      tenantRoles.bootstrapRoles.mockResolvedValue({
        success: true,
        realm: 'tenant-a',
        results: [],
      });

      await bootstrapController().bootstrapTenantRoles({
        tenantId: 'tenant-a',
        internalToken: 'internal-token',
        body: {
          tenantAggregateId: 'aggregate-1',
          planId: 'premium-shared',
          entitlementRevision: 7,
        },
      });

      expect(tenantRoles.bootstrapRoles).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        tenantAggregateId: 'aggregate-1',
        planId: 'premium-shared',
        entitlementRevision: 7,
      });
    });

    it('refuses an unknown body field rather than ignoring it', () => {
      tenantRoles.bootstrapRoles.mockClear();
      const controller = bootstrapController();
      const pointer = {
        tenantAggregateId: 'aggregate-1',
        planId: 'premium-shared',
        entitlementRevision: 7,
      };

      // The one that mattered: the realm comes off the ENVELOPE, so a body `tenantId` used to be
      // silently dropped. An envelope naming tenant A with a body naming tenant B mutated A and
      // answered OK — a routing mismatch reported as a success.
      expect(() =>
        controller.bootstrapTenantRoles({
          tenantId: 'tenant-a',
          internalToken: 'internal-token',
          body: { ...pointer, tenantId: 'tenant-b' },
        }),
      ).toThrow('unknown fields in iam.tenant.bootstrap-roles body: tenantId');
      expect(() =>
        controller.bootstrapTenantRoles({
          tenantId: 'tenant-a',
          internalToken: 'internal-token',
          body: { ...pointer, somethingElse: 1 },
        }),
      ).toThrow('unknown fields in iam.tenant.bootstrap-roles body: somethingElse');

      expect(tenantRoles.bootstrapRoles).not.toHaveBeenCalled();
    });

    // A command-name constant nobody imports pins nothing. This reads what Nest actually
    // registered, so a hand-written literal creeping back into the decorator turns it red — which
    // a comparison between the two constants could not, once both import the same one.
    it('registers the shared command-name constant, not a literal of its own', () => {
      const pattern = Reflect.getMetadata(
        'microservices:pattern',
        IamController.prototype.bootstrapTenantRoles,
      );

      expect(pattern).toEqual([{ cmd: IAM_INTERNAL_COMMANDS.tenantBootstrapRoles }]);
    });

    it('refuses a caller-supplied role or permission list rather than ignoring it', () => {
      // Ignoring the field would make it a configuration surface that changes nothing: the caller
      // believes it decided what the tenant's admin may do, and nothing says otherwise.
      for (const derived of ['roles', 'permissionIds', 'permissions', 'entitlements']) {
        expect(() =>
          bootstrapController().bootstrapTenantRoles({
            tenantId: 'tenant-a',
            internalToken: 'internal-token',
            body: {
              tenantAggregateId: 'aggregate-1',
              planId: 'premium-shared',
              entitlementRevision: 7,
              [derived]: ['prod.admin'],
            },
          }),
        ).toThrow(`${derived} is derived from the entitlement snapshot`);
      }
    });

    it('refuses a payload with no token, no tenant, or an incomplete snapshot pointer', () => {
      tenantRoles.bootstrapRoles.mockClear();
      const controller = bootstrapController();
      const envelope = { tenantId: 'tenant-a', internalToken: 'internal-token' };

      expect(() =>
        controller.bootstrapTenantRoles({
          tenantId: 'tenant-a',
          body: { tenantAggregateId: 'a', planId: 'p', entitlementRevision: 1 },
        }),
      ).toThrow('invalid internal token');
      expect(() =>
        controller.bootstrapTenantRoles({
          ...envelope,
          body: { planId: 'p', entitlementRevision: 1 },
        }),
      ).toThrow('tenantAggregateId is required');
      expect(() =>
        controller.bootstrapTenantRoles({
          ...envelope,
          body: { tenantAggregateId: 'a', entitlementRevision: 1 },
        }),
      ).toThrow('planId is required');
      expect(() =>
        controller.bootstrapTenantRoles({
          ...envelope,
          body: { tenantAggregateId: 'a', planId: 'p' },
        }),
      ).toThrow('entitlementRevision is required');

      expect(tenantRoles.bootstrapRoles).not.toHaveBeenCalled();
    });
  });

  describe('iam.operator-realm.bootstrap', () => {
    const operatorRealm = { bootstrap: jest.fn() };

    function operatorController() {
      return new IamController(
        iam as never,
        revocations as never,
        cameraReferences as never,
        keycloak as never,
        keycloakProvisioner as never,
        undefined as never,
        undefined as never,
        undefined as never,
        operatorRealm as never,
      );
    }

    it('forwards the address, with the realm off the envelope and the actor off the envelope', async () => {
      operatorRealm.bootstrap.mockResolvedValue({
        success: true,
        realm: 'veyviz-operators',
        results: [],
      });

      await operatorController().bootstrapOperatorRealm({
        tenantId: 'veyviz-operators',
        actorId: 'operator-1',
        internalToken: 'internal-token',
        body: { adminEmail: 'owner@veyviz.com' },
      });

      expect(operatorRealm.bootstrap).toHaveBeenCalledWith({
        tenantId: 'veyviz-operators',
        adminEmail: 'owner@veyviz.com',
        actorId: 'operator-1',
        bootstrapAuthorization: undefined,
      });
    });

    it('carries the bootstrap assertion through without inspecting it', async () => {
      // The class-level guard proves the caller is inside the mesh — which every pod in the cell
      // can do. The assertion proves the deployment authority approved this realm and this
      // address, and it is verified in the service against the CONFIGURED realm, a value this
      // controller does not read. Two copies of that decision would mean the weaker one is what a
      // later handler gets written against.
      operatorRealm.bootstrap.mockResolvedValue({ success: true, realm: 'x', results: [] });

      await operatorController().bootstrapOperatorRealm({
        tenantId: 'veyviz-operators',
        actorId: 'operator-1',
        internalToken: 'internal-token',
        body: { adminEmail: 'owner@veyviz.com', bootstrapAuthorization: 'deadbeef' },
      });

      expect(operatorRealm.bootstrap).toHaveBeenCalledWith(
        expect.objectContaining({ bootstrapAuthorization: 'deadbeef' }),
      );
    });

    it('relays a non-string assertion as absent, so the service refuses with its own code', async () => {
      // `{ bootstrapAuthorization: true }` must not become the string `"true"` and must not throw a
      // 400 about a field shape: the refusal an operator has to act on is
      // `operator_bootstrap_authorization_invalid`, which names what to go and fix.
      operatorRealm.bootstrap.mockResolvedValue({ success: false, realm: 'x', results: [] });

      await operatorController().bootstrapOperatorRealm({
        tenantId: 'veyviz-operators',
        actorId: 'operator-1',
        internalToken: 'internal-token',
        body: { adminEmail: 'owner@veyviz.com', bootstrapAuthorization: 12345 },
      });

      expect(operatorRealm.bootstrap).toHaveBeenCalledWith(
        expect.objectContaining({ bootstrapAuthorization: undefined }),
      );
    });

    it('refuses without the internal service token, and calls nothing', () => {
      expect(() =>
        operatorController().bootstrapOperatorRealm({
          tenantId: 'veyviz-operators',
          actorId: 'operator-1',
          body: { adminEmail: 'owner@veyviz.com' },
        }),
      ).toThrow('invalid internal token');

      expect(operatorRealm.bootstrap).not.toHaveBeenCalled();
    });

    it('decides the token BEFORE it parses the body, so an unauthenticated caller learns nothing', () => {
      // Reading the token later still refuses the call, so the test above stayed green when the
      // check moved. What it stopped protecting is this: an unauthenticated caller would be told
      // which body fields the command accepts, learning its shape from a request it was never
      // entitled to make.
      expect(() =>
        operatorController().bootstrapOperatorRealm({
          tenantId: 'veyviz-operators',
          actorId: 'operator-1',
          body: { realm: 'kgf-studio', permissionIds: ['platform.break_glass.execute'] },
        }),
      ).toThrow('invalid internal token');

      expect(operatorRealm.bootstrap).not.toHaveBeenCalled();
    });

    it('refuses a body field it does not accept rather than dropping it', () => {
      const envelope = {
        tenantId: 'veyviz-operators',
        actorId: 'operator-1',
        internalToken: 'internal-token',
      };

      // A caller that sends `realm` believes it is choosing which realm gets an operator console.
      // Dropping that silently is the same defect the tenant bootstrap refuses one layer out.
      expect(() =>
        operatorController().bootstrapOperatorRealm({
          ...envelope,
          body: { adminEmail: 'owner@veyviz.com', realm: 'kgf-studio' },
        }),
      ).toThrow('unsupported fields for iam.operator-realm.bootstrap: realm');
      expect(() =>
        operatorController().bootstrapOperatorRealm({
          ...envelope,
          body: { adminEmail: 'owner@veyviz.com', permissionIds: ['platform.break_glass.execute'] },
        }),
      ).toThrow('unsupported fields for iam.operator-realm.bootstrap: permissionIds');
      expect(() => operatorController().bootstrapOperatorRealm({ ...envelope, body: {} })).toThrow(
        'adminEmail is required',
      );

      expect(operatorRealm.bootstrap).not.toHaveBeenCalled();
    });

    // The decorator carries a LITERAL, because the architecture-inventory generator resolves a
    // literal and silently skips a bare imported constant. This reads what Nest actually
    // registered and compares it to the constant callers import, so the two cannot drift and the
    // governed catalog entry cannot change without turning this red.
    it('registers the command name callers import', () => {
      const pattern = Reflect.getMetadata(
        'microservices:pattern',
        IamController.prototype.bootstrapOperatorRealm,
      );

      expect(pattern).toEqual([{ cmd: IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND }]);
      expect(IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND).toBe('iam.operator-realm.bootstrap');
    });
  });

  it('clamps only scoped email discovery deadlines and rejects expired or oversized batches', () => {
    const controller = new IamController(iam as never, revocations as never, cameraReferences as never, keycloak as never, keycloakProvisioner as never);
    const now = jest.spyOn(Date, 'now').mockReturnValue(100_000);
    const tenants = [{ realm: 'r1', displayName: 'Business 1' }];
    try {
      controller.discoverTenantsByUserEmail({ internalToken: 'internal-token', body: { email: 'person@example.com', tenants, deadlineAt: 200_000 } });
      expect(keycloak.discoverTenantsByUserEmail).toHaveBeenCalledWith('person@example.com', tenants, 105_000);
      keycloak.discoverTenantsByUserEmail.mockClear();
      expect(() => controller.discoverTenantsByUserEmail({ internalToken: 'internal-token', body: { email: 'person@example.com', tenants, deadlineAt: 99_999 } })).toThrow('invalid discovery');
      expect(() => controller.discoverTenantsByUserEmail({ internalToken: 'internal-token', body: { email: 'person@example.com', tenants: Array(51).fill(tenants[0]), deadlineAt: 100_010 } })).toThrow('invalid discovery');
      expect(keycloak.discoverTenantsByUserEmail).not.toHaveBeenCalled();
      controller.discoverTenantsByUserEmail({ internalToken: 'internal-token', body: { email: 'person@example.com', tenants } });
      expect(keycloak.discoverTenantsByUserEmail).toHaveBeenCalledWith('person@example.com', tenants);
    } finally { now.mockRestore(); }
  });

});
