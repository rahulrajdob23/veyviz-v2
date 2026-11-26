import {
  signTicketingLedgerAdmissionV3, TICKETING_LEDGER_ADMISSION_V3,
  verifyTicketingLedgerAdmissionV3, type TicketingLedgerAdmissionRequestV3,
} from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createHmac } from 'node:crypto';
import { JsonSocket, TcpContext } from '@nestjs/microservices';
import { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { makeTicketingOpenReservationV3, signTicketingOpenReadV3, ticketingOpenLookupV3, TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { OperationsLedgerCommandController } from '../operations-ledger-command.controller';
import { OperationsLedgerService } from '../operations-ledger.service';
import * as incidentOpening from './incident-task-opening.client';
import { readTicketingLedgerAdmissionV3, readTicketingLedgerOpenLookupV3 } from './ticketing-ledger-admission.server';

const now = 1_700_000_000_000;
const key = 'fixture-only-alerts-ledger-pair-key';
const { open, acknowledge, routingWorkflow, routingArea, routingAreaAssertion } = TICKETING_LEDGER_ADMISSION_V3;
const scope = { siteId: 'site-a', registryId: 'registry-a', incidentId: 'incident-a' };
const opening = {
  command: open,
  tenantId: 'tenant-a',
  body: { ...scope, sourceActionableId: 'source-a', decisionId: 'decision-a', decisionRevision: 4,
    reservationId: 'reservation-a', reservationDigest: 'a'.repeat(64), workspaceGeneration: 6 },
} satisfies TicketingLedgerAdmissionRequestV3;
const acknowledgement = {
  command: acknowledge,
  tenantId: 'tenant-a',
  body: { ...scope, cameraId: 'camera-a', eventId: 'event-a', cycleId: 'cycle-a', transitionId: 'transition-a',
    commandId: 'command-a', receiptDigest: 'b'.repeat(64) },
} satisfies TicketingLedgerAdmissionRequestV3;
const workflow = {
  command: routingWorkflow, tenantId: 'tenant-a',
  body: { siteId: 'site-a', areaId: 'area-a', workflowId: 'workflow-a', workflowRevision: 'r1', registryIds: ['registry-a'] },
} satisfies TicketingLedgerAdmissionRequestV3;

describe('Ticketing Ledger admission V3', () => {
  const sockets: Socket[] = [];
  function socketContext(port = 7441, tls = true) {
    const socket = tls ? new TLSSocket(new Socket()) : new Socket();
    Object.defineProperty(socket, 'localPort', { value: port });
    sockets.push(socket);
    return new TcpContext([new JsonSocket(socket), 'fixture']);
  }
  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.destroy();
    jest.restoreAllMocks();
  });

  it('checks the dedicated TLS socket before forwarding the Core read', () => {
    const previousPort = process.env.OPERATIONS_LEDGER_TICKETING_TLS_PORT;
    process.env.OPERATIONS_LEDGER_TICKETING_TLS_PORT = '7441';
    try {
      const readCommandTowerCoreV3 = jest.fn().mockReturnValue({ available: true });
      const controller = new OperationsLedgerCommandController({ readCommandTowerCoreV3 } as never, {} as never);
      const payload = { fixture: true };
      expect(controller.readCommandTowerFromCore(payload)).toBeNull();
      expect(controller.readCommandTowerFromCore(payload, socketContext(7001, false))).toBeNull();
      expect(controller.readCommandTowerFromCore(payload, socketContext(7001))).toBeNull();
      expect(controller.readCommandTowerFromCore(payload, socketContext(7441, false))).toBeNull();
      expect(readCommandTowerCoreV3).not.toHaveBeenCalled();
      expect(controller.readCommandTowerFromCore(payload, socketContext())).toEqual({ available: true });
      expect(readCommandTowerCoreV3).toHaveBeenCalledWith(payload);
    } finally {
      if (previousPort === undefined) delete process.env.OPERATIONS_LEDGER_TICKETING_TLS_PORT;
      else process.env.OPERATIONS_LEDGER_TICKETING_TLS_PORT = previousPort;
    }
  });

  it('requires the mounted TLS pair key and the exact Ledger receipt lookup purpose', () => {
    const { readOutcome, readReservation } = TICKETING_OPEN_RESERVATION_V3;
    const lookup = { tenantId: opening.tenantId, ...opening.body };
    const proof = signTicketingOpenReadV3(readOutcome.command, lookup, key);
    const env = { TICKETING_GROUP_ROUTING_ENABLED: 'true', OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
      TICKETING_STAFF_GROUPS_TENANT_ID: opening.tenantId, LEDGER_FACT_INTERNAL_TOKEN_FILE: '/fixture/pair-key' };
    const readKey = jest.fn(() => key);
    expect(readTicketingLedgerOpenLookupV3(proof, socketContext(7441, false), env, readKey)).toBeNull();
    expect(readKey).not.toHaveBeenCalled();
    expect(readTicketingLedgerOpenLookupV3(proof, socketContext(), env, readKey)).toEqual(lookup);
    expect(readTicketingLedgerOpenLookupV3(signTicketingOpenReadV3(readReservation.command, lookup, key), socketContext(), env, readKey)).toBeNull();
  });

  it('refuses valid signatures for a tenant outside the configured opening and lookup scope', () => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const foreign = { ...opening, tenantId: 'tenant-b' };
    const lookup = { tenantId: foreign.tenantId, ...foreign.body };
    const env = { TICKETING_GROUP_ROUTING_ENABLED: 'true', OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
      TICKETING_STAFF_GROUPS_TENANT_ID: opening.tenantId, LEDGER_FACT_INTERNAL_TOKEN_FILE: '/fixture/pair-key' };
    const readKey = jest.fn(() => key);
    expect(readTicketingLedgerAdmissionV3(signTicketingLedgerAdmissionV3(foreign, key), open, socketContext(), env, readKey)).toBeNull();
    expect(readTicketingLedgerOpenLookupV3(signTicketingOpenReadV3(TICKETING_OPEN_RESERVATION_V3.readOutcome.command,
      lookup, key), socketContext(), env, readKey)).toBeNull();
    expect(readKey).toHaveBeenCalledTimes(2);
  });

  it('authenticates an exact open or acknowledgement for its own route', () => {
    for (const request of [opening, acknowledgement]) {
      const envelope = signTicketingLedgerAdmissionV3(request, key, now);
      expect(verifyTicketingLedgerAdmissionV3(envelope, request.command, key, now)).toEqual(request);
      expect(verifyTicketingLedgerAdmissionV3(envelope, request.command, 'fixture-wrong-key', now)).toBeNull();
    }
    const envelope = signTicketingLedgerAdmissionV3(opening, key, now);
    expect(verifyTicketingLedgerAdmissionV3(envelope, acknowledge, key, now)).toBeNull();
    expect(verifyTicketingLedgerAdmissionV3({ ...envelope, request: acknowledgement,
      proof: { ...envelope.proof, payloadDigest: ruleEpisodeHash(acknowledgement.body) } }, acknowledge, key, now)).toBeNull();
  });

  it('rejects foreign tenant, direction, body edits and caller-supplied authority fields', () => {
    const envelope = signTicketingLedgerAdmissionV3(opening, key, now);
    const tamperedRequest = { ...opening, body: { ...opening.body, workspaceGeneration: 7 } };
    const possibilities = [
      { ...envelope, request: { ...opening, tenantId: 'tenant-b' } },
      { ...envelope, proof: { ...envelope.proof, direction: 'operations-ledger-to-alerts' } },
      { ...envelope, request: tamperedRequest, proof: { ...envelope.proof, payloadDigest: ruleEpisodeHash(tamperedRequest.body) } },
      { ...envelope, request: { ...opening, body: { ...opening.body, groupId: 'unverified-group' } } },
    ];
    for (const suspect of possibilities) expect(verifyTicketingLedgerAdmissionV3(suspect, open, key, now)).toBeNull();
    const ack = signTicketingLedgerAdmissionV3(acknowledgement, key, now);
    expect(verifyTicketingLedgerAdmissionV3({ ...ack,
      request: { ...acknowledgement, body: { ...acknowledgement.body, actorId: 'unverified-actor' } } }, acknowledge, key, now)).toBeNull();
  });

  it('holds expired or future proof and rejects extended or malformed signatures', () => {
    const envelope = signTicketingLedgerAdmissionV3(opening, key, now);
    expect(verifyTicketingLedgerAdmissionV3(envelope, open, key, now + 29_999)).toEqual(opening);
    expect(verifyTicketingLedgerAdmissionV3(envelope, open, key, now + 30_000)).toBeNull();
    expect(verifyTicketingLedgerAdmissionV3(envelope, open, key, now - 5_001)).toBeNull();
    expect(verifyTicketingLedgerAdmissionV3({ ...envelope,
      proof: { ...envelope.proof, expiresAt: now + 60_000 } }, open, key, now)).toBeNull();
    expect(verifyTicketingLedgerAdmissionV3({ ...envelope, proof: { ...envelope.proof, mac: 'bad' } }, open, key, now)).toBeNull();
  });

  it('keeps the receiver dormant without the feature, tenant scope, verified transport and dedicated file', () => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const envelope = signTicketingLedgerAdmissionV3(opening, key);
    const tokenFile = '/fixture/pair-token';
    const env = {
      TICKETING_GROUP_ROUTING_ENABLED: 'true', OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
      TICKETING_STAFF_GROUPS_TENANT_ID: opening.tenantId,
      LEDGER_FACT_INTERNAL_TOKEN_FILE: tokenFile, INTERNAL_SERVICE_TOKEN: key, INTERNAL_SERVICE_TOKEN_FILE: '/fixture/legacy-token',
    };
    const readKey = jest.fn((_path: string) => key);
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), { ...env, TICKETING_GROUP_ROUTING_ENABLED: undefined }, readKey)).toBeNull();
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), { ...env, OPERATIONS_LEDGER_TICKETING_TLS_PORT: undefined }, readKey)).toBeNull();
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), { ...env, LEDGER_FACT_INTERNAL_TOKEN_FILE: undefined }, readKey)).toBeNull();
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), { ...env, TICKETING_STAFF_GROUPS_TENANT_ID: undefined }, readKey)).toBeNull();
    expect(readKey).not.toHaveBeenCalled();
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), env, readKey)).toEqual(opening);
    expect(readKey).toHaveBeenCalledWith(tokenFile);
    readKey.mockImplementationOnce(() => { throw new Error('missing'); });
    expect(readTicketingLedgerAdmissionV3(envelope, open, socketContext(), env, readKey)).toBeNull();
    expect(readKey.mock.calls).toEqual([[tokenFile], [tokenFile]]);
  });

  function workflowFixture() {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const tokenFile = '/fixture/pair-token';
    const context = socketContext();
    jest.replaceProperty(process, 'env', { ...process.env, LEDGER_FACT_INTERNAL_TOKEN_FILE: tokenFile,
      TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_STAFF_GROUPS_TENANT_ID: workflow.tenantId,
      OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441', OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: 'false' });
    const readKey = jest.spyOn(require('node:fs'), 'readFileSync').mockReturnValue(key);
    const fact = { tenantId: workflow.tenantId, siteId: workflow.body.siteId, id: workflow.body.workflowId,
      revision: workflow.body.workflowRevision, active: true as const };
    const domain = { readTicketingRoutingWorkflowFactV3: jest.fn().mockResolvedValue(fact) };
    const areaRead = jest.fn();
    const service = new OperationsLedgerService(domain as never);
    const controller = new OperationsLedgerCommandController(service, {} as never);
    Object.assign(domain, { readTicketingRoutingAreaFactV3: areaRead });
    return { controller, service, domain, readKey, fact, areaRead, context };
  }

  it('returns only the exact signed V3 workflow owner fact and scope', async () => {
    const f = workflowFixture();
    const envelope = signTicketingLedgerAdmissionV3(workflow, key);
    await expect(f.controller.routingWorkflowFact(envelope, f.context)).resolves.toEqual({
      available: true, ...f.fact, areaId: 'area-a', registryIds: ['registry-a'],
    });
    expect(f.domain.readTicketingRoutingWorkflowFactV3).toHaveBeenCalledWith({ tenantId: workflow.tenantId, ...workflow.body });
    f.domain.readTicketingRoutingWorkflowFactV3.mockResolvedValueOnce({ ...f.fact, revision: 'stale' });
    await expect(f.controller.routingWorkflowFact(envelope, f.context)).resolves.toEqual({ available: false });
  });

  it('rejects valid signatures from plaintext, another TLS listener, or missing transport context before owner access', async () => {
    const f = workflowFixture();
    const envelope = signTicketingLedgerAdmissionV3(workflow, key);
    process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED = 'true';
    for (const context of [undefined, socketContext(7441, false), socketContext(7001)]) {
      await expect(f.controller.routingWorkflowFact(envelope, context)).rejects.toMatchObject({
        error: { statusCode: 403, error: 'TICKETING_WORKFLOW_ADMISSION_DENIED' },
      });
    }
    expect(f.readKey).not.toHaveBeenCalled();
    expect(f.domain.readTicketingRoutingWorkflowFactV3).not.toHaveBeenCalled();
  });

  it('issues only a pinned, independently signed Ledger area assertion to IAM', async () => {
    const f = workflowFixture();
    const revision = 'ledger-area:12345678-1234-4234-8234-123456789012';
    const area = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'registry-a', revision, active: true as const };
    const request = { command: routingAreaAssertion, tenantId: area.tenantId,
      body: { siteId: area.siteId, areaId: area.areaId, registryId: area.registryId, expectedRevision: revision } } satisfies TicketingLedgerAdmissionRequestV3;
    const envelope = signTicketingLedgerAdmissionV3(request, key);
    const ordinary = signTicketingLedgerAdmissionV3({ ...request, command: routingArea }, key);
    const ordinaryFact = { ...area, registryIds: [area.registryId] };
    f.areaRead.mockResolvedValue(ordinaryFact);
    delete process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE;
    await expect(f.controller.routingAreaAssertion(envelope, f.context)).resolves.toEqual({ available: false });
    await expect(f.controller.routingAreaAssertion(ordinary, f.context)).rejects.toMatchObject({ error: { statusCode: 403,
      error: 'TICKETING_AREA_ASSERTION_ADMISSION_DENIED' } });
    await expect(f.controller.routingAreaFact(envelope, f.context)).rejects.toMatchObject({ error: { statusCode: 403,
      error: 'TICKETING_AREA_ADMISSION_DENIED' } });
    expect(f.areaRead).not.toHaveBeenCalled();

    const ledgerKey = 'fixture-only-ledger-iam-area-key-12345';
    process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE = '/fixture/ledger-iam';
    process.env.TICKETING_LEDGER_IAM_ROUTING_AREA_ASSERTION_ENABLED = 'true';
    process.env.TICKETING_STAFF_GROUPS_TENANT_ID = area.tenantId;
    f.readKey.mockImplementation((path: unknown) => path === '/fixture/ledger-iam' ? ledgerKey : key);
    const result = await f.controller.routingAreaAssertion(envelope, f.context);
    if (!result.available) throw new Error('Expected a pinned owner assertion');
    const { fact, proof } = result.ledgerArea;
    expect(fact).toEqual(area);
    expect(proof.expiresAt - proof.issuedAt).toBe(30_000);
    expect(proof.mac).toBe(createHmac('sha256', ledgerKey).update(JSON.stringify([
      'veyviz.staff-group-routing.v3', 'operations.ledger.areas.routing-fact.attest.v3', 'operations-ledger-to-iam',
      proof.issuedAt, proof.expiresAt, ruleEpisodeHash(fact),
    ])).digest('hex'));
    await expect(f.controller.routingAreaFact(ordinary, f.context)).resolves.toEqual({ available: true, ...ordinaryFact });
    f.areaRead.mockResolvedValueOnce({ ...ordinaryFact, registryId: 'foreign' });
    await expect(f.controller.routingAreaAssertion(envelope, f.context)).resolves.toEqual({ available: false });
  });

  it('rejects legacy credentials, disabled admission and altered signed workflow scope before owner access', async () => {
    const f = workflowFixture();
    const envelope = signTicketingLedgerAdmissionV3(workflow, key);
    const denied = { error: { statusCode: 403, error: 'TICKETING_WORKFLOW_ADMISSION_DENIED' } };
    delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    await expect(f.controller.routingWorkflowFact(envelope, f.context)).rejects.toMatchObject(denied);
    expect(f.readKey).not.toHaveBeenCalled();
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    const invalid = [
      { tenantId: workflow.tenantId, internalToken: key, body: workflow.body },
      signTicketingLedgerAdmissionV3(opening, key),
      { ...envelope, request: { ...workflow, tenantId: 'foreign' } },
      signTicketingLedgerAdmissionV3({ ...workflow, tenantId: 'foreign' }, key),
      { ...envelope, request: { ...workflow, body: { ...workflow.body, areaId: 'other-area' } } },
      { ...envelope, request: { ...workflow, body: { ...workflow.body, registryIds: ['registry-a', 'registry-a'] } } },
      { ...envelope, request: { ...workflow, body: { ...workflow.body, areaRevision: 'caller-asserted' } } },
    ];
    for (const input of invalid)
      await expect(f.controller.routingWorkflowFact(input, f.context)).rejects.toMatchObject(denied);
    expect(f.domain.readTicketingRoutingWorkflowFactV3).not.toHaveBeenCalled();
  });

  it('requires the area command proof and returns only the exact area and camera revision', async () => {
    const f = workflowFixture();
    const revision = 'ledger-area:12345678-1234-4234-8234-123456789012';
    const request = {
      command: routingArea, tenantId: 'tenant-a',
      body: { siteId: 'site-a', areaId: 'area-a', registryId: 'registry-a', expectedRevision: revision },
    } satisfies TicketingLedgerAdmissionRequestV3;
    const proof = signTicketingLedgerAdmissionV3(request, key);
    const fact = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'registry-a',
      revision, registryIds: ['registry-a'], active: true };
    f.areaRead.mockResolvedValue(fact);
    const denied = { error: { statusCode: 403, error: 'TICKETING_AREA_ADMISSION_DENIED' } };
    await expect(f.controller.routingAreaFact(signTicketingLedgerAdmissionV3(workflow, key), f.context)).rejects.toMatchObject(denied);
    await expect(f.controller.routingAreaFact({ ...proof, request: { ...request,
      body: { ...request.body, registryId: 'foreign' } } }, f.context)).rejects.toMatchObject(denied);
    expect(f.areaRead).not.toHaveBeenCalled();
    await expect(f.controller.routingAreaFact(proof, f.context)).resolves.toEqual({ available: true, ...fact });
    f.areaRead.mockResolvedValueOnce({ ...fact, siteId: 'foreign' });
    await expect(f.controller.routingAreaFact(proof, f.context)).resolves.toEqual({ available: false });
  });

  function reservedOpeningFixture(decisionId = 'decision-a', sourceActionableId = 'source-a') {
    const { context } = workflowFixture();
    const sourceOpening = {
      ...scope, sourceKind: 'generic_alert' as const, sourceActionableId,
      openingAlertId: 'opening-a', sourceEventId: 'opening-a', sourceActionableHash: 'a'.repeat(64),
      admissionDigest: 'b'.repeat(64), catalogBindingDigest: 'c'.repeat(64),
    };
    const reservation = makeTicketingOpenReservationV3({
      version: 3, tenantId: opening.tenantId, opening: sourceOpening,
      decisionId, decisionRevision: 4, workspaceGeneration: 6, groupId: 'group',
      groupRevision: 5, workflowId: 'workflow', policyRevision: 'revision',
      routing: { policyId: 'matrix', revision: 1, digest: 'd'.repeat(64), ruleId: 'rule', areaId: 'area',
        areaRevision: 'ledger-area:11111111-1111-4111-8111-111111111111' },
    });
    const lookup = ticketingOpenLookupV3(reservation);
    const { tenantId, ...body } = lookup;
    const proof = signTicketingLedgerAdmissionV3({ command: open, tenantId, body }, key);
    const retained = { status: 'reserved', lookup, reservation };
    const read = jest.fn(async () => retained);
    const genericFact = {
      tenantId, workspaceGeneration: 6, version: 1 as const, opening: sourceOpening,
      display: { typeKey: 'test', typeLabel: 'Test', category: 'operational' as const, severity: 'high' as const,
        occurredAtMs: 1, receivedAtMs: 1, timeAssurance: 'bounded' as const },
      evidence: { available: false as const, reason: 'source_media_unavailable' as const },
    };
    const readGeneric = jest.spyOn(incidentOpening, 'readAlertsTicketingGenericOpening').mockResolvedValue(genericFact);
    const auditRead = jest.fn().mockResolvedValue({ status: 'absent', lookup });
    const write = jest.fn().mockResolvedValue({ status: 'unavailable', lookup });
    const service = new OperationsLedgerService({
      readReservedGenericTicketOpeningV3: auditRead, openReservedGenericTicketV3: write,
    } as never);
    return { service, auditRead, write, read, readGeneric, genericFact, proof, lookup, retained, context };
  }

  it('denies a workflow proof on the opening path before reading either owner', async () => {
    const f = reservedOpeningFixture();
    const proof = signTicketingLedgerAdmissionV3(workflow, key);
    await expect(f.service.openReservedTicketV3(proof, f.read, f.context)).rejects.toMatchObject({
      error: { statusCode: 403, error: 'TICKETING_OPEN_ADMISSION_DENIED' },
    });
    expect(f.auditRead).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.readGeneric).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it('returns the Ledger audit outcome without a new Alerts read when the command is already known', async () => {
    const f = reservedOpeningFixture();
    for (const status of ['committed', 'conflict', 'unavailable']) {
      const prior = { status, lookup: f.lookup };
      f.auditRead.mockResolvedValueOnce(prior);
      await expect(f.service.openReservedTicketV3(f.proof, f.read, f.context)).resolves.toBe(prior);
    }
    expect(f.read).not.toHaveBeenCalled();
    expect(f.readGeneric).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it('opens native provenance only through the authenticated native source and holds a failed peer read', async () => {
    const decisionId = 'ticket-native-v3:' + 'a'.repeat(64);
    const f = reservedOpeningFixture(decisionId, decisionId);
    const nativeRead = jest.spyOn(incidentOpening, 'readAlertsTicketingNativeOpening')
      .mockRejectedValueOnce(new Error('native owner unavailable')).mockResolvedValueOnce(f.genericFact);
    await expect(f.service.openReservedTicketV3(f.proof, f.read, f.context)).resolves.toEqual({ status: 'unavailable', lookup: f.lookup });
    expect(f.write).not.toHaveBeenCalled();
    await f.service.openReservedTicketV3(f.proof, f.read, f.context);
    expect(nativeRead).toHaveBeenCalledWith(f.lookup);
    expect(f.readGeneric).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.write).toHaveBeenCalledWith(f.lookup, f.retained, f.genericFact);
  });

  it('opens only after exact absence and fresh matching Alerts reservation and source reads', async () => {
    const f = reservedOpeningFixture();
    f.read.mockRejectedValueOnce(new Error('authority unavailable'));
    await expect(f.service.openReservedTicketV3(f.proof, f.read, f.context)).resolves.toEqual({ status: 'unavailable', lookup: f.lookup });
    f.read.mockResolvedValueOnce({ ...f.retained, lookup: { ...f.lookup, registryId: 'foreign' } });
    await expect(f.service.openReservedTicketV3(f.proof, f.read, f.context)).resolves.toEqual({ status: 'unavailable', lookup: f.lookup });
    expect(f.readGeneric).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    await f.service.openReservedTicketV3(f.proof, f.read, f.context);
    expect(f.auditRead).toHaveBeenLastCalledWith(f.lookup);
    expect(f.read).toHaveBeenLastCalledWith(f.lookup);
    expect(f.readGeneric).toHaveBeenCalledWith(f.lookup.tenantId, {
      incidentId: f.lookup.incidentId, sourceActionableId: f.lookup.sourceActionableId, allowedCameraIds: [f.lookup.registryId],
    });
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.write).toHaveBeenCalledWith(f.lookup, f.retained, f.genericFact);
  });
});
