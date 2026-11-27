import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { JsonSocket, TcpContext } from '@nestjs/microservices';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { StaffGroupsController } from './staff-groups.controller';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));

const command = 'iam.staff-groups.ticket-action-eligibility.v3';
const purpose = 'api-gateway-core-to-iam:ticket-action-eligibility:v3';
const time = 1_700_000_000_000;
const dedicated = 'd'.repeat(40);
const shared = 's'.repeat(40);
const existing = 'e'.repeat(40);
const request = {
  scope: { tenantId: 'tenant-a', actorId: 'actor-a', siteId: 'site-a', registryId: 'camera-a' },
  target: { eventId: 'event-a', incidentId: 'incident-a', cycleId: 'cycle-a', expectedVersion: 3 },
  action: 'claim', commandId: 'command-a', nonce: '11111111-1111-4111-8111-111111111111',
  groupId: 'group-a', groupRevision: 2, workflowId: 'flow-a', policyRevision: 'policy-a',
  sid: 'session-a', jti: 'token-a', sourceIp: '192.0.2.1', areaId: 'area-a',
};

function sign(body: unknown = request, key = dedicated, issuedAt = time, expiresAt = time + 5_000) {
  const mac = createHmac('sha256', key).update(JSON.stringify([purpose, command, issuedAt, expiresAt, ruleEpisodeHash(body)])).digest('hex');
  return { request: body, proof: { purpose, issuedAt, expiresAt, mac } };
}

describe('private IAM ticket action eligibility', () => {
  const originalEnv = process.env;
  const sockets: Socket[] = [];
  const reader = jest.fn();
  const receiver = new StaffGroupsController({ readTicketingActionGroupEligibilityV3: reader } as never);
  const verdict = { eligible: true, bindingDigest: ruleEpisodeHash(request), checkedAt: time, expiresAt: time + 15_000 };

  function context(port = 7013, tls = true) {
    const socket = tls ? new TLSSocket(new Socket()) : new Socket();
    Object.defineProperty(socket, 'localPort', { value: port });
    sockets.push(socket);
    return new TcpContext([new JsonSocket(socket), command]);
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: time });
    reader.mockReset().mockResolvedValue(verdict);
    process.env = { ...originalEnv, IAM_PORT: '7013', TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_STAFF_GROUPS_TENANT_ID: request.scope.tenantId, GATEWAY_IAM_TICKET_ACTION_TOKEN_FILE: 'fixture-action',
      IAM_INTERNAL_SERVICE_TOKEN: shared, IAM_INTERNAL_SERVICE_TOKEN_FILE: 'fixture-shared',
      COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE: 'fixture-existing' };
    jest.mocked(readFileSync).mockImplementation(file =>
      file === 'fixture-action' ? dedicated : file === 'fixture-existing' ? existing : shared);
  });
  afterEach(() => {
    sockets.splice(0).forEach(socket => socket.destroy());
    process.env = originalEnv;
    jest.useRealTimers();
  });

  it('derives both session IDs from the signed request and clamps the owner receipt to the proof', async () => {
    await expect(receiver.ticketActionEligibility(sign(), context())).resolves.toEqual({ ...verdict, expiresAt: time + 5_000 });
    expect(reader).toHaveBeenCalledWith({ tenantId: 'tenant-a', principalId: 'actor-a',
      sid: request.sid, jti: request.jti, sourceIp: request.sourceIp }, request);
  });

  it('rejects transport, scope, expiry, substitution and signed-byte changes before reading IAM', async () => {
    const valid = sign();
    const tls = context();
    await expect(receiver.ticketActionEligibility(valid, context(7013, false))).resolves.toBeNull();
    await expect(receiver.ticketActionEligibility(valid, context(7001))).resolves.toBeNull();
    for (const attempt of [sign(request, shared), sign(request, existing), sign(request, dedicated, time + 1),
      sign(request, dedicated, time - 5000, time), sign(request, dedicated, time, time + 15_001),
      sign({ ...request, scope: { ...request.scope, tenantId: 'other' } }),
      sign({ ...request, sid: undefined, jti: undefined }), { ...valid, internalToken: shared },
      { ...valid, request: { ...request, jti: 'other' } }, { ...valid, request: { ...request, areaId: 'other-area' } }]) {
      await expect(receiver.ticketActionEligibility(attempt, tls)).resolves.toBeNull();
    }
    delete process.env.GATEWAY_IAM_TICKET_ACTION_TOKEN_FILE;
    await expect(receiver.ticketActionEligibility(valid, tls)).resolves.toBeNull();
    expect(reader).not.toHaveBeenCalled();
  });

  it('rejects a dedicated key with the same bytes as another IAM credential', async () => {
    jest.mocked(readFileSync).mockReturnValue(existing);
    await expect(receiver.ticketActionEligibility(sign(request, existing), context())).resolves.toBeNull();
    expect(reader).not.toHaveBeenCalled();
  });

  it('uses only the currently mounted key after rotation', async () => {
    const tls = context();
    const original = sign();
    await expect(receiver.ticketActionEligibility(original, tls)).resolves.toMatchObject({ eligible: true });
    const rotated = 'r'.repeat(40);
    jest.mocked(readFileSync).mockImplementation(file =>
      file === 'fixture-action' ? rotated : file === 'fixture-existing' ? existing : shared);
    await expect(receiver.ticketActionEligibility(original, tls)).resolves.toBeNull();
    await expect(receiver.ticketActionEligibility(sign(request, rotated), tls)).resolves.toMatchObject({ eligible: true });
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('discards a wrong binding and an owner receipt returned after the signed proof expires', async () => {
    const original = sign();
    const tls = context();
    reader.mockResolvedValueOnce({ ...verdict, bindingDigest: '0'.repeat(64) });
    await expect(receiver.ticketActionEligibility(original, tls)).resolves.toBeNull();
    reader.mockImplementationOnce(async () => {
      jest.setSystemTime(time + 5_000);
      return verdict;
    });
    await expect(receiver.ticketActionEligibility(original, tls)).resolves.toBeNull();
  });
});
