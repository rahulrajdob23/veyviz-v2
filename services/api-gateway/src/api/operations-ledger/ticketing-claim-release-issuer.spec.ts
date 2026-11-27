import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import type { RequestUser } from '../../auth/types';
import { issueTicketingClaimRelease } from './ticketing-claim-release-issuer';

type Dependencies = Parameters<typeof issueTicketingClaimRelease>[1];
type GroupCheck = Parameters<Dependencies['readActorGroupEligibility']>[0];
const time = 1_700_000_000_000;
const workloadToken = 'workload.fixture.signature';
const scope = { tenantId: 'tenant-a', actorId: 'actor-a', siteId: 'site-a', registryId: 'camera-a' };
const actionBody = { action: 'claim', eventId: 'event-a', cycleId: 'cycle-a', expectedVersion: 3, commandId: 'command-a' };
const facts = { ...scope, eventId: actionBody.eventId, incidentId: 'incident-a', cycleId: actionBody.cycleId, eventVersion: 3,
  groupId: 'group-a', groupRevision: 2, workflowId: 'workflow-a', policyRevision: 'policy-r3',
  state: 'unclaimed', assigneeId: null, acceptRoleIds: ['accept-role'] };
const user: RequestUser = { tenantId: scope.tenantId, sub: scope.actorId, principalType: 'user',
  authnMethod: 'bearer', sid: 'session-a', jti: 'token-a', roles: ['untrusted-display-role'], permissions: [], raw: {} };
const input = { tenantId: scope.tenantId, siteId: scope.siteId, registryId: scope.registryId, incidentId: facts.incidentId,
  user, sourceIp: '192.0.2.1', rawBody: actionBody };
const authorize = (check: GroupCheck) => ({ eligible: true, bindingDigest: ruleEpisodeHash(check), checkedAt: time, expiresAt: time + 10_000 });

function fixture() {
  return {
    objectAuth: { resolveAllowedCameraIds: jest.fn<Promise<string[] | undefined>, [Parameters<Dependencies['objectAuth']['resolveAllowedCameraIds']>[0]]>()
      .mockResolvedValue([scope.registryId]) },
    iam: { resolveTaskRoles: jest.fn()
      .mockResolvedValue({ activeRoleIds: ['accept-role'], matchedRoleIds: ['accept-role'] }) },
    readActionFacts: jest.fn().mockResolvedValue(facts),
    readActorGroupEligibility: jest.fn(async (check: GroupCheck) => authorize(check)),
    getWriteWorkloadToken: jest.fn().mockResolvedValue(workloadToken),
    now: () => time,
  };
}

describe('Gateway Ticketing Claim/Release issuer', () => {
  it('signs only a camera-authorized human with matching current group and active workflow role', async () => {
    const deps = fixture();
    const result = await issueTicketingClaimRelease(input, deps);
    const authority = { ...scope, actorRole: 'accept-role', groupId: facts.groupId, groupRevision: facts.groupRevision,
      workflowId: facts.workflowId, policyRevision: facts.policyRevision };
    const purpose = 'api-gateway-core-to-ledger:ticketing-claim-release:v3';
    const audience = 'https://operations-ledger.veyviz.internal/ticketing/claim-release/v3/' + ruleEpisodeHash([purpose, 'operations.ledger.tickets.claim-release.v3', time, time + 10_000,
      ruleEpisodeHash([authority, actionBody])]);
    expect(result).toEqual({ authority, body: actionBody, proof: { purpose, issuedAt: time, expiresAt: time + 10_000,
      workloadToken } });
    expect(deps.objectAuth.resolveAllowedCameraIds.mock.calls.map(([request]) => [request.permissionId, request.requireExplicitCameraIds]))
      .toEqual([['operations.ledger.read', true], ['operations.events.review', true]]);
    expect(deps.readActionFacts).toHaveBeenNthCalledWith(1, scope,
      { eventId: actionBody.eventId, incidentId: facts.incidentId, cycleId: actionBody.cycleId, expectedVersion: 3 },
      'claim', actionBody.commandId);
    expect(deps.iam.resolveTaskRoles).toHaveBeenCalledWith(scope.tenantId, {
      mode: 'membership', principalId: scope.actorId, cameraId: scope.registryId, roleIds: ['accept-role'], sourceIp: input.sourceIp,
    });
    expect(deps.getWriteWorkloadToken).toHaveBeenCalledWith(audience);
    const release = { ...actionBody, action: 'release', note: 'Returning to the group' };
    deps.readActionFacts.mockResolvedValue({ ...facts, state: 'accepted', assigneeId: scope.actorId });
    await expect(issueTicketingClaimRelease({ ...input, rawBody: release }, deps)).resolves.toMatchObject({ body: release });
    expect(deps.readActionFacts).toHaveBeenNthCalledWith(2, scope,
      { eventId: release.eventId, incidentId: facts.incidentId, cycleId: release.cycleId, expectedVersion: 3 },
      'release', release.commandId);
    const withoutNote = { ...actionBody, action: 'release', commandId: 'release-without-note' };
    await expect(issueTicketingClaimRelease({ ...input, rawBody: withoutNote }, deps)).resolves.toMatchObject({ body: withoutNote });
  });

  it('denies foreign or non-human actors, absent camera access, stale owner facts and ineligible roles before signing', async () => {
    const deps = fixture();
    for (const invalid of [{ ...user, tenantId: 'foreign' }, { ...user, principalType: 'client' as const }, { ...user, sid: undefined, jti: undefined }])
      await expect(issueTicketingClaimRelease({ ...input, user: invalid }, deps)).resolves.toBeNull();
    expect(deps.objectAuth.resolveAllowedCameraIds).not.toHaveBeenCalled();
    deps.objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce(undefined);
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
    expect(deps.readActionFacts).not.toHaveBeenCalled();
    deps.readActionFacts.mockResolvedValueOnce({ ...facts, eventVersion: 2 });
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
    deps.readActionFacts.mockResolvedValueOnce({ ...facts, state: 'accepted', assigneeId: 'other' });
    await expect(issueTicketingClaimRelease({ ...input, rawBody: { ...actionBody, action: 'release', note: 'Return' } }, deps)).resolves.toBeNull();
    deps.iam.resolveTaskRoles.mockResolvedValueOnce({ activeRoleIds: ['accept-role'], matchedRoleIds: [] });
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
    deps.readActorGroupEligibility.mockResolvedValueOnce({ eligible: true, bindingDigest: 'a'.repeat(64), checkedAt: time, expiresAt: time + 10_000 });
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
    expect(deps.getWriteWorkloadToken).not.toHaveBeenCalled();
  });

  it('requires a new exact group verdict for each issuance and preserves the immutable command on a fresh retry', async () => {
    const deps = fixture();
    const first = await issueTicketingClaimRelease(input, deps);
    expect(first).not.toBeNull();
    const [firstCheck] = deps.readActorGroupEligibility.mock.calls[0];
    deps.readActorGroupEligibility.mockResolvedValueOnce(authorize(firstCheck));
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
    expect(deps.getWriteWorkloadToken).toHaveBeenCalledTimes(1);

    const retry = await issueTicketingClaimRelease(input, deps);
    expect(retry).toEqual(first);
    expect(deps.readActorGroupEligibility.mock.calls[2][0].nonce).not.toBe(firstCheck.nonce);

    deps.readActionFacts.mockResolvedValueOnce({ ...facts, eventVersion: 5, receiptVersion: 4,
      state: 'attended', assigneeId: scope.actorId, areaId: 'loading-area' });
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toEqual(first);
    expect(deps.readActorGroupEligibility).toHaveBeenLastCalledWith(expect.objectContaining({ areaId: 'loading-area' }));

    deps.readActorGroupEligibility.mockImplementationOnce(async check => ({ ...authorize(check), expiresAt: time }));
    await expect(issueTicketingClaimRelease(input, deps)).resolves.toBeNull();
  });
});
