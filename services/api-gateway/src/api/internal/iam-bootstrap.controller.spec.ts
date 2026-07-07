import { InternalIamBootstrapController } from './iam-bootstrap.controller';

function bootstrapBody(tenantId = 'veyviz-prod') {
  return {
    tenantId,
    actorId: 'admin-sub',
    permissions: [
      {
        key: 'camera.streams.read',
        service: 'camera',
        resource: 'streams',
        action: 'read',
      },
    ],
    roles: [
      {
        id: 'prod.viewer',
        name: 'prod.viewer',
        permissionIds: ['camera.streams.read'],
      },
    ],
    bindings: [
      {
        id: 'prod.viewer.binding',
        principalType: 'user' as const,
        principalId: 'viewer-sub',
        roleId: 'prod.viewer',
        scope: 'global' as const,
      },
    ],
  };
}

describe('InternalIamBootstrapController', () => {
  function createController(isGovernanceTenant: boolean) {
    const iamService = {
      isCatalogGovernanceTenant: jest.fn(() => isGovernanceTenant),
      upsertPermission: jest.fn(async () => ({ ok: true })),
      upsertRole: jest.fn(async () => ({ ok: true })),
      upsertBinding: jest.fn(async () => ({ ok: true })),
      discoverTenantsByUserEmail: jest.fn(async () => ({
        status: 'single',
        tenant: {
          realm: 'veyviz-prod-b',
          displayName: 'Veyviz Production B',
        },
      })),
    };

    return {
      controller: new InternalIamBootstrapController(iamService as never),
      iamService,
    };
  }

  it('seeds the permission catalog for the governance tenant', async () => {
    const { controller, iamService } = createController(true);
    const body = bootstrapBody('veyviz-prod');

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 1,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.isCatalogGovernanceTenant).toHaveBeenCalledWith(
      'veyviz-prod',
    );
    expect(iamService.upsertPermission).toHaveBeenCalledWith(
      'veyviz-prod',
      'admin-sub',
      body.permissions[0],
    );
    expect(iamService.upsertRole).toHaveBeenCalledWith(
      'veyviz-prod',
      body.roles[0],
      'admin-sub',
      'prod.viewer',
    );
    expect(iamService.upsertBinding).toHaveBeenCalledWith(
      'veyviz-prod',
      body.bindings[0],
      'admin-sub',
      'prod.viewer.binding',
    );
  });

  it('skips permission catalog mutation for extra tenant realms', async () => {
    const { controller, iamService } = createController(false);
    const body = bootstrapBody('veyviz-prod-b');

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.isCatalogGovernanceTenant).toHaveBeenCalledWith(
      'veyviz-prod-b',
    );
    expect(iamService.upsertPermission).not.toHaveBeenCalled();
    expect(iamService.upsertRole).toHaveBeenCalledWith(
      'veyviz-prod-b',
      body.roles[0],
      'admin-sub',
      'prod.viewer',
    );
    expect(iamService.upsertBinding).toHaveBeenCalledWith(
      'veyviz-prod-b',
      body.bindings[0],
      'admin-sub',
      'prod.viewer.binding',
    );
  });

  it('delegates tenant discovery to IAM service', async () => {
    const { controller, iamService } = createController(false);
    const body = {
      email: 'karthikababu3050@gmail.com',
      tenants: [
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      ],
    };

    await expect(
      controller.discoverTenantByKeycloakUser(body),
    ).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });
    expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledWith(
      body.email,
      body.tenants,
    );
  });
});
