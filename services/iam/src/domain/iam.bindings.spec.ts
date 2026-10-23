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

  /**
   * `session` is a real mongoose `Query` method and the service calls it whenever a security
   * transaction is open. Modelled as the no-op it is HERE — this fake is a single in-memory array
   * with no isolation to offer — rather than left off, because a query object without it makes
   * every test that wires a security outbox die on a TypeError instead of exercising the path.
   * DECLARED: nothing here can prove a read really joined the transaction.
   */
  findOne = jest.fn((filter: Record<string, unknown>) => ({
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue(this.docs.find((doc) => matchesFilter(doc, filter)) ?? null),
    }),
  }));

  find = jest.fn((filter: Record<string, unknown>) => ({
    session: jest.fn().mockReturnThis(),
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
    session: jest.fn().mockReturnThis(),
    exec: jest.fn().mockImplementation(async () => {
      const before = this.docs.length;
      this.docs = this.docs.filter((doc) => !matchesFilter(doc, filter));
      return { deletedCount: before - this.docs.length };
    }),
  }));
}

function createService(
  seedBindings: BindingDoc[] = [],
  securityOutbox?: unknown,
  // The destroyed-principal tombstones this tenant holds. Empty by default, which is the honest
  // fixture for every test that is not about the fence — and NOT the same thing as a stub that
  // always answers "nothing was destroyed", which would make the fence untestable and green.
  destroyedPrincipals: Array<{ tenantId: string; principalId: string }> = [],
  // The role's stored permissions are validated before a binding is written.
  rolePermissionIds: string[] = [],
) {
  const bindingModel = new InMemoryBindingModel(seedBindings);
  const permissionModel = {
    find: jest.fn().mockReturnValue(leanExecResult(rolePermissionIds.map((key) => ({ key })))),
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
    find: jest
      .fn()
      .mockReturnValue(leanExecResult(rolePermissionIds.map((permissionId) => ({ permissionId })))),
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
    {
      findOne: jest.fn((filter: { tenantId?: string; principalId?: string }) => ({
        lean: () => ({
          exec: async () =>
            destroyedPrincipals.find(
              (row) => row.tenantId === filter.tenantId && row.principalId === filter.principalId,
            ) ?? null,
        }),
      })),
    } as never,
    audit as never,
    securityOutbox as never,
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

  // C8/F2. Nest starts every provider's onModuleInit concurrently
  // (@nestjs/core@10.4.20 hooks/on-module-init.hook.js:22 and :43), so the backfill/dedupe has
  // to gate itself on the Mongo transaction-path guard rather than trust registration order.
  it('waits for the Mongo transaction-path guard before backfilling, and mutates nothing when it refuses', async () => {
    const securityOutbox = {
      verifyTransactionPathOnce: jest
        .fn()
        .mockRejectedValue(new Error('iam_mongo_transactions_unsupported')),
    };
    const { service, bindingModel } = createService(
      [
        {
          id: 'binding-a',
          tenantId: 'tenant-a',
          principalType: 'user',
          principalId: 'user-1',
          roleId: 'role-viewer',
          scope: 'camera',
          scopeId: 'cam-1',
        },
      ],
      securityOutbox,
    );

    await expect(
      (service as unknown as { onModuleInit: () => Promise<void> }).onModuleInit(),
    ).rejects.toThrow('iam_mongo_transactions_unsupported');
    expect(securityOutbox.verifyTransactionPathOnce).toHaveBeenCalledTimes(1);
    expect(bindingModel.updateOne).not.toHaveBeenCalled();
    expect(bindingModel.deleteMany).not.toHaveBeenCalled();
    expect(bindingModel.collection.createIndex).not.toHaveBeenCalled();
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

  /**
   * ROUND-8 HIGH 2 — THE ROOT CAUSE THE INVITATION LANE'S ORPHAN BOOKKEEPING WAS STANDING IN FOR.
   *
   * This method validated the ROLE and required a nonblank `principalId`, and asked nothing else
   * about it, so a binding could be written against a Keycloak account that had already been
   * deleted — at any later moment, for ever. Cross-engine review's words: "no finite wait proves
   * that no future orphan write can occur". Every grace period, recount and sweep in
   * `TenantInvitationService` reports orphans that have already happened and none of them could
   * ever be proof, because the write had no fence in front of it.
   *
   * The grant that would have been written here is not merely undesirable, it never worked:
   * Keycloak never reissues a UUID, so it resolves to nobody. The finding was that nothing said so.
   */
  it('refuses a binding against a principal this platform destroyed', async () => {
    const { service, bindingModel } = createService([], undefined, [
      { tenantId: 'tenant-a', principalId: 'kc-destroyed' },
    ]);

    await expect(
      service.upsertBinding(
        { principalType: 'user', principalId: 'kc-destroyed', roleId: 'role-viewer' },
        'tenant-a',
        'actor-1',
      ),
    ).rejects.toThrow(/destroyed/);
    expect(bindingModel.docs).toHaveLength(0);
  });

  /**
   * AND THE FENCE IS TENANT-SCOPED, which is not decoration: a fence that ignored `tenantId` would
   * let one tenant's destroyed account block another tenant's live one. A UUID collision across
   * realms is not reachable today; a fence that reads the wrong key is how it becomes reachable.
   */
  it('does not refuse the same principal id in a tenant that did not destroy it', async () => {
    (randomUUID as jest.Mock).mockReturnValueOnce('binding-live');
    const { service, bindingModel } = createService([], undefined, [
      { tenantId: 'tenant-b', principalId: 'kc-destroyed' },
    ]);

    await service.upsertBinding(
      { principalType: 'user', principalId: 'kc-destroyed', roleId: 'role-viewer' },
      'tenant-a',
      'actor-1',
    );

    expect(bindingModel.docs.map((doc) => doc.id)).toEqual(['binding-live']);
  });
});

/**
 * **A FIRST BINDING FOR A PRINCIPAL EMITTED NO CACHE INVALIDATION AT ALL, AND THE PERSON THAT FAILS
 * IS A CUSTOMER'S FIRST ADMINISTRATOR IN THEIR FIRST FIFTEEN SECONDS.**
 *
 * `previousBinding` is populated only by the explicit-ID lookup, so the whole invalidation block —
 * expansion included — was skipped for every grant written by natural key alone, which is every
 * grant the invitation acceptance path writes. `AuthorizationSnapshotCache` holds a verified
 * snapshot for `MAX_FRESH_MS` (15 s) and serves it stale for `MAX_STALE_MS` beyond that, keyed on
 * principal AND session; only a signed `principal-authorization-invalidated` event evicts it. So an
 * administrator who signs in, is refused for holding no binding, and is granted one a moment later
 * keeps being refused from a cached empty permission list.
 */
describe('IamService binding authorization cache invalidation', () => {
  function outbox() {
    return {
      withSecurityTransaction: jest.fn(
        async (_operation: string, handler: (session: unknown) => Promise<unknown>) =>
          handler({ id: 'session-1' }),
      ),
      appendMany: jest.fn().mockResolvedValue(undefined),
      principalInvalidation: jest.fn((value: unknown) => value),
    };
  }

  beforeEach(() => {
    (randomUUID as jest.Mock).mockReset();
  });

  it('emits an expansion for a first binding written by natural key alone', async () => {
    (randomUUID as jest.Mock).mockReturnValueOnce('binding-first');
    const securityOutbox = outbox();
    const { service } = createService([], securityOutbox, [], ['camera.view']);

    await service.upsertBinding(
      { principalType: 'user', principalId: 'kc-new-admin', roleId: 'role-viewer' },
      'tenant-a',
      'tenant-invitation-acceptance',
    );

    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'kc-new-admin',
        authorizationChange: 'expansion',
      }),
    );
    expect(securityOutbox.appendMany).toHaveBeenCalledTimes(1);
  });

  /**
   * NARROW ON PURPOSE, and this is the half that keeps it from becoming noise. A second identical
   * call matches the natural key, so the stored row is byte-identical to the payload: nothing
   * expanded, and an event on every re-drive would evict a healthy cache entry on every saga retry
   * and every reconciler cycle.
   */
  it('emits nothing when the identical grant already exists', async () => {
    (randomUUID as jest.Mock).mockReturnValue('binding-first');
    const securityOutbox = outbox();
    const { service } = createService([], securityOutbox, [], ['camera.view']);
    const grant = {
      principalType: 'user' as const,
      principalId: 'kc-new-admin',
      roleId: 'role-viewer',
    };

    await service.upsertBinding(grant, 'tenant-a', 'actor-1');
    securityOutbox.appendMany.mockClear();
    await service.upsertBinding(grant, 'tenant-a', 'actor-1');

    expect(securityOutbox.appendMany).not.toHaveBeenCalled();
  });

  it('emits an expansion for a first non-live grant too', async () => {
    (randomUUID as jest.Mock).mockReturnValueOnce('binding-first');
    const securityOutbox = outbox();
    const { service } = createService([], securityOutbox, [], ['alerts.read']);

    await service.upsertBinding(
      { principalType: 'user', principalId: 'kc-new-admin', roleId: 'role-viewer' },
      'tenant-a',
      'actor-1',
    );

    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'kc-new-admin',
        authorizationChange: 'expansion',
        reason: 'binding_created',
      }),
    );
  });

  const binding: BindingDoc = {
    id: 'binding-original',
    tenantId: 'tenant-a',
    principalType: 'user',
    principalId: 'reader-a',
    roleId: 'role-viewer',
    scope: 'global',
  };

  it.each([
    { roleId: 'role-other' },
    { scope: 'site', scopeId: 'site-b' },
    { scope: 'zone', scopeId: 'zone-b' },
    { constraints: { time: { daysOfWeek: ['MON'] } } },
    { constraints: { network: { sourceCidrs: ['10.0.0.0/8'] } } },
  ])('invalidates a same-principal authority change %j conservatively', async (change) => {
    const securityOutbox = outbox();
    const { service } = createService(
      [binding],
      securityOutbox,
      [],
      ['analytics.global_kpis.read'],
    );
    await service.upsertBinding({ ...binding, ...change }, 'tenant-a', 'actor-1', binding.id);
    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'reader-a',
        authorizationChange: 'reduction',
        reason: 'binding_changed',
      }),
    );
  });

  it('reduces the old principal and expands the replacement principal separately', async () => {
    const securityOutbox = outbox();
    const { service } = createService(
      [binding],
      securityOutbox,
      [],
      ['analytics.global_kpis.read'],
    );
    await service.upsertBinding(
      { ...binding, principalType: 'client', principalId: 'client-b' },
      'tenant-a',
      'actor-1',
      binding.id,
    );
    expect(securityOutbox.principalInvalidation.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        principalType: 'user',
        principalId: 'reader-a',
        authorizationChange: 'reduction',
      }),
      expect.objectContaining({
        principalType: 'client',
        principalId: 'client-b',
        authorizationChange: 'expansion',
      }),
    ]);
  });

  it.each([
    [['cam-a'], ['cam-a', 'cam-b'], 'expansion', ['cam-b']],
    [['cam-a', 'cam-b'], ['cam-b'], 'reduction', ['cam-a']],
    [['cam-a'], ['cam-b'], 'reduction', ['cam-a']],
  ])('retains precise camera set deltas %j -> %j', async (before, after, change, cameraIds) => {
    const securityOutbox = outbox();
    const previous = { ...binding, constraints: { scope: { cameraIds: before } } };
    const { service } = createService(
      [previous],
      securityOutbox,
      [],
      ['analytics.global_kpis.read'],
    );
    await service.upsertBinding(
      { ...binding, constraints: { scope: { cameraIds: after } } },
      'tenant-a',
      'actor-1',
      binding.id,
    );
    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizationChange: change,
        cameraIds,
      }),
    );
  });

  it('does not call a simultaneous time restriction and camera addition a pure expansion', async () => {
    const securityOutbox = outbox();
    const previous = { ...binding, constraints: { scope: { cameraIds: ['cam-a'] } } };
    const { service } = createService(
      [previous],
      securityOutbox,
      [],
      ['analytics.global_kpis.read'],
    );
    await service.upsertBinding(
      {
        ...binding,
        constraints: {
          scope: { cameraIds: ['cam-a', 'cam-b'] },
          time: { daysOfWeek: ['MON'] },
        },
      },
      'tenant-a',
      'actor-1',
      binding.id,
    );
    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizationChange: 'reduction',
        cameraIds: ['cam-a'],
      }),
    );
  });

  it('deletes a non-live binding with an invalidation and leaves another tenant untouched', async () => {
    const securityOutbox = outbox();
    const foreign = { ...binding, tenantId: 'tenant-b', principalId: 'reader-b' };
    const { service, bindingModel } = createService(
      [binding, foreign],
      securityOutbox,
      [],
      ['analytics.global_kpis.read'],
    );
    await service.deleteBinding(binding.id, 'tenant-a', 'actor-1');
    expect(bindingModel.docs).toEqual([expect.objectContaining(foreign)]);
    expect(securityOutbox.principalInvalidation).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'reader-a',
        authorizationChange: 'reduction',
        reason: 'binding_deleted',
      }),
    );
    securityOutbox.appendMany.mockClear();
    await service.deleteBinding(binding.id, 'tenant-a', 'actor-1');
    expect(securityOutbox.appendMany).not.toHaveBeenCalled();
  });
});
