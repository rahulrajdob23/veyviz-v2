jest.mock('crypto', () => ({
  ...jest.requireActual('crypto'),
  randomUUID: jest.fn(),
}));

import { randomUUID } from 'crypto';
import { IamService } from './iam.service';

type PrincipalType = 'user' | 'client' | 'device';

type BindingDoc = {
  _id?: string | null;
  id: string;
  tenantId: string;
  principalType: PrincipalType;
  principalId: string;
  roleId: string;
  scope: 'global' | 'site' | 'camera' | 'zone';
  scopeId?: string;
  constraints?: Record<string, unknown>;
  constraintsHash?: string;
};

function execResult<T>(value: T) {
  return {
    exec: jest.fn().mockResolvedValue(value),
  };
}

function leanExecResult<T>(value: T) {
  const exec = jest.fn().mockResolvedValue(value);
  return {
    lean: jest.fn().mockReturnValue({ exec }),
    exec,
  };
}

function matchesFilter(doc: BindingDoc, filter: Record<string, unknown>): boolean {
  if (Array.isArray(filter.$or)) {
    return filter.$or.some((entry) => matchesFilter(doc, entry as Record<string, unknown>));
  }
  return Object.entries(filter).every(([key, value]) => {
    const docValue = doc[key as keyof BindingDoc];
    if (
      value &&
      typeof value === 'object' &&
      '$in' in value &&
      Array.isArray((value as { $in?: unknown[] }).$in)
    ) {
      return (value as { $in: unknown[] }).$in.includes(docValue);
    }
    if (value && typeof value === 'object' && '$exists' in value) {
      const exists = docValue !== undefined;
      return Boolean((value as { $exists?: unknown }).$exists) === exists;
    }
    return docValue === value;
  });
}

class InMemoryBindingModel {
  docs: BindingDoc[];

  constructor(docs: BindingDoc[] = []) {
    this.docs = docs.map((doc, index) =>
      doc._id === undefined ? { _id: `oid-${index}`, ...doc } : doc,
    );
  }

  collection = {
    indexes: jest.fn().mockResolvedValue([
      {
        name: 'tenantId_1_principalType_1_principalId_1_roleId_1_scope_1_scopeId_1',
        key: {
          tenantId: 1,
          principalType: 1,
          principalId: 1,
          roleId: 1,
          scope: 1,
          scopeId: 1,
        },
        unique: false,
      },
    ]),
    dropIndex: jest.fn().mockResolvedValue(undefined),
    createIndex: jest.fn().mockResolvedValue('iam_principal_binding_natural_unique_v2'),
  };

  findOne = jest.fn((filter: Record<string, unknown>) => ({
    lean: jest.fn().mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue(this.docs.find((doc) => matchesFilter(doc, filter)) ?? null),
    }),
  }));

  find = jest.fn((filter: Record<string, unknown>) => ({
    lean: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(this.docs.filter((doc) => matchesFilter(doc, filter))),
    }),
  }));

  findOneAndUpdate = jest.fn(
    (filter: Record<string, unknown>, payload: BindingDoc, _options: Record<string, unknown>) => ({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockImplementation(async () => {
          const index = this.docs.findIndex((doc) => matchesFilter(doc, filter));
          if (index >= 0) {
            this.docs[index] = { ...this.docs[index], ...payload };
            return this.docs[index];
          }
          this.docs.push({ ...payload });
          return this.docs[this.docs.length - 1];
        }),
      }),
    }),
  );

  updateOne = jest.fn((filter: Record<string, unknown>, update: Record<string, unknown>) => ({
    exec: jest.fn().mockImplementation(async () => {
      const doc = this.docs.find((entry) => matchesFilter(entry, filter));
      if (!doc) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (update.$set && typeof update.$set === 'object') {
        Object.assign(doc, update.$set);
      }
      return { matchedCount: 1, modifiedCount: 1 };
    }),
  }));

  deleteOne = jest.fn((filter: Record<string, unknown>) => ({
    exec: jest.fn().mockImplementation(async () => {
      const index = this.docs.findIndex((doc) => matchesFilter(doc, filter));
      if (index < 0) {
        return { deletedCount: 0 };
      }
      this.docs.splice(index, 1);
      return { deletedCount: 1 };
    }),
  }));

  deleteMany = jest.fn((filter: Record<string, unknown>) => ({
    exec: jest.fn().mockImplementation(async () => {
      const before = this.docs.length;
      this.docs = this.docs.filter((doc) => !matchesFilter(doc, filter));
      return { deletedCount: before - this.docs.length };
    }),
  }));
}

function createService(seedBindings: BindingDoc[] = []) {
  const bindingModel = new InMemoryBindingModel(seedBindings);
  const permissionModel = {
    find: jest.fn().mockReturnValue(leanExecResult([])),
    updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
  };
  const roleModel = {
    findOne: jest.fn().mockReturnValue(
      leanExecResult({
        tenantId: 'tenant-a',
        id: 'role-viewer',
        name: 'Viewer',
      }),
    ),
    updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
  };
  const rolePermissionModel = {
    find: jest.fn().mockReturnValue(leanExecResult([])),
    updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
  };
  const audit = {
    record: jest.fn().mockResolvedValue(undefined),
    list: jest.fn(),
  };
  const service = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    audit as never,
  );

  return { service, bindingModel, audit };
}

function countEquivalentBindings(docs: BindingDoc[], expected: Omit<BindingDoc, 'id'>) {
  return docs.filter(
    (doc) =>
      doc.tenantId === expected.tenantId &&
      doc.principalType === expected.principalType &&
      doc.principalId === expected.principalId &&
      doc.roleId === expected.roleId &&
      doc.scope === expected.scope &&
      doc.scopeId === expected.scopeId &&
      JSON.stringify(doc.constraints ?? {}) === JSON.stringify(expected.constraints ?? {}),
  ).length;
}

describe('IamService principal bindings', () => {
  beforeEach(() => {
    (randomUUID as jest.Mock).mockReset();
  });

  it.each<PrincipalType>(['user', 'client', 'device'])(
    'does not create duplicate equivalent %s grants when no binding id is supplied',
    async (principalType) => {
      (randomUUID as jest.Mock)
        .mockReturnValueOnce(`${principalType}-binding-a`)
        .mockReturnValueOnce(`${principalType}-binding-b`);
      const { service, bindingModel } = createService();
      const bindingInput = {
        principalType,
        principalId: `${principalType}-1`,
        roleId: 'role-viewer',
        scope: 'camera',
        scopeId: 'cam-1',
      };

      await service.upsertBinding(bindingInput, 'tenant-a', 'actor-1');
      await service.upsertBinding(bindingInput, 'tenant-a', 'actor-1');

      expect(
        countEquivalentBindings(bindingModel.docs, {
          tenantId: 'tenant-a',
          principalType,
          principalId: `${principalType}-1`,
          roleId: 'role-viewer',
          scope: 'camera',
          scopeId: 'cam-1',
        }),
      ).toBe(1);
    },
  );

  it('deleting one duplicate-equivalent user binding fully revokes the equivalent grant', async () => {
    const equivalentGrant = {
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-1',
    };
    const { service, bindingModel } = createService([
      { id: 'binding-a', ...equivalentGrant },
      { id: 'binding-b', ...equivalentGrant },
    ]);

    await service.deleteBinding('binding-a', 'tenant-a', 'actor-1');

    expect(bindingModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      _id: { $in: ['oid-0', 'oid-1'] },
    });
    expect(countEquivalentBindings(bindingModel.docs, equivalentGrant)).toBe(0);
  });

  it('keeps constrained grants distinct for the same user role and scope', async () => {
    (randomUUID as jest.Mock)
      .mockReturnValueOnce('weekday-binding')
      .mockReturnValueOnce('weekend-binding');
    const { service, bindingModel } = createService();
    const baseInput = {
      principalType: 'user',
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera',
      scopeId: 'cam-1',
    };

    await service.upsertBinding(
      {
        ...baseInput,
        constraints: { time: { daysOfWeek: ['MON'] } },
      },
      'tenant-a',
      'actor-1',
    );
    await service.upsertBinding(
      {
        ...baseInput,
        constraints: { time: { daysOfWeek: ['SAT'] } },
      },
      'tenant-a',
      'actor-1',
    );

    expect(bindingModel.docs.map((doc) => doc.id)).toEqual(['weekday-binding', 'weekend-binding']);
  });

  it('revokes only the matching constrained grant', async () => {
    const grant = {
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-1',
    };
    const { service, bindingModel } = createService([
      { id: 'weekday-binding', ...grant, constraints: { time: { daysOfWeek: ['MON'] } } },
      { id: 'weekend-binding', ...grant, constraints: { time: { daysOfWeek: ['SAT'] } } },
    ]);

    await service.deleteBinding('weekday-binding', 'tenant-a', 'actor-1');

    expect(bindingModel.docs.map((doc) => doc.id)).toEqual(['weekend-binding']);
  });

  it('backfills binding hashes, dedupes legacy exact duplicates, and creates the v2 unique index', async () => {
    const grant = {
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-1',
      constraints: { time: { daysOfWeek: ['MON'] } },
    };
    const { service, bindingModel } = createService([
      { id: 'binding-a', ...grant },
      { id: 'binding-b', ...grant },
      { id: 'binding-c', ...grant, constraints: { time: { daysOfWeek: ['SAT'] } } },
    ]);

    await (service as unknown as { onModuleInit: () => Promise<void> }).onModuleInit();

    expect(bindingModel.updateOne.mock.calls.map(([filter]) => filter)).toEqual(
      expect.arrayContaining([
        { tenantId: 'tenant-a', _id: 'oid-0' },
        { tenantId: 'tenant-a', _id: 'oid-1' },
        { tenantId: 'tenant-a', _id: 'oid-2' },
      ]),
    );
    expect(bindingModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      _id: { $in: ['oid-1'] },
    });
    expect(bindingModel.docs.map((doc) => doc.id)).toEqual(['binding-a', 'binding-c']);
    expect(bindingModel.docs.every((doc) => typeof doc.constraintsHash === 'string')).toBe(true);
    expect(bindingModel.collection.dropIndex).toHaveBeenCalledWith(
      'tenantId_1_principalType_1_principalId_1_roleId_1_scope_1_scopeId_1',
    );
    expect(bindingModel.collection.createIndex).toHaveBeenCalledWith(
      {
        tenantId: 1,
        principalType: 1,
        principalId: 1,
        roleId: 1,
        scope: 1,
        scopeId: 1,
        constraintsHash: 1,
      },
      expect.objectContaining({
        name: 'iam_principal_binding_natural_unique_v2',
        unique: true,
      }),
    );
  });

  it('creates the natural index on a clean database where the binding collection does not exist', async () => {
    const { service, bindingModel } = createService();
    bindingModel.collection.indexes.mockRejectedValueOnce(
      Object.assign(new Error('ns does not exist: veyviz_iam.iam_principal_bindings'), {
        code: 26,
        codeName: 'NamespaceNotFound',
      }),
    );

    await (service as unknown as { onModuleInit: () => Promise<void> }).onModuleInit();
    await Promise.resolve();

    expect(bindingModel.collection.dropIndex).not.toHaveBeenCalled();
    expect(bindingModel.collection.createIndex).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 1, constraintsHash: 1 }),
      expect.objectContaining({
        name: 'iam_principal_binding_natural_unique_v2',
        unique: true,
      }),
    );
  });
  it('dedupes legacy binding rows without deleting the same id from another tenant', async () => {
    const duplicateGrant = {
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-1',
      constraints: { time: { daysOfWeek: ['MON'] } },
    };
    const tenantBGrant = {
      tenantId: 'tenant-b',
      principalType: 'user' as const,
      principalId: 'user-2',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-2',
      constraints: { time: { daysOfWeek: ['TUE'] } },
    };
    const { service, bindingModel } = createService([
      { id: 'binding-a', ...duplicateGrant },
      { _id: null, id: 'legacy-shared-id', ...duplicateGrant },
      { _id: null, id: 'legacy-shared-id', ...tenantBGrant },
    ]);

    await (service as unknown as { onModuleInit: () => Promise<void> }).onModuleInit();

    expect(
      countEquivalentBindings(bindingModel.docs, {
        ...duplicateGrant,
        constraintsHash: expect.any(String) as unknown as string,
      }),
    ).toBe(1);
    expect(bindingModel.docs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-b',
          id: 'legacy-shared-id',
          principalId: 'user-2',
        }),
      ]),
    );
  });

  it('treats empty legacy constraints as the same unconstrained grant', async () => {
    const grant = {
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      principalId: 'user-1',
      roleId: 'role-viewer',
      scope: 'camera' as const,
      scopeId: 'cam-1',
    };
    const { service, bindingModel } = createService([
      { id: 'binding-a', ...grant },
      { id: 'binding-b', ...grant, constraints: {} },
    ]);

    await (service as unknown as { onModuleInit: () => Promise<void> }).onModuleInit();

    expect(bindingModel.docs.map((doc) => doc.id)).toEqual(['binding-a']);
  });
});
