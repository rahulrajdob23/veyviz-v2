import {
  IAM_AUTHORITY_COLLECTIONS,
  toAuthorityNaturalFilter,
  toPortableIndex,
} from './migrate-topology-iam';

describe('IAM authority migration contract', () => {
  it('owns only human IAM and session revocation collections', () => {
    expect(IAM_AUTHORITY_COLLECTIONS).toEqual([
      'iam_permissions',
      'iam_roles',
      'iam_role_permissions',
      'iam_principal_bindings',
      'session_revocations',
    ]);
  });

  it('keeps Policy Audit history outside the IAM database migration', () => {
    expect(IAM_AUTHORITY_COLLECTIONS).not.toContain('policy_audit' as never);
    expect(IAM_AUTHORITY_COLLECTIONS).not.toContain('iam_audit' as never);
  });

  it('omits null Mongo index options while preserving valid portable options', () => {
    expect(
      toPortableIndex({
        key: { key: 1 },
        name: 'key_1',
        unique: true,
        sparse: null,
        expireAfterSeconds: null,
        partialFilterExpression: null,
      } as never),
    ).toEqual({ key: { key: 1 }, name: 'key_1', unique: true });

    expect(
      toPortableIndex({
        key: { expiresAt: 1 },
        name: 'expiresAt_1',
        sparse: false,
        expireAfterSeconds: 0,
        partialFilterExpression: { status: 'sent' },
      } as never),
    ).toEqual({
      key: { expiresAt: 1 },
      name: 'expiresAt_1',
      sparse: false,
      expireAfterSeconds: 0,
      partialFilterExpression: { status: 'sent' },
    });
  });

  it('replays role permissions by business key instead of Mongo document id', () => {
    expect(
      toAuthorityNaturalFilter('iam_role_permissions', {
        _id: 'source-id',
        tenantId: 'kgf-studio',
        roleId: 'prod.admin',
        permissionId: 'alerts.alerts.delete',
      }),
    ).toEqual({
      tenantId: 'kgf-studio',
      roleId: 'prod.admin',
      permissionId: 'alerts.alerts.delete',
    });
  });

  it('uses stable natural keys for every migrated authority collection', () => {
    expect(toAuthorityNaturalFilter('iam_permissions', { key: 'alerts.read' })).toEqual({
      key: 'alerts.read',
    });
    expect(toAuthorityNaturalFilter('iam_roles', { tenantId: 'tenant-a', id: 'admin' })).toEqual({
      tenantId: 'tenant-a',
      id: 'admin',
    });
    expect(
      toAuthorityNaturalFilter('iam_principal_bindings', {
        tenantId: 'tenant-a',
        id: 'binding-1',
      }),
    ).toEqual({ tenantId: 'tenant-a', id: 'binding-1' });
    expect(toAuthorityNaturalFilter('session_revocations', { _id: 'revocation-1' })).toEqual({
      _id: 'revocation-1',
    });
  });
});
