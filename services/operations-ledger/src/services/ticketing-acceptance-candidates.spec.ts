import { TicketAcceptanceCandidates } from './ticketing-acceptance-candidates';
import { readTicketingDueStaffEligibility } from './ticketing-due-eligibility.client';

jest.mock('./ticketing-due-eligibility.client');

const tenantId = 'tenant';
const sweepAsOf = 200;
const areaRevision = 'ledger-area:611ce98c-9b17-4ce6-90ca-67b2b9d289a4';
const transitionRoles = { accept: ['staff'], attend: ['staff'], resolve: ['supervisor'] };
const ticket = {
  cycleId: 'cycle-a', incidentId: 'incident-a', openingAlertId: 'source-a', sourceEventId: 'source-a',
  state: 'unclaimed', severity: 'medium', assigneeId: null, assignedGroupId: 'group',
  staffGroupRevision: 2, workflowId: 'workflow', policyRevision: 'policy', verificationRequired: false,
  acceptanceDueAt: 100,
};
const row = {
  tenantId, id: 'event-a', siteId: 'site', areaId: 'area', registryId: 'camera', sourceKind: 'operations_rule',
  version: 3, ticketV3: ticket, sourceEventIds: ['source-a'],
};
const group = {
  available: true as const, groupId: 'group', groupName: 'Primary', rev: 2, leadPrincipalId: 'staff-a',
  escalationPolicy: { onUnattended: 'auto_assign_lead' as const, maxAutoReassignAttempts: 2 as const },
  members: [],
};

function query(result: unknown) {
  const chain = {
    select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(result),
  };
  return chain;
}

function fixture(rows: unknown[], cursorState: object = {}) {
  const page = query(rows);
  const events = { find: jest.fn(() => page) };
  const settings = { findOne: jest.fn(() => query(cursorState)) };
  const workflows = { findOne: jest.fn(() => query({ policy: { transitionRoles } })) };
  const audits = { find: jest.fn(() => query([])), findOne: jest.fn(() => query(null)) };
  const domain = {
    advanceTicketV3AcceptanceCursor: jest.fn().mockResolvedValue(true),
    readTicketingRoutingAreaFactV3: jest.fn().mockResolvedValue({ revision: areaRevision }),
  };
  const service = new TicketAcceptanceCandidates(
    events as never, settings as never, workflows as never, audits as never, domain as never,
  );
  return { service, domain, events, page };
}

const beforeTenant = process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.TICKETING_STAFF_GROUPS_TENANT_ID = tenantId;
  jest.mocked(readTicketingDueStaffEligibility).mockImplementation(async input => {
    const { request } = (input as { eligibility: {
      request: NonNullable<Awaited<ReturnType<typeof readTicketingDueStaffEligibility>>>['request'];
    } }).eligibility;
    return { tenantId, request, result: group };
  });
});
afterEach(() => {
  if (beforeTenant === undefined) delete process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
  else process.env.TICKETING_STAFF_GROUPS_TENANT_ID = beforeTenant;
});

it('returns the eligible cut and reports a separate unready row as pending', async () => {
  const unready = { ...row, id: 'event-b', ticketV3: { ...ticket, acceptanceDueAt: 101 }, sourceEventIds: [] };
  const { service, domain, events, page } = fixture([row, unready]);
  await expect(service.readDueCuts({ tenantId, sweepAsOf, limit: 2 })).resolves.toMatchObject({
    reconciliationPending: true,
    cuts: [{ tenantId, eventId: row.id, eventVersion: row.version, acceptanceDueAt: 100, sweepAsOf,
      history: { groupId: 'group', groupRevision: 2, priorAutomaticAssigneeIds: [], roundRobinAfterPrincipalId: null } }],
  });
  expect(events.find).toHaveBeenCalledWith(expect.objectContaining({ tenantId, task: { $exists: false } }));
  expect(page.sort).toHaveBeenCalledWith({ 'ticketV3.acceptanceDueAt': 1, id: 1 });
  expect(page.limit).toHaveBeenCalledWith(3);
  expect(domain.advanceTicketV3AcceptanceCursor).not.toHaveBeenCalled();
  expect(readTicketingDueStaffEligibility).toHaveBeenCalledTimes(1);
  expect(readTicketingDueStaffEligibility).toHaveBeenCalledWith(expect.objectContaining({
    eligibility: { tenantId, areaRevision, expectedRevision: 2, transitionRoles,
      request: { groupId: 'group', siteId: 'site', areaId: 'area', registryId: 'camera',
        workflowId: 'workflow', policyRevision: 'policy', requiredRoleIds: ['staff', 'supervisor'] } },
  }), domain);
});

it('resumes a persisted ordered position and refuses lost cursor ownership', async () => {
  const earlier = { ...row, id: 'event-a', ticketV3: { ...ticket, acceptanceDueAt: 90 } };
  const current = { ...row, id: 'event-b' };
  const persisted = { dueAt: 90, eventId: 'event-a', asOf: 150 };
  const first = fixture([earlier, current]);
  await expect(first.service.readDueCuts({ tenantId, sweepAsOf: 150, limit: 1 }))
    .resolves.toMatchObject({ reconciliationPending: false });
  expect(first.domain.advanceTicketV3AcceptanceCursor).toHaveBeenCalledWith(tenantId, undefined, persisted);
  const resumed = fixture([current], { ticketV3AcceptanceCursor: persisted, ticketV3AcceptanceCursorVersion: 1 });
  resumed.domain.advanceTicketV3AcceptanceCursor.mockResolvedValueOnce(false);
  await expect(resumed.service.readDueCuts({ tenantId, sweepAsOf, limit: 1 })).rejects.toThrow('TICKET_DUE_CURSOR_CHANGED');
  expect(resumed.events.find).toHaveBeenCalledWith(expect.objectContaining({
    'ticketV3.acceptanceDueAt': { $type: 'number', $gte: 0, $lte: 150 },
    $or: [{ 'ticketV3.acceptanceDueAt': { $gt: 90 } }, { 'ticketV3.acceptanceDueAt': 90, id: { $gt: 'event-a' } }],
  }));
  expect(resumed.domain.advanceTicketV3AcceptanceCursor).toHaveBeenCalledWith(tenantId, 1, undefined);
  expect(readTicketingDueStaffEligibility).toHaveBeenCalledTimes(1);
});

it('holds a generic event with no committed opening snapshot and rejects a foreign page', async () => {
  const pending = fixture([{ ...row, sourceKind: 'generic_alert', areaId: undefined }]);
  await expect(pending.service.readDueCuts({ tenantId, sweepAsOf, limit: 1 }))
    .resolves.toEqual({ cuts: [], reconciliationPending: true });
  const foreign = fixture([{ ...row, tenantId: 'other-tenant' }]);
  await expect(foreign.service.readDueCuts({ tenantId, sweepAsOf, limit: 1 })).rejects.toThrow('TICKET_DUE_PAGE_UNAVAILABLE');
  expect(readTicketingDueStaffEligibility).not.toHaveBeenCalled();
});
