import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { STAFF_GROUP_COMMANDS } from '@veyviz/contracts/dist/staff-group-v1';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { readTicketingDueStaffEligibility } from './ticketing-due-eligibility.client';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));
jest.mock('../common/internal-tcp-client');

const originalEnv = process.env;
const now = Date.parse('2026-11-25T12:00:00.000Z');
const areaKey = 'a'.repeat(40);
const eligibilityKey = 'b'.repeat(40);
const areaRevision = 'ledger-area:611ce98c-9b17-4ce6-90ca-67b2b9d289a4';
const request = {
  siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a', groupId: 'group-a',
  workflowId: 'workflow-a', policyRevision: 'revision-a', requiredRoleIds: ['accept', 'attend', 'resolve'],
};
const eligibility = {
  tenantId: 'tenant-a', expectedRevision: 3, areaRevision, request,
  transitionRoles: { accept: ['accept'], attend: ['attend'], resolve: ['resolve'] },
};
const due = { eventId: 'event-a', cycleId: 'cycle-a', eventVersion: 4, acceptanceDueAt: now - 1, sweepAsOf: now };
const fact = {
  tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a', revision: areaRevision, active: true as const,
};
const group = {
  available: true, groupId: 'group-a', groupName: 'Day staff', rev: 3, leadPrincipalId: 'lead',
  escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 }, members: [],
};
const area = { ...fact, registryIds: ['camera-a'] };

function mac(key: string, purpose: string, value: unknown) {
  return createHmac('sha256', key).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', purpose, 'operations-ledger-to-iam', now, now + 30_000, ruleEpisodeHash(value),
  ])).digest('hex');
}

function fixture() {
  const areas = { readTicketingRoutingAreaFactV3: jest.fn().mockResolvedValue(area) };
  const send = jest.fn().mockReturnValue(of(group));
  const close = jest.fn();
  jest.mocked(createInternalTcpClient).mockReturnValue({ send, close } as never);
  return { areas, send, close };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  process.env = {
    ...originalEnv,
    TICKETING_GROUP_ROUTING_ENABLED: 'true',
    TICKETING_LEDGER_IAM_ROUTING_AREA_ASSERTION_ENABLED: 'true',
    TICKETING_STAFF_GROUPS_TENANT_ID: 'tenant-a',
    IAM_SERVICE_TLS_ENABLED: 'true',
    LEDGER_IAM_ROUTING_AREA_TOKEN_FILE: 'fixture-area',
    LEDGER_IAM_STAFF_ELIGIBILITY_TOKEN_FILE: 'fixture-eligibility',
  };
  jest.mocked(readFileSync).mockImplementation(file => file === 'fixture-area' ? areaKey : eligibilityKey);
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = originalEnv;
});

it('sends one exact due cut with separate Ledger proofs over verified IAM TLS', async () => {
  const { areas, send, close } = fixture();
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas))
    .resolves.toEqual({ tenantId: 'tenant-a', request, result: group });
  expect(areas.readTicketingRoutingAreaFactV3).toHaveBeenCalledWith({
    tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a', expectedRevision: areaRevision,
  });
  expect(createInternalTcpClient).toHaveBeenCalledWith(expect.objectContaining({
    hostEnvKeys: ['IAM_SERVICE_HOST'], defaultPort: 7013, tlsServername: 'iam-service',
    tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'],
  }));
  const ledgerArea = { fact, proof: {
    issuedAt: now, expiresAt: now + 30_000, mac: mac(areaKey, 'operations.ledger.areas.routing-fact.attest.v3', fact),
  } };
  const claim = { eligibility, due, ledgerArea };
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({ cmd: STAFF_GROUP_COMMANDS.resolveActiveMembers }, {
    ...claim, proof: { issuedAt: now, expiresAt: now + 30_000,
      mac: mac(eligibilityKey, STAFF_GROUP_COMMANDS.resolveActiveMembers, claim) },
  });
  expect(close).toHaveBeenCalledTimes(1);
});

it('refuses absent, aliased, or non-TLS authority before reading the area or contacting IAM', async () => {
  const { areas, send } = fixture();
  delete process.env.LEDGER_IAM_STAFF_ELIGIBILITY_TOKEN_FILE;
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  process.env.LEDGER_IAM_STAFF_ELIGIBILITY_TOKEN_FILE = process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE;
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  process.env.LEDGER_IAM_STAFF_ELIGIBILITY_TOKEN_FILE = 'fixture-eligibility';
  process.env.IAM_SERVICE_TLS_ENABLED = 'false';
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  expect(areas.readTicketingRoutingAreaFactV3).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('refuses stale due cuts and mismatched current area before contacting IAM', async () => {
  const { areas, send } = fixture();
  await expect(readTicketingDueStaffEligibility({ eligibility, due: {
    ...due, sweepAsOf: now - 31_000, acceptanceDueAt: now - 32_000,
  } }, areas)).resolves.toBeNull();
  expect(areas.readTicketingRoutingAreaFactV3).not.toHaveBeenCalled();
  for (const invalid of [null, { ...area, siteId: 'other' }, { ...area, registryIds: ['other'] },
    { ...area, revision: 'ledger-area:711ce98c-9b17-4ce6-90ca-67b2b9d289a4' }]) {
    areas.readTicketingRoutingAreaFactV3.mockResolvedValueOnce(invalid);
    await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  }
  expect(send).not.toHaveBeenCalled();
});

it('treats denied, mismatched, or expired IAM replies and transport errors as unavailable', async () => {
  const { areas, send, close } = fixture();
  for (const reply of [{ available: false }, { ...group, rev: 4 }, { ...group, groupId: 'other' }]) {
    send.mockReturnValueOnce(of(reply));
    await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  }
  send.mockReturnValueOnce(throwError(() => new Error('transport unavailable')));
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  send.mockImplementationOnce(() => {
    jest.mocked(Date.now).mockReturnValue(now + 5_000);
    return of(group);
  });
  await expect(readTicketingDueStaffEligibility({ eligibility, due }, areas)).resolves.toBeNull();
  expect(close).toHaveBeenCalledTimes(5);
});
