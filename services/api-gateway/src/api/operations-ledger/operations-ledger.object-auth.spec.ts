import { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';

describe('OperationsLedgerObjectAuth', () => {
  it('deduplicates principal ids and resolves allowed cameras for operations scope', async () => {
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const objectAuth = new OperationsLedgerObjectAuth(
      permissionsResolver as never,
    );

    await expect(
      objectAuth.resolveAllowedCameraIds({
        tenantId: 'tenant-a',
        permissionId: 'operations.ledger.read',
        sourceIp: '127.0.0.1',
        user: {
          sub: 'user-1',
          principalIds: ['group-1', 'user-1', ''],
          principalType: 'user',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: [],
          jti: 'request-1',
          raw: {},
        },
      }),
    ).resolves.toEqual(['cam-1']);

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'group-1'],
      'operations.ledger.read',
      '127.0.0.1',
      'request-1',
    );
  });

  it('treats direct token permission as tenant-wide access', async () => {
    const permissionsResolver = {
      resolvePermissions: jest.fn(),
      resolveAllowedCameraIds: jest.fn(),
    };
    const objectAuth = new OperationsLedgerObjectAuth(
      permissionsResolver as never,
    );

    await expect(
      objectAuth.resolveAllowedCameraIds({
        tenantId: 'tenant-a',
        permissionId: 'operations.ledger.read',
        user: {
          sub: 'user-1',
          principalType: 'user',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: ['operations.ledger.read'],
          raw: {},
        },
      }),
    ).resolves.toBeUndefined();

    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('treats a globally bound IAM permission as tenant-wide access', async () => {
    const permissionsResolver = {
      resolvePermissions: jest
        .fn()
        .mockResolvedValue(['operations.context.write']),
      resolveAllowedCameraIds: jest.fn(),
    };
    const objectAuth = new OperationsLedgerObjectAuth(
      permissionsResolver as never,
    );

    await expect(
      objectAuth.resolveAllowedCameraIds({
        tenantId: 'tenant-a',
        permissionId: 'operations.context.write',
        user: {
          sub: 'admin-1',
          principalType: 'user',
          tenantId: 'tenant-a',
          roles: ['admin'],
          permissions: [],
          jti: 'request-1',
          raw: {},
        },
      }),
    ).resolves.toBeUndefined();

    expect(permissionsResolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'admin-1',
      undefined,
      'request-1',
    );
    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('denies camera access when there is no user principal', async () => {
    const permissionsResolver = {
      resolvePermissions: jest.fn(),
      resolveAllowedCameraIds: jest.fn(),
    };
    const objectAuth = new OperationsLedgerObjectAuth(
      permissionsResolver as never,
    );

    await expect(
      objectAuth.resolveAllowedCameraIds({
        tenantId: 'tenant-a',
        permissionId: 'operations.ledger.read',
      }),
    ).resolves.toEqual([]);

    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });
});
