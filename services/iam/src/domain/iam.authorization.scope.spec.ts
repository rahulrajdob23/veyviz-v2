import { IamService } from './iam.service';

describe('task role resolution', () => {
  it('requires an active tenant role and a current user binding for the explicit camera', async () => {
    const query = (value: unknown) => ({ maxTimeMS() { return this; }, lean() { return this; }, exec: async () => value });
    const roleModel = { find: jest.fn(() => query([{ id: 'role-a', status: 'active' }, { id: 'disabled', status: 'inactive' }])) };
    const bindingModel = { find: jest.fn(() => query([{ roleId: 'role-a', scope: 'camera', scopeId: 'camera-a', constraints: { network: { sourceCidrs: ['203.0.113.0/24'] } } }])) };
    const topologyReferences = { resolveContext: jest.fn(async (_tenant: string, _type: string, context: { cameraId?: string; sourceIp?: string }) => [context]) };
    const service = Object.create(IamService.prototype) as IamService;
    const destroyedPrincipalModel = { findOne: jest.fn(() => ({ lean() { return this; }, exec: async () => null })) };
    Object.assign(service, { roleModel, bindingModel, topologyReferences, destroyedPrincipalModel });
    const input = { tenantId: 'tenant-a', principalId: 'person-a', roleIds: ['role-a', 'disabled'], cameraId: 'camera-a', sourceIp: '203.0.113.3' };
    await expect(service.resolveTaskRoles(input)).resolves.toEqual({ activeRoleIds: ['role-a'], matchedRoleIds: ['role-a'] });
    expect(roleModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: { $in: ['role-a', 'disabled'] } });
    expect(bindingModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', principalType: 'user', principalId: 'person-a', roleId: { $in: ['role-a'] } });
    await expect(service.resolveTaskRoles({ ...input, cameraId: 'camera-b' })).resolves.toEqual({ activeRoleIds: ['role-a'], matchedRoleIds: [] });
    await expect(service.resolveTaskRoles({ ...input, sourceIp: '192.0.2.1' })).resolves.toEqual({ activeRoleIds: ['role-a'], matchedRoleIds: [] });
    destroyedPrincipalModel.findOne.mockReturnValueOnce({ lean() { return this; }, exec: async () => ({ id: 'destroyed' }) } as never);
    await expect(service.resolveTaskRoles(input)).resolves.toEqual({ activeRoleIds: ['role-a'], matchedRoleIds: [] });
    await expect(service.resolveTaskRoles({ ...input, roleIds: Array.from({ length: 17 }, (_, i) => `r${i}`) })).rejects.toThrow('INVALID_TASK_ROLE_QUERY');
  });
});

function createLeanQuery(result: unknown) {
  const exec = jest.fn().mockResolvedValue(result);
  const lean = jest.fn().mockReturnValue({ exec });
  return { lean, exec };
}

function createFindModel(result: unknown) {
  const query = createLeanQuery(result);
  return {
    model: {
      find: jest.fn().mockReturnValue({ lean: query.lean }),
    },
    find: query,
  };
}

function execResult(result: unknown) {
  return {
    exec: jest.fn().mockResolvedValue(result),
  };
}

describe('IamService authorization scope', () => {
  it('allows exact site-only floor access but refuses foreign site, zone and camera grants', async () => {
    const binding = { roleId: 'role-a', scope: 'site', scopeId: 'site-a' };
    const service = Object.create(IamService.prototype) as IamService;
    Object.assign(service, {
      bindingModel: { find: jest.fn(() => ({ lean: () => ({ exec: async () => [binding] }) })) },
      topologyReferences: { resolveContext: jest.fn(async (_tenant: string, _principal: string, context: { siteId: string }) => [context]) },
      loadPermissionsByRole: jest.fn().mockResolvedValue({
        queryMs: 0, permissionByRole: new Map([['role-a', new Set(['topology.sites.read', 'topology.sites.write'])]]),
      }),
      traceAuthorizationResolution: jest.fn(),
    });
    const resolve = () => service.resolvePrincipalPermissions('tenant-a', 'user-a', 'user', { siteId: 'site-a' });
    expect((await resolve()).data.sort()).toEqual(['topology.sites.read', 'topology.sites.write']);
    binding.scopeId = 'site-b';
    expect((await resolve()).data).toEqual([]);
    binding.scope = 'camera'; binding.scopeId = 'camera-a';
    expect((await resolve()).data).toEqual([]);
    binding.scope = 'zone'; binding.scopeId = 'zone-a';
    expect((await resolve()).data).toEqual([]);
  });

  it('returns only camera IDs allowed by scoped bindings and network constraints', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const rolePermissionRows = [{ roleId: 'role-camera', permissionId: 'camera.streams.read' }];
    const bindingRows = [
      {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        roleId: 'role-camera',
        scope: 'site',
        scopeId: 'site-1',
        constraints: {
          network: {
            sourceCidrs: ['203.0.113.0/24'],
          },
        },
      },
    ];

    const rolePermissionModel = {
      ...createFindModel(rolePermissionRows).model,
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const bindingModel = createFindModel(bindingRows).model;
    const audit = { record: jest.fn(), list: jest.fn() } as any;

    const service = new IamService(
      permissionModel,
      roleModel,
      rolePermissionModel as any,
      bindingModel as any,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit,
    );

    const allowed = await service.resolveAllowedCameraIdsForPermission({
      tenantId: 'tenant-a',
      principalType: 'user',
      principalIds: ['viewer-1'],
      permissionId: 'camera.streams.read',
      sourceIp: '203.0.113.10',
      cameras: [
        { cameraId: 'cam-1', siteId: 'site-1' },
        { cameraId: 'cam-2', siteId: 'site-2' },
      ],
    });

    expect([...allowed]).toEqual(['cam-1']);
    expect((bindingModel.find as jest.Mock).mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: { $in: ['viewer-1'] },
    });
  });

  it('rejects any-scope checks when the source IP fails binding constraints', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const rolePermissionRows = [{ roleId: 'role-alerts', permissionId: 'alerts.alerts.read' }];
    const bindingRows = [
      {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        roleId: 'role-alerts',
        scope: 'global',
        constraints: {
          network: {
            sourceCidrs: ['10.0.0.0/8'],
          },
        },
      },
    ];

    const rolePermissionModel = {
      ...createFindModel(rolePermissionRows).model,
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const bindingModel = createFindModel(bindingRows).model;
    const audit = { record: jest.fn(), list: jest.fn() } as any;

    const service = new IamService(
      permissionModel,
      roleModel,
      rolePermissionModel as any,
      bindingModel as any,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit,
    );

    await expect(
      service.hasPrincipalPermissionInAnyScope({
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        requiredPermissions: ['alerts.alerts.read'],
        sourceIp: '203.0.113.10',
      }),
    ).resolves.toBe(false);
  });

  it('returns the subset of required permissions allowed in any scope with a single scan', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const rolePermissionRows = [
      { roleId: 'role-alerts', permissionId: 'alerts.alerts.read' },
      { roleId: 'role-streams', permissionId: 'camera.streams.read' },
    ];
    const bindingRows = [
      {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        roleId: 'role-alerts',
        scope: 'global',
      },
      {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        roleId: 'role-streams',
        scope: 'site',
        scopeId: 'site-1',
      },
    ];

    const rolePermissionModel = {
      ...createFindModel(rolePermissionRows).model,
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const bindingModel = createFindModel(bindingRows).model;
    const audit = { record: jest.fn(), list: jest.fn() } as any;

    const service = new IamService(
      permissionModel,
      roleModel,
      rolePermissionModel as any,
      bindingModel as any,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit,
    );

    await expect(
      service.resolvePrincipalPermissionsInAnyScope({
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        requiredPermissions: ['alerts.alerts.read', 'camera.streams.read', 'recording.files.read'],
      }),
    ).resolves.toEqual({
      data: ['alerts.alerts.read', 'camera.streams.read'],
    });
    expect((bindingModel.find as jest.Mock).mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'viewer-1',
    });
  });

  it('resolves built-in role permissions without request-time seeding', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    } as any;
    const rolePermissionModel = {
      ...createFindModel([]).model,
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const bindingModel = createFindModel([
      {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        roleId: 'forensics.viewer',
        scope: 'global',
      },
    ]).model;
    const audit = { record: jest.fn(), list: jest.fn() } as any;

    const service = new IamService(
      permissionModel,
      roleModel,
      rolePermissionModel as any,
      bindingModel as any,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit,
    );

    await expect(
      service.hasPrincipalPermissionInAnyScope({
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'viewer-1',
        requiredPermissions: ['forensics.searches.read'],
      }),
    ).resolves.toBe(true);
    expect(permissionModel.updateOne).not.toHaveBeenCalled();
    expect(roleModel.updateOne).not.toHaveBeenCalled();
  });
});
