import { IamService } from './iam.service';

describe('IamService demo-access bootstrap authority', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      IAM_CATALOG_GOVERNANCE_TENANT: 'platform',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function service() {
    const owner = Object.create(IamService.prototype) as IamService;
    jest.spyOn(owner, 'upsertPermission').mockResolvedValue({} as never);
    jest.spyOn(owner, 'upsertRole').mockResolvedValue({} as never);
    jest.spyOn(owner, 'upsertBinding').mockResolvedValue({} as never);
    return owner;
  }

  const input = {
    tenantId: 'platform',
    actorId: 'admin-1',
    permissions: [{ key: 'camera.streams.read' }],
    roles: [{ id: 'viewer', name: 'viewer' }],
    bindings: [{ id: 'binding-1', principalId: 'user-1' }],
  };

  it('owns governance policy and the ordered permission-role-binding workflow', async () => {
    const owner = service();

    await expect(owner.bootstrapDemoAccess(input)).resolves.toEqual({
      ok: true,
      permissions: 1,
      roles: 1,
      bindings: 1,
    });

    expect(owner.upsertPermission).toHaveBeenCalledWith(
      input.permissions[0],
      'platform',
      'admin-1',
    );
    expect(owner.upsertRole).toHaveBeenCalledWith(input.roles[0], 'platform', 'admin-1', 'viewer');
    expect(owner.upsertBinding).toHaveBeenCalledWith(
      input.bindings[0],
      'platform',
      'admin-1',
      'binding-1',
    );
  });

  it('skips global catalog mutation for a non-governance tenant', async () => {
    const owner = service();

    await expect(
      owner.bootstrapDemoAccess({ ...input, tenantId: 'tenant-a' }),
    ).resolves.toMatchObject({ permissions: 0, roles: 1, bindings: 1 });

    expect(owner.upsertPermission).not.toHaveBeenCalled();
    expect(owner.upsertRole).toHaveBeenCalled();
    expect(owner.upsertBinding).toHaveBeenCalled();
  });
});
