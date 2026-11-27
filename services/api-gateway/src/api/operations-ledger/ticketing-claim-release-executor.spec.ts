import { of, throwError } from 'rxjs';
import { createTicketActionLedgerClient } from './ticketing-action-facts-client';
import { executeTicketingClaimRelease } from './ticketing-claim-release-executor';
import { issueTicketingClaimRelease } from './ticketing-claim-release-issuer';

jest.mock('./ticketing-action-facts-client');
jest.mock('./ticketing-claim-release-issuer');

const input = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', rawBody: {} };
const deps = {
  objectAuth: { resolveAllowedCameraIds: jest.fn() },
  iam: { resolveTaskRoles: jest.fn() },
  readActorGroupEligibility: jest.fn(),
};
const authority = { tenantId: input.tenantId, actorId: 'actor-a', siteId: input.siteId, registryId: input.registryId,
  actorRole: 'accept-role', groupId: 'group-a', groupRevision: 2, workflowId: 'flow-a', policyRevision: 'policy-a' };
const body = { action: 'claim' as const, eventId: 'event-a', cycleId: 'cycle-a', commandId: 'command-a', expectedVersion: 3 };
const receipt = { version: 3, eventType: 'operations.ledger.ticket.transition.v3',
  tenantId: authority.tenantId, siteId: authority.siteId, registryId: authority.registryId, incidentId: input.incidentId,
  eventId: body.eventId, cycleId: body.cycleId, commandId: body.commandId, eventVersion: 4,
  actorId: authority.actorId, occurredAt: 1_700_000_000_000, action: 'claim', state: 'accepted', severity: 'high',
  assignedGroupId: authority.groupId, staffGroupRevision: authority.groupRevision, assigneeId: authority.actorId,
  policyRevision: authority.policyRevision, openingAlertId: 'alert-a', sourceEventId: 'source-a' };

describe('Gateway Claim/Release Ledger executor', () => {
  const previousEnv = process.env;
  const send = jest.fn();
  const close = jest.fn();
  const issuer = jest.mocked(issueTicketingClaimRelease);
  const connect = jest.mocked(createTicketActionLedgerClient);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...previousEnv,
      TICKETING_LEDGER_CLAIM_RELEASE_ENABLED: 'true',
      TICKETING_ACTION_FACTS_READ_ENABLED: 'true',
      TICKETING_STAFF_GROUPS_TENANT_ID: input.tenantId,
    };
    const now = Date.now();
    issuer.mockResolvedValue({ authority, body, proof: {
      purpose: 'api-gateway-core-to-ledger:ticketing-claim-release:v3', issuedAt: now, expiresAt: now + 10_000,
      workloadToken: 'fixture.write.signature',
    } });
    connect.mockReturnValue({ send, close } as unknown as ReturnType<typeof createTicketActionLedgerClient>);
    send.mockReturnValue(of(receipt));
  });

  afterEach(() => { process.env = previousEnv; });

  it('uses the one signed owner command and returns a matching transition', async () => {
    await expect(executeTicketingClaimRelease(input, deps)).resolves.toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.tickets.claim-release.v3' },
      expect.objectContaining({ authority, body, proof: expect.any(Object) }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('refuses disabled and foreign requests before looking up authority', async () => {
    await expect(executeTicketingClaimRelease({ ...input, tenantId: 'other' }, deps)).resolves.toBeNull();
    process.env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED = 'false';
    await expect(executeTicketingClaimRelease(input, deps)).resolves.toBeNull();
    expect(issuer).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects mismatched receipts and interrupted writes without resending', async () => {
    send.mockReturnValueOnce(of({ ...receipt, incidentId: 'other' }));
    await expect(executeTicketingClaimRelease(input, deps)).rejects.toThrow('TICKET_ACTION_OUTCOME_UNAVAILABLE');
    send.mockReturnValueOnce(throwError(() => new Error('private transport details')));
    await expect(executeTicketingClaimRelease(input, deps)).rejects.toThrow('TICKET_ACTION_OUTCOME_UNAVAILABLE');
    expect(send).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('passes through a known Ledger conflict with its stable reason', async () => {
    send.mockReturnValueOnce(throwError(() => ({ statusCode: 409, message: 'TICKET_ALREADY_CLAIMED' })));
    await expect(executeTicketingClaimRelease(input, deps)).rejects.toMatchObject({
      status: 409, response: { code: 'TICKET_ALREADY_CLAIMED' },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
