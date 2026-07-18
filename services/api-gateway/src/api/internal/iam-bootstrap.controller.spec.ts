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
  function createController() {
    const iamService = {
      bootstrapDemoAccess: jest.fn(async (body) => ({
        ok: true,
        permissions: body.permissions.length,
        roles: body.roles.length,
        bindings: body.bindings.length,
      })),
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
    const { controller, iamService } = createController();
    const body = bootstrapBody('veyviz-prod');

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 1,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.bootstrapDemoAccess).toHaveBeenCalledWith(body);
  });

  it('delegates extra tenant bootstrap policy to the IAM owner', async () => {
    const { controller, iamService } = createController();
    const body = bootstrapBody('veyviz-prod-b');

    iamService.bootstrapDemoAccess.mockResolvedValueOnce({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.bootstrapDemoAccess).toHaveBeenCalledWith(body);
  });

  it('delegates tenant discovery to IAM service', async () => {
    const { controller, iamService } = createController();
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
