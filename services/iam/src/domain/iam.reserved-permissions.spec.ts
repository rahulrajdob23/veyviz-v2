import { IamService } from './iam.service';

// Operator-reserved permission keys (platform.*) must not become bindable in a customer realm
// through ANY write path. The catalog is global, PermissionsGuard resolves bindings in the
// caller's own authenticated realm, and a `permissions` claim is trusted without an IAM lookup —
// so a platform.* row IS the grant. Every write path S5 enumerated is exercised here.

type Chain = {
  session: jest.Mock;
  lean: jest.Mock;
  sort: jest.Mock;
  exec: jest.Mock;
};

function chain<T>(value: T): Chain {
  const query = {} as Chain;
  query.session = jest.fn().mockReturnValue(query);
  query.lean = jest.fn().mockReturnValue(query);
  query.sort = jest.fn().mockReturnValue(query);
  query.exec = jest.fn().mockResolvedValue(value);
  return query;
}

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

const RESERVED_KEY = 'platform.break_glass.execute';
const CUSTOMER_TENANT = 'kgf-studio';
const OPERATOR_REALM = 'veyviz-operators';

/**
 * @param rolePermissionRows rows already sitting in iam_role_permissions for the tenant — the
 *   contaminated state a bootstrap run that predates this guard would have left behind.
 */
function harness(
  rolePermissionRows: Array<{ roleId: string; permissionId: string }> = [],
  securityOutbox?: unknown,
) {
  const permissionModel = {
    // The catalog is GLOBAL and complete: every key asked for exists, for every tenant. That is
    // the whole reason the existence check cannot be the defence, so the harness models it.
    find: jest.fn((filter?: { key?: { $in?: string[] } }) =>
      chain(
        (filter?.key?.$in ?? []).map((key) => {
          const [service, resource, action] = key.toLowerCase().split('.');
          return { key, service, resource, action };
        }),
      ),
    ),
    insertMany: jest.fn().mockResolvedValue(undefined),
    updateOne: jest.fn(() => execResult({ acknowledged: true })),
  };
  const roleModel = {
    findOne: jest.fn(() => chain(null)),
    findOneAndUpdate: jest.fn(() =>
      chain({
        id: 'role-1',
        tenantId: CUSTOMER_TENANT,
        name: 'Ops',
        builtIn: false,
        status: 'active',
      }),
    ),
    updateOne: jest.fn(() => execResult({ acknowledged: true })),
  };
  const rolePermissionModel = {
    find: jest.fn(() => chain(rolePermissionRows.map((row) => ({ ...row })))),
    deleteMany: jest.fn(() => execResult(undefined)),
    insertMany: jest.fn().mockResolvedValue(undefined),
    updateOne: jest.fn(() => execResult({ acknowledged: true })),
  };
  const bindingModel = {
    find: jest.fn(() => chain([])),
    findOne: jest.fn(() => chain(null)),
    findOneAndUpdate: jest.fn(() => chain({ id: 'binding-1' })),
    updateOne: jest.fn(() => execResult({ acknowledged: true })),
    deleteMany: jest.fn(() => execResult({ deletedCount: 0 })),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
    audit as never,
    securityOutbox as never,
  );
  return { service, permissionModel, roleModel, rolePermissionModel, bindingModel, audit };
}

describe('permission catalog deletion authorization invalidation', () => {
  it('invalidates non-live grants only for the catalog mappings actually removed', async () => {
    const previousEnabled = process.env.IAM_CATALOG_MUTATION_ENABLED;
    const previousTenant = process.env.IAM_CATALOG_GOVERNANCE_TENANT;
    process.env.IAM_CATALOG_MUTATION_ENABLED = 'true';
    process.env.IAM_CATALOG_GOVERNANCE_TENANT = 'platform';
    try {
      const securityOutbox = {
        withSecurityTransaction: jest.fn(
          async (_operation: string, handler: (session: unknown) => Promise<unknown>) =>
            handler({ id: 'session-1' }),
        ),
        principalInvalidation: jest.fn((event: unknown) => event),
        appendMany: jest.fn().mockResolvedValue(undefined),
      };
      const { service, permissionModel, rolePermissionModel, bindingModel } = harness(
        [],
        securityOutbox,
      );
      Object.assign(permissionModel, {
        findOne: jest.fn(() => chain({ key: 'analytics.global_kpis.read' })),
        deleteOne: jest.fn(() => chain({ deletedCount: 1 })),
      });
      rolePermissionModel.find.mockReturnValue(
        chain([
          { tenantId: 'tenant-a', roleId: 'role-1', permissionId: 'analytics.global_kpis.read' },
          { tenantId: 'tenant-b', roleId: 'role-2', permissionId: 'analytics.global_kpis.read' },
        ]),
      );
      rolePermissionModel.deleteMany.mockReturnValue(chain({ deletedCount: 2 }));
      bindingModel.find.mockImplementation((filter?: unknown) => {
        expect(filter).toEqual({
          $or: [
            { tenantId: 'tenant-a', roleId: 'role-1' },
            { tenantId: 'tenant-b', roleId: 'role-2' },
          ],
        });
        return chain([
          { tenantId: 'tenant-a', principalType: 'user', principalId: 'reader-a', scope: 'global' },
          { tenantId: 'tenant-b', principalType: 'user', principalId: 'reader-b', scope: 'global' },
        ]);
      });
      await service.deletePermission('analytics.global_kpis.read', 'platform', 'operator');
      expect(securityOutbox.principalInvalidation.mock.calls.map(([event]) => event)).toEqual([
        expect.objectContaining({
          tenantId: 'tenant-a',
          principalId: 'reader-a',
          reason: 'permission_deleted',
          authorizationChange: 'reduction',
        }),
        expect.objectContaining({
          tenantId: 'tenant-b',
          principalId: 'reader-b',
          reason: 'permission_deleted',
          authorizationChange: 'reduction',
        }),
      ]);
      expect(securityOutbox.appendMany).toHaveBeenCalledWith(
        { id: 'session-1' },
        expect.any(Array),
      );
    } finally {
      if (previousEnabled === undefined) delete process.env.IAM_CATALOG_MUTATION_ENABLED;
      else process.env.IAM_CATALOG_MUTATION_ENABLED = previousEnabled;
      if (previousTenant === undefined) delete process.env.IAM_CATALOG_GOVERNANCE_TENANT;
      else process.env.IAM_CATALOG_GOVERNANCE_TENANT = previousTenant;
    }
  });
});

async function refusalMessage(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected the reserved-permission guard to refuse, but the call resolved');
}

describe('operator-reserved permission keys are unbindable outside the operator realm', () => {
  const originalOperatorRealm = process.env.PLATFORM_OPERATOR_REALM;
  const originalGovernanceTenant = process.env.IAM_CATALOG_GOVERNANCE_TENANT;

  beforeEach(() => {
    // The state of every environment today: no operator realm is configured anywhere.
    delete process.env.PLATFORM_OPERATOR_REALM;
    process.env.IAM_CATALOG_GOVERNANCE_TENANT = 'platform';
  });

  afterAll(() => {
    if (originalOperatorRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = originalOperatorRealm;
    if (originalGovernanceTenant === undefined) delete process.env.IAM_CATALOG_GOVERNANCE_TENANT;
    else process.env.IAM_CATALOG_GOVERNANCE_TENANT = originalGovernanceTenant;
  });

  describe('write path 1/2 — HTTP role create and update (upsertRole)', () => {
    it('refuses a customer tenant a platform.* key even though the key is a valid catalog entry', async () => {
      const { service, rolePermissionModel, audit } = harness();

      await expect(
        service.upsertRole(
          { id: 'role-1', name: 'Ops', permissionIds: ['camera.streams.read', RESERVED_KEY] },
          CUSTOMER_TENANT,
          'actor-1',
        ),
      ).rejects.toThrow(
        `operator-reserved permission keys cannot be granted to this tenant: ${RESERVED_KEY}`,
      );

      expect(rolePermissionModel.insertMany).not.toHaveBeenCalled();
      expect(rolePermissionModel.deleteMany).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('refuses a case-variant key, because permissions are lowercased at read time', async () => {
      const { service } = harness();

      await expect(
        service.upsertRole(
          { id: 'role-1', name: 'Ops', permissionIds: ['Platform.Break_Glass.Execute'] },
          CUSTOMER_TENANT,
          'actor-1',
        ),
      ).rejects.toThrow('operator-reserved permission keys cannot be granted to this tenant');
    });

    it('leaves ordinary tenant permissions completely alone', async () => {
      const { service, rolePermissionModel, audit } = harness();

      await expect(
        service.upsertRole(
          { id: 'role-1', name: 'Ops', permissionIds: ['camera.streams.read'] },
          CUSTOMER_TENANT,
          'actor-1',
        ),
      ).resolves.toBeDefined();

      expect(rolePermissionModel.insertMany).toHaveBeenCalledTimes(1);
      expect(audit.record).toHaveBeenCalledTimes(1);
    });
  });

  describe('the rule fails closed and does not leak whether an operator realm exists', () => {
    const attempt = (tenantId: string) => {
      const { service } = harness();
      return () =>
        service.upsertRole(
          { id: 'role-1', name: 'Ops', permissionIds: [RESERVED_KEY] },
          tenantId,
          'actor-1',
        );
    };

    it('refuses identically whether PLATFORM_OPERATOR_REALM is unset or set to another realm', async () => {
      const whenUnset = await refusalMessage(attempt(CUSTOMER_TENANT));
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const whenSetElsewhere = await refusalMessage(attempt(CUSTOMER_TENANT));

      expect(whenSetElsewhere).toEqual(whenUnset);
      expect(whenUnset).not.toContain(OPERATOR_REALM);
      expect(whenUnset).not.toContain('PLATFORM_OPERATOR_REALM');
    });

    it('refuses the IAM governance tenant too, because the rule must not fall back to it', async () => {
      // In iam-service IAM_CATALOG_GOVERNANCE_TENANT is the literal 'platform' — the tenant the
      // platform.* CATALOG rows are seeded under. It is the catalog-mutation authority, not an
      // authorization boundary; falling back to it would hand operator rights to whoever holds
      // catalog-write rights.
      await expect(attempt('platform')()).rejects.toThrow(
        'operator-reserved permission keys cannot be granted to this tenant',
      );
    });

    it('admits the configured operator realm, tolerating surrounding whitespace only', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const { service, rolePermissionModel } = harness();

      await expect(
        service.upsertRole(
          { id: 'role-1', name: 'Ops', permissionIds: [RESERVED_KEY] },
          ` ${OPERATOR_REALM} `,
          'actor-1',
        ),
      ).resolves.toBeDefined();
      expect(rolePermissionModel.insertMany).toHaveBeenCalledTimes(1);

      await expect(attempt(`${OPERATOR_REALM}-staging`)()).rejects.toThrow(
        'operator-reserved permission keys cannot be granted to this tenant',
      );
    });

    it('refuses a case-variant of the operator realm name', async () => {
      // A Keycloak realm name is a case-sensitive identifier, so `Veyviz-Operators` and
      // `veyviz-operators` can both exist. Folding case here would let one configured value
      // admit a family of realms — wrong default for the highest-privilege allowlist there is.
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;

      await expect(attempt(OPERATOR_REALM.toUpperCase())()).rejects.toThrow(
        'operator-reserved permission keys cannot be granted to this tenant',
      );
    });
  });

  describe('write path 3 — internal demo-access bootstrap, which names its own tenant', () => {
    it('cannot bind platform.* by putting a customer tenant in the request body', async () => {
      const { service, rolePermissionModel } = harness();

      await expect(
        service.bootstrapDemoAccess({
          tenantId: CUSTOMER_TENANT,
          actorId: 'actor-1',
          permissions: [],
          roles: [{ id: 'prod.admin', name: 'prod.admin', permissionIds: [RESERVED_KEY] }],
          bindings: [],
        } as never),
      ).rejects.toThrow('operator-reserved permission keys cannot be granted to this tenant');

      expect(rolePermissionModel.insertMany).not.toHaveBeenCalled();
    });
  });

  describe('write path 4 — legacy permission migration re-persists existing rows', () => {
    // TWO roles, deliberately. The migration commits per role (deleteMany + insertMany) and
    // writes its audit record only after the loop, so a throw on the second role leaves the
    // first one already rewritten with no audit row and every retry stopping in the same place
    // forever. A single-role fixture cannot see that; it is the only arrangement in which
    // "nothing was written" is true of a throwing implementation.
    const contaminatedTenant = () =>
      harness([
        { roleId: 'role-a', permissionId: 'alert.view' },
        { roleId: 'role-b', permissionId: 'alert.view' },
        { roleId: 'role-b', permissionId: RESERVED_KEY },
      ]);

    it('migrates every role and drops the reserved key instead of half-applying', async () => {
      const { service, rolePermissionModel, audit } = contaminatedTenant();

      await expect(
        service.migrateLegacyRolePermissions(CUSTOMER_TENANT, 'actor-1'),
      ).resolves.toMatchObject({ updatedRoles: 2 });

      expect(rolePermissionModel.deleteMany).toHaveBeenCalledTimes(2);
      expect(rolePermissionModel.insertMany).toHaveBeenCalledTimes(2);
      expect(audit.record).toHaveBeenCalledTimes(1);
    });

    it('does not re-insert the reserved row, so the rewrite CLEANS the contamination', async () => {
      const { service, rolePermissionModel } = contaminatedTenant();

      await service.migrateLegacyRolePermissions(CUSTOMER_TENANT, 'actor-1');

      const inserted = rolePermissionModel.insertMany.mock.calls
        .flatMap(([rows]: [Array<{ permissionId: string }>]) => rows)
        .map((row) => row.permissionId);
      expect(inserted.length).toBeGreaterThan(0);
      expect(inserted).not.toContain(RESERVED_KEY);
    });

    it('records the dropped key on the audit row, because removing a grant is not silent', async () => {
      const { service, audit } = contaminatedTenant();

      await service.migrateLegacyRolePermissions(CUSTOMER_TENANT, 'actor-1');

      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'iam.roles.migrate_legacy_permissions',
          context: expect.objectContaining({ droppedReservedPermissions: [RESERVED_KEY] }),
        }),
      );
    });
  });

  describe('write path 6 — attaching a role to a principal', () => {
    it('refuses a role that already carries platform.* from a bootstrap run older than this guard', async () => {
      const { service, roleModel, bindingModel } = harness([
        { roleId: 'prod.admin', permissionId: RESERVED_KEY },
      ]);
      roleModel.findOne.mockReturnValue(
        chain({ tenantId: CUSTOMER_TENANT, id: 'prod.admin', name: 'prod.admin' }) as never,
      );

      await expect(
        service.upsertBinding(
          {
            id: 'binding-1',
            principalType: 'user',
            principalId: 'user-1',
            roleId: 'prod.admin',
            scope: 'global',
          },
          CUSTOMER_TENANT,
          'actor-1',
        ),
        // This path judges STORED state — the caller sent a roleId, not permission keys — so the
        // refusal has to name the ROLE and the remediation, or it reads as a rejection of a
        // request the caller never made, with nothing to act on.
      ).rejects.toThrow(
        `role 'prod.admin' carries operator-reserved permission keys and cannot be used by this tenant: ${RESERVED_KEY} — remove them from the role, then retry`,
      );

      expect(bindingModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  // The write guards refuse NEW reserved rows. They cannot reach a row that is already there:
  // the shipped keycloak-prod-bootstrap Job handed the flattened catalog — all 14 platform.*
  // keys — to prod.admin in a customer realm, and tools/security/asvs/bootstrap-demo-access-
  // direct.mjs writes iam_role_permissions without going through this service at all. Both
  // authorization entry points converge on loadPermissionsByRole, so that is where a stored
  // reserved key has to stop being a grant.
  describe('the read path refuses to resolve a reserved key it finds already stored', () => {
    const boundToContaminatedRole = () => {
      const built = harness([
        { roleId: 'prod.admin', permissionId: 'alert.view' },
        { roleId: 'prod.admin', permissionId: RESERVED_KEY },
      ]);
      built.bindingModel.find.mockReturnValue(
        chain([
          {
            tenantId: CUSTOMER_TENANT,
            principalType: 'user',
            principalId: 'user-1',
            roleId: 'prod.admin',
            scope: 'global',
          },
        ]) as never,
      );
      return built;
    };

    it('drops the reserved key for a customer tenant but keeps every ordinary one', async () => {
      const { service } = boundToContaminatedRole();

      const resolved = await service.resolvePrincipalPermissions(CUSTOMER_TENANT, 'user-1');

      expect(resolved.data).toContain('alert.view');
      expect(resolved.data).not.toContain(RESERVED_KEY);
    });

    it('drops it on the any-scope entry point too, which is the other half of the guard', async () => {
      const { service } = boundToContaminatedRole();

      const resolved = await service.resolvePrincipalPermissionsInAnyScope({
        tenantId: CUSTOMER_TENANT,
        principalId: 'user-1',
        principalType: 'user',
        requiredPermissions: [RESERVED_KEY, 'alert.view'],
      });

      expect(resolved.data).toContain('alert.view');
      expect(resolved.data).not.toContain(RESERVED_KEY);
    });

    it('resolves it for the configured operator realm, so the rule is a boundary and not a ban', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const { service } = boundToContaminatedRole();

      const resolved = await service.resolvePrincipalPermissions(OPERATOR_REALM, 'user-1');

      expect(resolved.data).toContain(RESERVED_KEY);
    });
  });

  // Every write guard above refuses a reserved key AFTER the operator has ticked it in the role
  // editor and pressed save. The editor's checkbox list is built straight off this catalog read,
  // and `iam_permissions` has no tenantId column, so an unfiltered reply is what puts
  // `platform.break_glass.execute` in front of a customer admin as a tickable option in a brand
  // new install. Not offering it is the only step that stops tenant roles acquiring reserved
  // rows; the 403 is what happens when this step is missing.
  describe('the permission catalog read does not offer what every write path will refuse', () => {
    const catalog = () => {
      const built = harness();
      built.permissionModel.find.mockReturnValue(
        chain([{ key: 'alert.view' }, { key: RESERVED_KEY }]) as never,
      );
      return built;
    };
    const listed = async (service: IamService, tenantId?: string) =>
      (await service.listPermissions(tenantId)).data.map((row) => row.key);

    it('withholds platform.* from a customer tenant but returns every ordinary key', async () => {
      const { service } = catalog();

      const keys = await listed(service, CUSTOMER_TENANT);

      expect(keys).toContain('alert.view');
      expect(keys).not.toContain(RESERVED_KEY);
    });

    it('withholds it when no tenant is supplied, because absent is not the operator realm', async () => {
      const { service } = catalog();

      expect(await listed(service)).not.toContain(RESERVED_KEY);
    });

    it('returns it to the configured operator realm, so the rule stays a boundary', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const { service } = catalog();

      expect(await listed(service, OPERATOR_REALM)).toContain(RESERVED_KEY);
    });
  });

  describe('write path 5 — system-managed role seeding is unaffected today', () => {
    it('still seeds the built-in roles and the device runtime role for a customer tenant', async () => {
      const { service, rolePermissionModel } = harness();

      await expect(service.seedBuiltInRoles(CUSTOMER_TENANT, 'actor-1')).resolves.toMatchObject({
        tenantId: CUSTOMER_TENANT,
      });
      await expect(
        service.reconcileDeviceRuntimeAccess({
          tenantId: CUSTOMER_TENANT,
          deviceId: 'device-a',
          enabled: true,
        }),
      ).resolves.toMatchObject({ data: { enabled: true } });

      expect(rolePermissionModel.updateOne).toHaveBeenCalled();
    });
  });
});
