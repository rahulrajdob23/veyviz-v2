import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { StaffGroupsService, type StaffGroupActor } from './staff-groups.service';

const actor: StaffGroupActor = { tenantId: 'tenant-a', principalId: 'manager-a', sid: 'session-a' };
const draft = {
  name: 'Shift leads', siteIds: ['site-a'], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
  escalationPolicy: { onUnattended: 'auto_assign_lead' }, expectedRev: 0, commandId: 'command-a',
};

function query<T>(value: T) {
  const chain = {
    exec: jest.fn().mockResolvedValue(value), lean: jest.fn(),
    maxTimeMS: jest.fn(), session: jest.fn(), limit: jest.fn(), sort: jest.fn(),
  };
  for (const method of ['lean', 'maxTimeMS', 'session', 'limit', 'sort'] as const) {
    chain[method].mockReturnValue(chain);
  }
  return chain;
}

function fixture() {
  const receipts = new Map<string, { tenantId: string; commandId: string; fingerprint: string; result: unknown }>();
  const receiptKey = ({ tenantId, commandId }: { tenantId: string; commandId: string }) => `${tenantId}/${commandId}`;
  const groups = {
    db: { transaction: jest.fn((run: (session: object) => Promise<unknown>) => run({})) },
    create: jest.fn(), updateOne: jest.fn(() => query({ matchedCount: 0 })),
    findOne: jest.fn(() => query(null as object | null)), exists: jest.fn(() => query(null as object | null)),
    deleteMany: jest.fn(() => query({ deletedCount: 2 })),
    find: jest.fn(() => query([] as object[])),
    findOneAndUpdate: jest.fn(() => query(null as object | null)),
  };
  const commands = {
    exists: jest.fn(key => query(receipts.has(receiptKey(key)) ? { _id: 'receipt' } : null)),
    findOne: jest.fn(key => query(receipts.get(receiptKey(key)) ?? null)),
    create: jest.fn(([receipt]) => receipts.set(receiptKey(receipt), receipt)),
    deleteMany: jest.fn(() => query({ deletedCount: 1 })),
  };
  const fences = {
    db: groups.db,
    findOneAndUpdate: jest.fn(() => query({ blocked: false })), updateOne: jest.fn(() => query({})),
    deleteOne: jest.fn(() => query({})), exists: jest.fn(() => query(null)),
  };
  const destroyed = { db: groups.db, exists: jest.fn(() => query(null as object | null)) };
  const keycloak = { readStaffGroupAccounts: jest.fn((_tenant: string, ids: string[]) =>
    Promise.resolve(new Map<string, { enabled: boolean; label: string }>(ids.map(id => [id, { enabled: true, label: 'Test staff member' }] as const)))) };
  const iam = { resolvePrincipalPermissions: jest.fn().mockResolvedValue({ data: ['iam.bindings.read', 'iam.roles.write'] }) };
  const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
  const topology = { resolveContext: jest.fn().mockResolvedValue([{ siteId: 'site-a' }]) };
  const service = new StaffGroupsService(groups as never, commands as never, fences as never, destroyed as never,
    keycloak as never, iam as never, revocations as never, topology as never);
  return { service, groups, commands, destroyed, fences, iam, keycloak, revocations, topology };
}

describe('V3 same-human Claim/Release group verdict', () => {
  const time = 1_700_000_000_000;
  const human: StaffGroupActor = { tenantId: 'tenant-a', principalId: 'lead-a', sid: 'session-a', jti: 'token-a', sourceIp: '192.0.2.1' };
  const request = {
    scope: { tenantId: human.tenantId, actorId: human.principalId, siteId: 'site-a', registryId: 'camera-a' },
    target: { eventId: 'event-a', incidentId: 'incident-a', cycleId: 'cycle-a', expectedVersion: 3 },
    action: 'claim', commandId: 'action-a', nonce: '11111111-1111-4111-8111-111111111111',
    groupId: 'group-a', groupRevision: 2, workflowId: 'flow-a', policyRevision: 'policy-a',
    sid: human.sid, jti: human.jti, sourceIp: human.sourceIp,
  };
  const group = { tenantId: 'tenant-a', siteIds: ['site-a'], groupId: request.groupId, rev: 2, archived: false,
    details: { name: 'Shift leads', areaIds: [], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
      escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } } };
  const camera = { siteId: 'site-a', cameraId: 'camera-a', sourceIp: human.sourceIp };
  let originalEnv: NodeJS.ProcessEnv;
  beforeEach(() => {
    originalEnv = process.env;
    process.env = { ...originalEnv, TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_STAFF_GROUPS_TENANT_ID: 'tenant-a' };
    jest.useFakeTimers({ now: time });
  });
  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
  });

  function ready() {
    const f = fixture();
    f.fences.exists.mockReturnValue(query({ _id: 'active-fence' }));
    f.groups.findOne.mockReturnValue(query(group));
    f.topology.resolveContext.mockResolvedValue([camera]);
    f.iam.resolvePrincipalPermissions.mockResolvedValue({ data: ['operations.ledger.read', 'operations.events.review'] });
    return f;
  }

  it('issues only a current same-human group verdict bound to the exact action request and nonce', async () => {
    const f = ready();
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toEqual({
      eligible: true, bindingDigest: ruleEpisodeHash(request), checkedAt: time, expiresAt: time + 15_000,
    });
    const release = { ...request, action: 'release', nonce: '22222222-2222-4222-8222-222222222222' };
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, release)).resolves.toMatchObject({
      bindingDigest: ruleEpisodeHash(release),
    });
    expect(ruleEpisodeHash(request)).not.toBe(ruleEpisodeHash(release));
    expect(f.iam.resolvePrincipalPermissions).toHaveBeenCalledWith('tenant-a', 'lead-a', 'user', camera);
    expect(f.revocations.isRevoked.mock.calls).toEqual(Array(4).fill(['tenant-a', 'session-a', 'token-a']));
    expect(f.groups.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', groupId: 'group-a', rev: 2, archived: false });
    expect(f.groups.create).not.toHaveBeenCalled();
    expect(f.fences.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('requires the signed Ledger area for a group restricted to that area', async () => {
    const f = ready();
    f.groups.findOne.mockReturnValue(query({ ...group, details: { ...group.details, areaIds: ['area-a'] } }));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, { ...request, areaId: 'other' })).resolves.toBeNull();
    const exact = { ...request, areaId: 'area-a' };
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, exact)).resolves.toMatchObject({
      eligible: true, bindingDigest: ruleEpisodeHash(exact),
    });
  });

  it('rejects a foreign human, session or tenant before reads and refuses revoked sessions', async () => {
    const f = ready();
    for (const actorUpdate of [{ principalId: 'other' }, { sid: 'foreign' }, { jti: 'foreign' }, { sourceIp: '192.0.2.2' }]) {
      await expect(f.service.readTicketingActionGroupEligibilityV3({ ...human, ...actorUpdate }, request)).resolves.toBeNull();
    }
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, { ...request, nonce: 'bad' })).resolves.toBeNull();
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, {
      ...request, scope: { ...request.scope, tenantId: 'other' },
    })).resolves.toBeNull();
    expect(f.revocations.isRevoked).not.toHaveBeenCalled();
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'false';
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    f.revocations.isRevoked.mockResolvedValueOnce(true);
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    expect(f.groups.findOne).not.toHaveBeenCalled();
  });

  it('refuses unavailable camera, inactive identity or group, missing membership and unproved area restrictions', async () => {
    const f = ready();
    f.topology.resolveContext.mockResolvedValueOnce([{ ...camera, cameraId: 'other' }]);
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.iam.resolvePrincipalPermissions.mockResolvedValueOnce({ data: ['operations.ledger.read'] });
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.keycloak.readStaffGroupAccounts.mockResolvedValueOnce(new Map([[human.principalId, { enabled: false, label: 'Test staff member' }]]));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.destroyed.exists.mockReturnValueOnce(query({ _id: 'tombstone' }));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.fences.exists.mockReturnValueOnce(query(null));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.groups.findOne.mockReturnValueOnce(query(null));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, { ...request, groupRevision: 1 })).resolves.toBeNull();
    expect(f.groups.findOne).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', groupId: 'group-a', rev: 1, archived: false });
    f.groups.findOne.mockReturnValueOnce(query({ ...group, details: { ...group.details, memberPrincipalIds: ['other'], leadPrincipalId: 'other' } }));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.groups.findOne.mockReturnValueOnce(query({ ...group, details: { ...group.details, areaIds: ['unproved-area'] } }));
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
    f.revocations.isRevoked.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(f.service.readTicketingActionGroupEligibilityV3(human, request)).resolves.toBeNull();
  });
});

describe('V3 routing Staff Group config fact', () => {
  const scope = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', areaRevision: 'ledger-area:rev-a',
    registryId: 'camera-a', groupId: 'group-a', expectedRevision: 2 };
  const area = { tenantId: scope.tenantId, siteId: scope.siteId, areaId: scope.areaId,
    registryId: scope.registryId, revision: scope.areaRevision, active: true as const };
  const group = { tenantId: scope.tenantId, siteIds: [scope.siteId], groupId: scope.groupId, rev: 2, archived: false,
    details: { name: 'Shift leads', areaIds: [scope.areaId], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
      dutySchedule: { timezone: 'UTC', windows: [{ days: [1], start: '09:00', end: '10:00' }] },
      escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } } };
  let originalFlag: string | undefined;

  beforeEach(() => {
    originalFlag = process.env.TICKETING_GROUP_ROUTING_ENABLED;
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
  });
  afterEach(() => {
    if (originalFlag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalFlag;
  });

  it('keeps an active group configuration valid outside its duty window', async () => {
    const { service, groups, fences } = fixture();
    jest.useFakeTimers({ now: new Date('2026-11-22T08:00:00Z') });
    try {
      fences.exists.mockReturnValue(query({ _id: 'active-fence' }));
      groups.findOne.mockReturnValue(query(group));
      await expect(service.readTicketingRoutingStaffGroupFactV3(scope, area)).resolves.toEqual({ tenantId: scope.tenantId,
        siteId: scope.siteId, id: scope.groupId, revision: scope.expectedRevision, active: true });
      expect(fences.exists).toHaveBeenCalledWith({ tenantId: scope.tenantId, blocked: false });
      expect(groups.findOne).toHaveBeenCalledWith({ tenantId: scope.tenantId, groupId: scope.groupId, rev: 2, archived: false });
    } finally {
      jest.useRealTimers();
    }
  });

  it('holds disabled, missing or mismatched area authority before owner access', async () => {
    const { service, groups, fences } = fixture();
    await expect(service.readTicketingRoutingStaffGroupFactV3(scope, null)).resolves.toBeNull();
    for (const change of [{ tenantId: 'foreign' }, { siteId: 'other' }, { registryId: 'other' },
      { areaId: 'other' }, { revision: 'ledger-area:stale' }]) {
      await expect(service.readTicketingRoutingStaffGroupFactV3(scope, { ...area, ...change })).resolves.toBeNull();
    }
    delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    await expect(service.readTicketingRoutingStaffGroupFactV3(scope, area)).resolves.toBeNull();
    expect(fences.exists).not.toHaveBeenCalled();
    expect(groups.findOne).not.toHaveBeenCalled();
  });

  it('holds unavailable revisions, blocked tenant state and groups outside the area or site', async () => {
    const { service, groups, fences } = fixture();
    await expect(service.readTicketingRoutingStaffGroupFactV3(scope, area)).resolves.toBeNull();
    expect(groups.findOne).not.toHaveBeenCalled();
    fences.exists.mockReturnValue(query({ _id: 'active-fence' }));
    await expect(service.readTicketingRoutingStaffGroupFactV3({ ...scope, expectedRevision: 3 }, area)).resolves.toBeNull();
    expect(groups.findOne).toHaveBeenLastCalledWith({ tenantId: scope.tenantId, groupId: scope.groupId, rev: 3, archived: false });
    groups.findOne.mockReturnValueOnce(query({ ...group, details: { ...group.details, areaIds: ['other'] } }));
    groups.findOne.mockReturnValueOnce(query({ ...group, siteIds: ['other'] }));
    await expect(service.readTicketingRoutingStaffGroupFactV3(scope, area)).resolves.toBeNull();
    await expect(service.readTicketingRoutingStaffGroupFactV3(scope, area)).resolves.toBeNull();
  });
});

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

it('paginates the active list within the authenticated tenant and canonical requested site', async () => {
  const { service, groups } = fixture();
  const details = { name: 'Shift leads', areaIds: [], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
    escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } };
  const row = { tenantId: 'tenant-a', siteIds: ['site-a'], groupId: 'group-b', rev: 1, archived: false, details };
  const response = query([row, { ...row, groupId: 'group-c' }]);
  groups.find.mockReturnValue(response);
  const page = await service.list(actor, { siteId: 'site-a', cursor: 'group-a', limit: 1 });
  expect(groups.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', archived: false, groupId: { $gt: 'group-a' },
    $or: [{ siteIds: 'site-a' }, { siteIds: { $size: 0 } }] });
  expect(response.limit).toHaveBeenCalledWith(2);
  expect(page).toMatchObject({ groups: [{ groupId: 'group-b' }], nextCursor: 'group-b' });
});

it('archives only the expected live revision and replays its receipt', async () => {
  const { service, groups } = fixture();
  const details = { name: 'Shift leads', areaIds: [], memberPrincipalIds: ['lead-a'], leadPrincipalId: 'lead-a',
    escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } };
  const row = { tenantId: 'tenant-a', groupId: 'group-a', rev: 3, archived: true, siteIds: [], details };
  groups.findOneAndUpdate.mockReturnValue(query(row));
  const input = { groupId: 'group-a', expectedRev: 2, commandId: 'archive-a' };
  const archived = await service.archive(actor, input);
  expect(archived).toMatchObject({ rev: 3, archived: true });
  await expect(service.archive(actor, input)).resolves.toEqual(archived);
  expect(groups.findOneAndUpdate).toHaveBeenCalledTimes(1);
  expect(groups.findOneAndUpdate).toHaveBeenCalledWith({ tenantId: 'tenant-a', groupId: 'group-a', rev: 2, archived: false },
    { $set: { rev: 3, archived: true } }, { new: true, session: expect.any(Object) });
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
  iam.resolvePrincipalPermissions.mockResolvedValue({ data: ['iam.roles.write'] });
  await expect(service.list(actor, {})).rejects.toMatchObject({ status: 403 });
  await expect(service.read(actor, { groupId: 'group-a' })).rejects.toMatchObject({ status: 403 });
  expect(groups.find).not.toHaveBeenCalled();
  expect(groups.findOne).not.toHaveBeenCalled();

  iam.resolvePrincipalPermissions.mockResolvedValue({ data: ['iam.bindings.read'] });
  await expect(service.upsert(actor, draft)).rejects.toMatchObject({ status: 403 });
  await expect(service.archive(actor, { groupId: 'group-a', expectedRev: 1, commandId: 'archive-a' }))
    .rejects.toMatchObject({ status: 403 });
  expect(groups.db.transaction).not.toHaveBeenCalled();

  iam.resolvePrincipalPermissions.mockResolvedValue({ data: ['iam.roles.write'] });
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
