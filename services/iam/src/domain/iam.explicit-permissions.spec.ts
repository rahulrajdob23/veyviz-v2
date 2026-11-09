import { ForbiddenException } from '@nestjs/common';
import { IamService } from './iam.service';
import {
  LiveReaderSecurityOutboxService,
  SecurityEnforcementIncompleteError,
} from './live-reader-security-outbox.service';

const DELETE = 'recording.files.delete';
const PURGE = 'platform.tenants.purge';
const READ = 'recording.files.read';

type Row = Record<string, unknown>;
type Store = { roles: Row[]; mappings: Row[]; bindings: Row[]; events: Row[] };
type TestSession = { state?: Store; withTransaction: jest.Mock; endSession: jest.Mock };
type Query = { session: jest.Mock; lean: jest.Mock; sort: jest.Mock; exec: jest.Mock };

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object') {
      const operator = value as { $in?: unknown[]; $not?: { $gt: number } };
      if (operator.$in) return operator.$in.includes(row[key]);
      if (operator.$not) return !(Number(row[key]) > operator.$not.$gt);
    }
    return row[key] === value;
  });
}

// Each query chooses its transaction snapshot only when .session() or { session }
// is passed. A dropped session therefore leaks a write and fails the rollback tests.
function harness(tenantId = 'customer-a') {
  let committed: Store = {
    roles: [{ id: 'recording-manager', tenantId, name: 'Recording manager', status: 'active', builtIn: false }],
    mappings: [],
    bindings: [{ tenantId, principalType: 'user', principalId: 'alice', roleId: 'recording-manager', scope: 'global' }],
    events: [],
  };
  const sessions: TestSession[] = [];
  const faults: { mappingInsert?: Error; eventInsert?: Error } = {};
  const store = (session?: TestSession) => session?.state ?? committed;
  const query = <T>(read: (session?: TestSession) => T, initialSession?: TestSession) => {
    let selectedSession = initialSession;
    const result = {} as Query;
    result.session = jest.fn((session: TestSession) => { selectedSession = session; return result; });
    result.lean = jest.fn(() => result);
    result.sort = jest.fn(() => result);
    result.exec = jest.fn(async () => copy(read(selectedSession)));
    return result;
  };
  const permissionModel = {
    find: jest.fn((filter: Row) => query(() => [READ, DELETE, PURGE].map(key => ({ key })).filter(row => matches(row, filter)))),
  };
  const roleModel = {
    find: jest.fn((filter: Row) => query(session => store(session).roles.filter(row => matches(row, filter)))),
    findOne: jest.fn((filter: Row) => query(session => store(session).roles.find(row => matches(row, filter)) ?? null)),
    findOneAndUpdate: jest.fn((filter: Row, update: Row, options?: { session?: TestSession }) => query(session => {
      const rows = store(session).roles;
      let row = rows.find(candidate => matches(candidate, filter));
      if (!row) { row = {}; rows.push(row); }
      Object.assign(row, update.$set ?? update);
      if (update.$unset) Object.keys(update.$unset as Row).forEach(key => delete row![key]);
      return row;
    }, options?.session)),
  };
  const rolePermissionModel = {
    find: jest.fn((filter: Row) => query(session => store(session).mappings.filter(row => matches(row, filter)))),
    deleteMany: jest.fn((filter: Row, options?: { session?: TestSession }) => query(session => {
      const target = store(session);
      target.mappings = target.mappings.filter(row => !matches(row, filter));
      return { acknowledged: true };
    }, options?.session)),
    insertMany: jest.fn(async (rows: Row[], options?: { session?: TestSession }) => {
      const target = store(options?.session);
      // Mongo's unordered insert can partially apply before rejecting.
      target.mappings.push(...copy(faults.mappingInsert ? rows.slice(0, 1) : rows));
      if (faults.mappingInsert) throw faults.mappingInsert;
      return rows;
    }),
  };
  const bindingModel = {
    find: jest.fn((filter: Row) => query(session => store(session).bindings.filter(row => matches(row, filter)))),
  };
  const outboxModel = {
    db: { startSession: jest.fn(async () => {
      const session: TestSession = {
        withTransaction: jest.fn(async (handler: () => Promise<unknown>) => {
          session.state = copy(committed);
          try {
            await handler();
            committed = session.state!;
          } finally {
            session.state = undefined;
          }
        }),
        endSession: jest.fn(async () => undefined),
      };
      sessions.push(session);
      return session;
    }) },
    insertMany: jest.fn(async (rows: Row[], options?: { session?: TestSession }) => {
      if (faults.eventInsert) throw faults.eventInsert;
      store(options?.session).events.push(...copy(rows));
      return rows;
    }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const outbox = new LiveReaderSecurityOutboxService(outboxModel as never);
  const service = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    { findOne: () => query(() => null) } as never,
    audit as never,
    outbox,
    { resolveContext: jest.fn(async (_tenant: string, _actor: string, context: Row) => [context]) } as never,
  );
  const write = (permissionIds: string[], options?: { defaultGrant?: boolean }) => service.upsertRole(
    { name: 'Recording manager', permissionIds }, tenantId, 'authorized-role-editor', 'recording-manager', options,
  );
  const resolve = async (tenant = tenantId, actor = 'alice', actorType = 'user', cameraId?: string) =>
    (await service.resolvePrincipalPermissions(tenant, actor, actorType, cameraId ? { cameraId } : undefined)).data;
  const cameras = (permissionId = DELETE, tenant = tenantId, actorType: 'user' | 'client' | 'device' = 'user') =>
    service.resolveAllowedCameraIdsForPermission({
      tenantId: tenant, principalType: actorType, principalIds: ['alice'], permissionId,
      cameras: [{ cameraId: 'camera-a' }, { cameraId: 'camera-b' }],
    });
  return { service, state: () => committed, faults, write, resolve, cameras, sessions, rolePermissionModel, outboxModel, audit };
}

describe('explicit-only IAM grants', () => {
  const previousOperatorRealm = process.env.PLATFORM_OPERATOR_REALM;
  beforeEach(() => { process.env.PLATFORM_OPERATOR_REALM = 'operators'; });
  afterEach(() => {
    if (previousOperatorRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = previousOperatorRealm;
  });

  it.each([
    { permissionId: DELETE },
    { permissionId: DELETE, explicitGrant: false },
    { permissionId: 'recording.delete', explicitGrant: true },
  ])('denies legacy/default delete rows in both resolution paths: %j', async mapping => {
    const h = harness();
    h.state().mappings.push({ tenantId: 'customer-a', roleId: 'recording-manager', ...mapping });
    expect(await h.resolve()).not.toContain(DELETE);
    expect(await h.cameras()).toEqual(new Set());
    const role = (await h.service.listRoles('customer-a')).data.find(row => row.id === 'recording-manager');
    expect(role?.explicitPermissionIds).toEqual([]);
  });

  it.each([DELETE, 'recording.delete'])('records a manual %s grant canonically and invalidates effective access', async requested => {
    const h = harness();
    h.state().mappings.push({ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: DELETE });
    await h.write([READ, requested]);
    expect(h.state().mappings).toContainEqual({ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: DELETE, explicitGrant: true });
    expect(await h.resolve()).toContain(DELETE);
    expect(await h.cameras()).toEqual(new Set(['camera-a', 'camera-b']));
    expect(h.state().events).toEqual([expect.objectContaining({ reason: 'role_permissions_changed', authorizationChange: 'expansion', tenantId: 'customer-a' })]);
    const role = (await h.service.listRoles('customer-a')).data.find(row => row.id === 'recording-manager');
    expect(role?.explicitPermissionIds).toEqual([DELETE]);
  });

  it('strips both sensitive actions from automatic requests and preserves only proven canonical grants', async () => {
    const h = harness('operators');
    h.state().mappings.push(
      { tenantId: 'operators', roleId: 'recording-manager', permissionId: DELETE, explicitGrant: true },
      { tenantId: 'operators', roleId: 'recording-manager', permissionId: 'recording.delete', explicitGrant: true },
      { tenantId: 'operators', roleId: 'recording-manager', permissionId: PURGE },
    );
    await h.write([READ, DELETE, PURGE, 'recording.delete'], { defaultGrant: true });
    expect(h.state().mappings.map(row => row.permissionId).sort()).toEqual([DELETE, READ].sort());
    expect(await h.resolve()).not.toContain(PURGE);
    expect(await h.resolve()).toContain(DELETE);
  });

  it('preserves deliberate grants across rebootstrap, then keeps them revoked after later bootstrap', async () => {
    const h = harness('operators');
    await h.write([READ, DELETE, PURGE]);
    await h.write([READ, DELETE, PURGE], { defaultGrant: true });
    expect(await h.resolve()).toEqual(expect.arrayContaining([DELETE, PURGE]));
    h.state().events = [];
    await h.write([READ]);
    expect(h.state().events).toEqual([expect.objectContaining({ authorizationChange: 'reduction' })]);
    await h.write([READ, DELETE, PURGE], { defaultGrant: true });
    expect(await h.resolve()).toEqual([READ]);
    expect(h.state().mappings.every(row => !row.explicitGrant)).toBe(true);
  });
  it('never automatically reactivates inactive role mappings during default rebootstrap', async () => {
    const h = harness('operators');
    await h.write([READ, DELETE, PURGE]);
    h.state().roles[0].status = 'inactive';
    expect(await h.resolve()).not.toContain(DELETE);
    await h.service.upsertRole({ name: 'Recording manager', status: 'active', permissionIds: [READ, DELETE, PURGE] }, 'operators', 'bootstrap', 'recording-manager', { defaultGrant: true });
    expect(h.state().roles[0].status).toBe('inactive');
    expect(h.state().mappings).toEqual(expect.arrayContaining([
      { tenantId: 'operators', roleId: 'recording-manager', permissionId: DELETE, explicitGrant: true },
      { tenantId: 'operators', roleId: 'recording-manager', permissionId: PURGE, explicitGrant: true },
    ]));
    expect(await h.resolve()).not.toContain(DELETE); expect(await h.resolve()).not.toContain(PURGE);
  });
  it.each(['inactive', 'missing', 'built-in', 'legacy-active'])('rechecks %s custom-role status in every sensitive resolution path', async state => {
    const h = harness(); await h.write([READ, DELETE]);
    if (state === 'missing') h.state().roles = [];
    else if (state === 'legacy-active') delete h.state().roles[0].status;
    else if (state === 'built-in') h.state().roles[0].builtIn = true;
    else h.state().roles[0].status = 'inactive';
    const permissions = await h.resolve();
    const cameras = await h.cameras();
    const anyScope = (await h.service.resolvePrincipalPermissionsInAnyScope({ tenantId: 'customer-a', principalType: 'user', principalId: 'alice', requiredPermissions: [DELETE] })).data;
    expect(permissions.includes(DELETE)).toBe(state === 'legacy-active');
    expect(cameras.size > 0).toBe(state === 'legacy-active');
    expect(anyScope.includes(DELETE)).toBe(state === 'legacy-active');
    // This backstop is deliberately limited to explicit actions, preserving ordinary semantics.
    expect(permissions).toContain(READ);
  });
  it('keeps rename-only status unchanged while permitting an explicit authorized manual reactivation', async () => {
    const h = harness(); await h.write([READ, DELETE]); h.state().roles[0].status = 'inactive';
    await h.service.upsertRole({ name: 'Renamed manager' }, 'customer-a', 'authorized-editor', 'recording-manager');
    expect(h.state().roles[0].status).toBe('inactive'); expect(await h.resolve()).not.toContain(DELETE);
    await h.service.upsertRole({ name: 'Renamed manager', status: 'active' }, 'customer-a', 'authorized-editor', 'recording-manager');
    expect(h.state().roles[0].status).toBe('active'); expect(await h.resolve()).toContain(DELETE);
    await h.service.upsertRole({ id: 'new-empty-role', name: 'New role' }, 'customer-a', 'authorized-editor', 'new-empty-role');
    expect(h.state().roles.find(row => row.id === 'new-empty-role')?.status).toBe('active');
    expect(h.state().mappings.filter(row => row.roleId === 'new-empty-role')).toEqual([]);
  });

  it('ignores request-body provenance and default-mode fields', async () => {
    const h = harness();
    h.state().mappings.push({ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: DELETE });
    await h.service.upsertRole({ name: 'Recording manager', explicitGrant: true, explicitPermissionIds: [DELETE] }, 'customer-a', 'editor', 'recording-manager');
    expect(await h.resolve()).not.toContain(DELETE);
    await h.write([READ, DELETE]);
    await h.service.upsertRole({ name: 'Recording manager', permissionIds: [READ], defaultGrant: true, explicitGrant: true }, 'customer-a', 'editor', 'recording-manager');
    expect(await h.resolve()).toEqual([READ]);
    // Conversely a caller cannot override the trusted automatic option from its body.
    await h.service.upsertRole({ name: 'Recording manager', permissionIds: [READ, DELETE], defaultGrant: false, explicitGrant: true }, 'customer-a', 'bootstrap', 'recording-manager', { defaultGrant: true });
    expect(await h.resolve()).toEqual([READ]);
  });

  it('keeps explicit grants inside the bound tenant, principal type, actor, and camera scope', async () => {
    const h = harness();
    h.state().bindings[0].scope = 'camera';
    h.state().bindings[0].scopeId = 'camera-a';
    await h.write([DELETE]);
    expect(await h.resolve('customer-a', 'alice', 'user', 'camera-a')).toContain(DELETE);
    expect(await h.resolve('customer-a', 'alice', 'user', 'camera-b')).not.toContain(DELETE);
    expect(await h.resolve('customer-b', 'alice', 'user', 'camera-a')).not.toContain(DELETE);
    expect(await h.resolve('customer-a', 'mallory', 'user', 'camera-a')).not.toContain(DELETE);
    expect(await h.resolve('customer-a', 'alice', 'client', 'camera-a')).not.toContain(DELETE);
    expect(await h.cameras()).toEqual(new Set(['camera-a']));
    expect(await h.cameras(DELETE, 'customer-b')).toEqual(new Set());
    expect(await h.cameras(DELETE, 'customer-a', 'device')).toEqual(new Set());
  });

  it('rejects customer purge assignment and filters legacy reserved grants on every read path', async () => {
    const h = harness();
    await expect(h.write([PURGE])).rejects.toBeInstanceOf(ForbiddenException);
    h.state().mappings.push({ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: PURGE, explicitGrant: true });
    expect(await h.resolve()).not.toContain(PURGE);
    expect(await h.cameras(PURGE)).toEqual(new Set());
  });

  it.each(['mappingInsert', 'eventInsert'] as const)('rolls back grants and provenance when %s fails', async fault => {
    const h = harness();
    h.state().mappings.push({ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: READ });
    h.faults[fault] = new Error('write unavailable');
    await expect(h.write([READ, DELETE])).rejects.toBeInstanceOf(SecurityEnforcementIncompleteError);
    expect(h.state().mappings).toEqual([{ tenantId: 'customer-a', roleId: 'recording-manager', permissionId: READ }]);
    expect(h.state().events).toEqual([]);
    expect(await h.resolve()).toEqual([READ]);
    expect(h.audit.record).not.toHaveBeenCalled();
    expect(h.sessions[0].endSession).toHaveBeenCalledTimes(1);
  });
});
