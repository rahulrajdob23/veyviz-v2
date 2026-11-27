import { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { JsonSocket, TcpContext } from '@nestjs/microservices';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import type { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';
import { verifyTicketingGatewayWorkload } from './services/ticketing-action-facts-read';
import { LedgerTicketingTcpServer, TICKETING_CLOSE_COMMAND_V3 } from './ticketing-ledger-transport';
import { readTicketingClosureV3, TicketingCloseController } from './ticketing-close.controller';

jest.mock('./services/ticketing-action-facts-read', () => ({ verifyTicketingGatewayWorkload: jest.fn() }));

const now = 1_700_000_000_000;
const subject = '123456789012';
const env = {
  TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_LEDGER_CLOSE_ENABLED: 'true',
  TICKETING_STAFF_GROUPS_TENANT_ID: 'tenant-a', OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
  TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT: subject,
};
const authority = {
  tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a',
  actorId: 'actor-a', actorRole: 'responder-role', groupId: 'group-a', groupRevision: 2,
  workflowId: 'flow-a', policyRevision: 'r2', action: 'attend',
};
const attend = { action: 'attend', eventId: 'event-a', cycleId: 'cycle-a', commandId: 'command-a', expectedVersion: 3 };
const purpose = 'api-gateway-core-to-ledger:ticketing-close:v3';
const prefix = 'https://operations-ledger.veyviz.internal/ticketing/close/v3/';
function signed(body: unknown = attend, scope: unknown = authority, expiresAt = now + 15_000) {
  const digest = ruleEpisodeHash([purpose, TICKETING_CLOSE_COMMAND_V3, now, expiresAt, ruleEpisodeHash([scope, body])]);
  return { authority: scope, body, proof: { purpose, issuedAt: now, expiresAt, workloadToken: 'fixture.'+digest+'.signature' } };
}

describe('Ledger private Ticketing attendance and closure', () => {
  const sockets: Socket[] = [];
  function context(port = 7441, tls = true) {
    const socket = tls ? new TLSSocket(new Socket()) : new Socket();
    Object.defineProperty(socket, 'localPort', { value: port });
    sockets.push(socket);
    return new TcpContext([new JsonSocket(socket), 'fixture']);
  }

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    jest.mocked(verifyTicketingGatewayWorkload).mockImplementation(async (token, expectedSubject, audience, age) =>
      expectedSubject === subject && age === 15 && audience.startsWith(prefix) &&
      token === 'fixture.'+audience.slice(prefix.length)+'.signature' ? now + 15_000 : null);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(verifyTicketingGatewayWorkload).mockReset();
    sockets.splice(0).forEach(socket => socket.destroy());
  });

  it('authenticates the exact action, incident, evidence and role', async () => {
    const read = (raw: unknown) => readTicketingClosureV3(raw, context(), env, now);
    const request = signed();
    await expect(read(request)).resolves.toEqual({ authority, body: attend });
    const resolve = { ...attend, action: 'resolve', note: 'Door secured', reasonCode: 'genuine_resolved', evidenceRefs: { recordingId: 'recording' } };
    const responder = { ...authority, action: 'resolve' };
    await expect(read(signed(resolve, responder))).resolves.toEqual({ authority: responder, body: resolve });
    const verify = { ...attend, action: 'verify', evidenceRefs: { recordingId: 'recording' } };
    await expect(read(signed(verify, { ...authority, action: 'verify' }))).resolves.toMatchObject({ body: verify });
    await expect(read({ ...request, authority: { ...authority, incidentId: 'other' } })).resolves.toBeNull();
    await expect(read({ ...request, authority: { ...authority, actorRole: 'other' } })).resolves.toBeNull();
    await expect(read({ ...signed(resolve, responder), body: { ...resolve, evidenceRefs: { recordingId: 'other' } } })).resolves.toBeNull();
    await expect(read(signed({ ...attend, action: 'claim' }))).resolves.toBeNull();
    await expect(read(signed(verify))).resolves.toBeNull();
  });

  it('refuses legacy transport, expired proof or Claim/Release purpose before owner dispatch', async () => {
    const request = signed();
    await expect(readTicketingClosureV3(request, context(), { ...env, TICKETING_LEDGER_CLOSE_ENABLED: 'false' }, now)).resolves.toBeNull();
    await expect(readTicketingClosureV3(request, context(7001), env, now)).resolves.toBeNull();
    await expect(readTicketingClosureV3(request, context(7441, false), env, now)).resolves.toBeNull();
    await expect(readTicketingClosureV3(request, context(), env, now + 15_000)).resolves.toBeNull();
    const wrongPurpose = { ...request, proof: { ...request.proof, purpose: 'api-gateway-core-to-ledger:ticketing-claim-release:v3' } };
    await expect(readTicketingClosureV3(wrongPurpose, context(), env, now)).resolves.toBeNull();
    expect(verifyTicketingGatewayWorkload).not.toHaveBeenCalled();

    const owner = { closeTicketV3: jest.fn().mockResolvedValue({ state: 'attended' }) };
    const controller = new TicketingCloseController(owner as unknown as OperationsLedgerDomainService);
    const previous = { ...process.env };
    try {
      Object.assign(process.env, env);
      await expect(controller.close(request, context())).resolves.toEqual({ state: 'attended' });
      expect(owner.closeTicketV3).toHaveBeenCalledWith(authority, attend);
    } finally { process.env = previous; }
  });

  it('registers closure only on the dedicated TLS listener', () => {
    const legacy = new LedgerTicketingTcpServer({ port: 7001 }, 'existing');
    const dedicated = new LedgerTicketingTcpServer({ port: 7441, tlsOptions: {} }, 'ticketing');
    const pattern = { cmd: TICKETING_CLOSE_COMMAND_V3 };
    const handler = jest.fn();
    legacy.addHandler(pattern, handler);
    dedicated.addHandler(pattern, handler);
    expect(legacy.getHandlerByPattern(JSON.stringify(pattern))).toBeNull();
    expect(dedicated.getHandlerByPattern(JSON.stringify(pattern))).toBe(handler);
  });
});
