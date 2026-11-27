import { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { JsonSocket, TcpContext } from '@nestjs/microservices';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { signTicketingOpenReadV3, TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import type { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';
import { readTicketingClaimReleaseV3, TicketingClaimReleaseController } from './ticketing-claim-release.controller';
import { LedgerTicketingTcpServer, TICKETING_CLAIM_RELEASE_COMMAND_V3 } from './ticketing-ledger-transport';
import { verifyTicketingGatewayWorkload } from './services/ticketing-action-facts-read';

jest.mock('./services/ticketing-action-facts-read', () => ({
  ...jest.requireActual('./services/ticketing-action-facts-read'),
  verifyTicketingGatewayWorkload: jest.fn(),
}));

const now = 1_700_000_000_000;
const readKey = 'fixture-existing-fact-pair-reader-key';
const subject = '123456789012';
const env = {
  TICKETING_GROUP_ROUTING_ENABLED: 'true',
  TICKETING_LEDGER_CLAIM_RELEASE_ENABLED: 'true',
  TICKETING_STAFF_GROUPS_TENANT_ID: 'tenant-a',
  OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
  TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT: subject,
};
const authority = {
  tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', actorId: 'actor-a', actorRole: 'accept-role',
  groupId: 'group-a', groupRevision: 2, workflowId: 'flow-a', policyRevision: 'r2',
};
const claim = { action: 'claim', eventId: 'event-a', cycleId: 'cycle-a', commandId: 'command-a', expectedVersion: 3 };

function signed(body = claim, scope = authority, expiresAt = now + 15_000) {
  const purpose = 'api-gateway-core-to-ledger:ticketing-claim-release:v3';
  const digest = ruleEpisodeHash([
    purpose, 'operations.ledger.tickets.claim-release.v3', now, expiresAt, ruleEpisodeHash([scope, body]),
  ]);
  return { authority: scope, body, proof: { purpose, issuedAt: now, expiresAt, workloadToken: 'fixture.'+digest+'.signature' } };
}

describe('Ledger private Ticketing Claim/Release', () => {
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
      expectedSubject === subject && age === 15 && token === 'fixture.'+audience.split('/').at(-1)+'.signature' ? now + 15_000 : null);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(verifyTicketingGatewayWorkload).mockReset();
    sockets.splice(0).forEach(socket => socket.destroy());
  });

  it('verifies the exact Claim/Release write action, tenant and bound request scope', async () => {
    const read = (raw: unknown) => readTicketingClaimReleaseV3(raw, context(), env, now);
    const request = signed();
    await expect(read(request)).resolves.toEqual({ authority, body: claim });
    const release = { ...claim, action: 'release', note: 'Returning to the group' };
    await expect(read(signed(release))).resolves.toEqual({ authority, body: release });
    await expect(read({ ...request, body: { ...claim, cycleId: 'other' } })).resolves.toBeNull();
    await expect(read({ ...request, authority: { ...authority, actorId: 'other' } })).resolves.toBeNull();
    await expect(read(signed(claim, { ...authority, tenantId: 'other' }))).resolves.toBeNull();
    await expect(read(signed({ ...claim, action: 'attend' }))).resolves.toBeNull();
  });

  it('refuses disabled, legacy transport, expired and existing read-purpose credentials', async () => {
    const request = signed();
    await expect(readTicketingClaimReleaseV3(request, context(), { ...env, TICKETING_LEDGER_CLAIM_RELEASE_ENABLED: 'false' }, now)).resolves.toBeNull();
    await expect(readTicketingClaimReleaseV3(request, context(7001), env, now)).resolves.toBeNull();
    await expect(readTicketingClaimReleaseV3(request, context(7441, false), env, now)).resolves.toBeNull();
    expect(verifyTicketingGatewayWorkload).not.toHaveBeenCalled();
    await expect(readTicketingClaimReleaseV3(request, context(), env, now + 15_000)).resolves.toBeNull();
    await expect(readTicketingClaimReleaseV3(signed(claim, authority, now + 15_001), context(), env, now)).resolves.toBeNull();
    const oldPurpose = signTicketingOpenReadV3(TICKETING_OPEN_RESERVATION_V3.readOutcome.command, {
      tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a',
      decisionId: 'decision-a', decisionRevision: 1, sourceActionableId: 'source-a',
      reservationId: 'reservation-a', reservationDigest: 'a'.repeat(64), workspaceGeneration: 1,
    }, readKey, now);
    expect(oldPurpose).not.toBeNull();
    await expect(readTicketingClaimReleaseV3(oldPurpose, context(), env, now)).resolves.toBeNull();
    const readSigned = { ...request, proof: { ...request.proof, workloadToken: 'fixture.read-only.signature' } };
    await expect(readTicketingClaimReleaseV3(readSigned, context(), env, now)).resolves.toBeNull();
    const domain = { executeTicketActionV3: jest.fn() };
    const controller = new TicketingClaimReleaseController(domain as unknown as OperationsLedgerDomainService);
    await expect(controller.claimRelease(request)).resolves.toBeNull();
    expect(domain.executeTicketActionV3).not.toHaveBeenCalled();
  });

  it('adds Claim/Release only to the dedicated TLS listener', () => {
    const legacy = new LedgerTicketingTcpServer({ port: 7001 }, 'existing');
    const dedicated = new LedgerTicketingTcpServer({ port: 7441, tlsOptions: {} }, 'ticketing');
    const pattern = { cmd: TICKETING_CLAIM_RELEASE_COMMAND_V3 };
    const handler = jest.fn();
    legacy.addHandler(pattern, handler);
    dedicated.addHandler(pattern, handler);
    expect(legacy.getHandlerByPattern(JSON.stringify(pattern))).toBeNull();
    expect(dedicated.getHandlerByPattern(JSON.stringify(pattern))).toBe(handler);
  });

  it('keeps the mounted action-facts read disabled by default', async () => {
    const previous = process.env.TICKETING_ACTION_FACTS_READ_ENABLED;
    delete process.env.TICKETING_ACTION_FACTS_READ_ENABLED;
    try {
      const domain = { readTicketActionFactsV3: jest.fn() };
      const controller = new TicketingClaimReleaseController(domain as unknown as OperationsLedgerDomainService);
      const request = { tenantId:'tenant-a',siteId:'site-a',registryId:'camera-a',actorId:'actor-a',eventId:'event-a',
        incidentId:'incident-a',cycleId:'cycle-a',expectedVersion:3,action:'claim',commandId:'command-a',
        nonce:'8d91d55c-642f-4377-a56e-f2313cd49dd7' };
      await expect(controller.actionFacts({request,workloadToken:'fixture'},context())).resolves.toBeNull();
      expect(domain.readTicketActionFactsV3).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.TICKETING_ACTION_FACTS_READ_ENABLED;
      else process.env.TICKETING_ACTION_FACTS_READ_ENABLED = previous;
    }
  });
});
