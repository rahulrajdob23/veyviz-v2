import { StaffGroupsService, type StaffGroupActor } from './staff-groups.service';

const actor: StaffGroupActor = { tenantId: 'tenant-a', principalId: 'manager-a', sid: 'session-a' };
const draft = {
  name: 'Shift leads', siteIds: ['site-a'], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
  escalationPolicy: { onUnattended: 'auto_assign_lead' }, expectedRev: 0, commandId: 'command-a',
};

function query<T>(value: T) {
  const chain = {
    exec: jest.fn().mockResolvedValue(value), lean: jest.fn(() => chain),
    maxTimeMS: jest.fn(() => chain), session: jest.fn(() => chain),
  };
  return chain;
}

function fixture() {
  const receipts = new Map<string, { tenantId: string; commandId: string; fingerprint: string; result: unknown }>();
  const receiptKey = ({ tenantId, commandId }: { tenantId: string; commandId: string }) => `${tenantId}/${commandId}`;
  const groups = {
    db: { transaction: jest.fn((run: (session: object) => Promise<unknown>) => run({})) },
    create: jest.fn(), updateOne: jest.fn(() => query({ matchedCount: 0 })),
    findOne: jest.fn(() => query(null)), exists: jest.fn(() => query(null as object | null)),
    deleteMany: jest.fn(() => query({ deletedCount: 2 })),
  };
  const commands = {
    exists: jest.fn(key => query(receipts.has(receiptKey(key)) ? { _id: 'receipt' } : null)),
    findOne: jest.fn(key => query(receipts.get(receiptKey(key)) ?? null)),
    create: jest.fn(([receipt]) => receipts.set(receiptKey(receipt), receipt)),
    deleteMany: jest.fn(() => query({ deletedCount: 1 })),
  };
  const fences = {
    findOneAndUpdate: jest.fn(() => query({ blocked: false })), updateOne: jest.fn(() => query({})),
    deleteOne: jest.fn(() => query({})), exists: jest.fn(() => query(null)),
  };
  const destroyed = { exists: jest.fn(() => query(null as object | null)) };
  const keycloak = { readStaffGroupAccounts: jest.fn((_tenant: string, ids: string[]) =>
    Promise.resolve(new Map(ids.map(id => [id, { enabled: true, label: 'Test staff member' }] as const)))) };
  const iam = { resolvePrincipalPermissions: jest.fn().mockResolvedValue({ data: ['iam.bindings.read', 'iam.roles.write'] }) };
  const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
  const topology = { resolveContext: jest.fn().mockResolvedValue([{ siteId: 'site-a' }]) };
  const service = new StaffGroupsService(groups as never, commands as never, fences as never, destroyed as never,
    keycloak as never, iam as never, revocations as never, topology as never);
  return { service, groups, commands, destroyed, fences, iam, topology };
}

it('replays the same command and refuses altered or cross-actor payloads', async () => {
  const { service, groups, commands } = fixture();
  const created = await service.upsert(actor, draft);
  expect(created).toMatchObject({ tenantId: 'tenant-a', rev: 1, archived: false });
  await expect(service.upsert(actor, draft)).resolves.toEqual(created);
  await expect(service.upsert(actor, { ...draft, name: 'Changed' })).rejects.toMatchObject({ status: 409 });
  await expect(service.upsert({ ...actor, principalId: 'manager-b' }, draft)).rejects.toMatchObject({ status: 409 });
  expect(groups.create).toHaveBeenCalledTimes(1);
  expect(commands.create).toHaveBeenCalledTimes(1);
});

it('binds lookup and revision changes to the authenticated tenant', async () => {
  const { service, groups, commands } = fixture();
  await expect(service.read(actor, { groupId: 'foreign-group' })).rejects.toMatchObject({ status: 404 });
  expect(groups.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', groupId: 'foreign-group', archived: false });
  await expect(service.upsert(actor, { ...draft, groupId: 'foreign-group', expectedRev: 1 })).rejects.toMatchObject({ status: 404 });
  expect(groups.updateOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', groupId: 'foreign-group', rev: 1, archived: false },
    expect.any(Object), { session: expect.any(Object) });
  groups.exists.mockImplementation(() => query({ _id: 'current-row' }));
  await expect(service.upsert(actor, { ...draft, groupId: 'same-tenant', expectedRev: 1 })).rejects.toMatchObject({ status: 409 });
  expect(commands.create).not.toHaveBeenCalled();
});

it('rejects a destroyed member or unknown site without writing', async () => {
  const { service, groups, commands, destroyed, topology } = fixture();
  destroyed.exists.mockImplementation((...args: unknown[]) => {
    const filter = args[0] as { principalId?: { $in?: string[] } };
    return query(filter.principalId?.$in?.includes('lead-a') ? { _id: 'destroyed' } : null);
  });
  await expect(service.upsert(actor, draft)).rejects.toMatchObject({ status: 400 });
  topology.resolveContext.mockResolvedValue([]);
  await expect(service.upsert(actor, draft)).rejects.toMatchObject({ status: 400 });
  expect(groups.create).not.toHaveBeenCalled();
  expect(commands.create).not.toHaveBeenCalled();
});

it('requires the effective IAM write permission and does not bypass the purge fence', async () => {
  const { service, groups, fences, iam } = fixture();
  iam.resolvePrincipalPermissions.mockResolvedValueOnce({ data: ['iam.bindings.read'] });
  await expect(service.upsert(actor, draft)).rejects.toMatchObject({ status: 403 });
  expect(groups.db.transaction).not.toHaveBeenCalled();
  fences.findOneAndUpdate.mockImplementation(() => query({ blocked: true }));
  await expect(service.upsert(actor, draft)).rejects.toMatchObject({ status: 403 });
  expect(groups.create).not.toHaveBeenCalled();
});

it('keeps the purge fence closed when any group row remains', async () => {
  const { service, groups, commands, fences } = fixture();
  groups.exists.mockImplementation(() => query({ _id: 'still-present' }));
  await expect(service.purgeAfterRealmDeletion('tenant-a')).rejects.toMatchObject({ status: 503 });
  expect(groups.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  expect(commands.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  expect(fences.deleteOne).not.toHaveBeenCalled();
});
