jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('@veyviz/shared/dist/domain/adaptive-poller', () => ({ startAdaptivePoller: jest.fn(() => ({ stop: jest.fn() })) }));
jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn(() => 'test-token') }));
import { of } from 'rxjs';
import { readFileSync } from 'node:fs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { LedgerFactDispatcher } from './ledger-fact-dispatcher';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import { TICKET_INCIDENT_RESOLUTION_COMMAND_V3, TICKET_TRANSITION_EVENT_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';

const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
function fixture(candidates: any[], current: any = candidates[0]) {
  const now = new Date(10);
  const row = { _id: 'row', sourceService: 'operations-ledger', tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', idempotencyKey: 'fact-a',
    envelope: { tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', cameraId: 'camera-a', sourceEventIds: ['source-a'], actorId: 'human-a', taskVersion: 2, action: 'resolve', occurredAt: 10, evidenceRefs: {} } };
  const fence = { findOneAndUpdate: jest.fn(() => ({ lean() { return this; }, exec: async () => ({}) })) };
  const db = { model: () => fence, startSession: async () => ({ withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: async () => undefined }) };
  const outbox = { db, findOneAndUpdate: jest.fn(() => ({ lean() { return this; }, exec: async () => row })),
    findOne: jest.fn(() => ({ session() { return this; }, lean() { return this; }, exec: async () => row })),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })) };
  const projections = { db, findOne: jest.fn((filter: any) => ({ session() { return this; }, maxTimeMS() { return this; }, lean() { return this; }, exec: async () => {
    if (filter._id) return current;
    if (filter.$or) return candidates.find(item => item.incidentId !== candidates[0].incidentId ||
      ['ruleId', 'episodeId', 'registryId', 'openingAlertId', 'sourceEventId'].some(field => item.event.opening[field] !== candidates[0].event.opening[field])) ?? null;
    return candidates[0] ?? null;
  } })) };
  const send = jest.fn(() => of({ accepted: true, tenantId: 'tenant-a', factId: 'fact-a', incidentId: 'incident-a', revision: 1 }));
  const service = new LedgerFactDispatcher(outbox as never, projections as never) as any;
  service.client = { send };
  process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = 'fixture';
  process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'true';
  return { service, projections, outbox, send, now, row };
}
const candidate = { _id: 'projection', tenantId: 'tenant-a', incidentId: 'incident-a', cameraId: 'camera-a', payloadDigest: 'digest', event: { opening } };
describe('Ledger fact projection lookup', () => {
  it.each([[false, true], [true, false]])('sends a committed Close only when verificationRequired=%s', async (verificationRequired, expectedSend) => {
    const f = fixture([]);
    const fact = { version: 3, eventType: TICKET_TRANSITION_EVENT_V3, tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a',
      incidentId: 'incident-a', openingAlertId: 'source-a', sourceEventId: 'source-a', eventId: 'event-a', cycleId: 'cycle-a',
      eventVersion: 4, commandId: 'command-a', actorId: 'human-a', occurredAt: 10, action: 'resolve', state: 'resolved',
      severity: 'high', assignedGroupId: 'group-a', staffGroupRevision: 1, assigneeId: 'human-a', policyRevision: 'r1' };
    const id = `ticket-transition:${ruleEpisodeHash([fact.tenantId, fact.eventId, fact.cycleId, fact.commandId])}`;
    Object.assign(f.row, { eventType: fact.eventType, id, idempotencyKey: id, envelope: fact, attempts: 1 });
    const ownerQuery = (value: unknown) => ({ select() { return this; }, session() { return this; }, lean() { return this; }, exec: async () => value });
    const originalModel = f.outbox.db.model;
    Reflect.set(f.outbox.db, 'model', (name: string) => {
      if (name === 'OperationsLedgerEventEntity') return { findOne: () => ownerQuery({ version: 4, ticketV3: {
        incidentId: fact.incidentId, openingAlertId: fact.openingAlertId, sourceEventId: fact.sourceEventId, cycleId: fact.cycleId,
        state: fact.state, assigneeId: fact.assigneeId, assignedGroupId: fact.assignedGroupId, staffGroupRevision: 1,
        workflowId: 'workflow-a', policyRevision: 'r1', severity: 'high', verificationRequired,
      } }) };
      if (name === 'OperationsAuditLogEntity') return { findOne: () => ownerQuery({ commandOutcome: fact }) };
      return originalModel();
    });
    const send = jest.fn(() => of({ accepted: true, bodyHash: ruleEpisodeHash(fact) }));
    f.service.client = undefined;
    f.service.ticketingClient = { send };
    f.service.ticketingTenant = fact.tenantId;
    Reflect.set(f.outbox, 'updateOne', jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })));
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(send).toHaveBeenCalledTimes(expectedSend ? 1 : 0);
    if (expectedSend) expect(send).toHaveBeenCalledWith({ cmd: TICKET_INCIDENT_RESOLUTION_COMMAND_V3 }, expect.objectContaining({ body: fact }));
  });
  it.each(['acceptance','attendance'] as const)('sends the owner-scheduled generic %s deadline and checks its matching ACK',async kind=>{
    const f=fixture([]),source={incidentId:'incident-a',openingAlertId:'source-a',sourceEventId:'source-a',sourceActionableId:'source-action',
      sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const originalModel=f.outbox.db.model;
    Reflect.set(f.outbox.db,'model',(name:string)=>name==='OperationsLedgerEventEntity'?{findOne:()=>({session(){return this;},lean(){return this;},exec:async()=>({
      sourceKind:'generic_alert',siteId:'site-a',registryId:'camera-a',cameraId:'camera-a',sourceEventIds:['source-a'],genericSource:source})})}:originalModel());
    f.row.eventType=kind==='acceptance'?'operations.ledger.task.acceptance-overdue.v1':'operations.ledger.action.overdue.v1';
    Object.assign(f.row.envelope,{eventType:f.row.eventType,sourceKind:'generic_alert',registryId:'camera-a',taskCycleId:'cycle',taskPolicyRevision:'r1',
      ...(kind==='acceptance'?{acceptanceDueAt:new Date(5)}:{dueAt:new Date(5)})});
    Reflect.set(f.outbox,'updateOne',jest.fn(async()=>({modifiedCount:1})));
    const send=jest.fn((_pattern:unknown,payload:any)=>{const body=payload.body,{clockProof:unused,...deadline}=body.deadline;void unused;
      return of({version:1,accepted:true,tenantId:body.tenantId,factId:body.factId,incidentId:body.incidentId,eventId:body.eventId,bodyHash:ruleEpisodeHash(body),journalRevision:1,deadline});});
    Reflect.set(f.service.client,'send',send);
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(send).toHaveBeenCalledWith({cmd:'alerts.ledger.generic-fact.accept.v1'},expect.objectContaining({body:expect.objectContaining({action:'overdue',deadline:expect.objectContaining({kind,deadlineAt:5,taskCycleId:'cycle'})})}));
  });
  it('carries the real committed verify cycle and rejects a foreign source owner',async()=>{
    const f=fixture([candidate]);Object.assign(f.row.envelope,{action:'verify',taskCycleId:'cycle',commandId:'verify-command'});
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.send).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({body:expect.objectContaining({action:'verify',taskVersion:2,taskTransition:{taskCycleId:'cycle',commandId:'verify-command'}})}));
    const foreign=fixture([candidate]);foreign.row.sourceService='foreign';Object.assign(foreign.row.envelope,{action:'verify',taskCycleId:'cycle',commandId:'verify-command'});
    expect(await foreign.service.dispatchOne(foreign.now)).toBe(false);expect(foreign.send).not.toHaveBeenCalled();
  });

  it('reserves the actual acceptance deadline with its cycle and policy revision', async () => {
    const f = fixture([candidate]);
    f.row.eventType = 'operations.ledger.task.acceptance-overdue.v1';
    Object.assign(f.row.envelope, { eventType: f.row.eventType, actorId: undefined, taskCycleId: 'cycle', taskPolicyRevision: 'r1', acceptanceDueAt: new Date(5) });
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: expect.objectContaining({
      actorId: 'operations-ledger-service', action: 'overdue', deadline: { kind: 'acceptance', taskCycleId: 'cycle', taskPolicyRevision: 'r1', deadlineAt: 5 } }) }));
  });
  it('rejects a foreign owner and a missing transition time', async () => {
    for (const bad of ['owner', 'time']) {
      const f = fixture([candidate]); f.row.eventType = 'operations.ledger.task.acceptance-overdue.v1';
      Object.assign(f.row.envelope, { eventType: f.row.eventType, actorId: undefined, taskCycleId: 'cycle', taskPolicyRevision: 'r1', acceptanceDueAt: new Date(0) });
      if (bad === 'owner') f.row.sourceService = 'foreign'; else f.row.envelope.occurredAt = null as never;
      expect(await f.service.dispatchOne(f.now)).toBe(false); expect(f.send).not.toHaveBeenCalled();
    }
  });
  it('holds acceptance when the actual deadline or revision is absent or later than transition', async () => {
    for (const fields of [{ acceptanceDueAt: null, taskPolicyRevision: 'r1' }, { acceptanceDueAt: new Date(11), taskPolicyRevision: 'r1' }, { acceptanceDueAt: new Date(5) }]) {
      const f = fixture([candidate]); f.row.eventType = 'operations.ledger.task.acceptance-overdue.v1';
      Object.assign(f.row.envelope, { eventType: f.row.eventType, actorId: undefined, taskCycleId: 'cycle', ...fields });
      expect(await f.service.dispatchOne(f.now)).toBe(false); expect(f.send).not.toHaveBeenCalled();
    }
  });

  it('joins by canonical registry while preserving the original physical camera ID', async () => {
    const f = fixture([candidate]);
    Object.assign(f.row.envelope, { cameraId: 'display-camera-a', registryId: 'camera-a' });
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.projections.findOne).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'camera-a' }));
    expect(f.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body: expect.objectContaining({ cameraId: 'display-camera-a', registryId: 'camera-a' }) }));
  });
  it('does not reserve a fact for a different registry', async () => {
    const f = fixture([candidate]);
    Object.assign(f.row.envelope, { cameraId: 'display-camera-a', registryId: 'camera-b' });
    expect(await f.service.dispatchOne(f.now)).toBe(false);
    expect(f.send).not.toHaveBeenCalled();
  });
  it('never constructs a fact client when Alerts TLS is disabled', async () => {
    const previous = process.env.ALERTS_SERVICE_TLS_ENABLED;
    const client = { close: jest.fn() };
    (createInternalTcpClient as jest.Mock).mockClear().mockReturnValue(client);
    const f = fixture([candidate]); f.service.client = undefined;
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'false'; f.service.onModuleInit();
    expect(createInternalTcpClient).not.toHaveBeenCalled();
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'true'; f.service.onModuleInit();
    expect(createInternalTcpClient).toHaveBeenCalledWith(expect.objectContaining({ defaultHost: 'alerts-service', tlsEnabledEnvKeys: ['ALERTS_SERVICE_TLS_ENABLED'] }));
    await f.service.onModuleDestroy();
    if (previous === undefined) delete process.env.ALERTS_SERVICE_TLS_ENABLED; else process.env.ALERTS_SERVICE_TLS_ENABLED = previous;
  });
  it('does not publish when there is no committed outbox row or its scope is inconsistent', async () => {
    const missing = fixture([candidate]);
    missing.outbox.findOneAndUpdate.mockReturnValueOnce({ lean() { return this; }, exec: async () => null } as any);
    expect(await missing.service.dispatchOne(missing.now)).toBe(false);
    expect(missing.send).not.toHaveBeenCalled();
    const forged = fixture([candidate]);
    forged.outbox.findOneAndUpdate.mockReturnValueOnce({ lean() { return this; }, exec: async () => ({ _id: 'row', tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', envelope: { tenantId: 'tenant-b', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1' } }) } as any);
    expect(await forged.service.dispatchOne(forged.now)).toBe(false);
    expect(forged.send).not.toHaveBeenCalled();
  });
  it('does not reserve a delivery when the token is unavailable', async () => {
    const f = fixture([candidate]);
    (readFileSync as jest.Mock).mockReturnValueOnce('');
    expect(await f.service.dispatchOne(f.now)).toBe(false);
    expect(f.outbox.findOne).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it('defaults to the compatible floor and only claims existing reservations', async () => {
    const f = fixture([candidate]); delete process.env.LEDGER_FACT_RESERVATIONS_ENABLED;
    f.outbox.findOneAndUpdate.mockReturnValueOnce({ lean() { return this; }, exec: async () => null } as any);
    expect(await f.service.dispatchOne(f.now)).toBe(false);
    expect(f.outbox.findOneAndUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ 'ledgerFactDelivery.state': 'reserved' }), expect.anything(), expect.anything());
    expect(f.send).not.toHaveBeenCalled();
    const body = { tenantId: 'tenant-a', factId: 'fact-a', incidentId: 'incident-a', cameraId: 'camera-a', opening,
      eventId: 'event-a', eventType: f.row.eventType, sourceEventIds: ['source-a'], taskVersion: 2, actorId: 'human-a', occurredAt: 10, action: 'resolve', evidenceRefs: {} };
    Object.assign(f.row, { ledgerFactDelivery: { state: 'reserved', body } });
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ body }));
    expect(f.projections.findOne).not.toHaveBeenCalled();
  });
  it('uses tenant, camera and exact source as a candidate and requires an owner receipt', async () => {
    const f = fixture([candidate]); expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.projections.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraId: 'camera-a', 'event.opening.sourceEventId': { $in: ['source-a'] } }));
    expect(f.send).toHaveBeenCalledWith({ cmd: 'alerts.ledger.fact.accept.v1' }, expect.objectContaining({ tenantId: 'tenant-a', body: expect.objectContaining({ incidentId: 'incident-a', opening }) }));
  });
  it('publishes once for multiple transitions with the same canonical opening', async () => {
    const f = fixture([candidate, { ...candidate, _id: 'projection-2', payloadDigest: 'digest-2' }]);
    expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.projections.findOne).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', cameraId: 'camera-a', 'event.opening.sourceEventId': { $in: ['source-a'] },
      $or: [
        { incidentId: { $ne: 'incident-a' } }, { 'event.opening.ruleId': { $ne: 'rule-a' } },
        { 'event.opening.episodeId': { $ne: 'episode-a' } }, { 'event.opening.registryId': { $ne: 'camera-a' } },
        { 'event.opening.openingAlertId': { $ne: 'alert-a' } }, { 'event.opening.sourceEventId': { $ne: 'source-a' } },
      ],
    }));
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.outbox.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ status: 'processed' }) }), expect.objectContaining({ session: expect.anything() }));
  });
  it.each([
    [[], undefined],
    [[candidate, { ...candidate, incidentId: 'incident-b' }], candidate],
    [[candidate, candidate, candidate, { ...candidate, event: { opening: { ...opening, episodeId: 'episode-b' } } }], candidate],
  ])('leaves missing, ambiguous or changed projections pending', async (rows, current) => {
    const f = fixture(rows as any[], current); expect(await f.service.dispatchOne(f.now)).toBe(false);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.outbox.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ status: 'pending' }) }));
  });
});
