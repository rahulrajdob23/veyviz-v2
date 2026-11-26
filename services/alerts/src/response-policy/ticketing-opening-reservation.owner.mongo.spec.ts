import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { ResponsePolicyV2Schema } from '@veyviz/contracts/dist/response-policy-v2';
import { sourceCausalActionId } from '../notification-decisions/source-owner/notification-source-owner.contract';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import {
  type TicketingOpenLookupV3, ticketingOpenCommandIdV3, ticketingOpenLookupV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema } from '../models/alert-triage.model';
import { policy, T0 } from './response-policy.test-fixtures';
import { type GenericStaffEvent } from './response-policy-generic-staff-dispatch';
import { policyHash, type CaseState } from './response-policy.contract';
import { MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from './response-policy.store';
import {
  TicketingOpeningReservationOwner, type ResolveTicketingOpeningFacts,
} from './ticketing-opening-reservation.owner';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const tenantId = 'tenant-opening';
const scope = { tenantId, incidentId: 'incident', registryId: 'camera', sourceActionableId: 'first-actionable' };
const siteId = 'site';
const areaRevision = 'ledger-area:11111111-1111-4111-8111-111111111111';
const alertTypeRevision = 'a'.repeat(64);

function ledgerCommit(lookup: TicketingOpenLookupV3) {
  const commandId = ticketingOpenCommandIdV3(lookup);
  return {
    status: 'committed', lookup,
    transition: {
      version: 3, eventType: 'operations.ledger.ticket.transition.v3',
      tenantId: lookup.tenantId, siteId: lookup.siteId, registryId: lookup.registryId, incidentId: lookup.incidentId,
      openingAlertId: lookup.sourceActionableId, sourceEventId: lookup.sourceActionableId,
      eventId: 'generic-alert:' + ruleEpisodeHash([lookup.tenantId, lookup.sourceActionableId]),
      commandId, cycleId: commandId, state: 'unclaimed', action: 'open', eventVersion: 2,
      actorId: 'response-policy-service', severity: 'high', occurredAt: 5,
      assignedGroupId: 'group', staffGroupRevision: 2, assigneeId: null, policyRevision: 'workflow-2',
    },
  };
}

(uri ? describe : describe.skip)('Alerts Ticketing V3 opening reservation owner', () => {
  let connection: Connection;
  let store: MongoResponsePolicyStore;
  let owner: TicketingOpeningReservationOwner;
  let groupRevision: number;
  let currentFacts: boolean;
  let wrongSourceCamera: boolean;
  const tenants = () => connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
  const records = () => connection.model(RESPONSE_POLICY_MODEL);
  const reservations = () => records().find({ tenantId, kind: 'ticketing.v3-opening-reservation' }).lean().exec();

  const authorize: ResolveTicketingOpeningFacts = async (session, opening) => {
    if (!session.inTransaction()) throw new Error('expected transactional routing authority');
    if (!currentFacts) return null;
    const binding = {
      tenantId, siteId, registryId: wrongSourceCamera ? 'other-camera' : opening.opening.registryId,
      published: { tenantId, siteId, policyId: 'policy', revision: 1, digest: 'a'.repeat(64) },
      ruleId: 'rule', areaId: 'area', areaRevision, alertTypeKey: 'staff_help', alertTypeRevision,
    };
    return {
      publishedSource: {
        status: 'resolved', binding, bindingDigest: policyHash(binding),
        rule: {
          ruleId: binding.ruleId, areaId: binding.areaId, areaRevision, alertTypeKey: binding.alertTypeKey,
          alertTypeRevision, staffGroupId: 'group', staffGroupRevision: groupRevision, workflowId: 'workflow',
          workflowRevision: 'workflow-2', defaultPriority: 'high',
        },
      },
    };
  };
  function makeOwner(enabled?: boolean) {
    return new TicketingOpeningReservationOwner(connection, store, {
      usesConnection: actual => actual === connection,
      resolveRoutingSourceInSession: async (session, input) => {
        if (!session.inTransaction()) throw new Error('expected transactional opening authority');
        const retained = await tenants().findOne({ tenantId: input.tenantId }).session(session).lean().exec();
        if (!retained) throw new Error('expected retained Alerts fence');
        const eventId = input.sourceActionableId;
        const result = {
          version: 1, tenantId: input.tenantId, workspaceGeneration: retained.generation,
          opening: {
            sourceKind: 'generic_alert', incidentId: input.incidentId, siteId, registryId: input.allowedCameraIds[0],
            openingAlertId: eventId, sourceEventId: eventId, sourceActionableId: eventId,
            sourceActionableHash: 'b'.repeat(64), admissionDigest: 'c'.repeat(64), catalogBindingDigest: 'd'.repeat(64),
          },
          display: {
            typeKey: 'staff_help', typeLabel: 'Staff help', category: 'operational', severity: 'high',
            occurredAtMs: 1, receivedAtMs: 2, timeAssurance: 'bounded',
          },
          evidence: { available: false, reason: 'source_media_unavailable' },
        } as const;
        const source = { tenantId: input.tenantId, siteId, registryId: input.allowedCameraIds[0],
          alertTypeKey: 'staff_help', alertTypeRevision, principalId: 'producer' };
        return { result, source };
      },
    }, authorize, enabled);
  }
  const decisionFor = (source = scope): GenericStaffEvent => ({
    version: 2, tenantId, policyId: 'source-policy', policyRevision: 2,
    caseId: 'case-' + source.sourceActionableId, decisionId: 'decision-' + source.sourceActionableId,
    factId: source.sourceActionableId, incidentId: source.incidentId, registryId: source.registryId, sourceFactHash: 'b'.repeat(64),
  });
  async function seedDecision(event: GenericStaffEvent) {
    const { windowMs: _windowMs, ...base } = policy();
    const p = ResponsePolicyV2Schema.parse({ ...base, schemaVersion: 'responsePolicyV2', tenantId, policyId: event.policyId,
      revision: event.policyRevision,
      selectors: [{ id: 'staff-help', kind: 'alert_type', sourceId: 'staff_help', sourceRevision: alertTypeRevision,
        domainClass: 'operational', registryIds: [event.registryId] }],
      stages: [{ ...base.stages[0],
        condition: { kind: 'expression', version: 2, root: { kind: 'occurrence', selectorId: 'staff-help' } } }],
      followUp: { workflow: 'operations_ledger', taskPolicyRevision: 'legacy-rev', ownerId: 'legacy', verificationRequired: true },
    });
    const stageId = p.stages[0].id;
    const bounds = { lower: T0, upper: T0 };
    const state: CaseState = { id: event.caseId, tenantId, policyId: event.policyId, revision: event.policyRevision,
      locationKey: 'location', openedAt: T0, updatedAt: T0, status: 'active', version: 1, facts: [],
      stages: { [stageId]: { at: T0, factIds: [event.factId], lastReminderAt: T0 } },
      registryIds: [event.registryId], acknowledged: false, timerGeneration: 1,
      v2: { version: 2, policyRevision: p.revision, policyHash: policyHash(p), acceptedFacts: [{ id: event.factId, payloadHash: event.sourceFactHash }],
        contestedStages: [], absenceDeadlines: [], committedStages: { [stageId]: { path: '0', nodePaths: ['0'],
          factIds: [event.factId], factHashes: [event.sourceFactHash], start: bounds, completion: bounds } } } };
    const decision = { decisionId: event.decisionId, tenantId, policyId: event.policyId, policyRevision: event.policyRevision,
      caseId: event.caseId, stageId, severity: 'high', occurredAt: T0, incidentIds: [event.incidentId], registryIds: [event.registryId] };
    const { decisionId, ...actionScope } = decision;
    const action = { ...actionScope, id: decisionId, kind: 'stage', factIds: [event.factId], routeRefs: [], reason: 'retained fixture' };
    await store.transaction(tenantId, event.policyId, async tx => {
      await tx.put('head', 'head', { enabled: true });
      await tx.put('revision', String(p.revision), p);
      await tx.put('case', state.id, state);
      await tx.append('actionable', decisionId, action);
      await tx.append('response-result-decision', decisionId, { ...decision, version: 1, state: 'active', policyName: p.name ?? 'Response policy',
        explanation: 'Fixture', facts: [{ id: event.factId, incidentId: event.incidentId, eventId: event.factId,
          registryId: event.registryId, eventName: 'Staff help', sourceAt: T0, confirmedAt: T0, originalSeverity: 'high' }] });
      await tx.append('i3.generic-actionable-origin', decisionId, { ...actionScope, version: 1, policyHash: policyHash(p),
        causalActionId: sourceCausalActionId(tenantId, event.registryId, event.factId), sourceFactId: event.factId,
        sourceFactHash: event.sourceFactHash, actionableHash: policyHash(action) });
    });
  }
  async function reserve() {
    const first = await owner.reserve(scope, decisionFor());
    if (first.status !== 'pending') throw new Error('expected initial reservation');
    return { first, lookup: ticketingOpenLookupV3(first.reservation) };
  }

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: 'ticketing_open_reservation_' + randomUUID().replace(/-/g, '') }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema).init();
    store = new MongoResponsePolicyStore(connection);
  }, 30_000);

  beforeEach(async () => {
    await records().deleteMany({ tenantId }).exec();
    await tenants().deleteMany({ tenantId }).exec();
    await tenants().create({ tenantId, generation: 7 });
    currentFacts = true;
    wrongSourceCamera = false;
    await seedDecision(decisionFor());
    groupRevision = 2;
    owner = makeOwner(true);
  });

  afterAll(async () => {
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
  });

  it('defaults off and holds absent or mismatched owner facts without reserving', async () => {
    const configured = process.env.TICKETING_GROUP_ROUTING_ENABLED;
    delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    let disabled: TicketingOpeningReservationOwner;
    try { disabled = makeOwner(); } finally {
      if (configured !== undefined) process.env.TICKETING_GROUP_ROUTING_ENABLED = configured;
    }
    await expect(disabled.reserve(scope, decisionFor())).resolves.toEqual({ status: 'unavailable' });
    currentFacts = false;
    await expect(owner.reserve(scope, decisionFor())).resolves.toEqual({ status: 'unavailable' });
    currentFacts = true;
    wrongSourceCamera = true;
    await expect(owner.reserve(scope, decisionFor())).resolves.toEqual({ status: 'unavailable' });
    wrongSourceCamera = false;
    await expect(owner.reserve(scope, { ...decisionFor(), policyId: 'foreign-partition' })).resolves.toEqual({ status: 'unavailable' });
    expect(await reservations()).toHaveLength(0);
  });

  it('serializes grouped openings to one retained incident slot and replays the exact winner', async () => {
    const later = { ...scope, sourceActionableId: 'second-actionable' };
    await seedDecision(decisionFor(later));
    const results = await Promise.all([owner.reserve(scope, decisionFor()), owner.reserve(later, decisionFor(later))]);
    expect(results.map(result => result.status).sort()).toEqual(['conflict', 'pending']);
    const winner = results[0].status === 'pending' ? scope : later;
    const first = results.find(result => result.status === 'pending');
    await expect(owner.reserve(winner, decisionFor(winner))).resolves.toEqual(first);
    expect((await reservations()).map(row => row.key)).toEqual([scope.incidentId]);
    expect((await tenants().findOne({ tenantId }).lean().exec())?.generation).toBe(7);
  });

  it('reads only the exact reservation while its decision group and workspace generation are current', async () => {
    const { first, lookup } = await reserve();
    await expect(owner.readCurrent(lookup)).resolves.toEqual({ status: 'reserved', lookup, reservation: first.reservation });
    await expect(owner.readCurrent({ ...lookup, sourceActionableId: 'other' })).resolves.toMatchObject({ status: 'conflict' });
    const restarted = makeOwner(true);
    const witness = decisionFor();
    expect((await reservations())[0].data).toEqual({ ...first, decision: witness });
    const decisionRow = { tenantId, policyId: witness.policyId, kind: 'response-result-decision', key: witness.decisionId };
    await records().updateOne(decisionRow, { $set: { policyId: 'foreign-partition' } }).exec();
    await expect(restarted.readCurrent(lookup)).resolves.toMatchObject({ status: 'unavailable' });
    await records().updateOne({ ...decisionRow, policyId: 'foreign-partition' }, { $set: { policyId: witness.policyId } }).exec();
    await expect(restarted.readCurrent(lookup)).resolves.toMatchObject({ status: 'reserved' });
    groupRevision++;
    await expect(owner.readCurrent(lookup)).resolves.toMatchObject({ status: 'unavailable' });
    groupRevision--;
    await tenants().updateOne({ tenantId }, { $inc: { generation: 1 } }).exec();
    await expect(owner.readCurrent(lookup)).resolves.toMatchObject({ status: 'unavailable' });
    expect((await reservations())[0].data).toEqual({ ...first, decision: decisionFor() });
  });

  it('retains pending after timeout absence conflict or a mismatched Ledger receipt', async () => {
    const { first, lookup } = await reserve();
    const read = jest.fn(async () => { throw new Error('timeout'); });
    await expect(owner.reconcile(lookup, read)).resolves.toEqual({ ...first, ledgerStatus: 'unavailable' });
    expect(read).toHaveBeenCalledWith(lookup);
    for (const status of ['absent', 'unavailable', 'conflict']) {
      await expect(owner.reconcile(lookup, async () => ({ status, lookup }))).resolves.toEqual({ ...first, ledgerStatus: status });
    }
    const foreign = ledgerCommit(lookup);
    foreign.transition.registryId = 'other-camera';
    await expect(owner.reconcile(lookup, async () => foreign)).resolves.toEqual({ ...first, ledgerStatus: 'unavailable' });
    expect((await reservations())[0].data).toEqual({ ...first, decision: decisionFor() });
  });

  it('links one exact committed receipt after generation changes and replays it without another owner call', async () => {
    const { first, lookup } = await reserve();
    await tenants().updateOne({ tenantId }, { $inc: { generation: 1 } }).exec();
    await expect(owner.readRetained(scope)).resolves.toEqual(first);
    await expect(owner.readRetained({ ...scope, registryId: 'different-camera' })).resolves.toMatchObject({ status: 'conflict' });
    await expect(owner.readCurrent(lookup)).resolves.toMatchObject({ status: 'unavailable' });
    const receipt = ledgerCommit(lookup);
    const read = jest.fn(async () => receipt);
    const linked = { status: 'linked', reservation: first.reservation, receipt };
    await expect(Promise.all([owner.reconcile(lookup, read), owner.reconcile(lookup, read)])).resolves.toEqual([linked, linked]);
    const count = read.mock.calls.length;
    await expect(owner.reconcile(lookup, read)).resolves.toEqual(linked);
    expect(read.mock.calls).toHaveLength(count);
    await expect(owner.readRetained(scope)).resolves.toEqual(linked);
    expect((await reservations()).map(row => row.data)).toEqual([{ ...linked, decision: decisionFor() }]);
  });

  it('blocks reservation and linkage under the existing tenant purge fence', async () => {
    const { lookup } = await reserve();
    await tenants().updateOne({ tenantId }, { $set: { purgeStartedAt: new Date() } }).exec();
    const read = jest.fn(async () => ledgerCommit(lookup));
    const other = { ...scope, incidentId: 'other' };
    await expect(owner.reserve(other, decisionFor(other))).rejects.toThrow();
    await expect(owner.reconcile(lookup, read)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    expect((await reservations())[0].data).toMatchObject({ status: 'pending' });
  });
});
