import { IamService } from './iam.service';

type Chain = {
  session: jest.Mock;
  lean: jest.Mock;
  exec: jest.Mock;
};

function chain<T>(value: T): Chain {
  const query = {} as Chain;
  query.session = jest.fn().mockReturnValue(query);
  query.lean = jest.fn().mockReturnValue(query);
  query.exec = jest.fn().mockResolvedValue(value);
  return query;
}

// The real MongoBulkWriteError copies the FIRST write error's code to the top
// level while keeping the full array (mongodb driver bulk/common.ts), so a
// mixed failure arrives as code 11000 + a non-11000 entry in writeErrors.
const driverRealMixedBulkError = () =>
  Object.assign(new Error('bulk write failed'), {
    code: 11000,
    writeErrors: [{ code: 11000 }, { code: 121 }],
  });

const pureDuplicateError = () =>
  Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

function baseModels() {
  const roleModel = {
    findOne: jest.fn(() => chain(null)),
    findOneAndUpdate: jest.fn(() =>
      chain({ id: 'role-1', tenantId: 'tenant-a', name: 'Ops', builtIn: false, status: 'active' }),
    ),
  };
  const permissionModel = {
    find: jest.fn(() => chain([{ key: 'perm.a' }, { key: 'perm.b' }, { key: 'camera.view' }])),
  };
  const bindingModel = { find: jest.fn(() => chain([])) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { roleModel, permissionModel, bindingModel, audit };
}

function harness(insertMany: jest.Mock, { withOutbox = true }: { withOutbox?: boolean } = {}) {
  const { roleModel, permissionModel, bindingModel, audit } = baseModels();
  const rolePermissionModel = {
    find: jest.fn(() => chain([])),
    deleteMany: jest.fn(() => ({ exec: jest.fn().mockResolvedValue(undefined) })),
    insertMany,
  };
  const securityOutbox = withOutbox
    ? {
        withSecurityTransaction: jest.fn(
          async (_operation: string, handler: (session: unknown) => Promise<unknown>) =>
            handler({ id: 'session-1' }),
        ),
        appendMany: jest.fn().mockResolvedValue(undefined),
        principalInvalidation: jest.fn((value: unknown) => value),
      }
    : undefined;
  const service = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
    audit as never,
    securityOutbox as never,
  );
  return { service, rolePermissionModel, roleModel, bindingModel, audit, securityOutbox };
}

// Stateful transactional harness: only writes that carry the transaction's
// session stage against it (applied when the handler resolves, discarded when
// it rejects — the documented session.withTransaction contract). Writes that
// DON'T carry the session apply immediately, so a production call that drops
// { session } turns the rollback test red instead of silently passing.
function transactionalHarness(insertManyError?: unknown) {
  const { roleModel, permissionModel, bindingModel, audit } = baseModels();
  const committedRows: Array<{ tenantId: string; roleId: string; permissionId: string }> = [
    { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.old' },
  ];
  let staged: Array<() => void> = [];
  const applyOrStage = (options: { session?: unknown } | undefined, write: () => void) => {
    if (options?.session) staged.push(write);
    else write();
  };

  const rolePermissionModel = {
    find: jest.fn(() => chain(committedRows.map((row) => ({ permissionId: row.permissionId })))),
    deleteMany: jest.fn(
      (filter: { tenantId: string; roleId: string }, options?: { session?: unknown }) => ({
        exec: jest.fn().mockImplementation(async () => {
          applyOrStage(options, () => {
            for (let index = committedRows.length - 1; index >= 0; index -= 1) {
              const row = committedRows[index];
              if (row.tenantId === filter.tenantId && row.roleId === filter.roleId) {
                committedRows.splice(index, 1);
              }
            }
          });
        }),
      }),
    ),
    insertMany: jest.fn(
      async (
        docs: Array<{ tenantId: string; roleId: string; permissionId: string }>,
        options?: { session?: unknown },
      ) => {
        if (insertManyError) {
          // ordered:false applies the non-failing documents before surfacing the
          // error; model that partial application so only the transaction can undo it.
          applyOrStage(options, () => {
            committedRows.push(...docs.slice(0, 1));
          });
          throw insertManyError;
        }
        applyOrStage(options, () => {
          committedRows.push(...docs);
        });
      },
    ),
  };
  const securityOutbox = {
    withSecurityTransaction: jest.fn(
      async (_operation: string, handler: (session: unknown) => Promise<unknown>) => {
        staged = [];
        try {
          const result = await handler({ id: 'session-1' });
          staged.forEach((apply) => apply());
          return result;
        } finally {
          staged = [];
        }
      },
    ),
    appendMany: jest.fn().mockResolvedValue(undefined),
    principalInvalidation: jest.fn((value: unknown) => value),
  };
  const service = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
    audit as never,
    securityOutbox as never,
  );
  return { service, committedRows, bindingModel, securityOutbox, audit };
}

const upsert = (service: IamService, permissionIds: string[]) =>
  service.upsertRole({ id: 'role-1', name: 'Ops', permissionIds }, 'tenant-a', 'actor-1');

describe('IamService.upsertRole role-permission writes (C7)', () => {
  const boundPrincipal = {
    tenantId: 'tenant-a',
    principalType: 'user',
    principalId: 'reader-a',
    roleId: 'role-1',
    scope: 'global',
  };

  it.each([
    [['perm.a', 'perm.b'], ['perm.a'], 'reduction'],
    [['camera.view', 'perm.a'], ['camera.view', 'perm.b'], 'reduction'],
    [['perm.a'], ['perm.a', 'perm.b'], 'expansion'],
    [['perm.a', 'perm.b'], ['perm.b', 'perm.a', 'perm.a'], undefined],
    [[' PERM.A ', 'perm.a'], ['perm.a'], undefined],
  ])('classifies the complete permission set %j -> %j as %s', async (before, after, change) => {
    const { service, rolePermissionModel, bindingModel, securityOutbox } = harness(jest.fn());
    rolePermissionModel.find.mockImplementation(() =>
      chain((before as string[]).map((permissionId) => ({ permissionId }))),
    );
    bindingModel.find.mockImplementation(() => chain([boundPrincipal] as never));
    await upsert(service, after as string[]);
    if (change) {
      expect(bindingModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', roleId: 'role-1' });
      expect(securityOutbox!.principalInvalidation).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-a',
          principalId: 'reader-a',
          authorizationChange: change,
          reason: 'role_permissions_changed',
        }),
      );
    } else {
      expect(securityOutbox!.appendMany).not.toHaveBeenCalled();
    }
  });

  it('rolls back role mappings when the invalidation append fails, then commits on retry', async () => {
    const { service, committedRows, bindingModel, securityOutbox, audit } = transactionalHarness();
    bindingModel.find.mockImplementation(() => chain([boundPrincipal] as never));
    securityOutbox.appendMany.mockRejectedValueOnce(new Error('outbox unavailable'));
    await expect(upsert(service, ['perm.a'])).rejects.toThrow('outbox unavailable');
    expect(committedRows).toEqual([
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.old' },
    ]);
    expect(audit.record).not.toHaveBeenCalled();
    await upsert(service, ['perm.a']);
    expect(committedRows).toEqual([
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.a' },
    ]);
    expect(securityOutbox.appendMany).toHaveBeenCalledTimes(2);
  });

  it('invalidates bound principals on non-live role deletion using the tenant-scoped lookup', async () => {
    const { service, roleModel, bindingModel, securityOutbox } = harness(jest.fn());
    bindingModel.find.mockImplementation(() => chain([boundPrincipal] as never));
    Object.assign(roleModel, { deleteOne: jest.fn(() => chain({ deletedCount: 1 })) });
    Object.assign(bindingModel, { deleteMany: jest.fn(() => chain({ deletedCount: 1 })) });
    await service.deleteRole('role-1', 'tenant-a', 'actor-1');
    expect(bindingModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', roleId: 'role-1' });
    expect(securityOutbox!.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'reader-a',
        reason: 'role_deleted',
        authorizationChange: 'reduction',
      }),
    );
  });

  it('surfaces a non-duplicate insert failure so the security transaction aborts instead of committing a permission loss', async () => {
    const { service, audit, securityOutbox } = harness(
      jest.fn().mockRejectedValue(new Error('insert failed: connection reset')),
    );

    await expect(upsert(service, ['perm.a', 'perm.b'])).rejects.toThrow(
      'insert failed: connection reset',
    );

    expect(securityOutbox!.withSecurityTransaction).toHaveBeenCalledTimes(1);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('surfaces a driver-real mixed bulk failure whose top-level code is 11000', async () => {
    const { service, audit } = harness(jest.fn().mockRejectedValue(driverRealMixedBulkError()));

    await expect(upsert(service, ['perm.a'])).rejects.toThrow('bulk write failed');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rejects even a pure duplicate-key failure inside a transaction (the server has already aborted it)', async () => {
    const { service, committedRows } = transactionalHarness(pureDuplicateError());

    await expect(upsert(service, ['perm.a'])).rejects.toThrow('E11000');
    expect(committedRows).toEqual([
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.old' },
    ]);
  });

  it('rejects a bulk failure carrying a write-concern error even when every write error is a duplicate', async () => {
    const writeConcernBulkError = Object.assign(new Error('bulk write failed'), {
      code: 11000,
      writeErrors: [{ code: 11000 }],
      writeConcernErrors: [{ code: 64, errmsg: 'waiting for replication timed out' }],
    });
    const { service, audit } = harness(jest.fn().mockRejectedValue(writeConcernBulkError), {
      withOutbox: false,
    });

    await expect(upsert(service, ['perm.a'])).rejects.toThrow('bulk write failed');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rejects a bulk failure whose write-concern error is nested under result.getWriteConcernError()', async () => {
    // Where the mongodb 6.x driver actually puts a combined write-concern
    // failure - not on the top-level fields.
    const nestedConcernBulkError = Object.assign(new Error('bulk write failed'), {
      code: 11000,
      writeErrors: [{ code: 11000 }],
      result: { getWriteConcernError: () => ({ code: 64, errmsg: 'replication timed out' }) },
    });
    const { service, audit } = harness(jest.fn().mockRejectedValue(nestedConcernBulkError), {
      withOutbox: false,
    });

    await expect(upsert(service, ['perm.a'])).rejects.toThrow('bulk write failed');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rejects a bulk failure that hides a validation error in error.results beside duplicate-only writeErrors', async () => {
    // Mongoose 8 puts per-document validation failures in error.results while
    // the server-side duplicates land in writeErrors - both can happen at once.
    const mixedResultsBulkError = Object.assign(new Error('bulk write failed'), {
      code: 11000,
      writeErrors: [{ code: 11000 }],
      results: [
        Object.assign(new Error('permission validation failed'), { name: 'ValidationError' }),
      ],
    });
    const { service, audit } = harness(jest.fn().mockRejectedValue(mixedResultsBulkError), {
      withOutbox: false,
    });

    await expect(upsert(service, ['perm.a'])).rejects.toThrow('bulk write failed');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('tolerates a pure duplicate-key collision outside a transaction', async () => {
    const { service, audit } = harness(jest.fn().mockRejectedValue(pureDuplicateError()), {
      withOutbox: false,
    });

    await expect(upsert(service, ['perm.a'])).resolves.toBeDefined();
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous permissions when the insert fails mid-transaction (rollback)', async () => {
    const { service, committedRows, audit } = transactionalHarness(driverRealMixedBulkError());

    await expect(upsert(service, ['perm.a', 'perm.b'])).rejects.toThrow('bulk write failed');

    expect(committedRows).toEqual([
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.old' },
    ]);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('replaces the previous permissions when the transaction commits', async () => {
    const { service, committedRows } = transactionalHarness();

    await expect(upsert(service, ['perm.a', 'perm.b'])).resolves.toBeDefined();

    expect(committedRows).toEqual([
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.a' },
      { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.b' },
    ]);
  });

  describe('migrateLegacyRolePermissions (same C7 class, sessionless migration path)', () => {
    function migrationHarness({
      mappingInsertMany,
      permissionInsertMany,
    }: {
      mappingInsertMany: jest.Mock;
      permissionInsertMany: jest.Mock;
    }) {
      const { roleModel, bindingModel, audit } = baseModels();
      const permissionModel = {
        find: jest.fn(() => chain([])),
        insertMany: permissionInsertMany,
      };
      const rolePermissionModel = {
        find: jest.fn(() => chain([{ roleId: 'role-1', permissionId: 'alert.view' }])),
        deleteMany: jest.fn(() => ({ exec: jest.fn().mockResolvedValue(undefined) })),
        insertMany: mappingInsertMany,
      };
      const service = new IamService(
        permissionModel as never,
        roleModel as never,
        rolePermissionModel as never,
        bindingModel as never,
        { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
        audit as never,
      );
      return { service, audit };
    }

    it('surfaces a non-duplicate mapping insert failure instead of auditing success', async () => {
      const { service, audit } = migrationHarness({
        mappingInsertMany: jest.fn().mockRejectedValue(new Error('mapping insert failed')),
        permissionInsertMany: jest.fn().mockResolvedValue(undefined),
      });

      await expect(service.migrateLegacyRolePermissions('tenant-a', 'actor-1')).rejects.toThrow(
        'mapping insert failed',
      );
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('tolerates pure duplicate-key collisions from concurrent migrations', async () => {
      const { service, audit } = migrationHarness({
        mappingInsertMany: jest.fn().mockRejectedValue(pureDuplicateError()),
        permissionInsertMany: jest.fn().mockRejectedValue(pureDuplicateError()),
      });

      await expect(service.migrateLegacyRolePermissions('tenant-a', 'actor-1')).resolves.toEqual({
        updatedRoles: 1,
        updatedMappings: 2,
      });
      expect(audit.record).toHaveBeenCalledTimes(1);
    });

    it('surfaces a non-duplicate permission-catalog insert failure', async () => {
      const { service, audit } = migrationHarness({
        mappingInsertMany: jest.fn().mockResolvedValue(undefined),
        permissionInsertMany: jest.fn().mockRejectedValue(new Error('catalog insert failed')),
      });

      await expect(service.migrateLegacyRolePermissions('tenant-a', 'actor-1')).rejects.toThrow(
        'catalog insert failed',
      );
      expect(audit.record).not.toHaveBeenCalled();
    });
  });

  it('deduplicates repeated permission ids and refuses silent validation omissions', async () => {
    const insertMany = jest.fn().mockResolvedValue(undefined);
    const { service } = harness(insertMany);

    await upsert(service, ['perm.a', 'perm.a', 'perm.b']);

    expect(insertMany).toHaveBeenCalledWith(
      [
        { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.a' },
        { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'perm.b' },
      ],
      // throwOnValidationError pins mongoose's ordered:false contract: without it,
      // invalid documents are silently OMITTED and insertMany resolves.
      expect.objectContaining({ ordered: false, throwOnValidationError: true }),
    );
  });
});
