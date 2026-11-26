// Cloud-only disposable replica fixture. Missing Mongo is a skip, never owner proof.
import { randomUUID } from 'node:crypto';
import { ticketingOpenLookupV3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import type { AlertsWorkspaceStore } from '../services/alerts-workspace.store';
import { createTicketingOpeningReservationOwner } from './ticketing-opening-reservation.composition';
import { ResponsePolicyV2GenericLedgerOpening } from './response-policy-v2-generic-ledger-opening';
import { genericCameraSemanticState } from '@veyviz/contracts/dist/generic-camera-authority-v1';
import type { TicketingGroupRoutingPolicyV3, TicketingGroupRoutingRuleV3 } from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import { createConnection, type ClientSession, type Connection } from 'mongoose';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertIncidentEntity, AlertIncidentSchema } from '../models/alert-incident.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema, type AlertsWorkflowOutboxEntity } from '../workflow/alerts-outbox.store';
import {
  TicketingNativeOpeningOriginSchema, TicketingNativeOpeningProducer, TicketingNativeOpeningWorkSchema, TICKETING_NATIVE_OPENING_EVENT, TICKETING_NATIVE_OPENING_KIND,
} from './ticketing-native-opening.producer';
import { AlertTypeEntity, AlertTypeSchema } from '../models/alert-type.model';
import { SourceLegacyGate } from '../notification-decisions/source-owner/source-legacy-gate';
import { ticketingNotificationHeld } from './ticketing-notification-isolation';
import { typeSemanticRevision } from './alert-type-catalog-selection';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema } from '../models/alert-triage.model';
import { policyHash } from './response-policy.contract';
import { GenericCameraScopeProjection } from './response-policy-v2-generic-camera-authority';
import {
  MongoResponsePolicyCatalog, MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema,
} from './response-policy.store';
import {
  TicketingGroupRoutingPublicationOwner, type TicketingGroupRoutingPublicationAuthority,
} from './ticketing-group-routing-publication.owner';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const tenantId = 'tenant-routing';
const actor = { tenantId, siteId: 'site-a', actorId: 'configurer' };
const catalogType = { tenantId, id: 'staff-help', key: 'staff_help', label: 'Staff help', category: 'operational' } as const;
const seed = (policyId = 'policy-a'): TicketingGroupRoutingPolicyV3 => ({
  schemaVersion: 'ticketingGroupRoutingV3', tenantId, siteId: actor.siteId, policyId, revision: 1, state: 'draft',
  rules: [{
    ruleId: 'rule-a', areaId: 'area-a', areaRevision: 'area-1', alertTypeKey: 'staff_help',
    alertTypeRevision: typeSemanticRevision(catalogType), staffGroupId: 'group-a', staffGroupRevision: 2,
    workflowId: 'workflow-a', workflowRevision: 'workflow-3', defaultPriority: 'high',
  }],
});

(uri ? describe : describe.skip)('Alerts Routing Matrix transactional publication', () => {
  let connection: Connection;
  let store: MongoResponsePolicyStore;
  let owner: TicketingGroupRoutingPublicationOwner;
  let permitted: boolean | null;
  let areaCurrent: boolean;
  let workflowCurrent: boolean;
  let hasFacts: boolean;
  let hasScopedFacts: boolean;
  let readableCameras: Set<string>;
  const ruleFacts = (scope: {tenantId: string; siteId: string}, rule: TicketingGroupRoutingRuleV3) => {
    const active = { tenantId: scope.tenantId, siteId: scope.siteId, active: true };
    return {
      area: { ...active, id: rule.areaId, revision: areaCurrent ? rule.areaRevision : 'stale-area' },
      alertType: { ...active, id: rule.alertTypeKey, revision: rule.alertTypeRevision },
      staffGroup: { ...active, id: rule.staffGroupId, revision: rule.staffGroupRevision },
      workflow: { ...active, id: rule.workflowId, revision: workflowCurrent ? rule.workflowRevision : 'stale-workflow' },
    };
  };
  const resolveSourceRule: NonNullable<TicketingGroupRoutingPublicationAuthority['currentSourceRule']> = async (session, actual, scope, rule) =>
    session.inTransaction() && actual.tenantId === scope.tenantId && hasFacts && hasScopedFacts ? ruleFacts(scope, rule) : null;
  const currentSourceRule = jest.fn(resolveSourceRule);
  const allowsReadPublishedCameras = jest.fn(async (actual: typeof actor, registryIds: readonly string[]) =>
    actual.tenantId === actor.tenantId && actual.siteId === actor.siteId && actual.actorId === actor.actorId &&
    registryIds.every(id => readableCameras.has(id)));
  const authority: TicketingGroupRoutingPublicationAuthority = {
    allowsConfigure: async (session, actual) => session.inTransaction() && actual.actorId === actor.actorId ? permitted : false,
    currentRules: async (session, actual, policy) => {
      if (!session.inTransaction() || actual.tenantId !== policy.tenantId || !hasFacts) return null;
      return new Map(policy.rules.map(rule => [rule.ruleId, ruleFacts(policy, rule)]));
    },
    currentSourceRule,
    allowsReadPublishedCameras,
  };
  const rows = () => connection.model(RESPONSE_POLICY_MODEL);
  const types = () => connection.model<AlertTypeEntity>(AlertTypeEntity.name);
  const alerts = () => connection.model<AlertEntity>(AlertEntity.name);
  const incidents = () => connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);
  const outbox = () => connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL);
  const tenants = () => connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);

  beforeAll(async () => {
    const buildId = process.env.BUILD_ID;
    if (buildId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(buildId))
      throw new Error('invalid disposable fixture build ID');
    const dbName = `ticketing_routing_${(buildId ?? randomUUID()).replace(/-/g, '')}`;
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema).init();
    await connection.model(AlertTypeEntity.name, AlertTypeSchema).init();
    await connection.model(AlertEntity.name, AlertSchema).init();
    await connection.model(AlertIncidentEntity.name, AlertIncidentSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema).init();
    store = new MongoResponsePolicyStore(connection);
    owner = new TicketingGroupRoutingPublicationOwner(connection, store, authority, true, new GenericCameraScopeProjection(connection));
  }, 30_000);

  afterAll(async () => {
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
  });

  beforeEach(async () => {
    await rows().deleteMany({ tenantId }).exec();
    await alerts().deleteMany({ tenantId }).exec();
    await incidents().deleteMany({ tenantId }).exec();
    await outbox().deleteMany({ tenantId }).exec();
    await tenants().deleteMany({ tenantId }).exec();
    await types().deleteMany({ tenantId }).exec();
    await types().collection.insertOne({ ...catalogType });
    permitted = true;
    areaCurrent = true;
    workflowCurrent = true;
    hasFacts = true;
    hasScopedFacts = true;
    readableCameras = new Set(['camera-a']);
    allowsReadPublishedCameras.mockClear();
    currentSourceRule.mockClear();
  });

  async function prepared(policy = seed(), commandId = 'publish-a') {
    const saved = await owner.saveDraft(actor, { policy, expectedRevision: policy.revision - 1, commandId: `save-${commandId}` });
    if (saved.status !== 'saved') throw new Error('fixture draft expected');
    const current = await owner.readiness(actor, { draft: saved.draft });
    if (current.status !== 'ready') throw new Error('fixture readiness expected');
    return { draft: saved.draft, readinessDigest: current.readinessDigest, commandId };
  }

  const source = { tenantId, siteId: actor.siteId, areaId: 'area-a', alertTypeKey: 'staff_help' };
  const resolve = (selector = source) => connection.transaction(session => owner.resolvePublishedRuleInSession(session, selector));

  async function confirmCamera(registryId: string, siteId: string) {
    const camera = new GenericCameraScopeProjection(connection);
    const canonicalScope = { tenantId, registryId, siteId };
    const member = { registryId, generation: 1 };
    const request = { version: 1 as const, tenantId, commandId: 'camera-projection',
      requestHash: 'e'.repeat(64), cohortDigest: 'f'.repeat(64) };
    await connection.transaction(session => camera.blockInSession(session, { ...request, members: [member] }));
    const semanticHash = policyHash(genericCameraSemanticState(tenantId, registryId, canonicalScope, true));
    await connection.transaction(session => camera.confirmInSession(session, {
      ...request, outcome: 'applied', members: [{ ...member, canonicalScope, semanticHash, enabled: true }],
    }));
  }

  const { areaId, ...cameraSource } = { ...source, registryId: 'camera-a' };
  const admitted = { ...cameraSource, alertTypeRevision: seed().rules[0].alertTypeRevision, principalId: 'committed-producer' };
  const resolveCamera = (input = admitted) => connection.transaction(session => owner.resolvePublishedSourceInSession(session, input));

  async function publishRule(policy = seed(), commandId = 'publish-camera-rule') {
    const value = await owner.publish(actor, await prepared(policy, commandId));
    if (value.status !== 'published') throw new Error('fixture publication expected');
    return value.published;
  }


  const originAdmission = {
    tenantId, registryId: cameraSource.registryId, eventId: 'native-event', principalType: 'client' as const,
    principalId: admitted.principalId, inputHash: 'a'.repeat(64), cameraIdentityHash: 'b'.repeat(64),
    occurredAtMs: 10_000, receivedAtMs: 10_100,
  };
  const nativeIncidentId = 'native-incident';

  async function nativeFixture() {
    const policy = seed();
    policy.rules[0].areaRevision = 'ledger-area:11111111-1111-4111-8111-111111111111';
    const published = await publishRule(policy);
    await confirmCamera(cameraSource.registryId, actor.siteId);
    const bound = await owner.publishSourceBinding(actor, { ...cameraSource, areaId, published, expectedBindingDigest: null });
    if (bound.status !== 'published') throw new Error('fixture source binding expected');
    currentSourceRule.mockClear();
    const definition = { ...catalogType, defaultSeverity: 'medium' as const, isDefault: false, enabled: true };
    const selection = { definition, revision: admitted.alertTypeRevision,
      context: { cameraId: cameraSource.registryId, siteId: actor.siteId } };
    return { producer: new TicketingNativeOpeningProducer(connection, store, owner, id => id === tenantId),
      selection, published, bindingDigest: bound.bindingDigest };
  }

  async function saveNativeOpening(session: ClientSession, status = 'active', detectionCount = 1) {
    await alerts().collection.insertOne({
      tenantId, id: originAdmission.eventId, dedupeKey: 'native-test', cameraId: cameraSource.registryId, siteId: actor.siteId,
      incidentId: nativeIncidentId, incidentJournalRevision: 1, ts: originAdmission.occurredAtMs, type: catalogType.key, category: 'operational', severity: 'medium',
    }, { session });
    await incidents().collection.insertOne({
      tenantId, id: nativeIncidentId, cameraId: cameraSource.registryId, siteId: actor.siteId,
      status, detectionCount, firstSeenAt: originAdmission.occurredAtMs, latestEventId: originAdmission.eventId,
      sourceEventIds: [originAdmission.eventId],
    }, { session });
  }

  it('atomically queues one native first opening and reuses its immutable decision for an exact replay', async () => {
    const { producer, selection, published } = await nativeFixture();
    await connection.transaction(async session => {
      await saveNativeOpening(session);
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
    });
    const origins = await rows().find({ tenantId, kind: TICKETING_NATIVE_OPENING_KIND }).lean().exec();
    expect(origins).toHaveLength(1);
    const origin = TicketingNativeOpeningOriginSchema.parse(origins[0].data);
    expect(origin).toMatchObject({ incidentId: nativeIncidentId, openingEventId: originAdmission.eventId,
      decisionRevision: published.revision, routing: { ruleId: 'rule-a', groupId: 'group-a', workflowId: 'workflow-a' } });
    const work = await outbox().find({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT }).lean().exec();
    expect(work).toHaveLength(1);
    expect(work[0]).toMatchObject({ aggregateId: origin.decisionId, payload: { decisionId: origin.decisionId, originDigest: origin.digest } });
    expect(currentSourceRule).not.toHaveBeenCalled();
  });

  it('retains notification isolation with one native opening and holds stale or expired permits', async () => {
    const { producer, selection, bindingDigest } = await nativeFixture();
    const permit = { tenantId, siteId: actor.siteId, registryId: originAdmission.registryId,
      principalId: originAdmission.principalId, eventId: originAdmission.eventId, inputHash: originAdmission.inputHash,
      alertTypeRevision: selection.revision, bindingDigest, expiresAtMs: Date.now() + 60_000 };
    let committed: Awaited<ReturnType<typeof producer.capture>>;
    await connection.transaction(async session => {
      await saveNativeOpening(session);
      await expect(producer.capture(session, originAdmission, selection, nativeIncidentId,
        { ...permit, bindingDigest: 'f'.repeat(64) })).resolves.toBeUndefined();
      await expect(producer.capture(session, originAdmission, selection, nativeIncidentId,
        { ...permit, expiresAtMs: 1 })).resolves.toBeUndefined();
      expect(await outbox().countDocuments({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT }).session(session)).toBe(0);
      committed = await producer.capture(session, originAdmission, selection, nativeIncidentId, permit);
      await expect(producer.capture(session, originAdmission, selection, nativeIncidentId, permit)).resolves.toEqual(committed);
    });
    expect(committed!).toBeDefined();
    expect(await outbox().countDocuments({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT })).toBe(1);
    expect(await alerts().findOne({ tenantId, id: originAdmission.eventId }).lean().exec())
      .toMatchObject({ ticketingNotificationIsolation: { incidentId: nativeIncidentId, decisionId: committed!.decisionId,
        originDigest: committed!.digest, principalId: permit.principalId, inputHash: permit.inputHash } });
    expect(await ticketingNotificationHeld(alerts(), tenantId, originAdmission.eventId)).toBe(true);
    expect(await ticketingNotificationHeld(alerts(), tenantId, 'ordinary-event')).toBe(false);
    const gate = new SourceLegacyGate(connection);
    await connection.transaction(async session => {
      for (const effect of ['enqueue', 'attempt', 'retry'] as const) {
        expect(await gate.legacyAdmissionInSession(session, tenantId, effect, originAdmission.eventId)).toBe(false);
        expect(await gate.legacyAdmissionInSession(session, tenantId, effect, 'ordinary-event')).toBe(true);
      }
    });
  });

  it('queues no native opening for foreign authority, a stale catalog, or a closed or subsequent detection', async () => {
    const { producer, selection } = await nativeFixture();
    await connection.transaction(async session => {
      await saveNativeOpening(session, 'closed');
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
      await incidents().collection.updateOne({ tenantId, id: nativeIncidentId }, { $set: { status: 'active', detectionCount: 2 } }, { session });
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
      await incidents().collection.updateOne({ tenantId, id: nativeIncidentId }, { $set: { detectionCount: 1 } }, { session });
      await producer.capture(session, { ...originAdmission, tenantId: 'foreign-tenant' }, selection, nativeIncidentId);
      await producer.capture(session, originAdmission, { ...selection, context: { ...selection.context, siteId: 'foreign-site' } }, nativeIncidentId);
      await producer.capture(session, originAdmission, { ...selection, revision: 'c'.repeat(64) }, nativeIncidentId);
    });
    expect(await rows().countDocuments({ tenantId, kind: TICKETING_NATIVE_OPENING_KIND })).toBe(0);
    expect(await outbox().countDocuments({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT })).toBe(0);
  });

  it('rolls back the native origin and pending work with the rejected alert transaction', async () => {
    const { producer, selection } = await nativeFixture();
    await expect(connection.transaction(async session => {
      await saveNativeOpening(session);
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
      expect(await outbox().countDocuments({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT }).session(session)).toBe(1);
      throw new Error('rollback native fixture');
    })).rejects.toThrow('rollback native fixture');
    expect(await alerts().countDocuments({ tenantId, id: originAdmission.eventId })).toBe(0);
    expect(await incidents().countDocuments({ tenantId, id: nativeIncidentId })).toBe(0);
    expect(await rows().countDocuments({ tenantId, kind: TICKETING_NATIVE_OPENING_KIND })).toBe(0);
    expect(await outbox().countDocuments({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT })).toBe(0);
  });

  it('binds native reverse proof to the retained source and holds a changed live routing revision', async () => {
    const { producer, selection } = await nativeFixture();
    await connection.transaction(async session => {
      await saveNativeOpening(session);
      await producer.capture(session, originAdmission, selection, nativeIncidentId);
    });
    const row = await outbox().findOne({ tenantId, eventType: TICKETING_NATIVE_OPENING_EVENT }).lean().exec();
    if (!row) throw new Error('native work expected');
    const work = TicketingNativeOpeningWorkSchema.parse(row.payload);
    const previous = process.env.TICKETING_GROUP_ROUTING_ENABLED;
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    try {
      const workspace = { sharesConnection: (actual: Connection) => actual === connection } as AlertsWorkspaceStore;
      const opening = new ResponsePolicyV2GenericLedgerOpening(connection, workspace,
        { readRetainedGenericInSession: jest.fn() }, new GenericCameraScopeProjection(connection));
      const reservationOwner = createTicketingOpeningReservationOwner(connection, store, opening, owner);
      const pending = await reservationOwner.reserveNative(work);
      if (pending.status !== 'pending') throw new Error('native reservation expected');
      const lookup = ticketingOpenLookupV3(pending.reservation);
      expect(await reservationOwner.readNativeSource({ ...lookup, registryId: 'foreign' })).toBeNull();
      await tenants().updateOne({ tenantId }, { $inc: { generation: 1 } }).exec();
      expect(await reservationOwner.readNativeSource(lookup)).toMatchObject({
        tenantId, workspaceGeneration: lookup.workspaceGeneration,
        opening: { sourceActionableId: lookup.decisionId, openingAlertId: originAdmission.eventId },
      });
      workflowCurrent = false;
      await expect(reservationOwner.readCurrent(lookup)).resolves.toMatchObject({ status: 'unavailable', lookup });
      await expect(reservationOwner.readNativeSource(lookup)).resolves.toBeNull();
      await expect(reservationOwner.reserveNative(work)).resolves.toEqual(pending);
    } finally {
      if (previous === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
      else process.env.TICKETING_GROUP_ROUTING_ENABLED = previous;
    }
  });

  it('publishes one explicit current camera and type to area binding and resolves it from admitted source', async () => {
    const published = await publishRule();
    const command = { ...cameraSource, areaId, published, expectedBindingDigest: null };
    expect(await resolveCamera()).toEqual({ status: 'blocked', code: 'source_binding_unavailable' });
    await confirmCamera(cameraSource.registryId, actor.siteId);
    const binding = await owner.publishSourceBinding(actor, command);
    expect(binding).toMatchObject({ status: 'published', binding: { ...cameraSource, areaId, areaRevision: 'area-1', published } });
    expect(await owner.publishSourceBinding(actor, command)).toEqual(binding);
    expect(await resolveCamera()).toMatchObject({ status: 'resolved', rule: seed().rules[0] });
    expect(currentSourceRule).toHaveBeenLastCalledWith(expect.anything(), { tenantId, siteId: actor.siteId, actorId: admitted.principalId },
      { ...cameraSource, areaId }, seed().rules[0]);
    currentSourceRule.mockClear();
    await types().updateOne({ tenantId, key: catalogType.key }, { $set: { enabled: false } }).exec();
    expect(await resolveCamera()).toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    expect(currentSourceRule).not.toHaveBeenCalled();
    await types().updateOne({ tenantId, key: catalogType.key }, { $unset: { enabled: 1 } }).exec();
    hasScopedFacts = false;
    expect(await resolveCamera()).toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.source-binding' })).toBe(1);
  });

  it('pages only current bindings for the requested cameras without writing owner fences', async () => {
    const published = await publishRule();
    for (const registryId of ['camera-a', 'camera-b']) {
      await confirmCamera(registryId, actor.siteId);
      await expect(owner.publishSourceBinding(actor, { ...cameraSource, registryId, areaId, published, expectedBindingDigest: null }))
        .resolves.toMatchObject({ status: 'published' });
    }
    const input = { tenantId, siteId: actor.siteId, registryIds: ['camera-a', 'camera-b', 'unconfirmed'], limit: 1 };
    readableCameras.add('camera-b');
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'unavailable' });
    readableCameras.add('unconfirmed');
    const readRows = () => rows().find({ tenantId }).sort({ _id: 1 }).lean().exec();
    const readWorkspace = () => tenants().findOne({ tenantId }).lean().exec();
    const before = { rows: await readRows(), workspace: await readWorkspace() };
    const first = await owner.listPublishedRules(actor, input);
    if (first.status !== 'available' || !first.nextCursor) throw new Error('first page expected');
    const second = await owner.listPublishedRules(actor, { ...input, cursor: first.nextCursor });
    if (second.status !== 'available') throw new Error('second page expected');
    expect(second.nextCursor).toBeUndefined();
    expect([...first.items, ...second.items].map(item => item.registryId).sort()).toEqual(['camera-a', 'camera-b']);
    expect([...first.items, ...second.items]).toEqual(expect.arrayContaining(['camera-a', 'camera-b'].map(registryId =>
      ({ registryId, published, rule: seed().rules[0] }))));
    expect(await owner.listPublishedRules(actor, { ...input, registryIds: ['camera-a'], cursor: first.nextCursor }))
      .toEqual({ status: 'unavailable' });
    expect(await owner.listPublishedRules(actor, { ...input, registryIds: ['camera-a'] })).toEqual({ status: 'available',
      items: [{ registryId: 'camera-a', published, rule: seed().rules[0] }] });
    expect({ rows: await readRows(), workspace: await readWorkspace() }).toEqual(before);
  });

  it('distinguishes committed absence from unavailable scoped owners and rechecks caller access', async () => {
    const published = await publishRule();
    await confirmCamera('camera-a', actor.siteId);
    const input = { tenantId, siteId: actor.siteId, registryIds: ['camera-a'] };
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'available', items: [] });
    const bound = await owner.publishSourceBinding(actor, { ...cameraSource, areaId, published, expectedBindingDigest: null });
    expect(bound.status).toBe('published');
    await expect(owner.listPublishedRules({ ...actor, tenantId: 'tenant-other' }, input)).resolves.toEqual({ status: 'unavailable' });
    await expect(owner.listPublishedRules(actor, { ...input, siteId: 'site-other' })).resolves.toEqual({ status: 'unavailable' });
    readableCameras.add('unconfirmed');
    await expect(owner.listPublishedRules(actor, { ...input, registryIds: ['unconfirmed'] })).resolves.toEqual({ status: 'available', items: [] });
    const projection = { tenantId, policyId: `i3-camera-scope:${policyHash([tenantId, cameraSource.registryId])}`,
      kind: 'i3.generic-camera-scope', key: 'head' };
    expect((await rows().updateOne(projection, { $set: { 'data.state': 'blocked' } }).exec()).modifiedCount).toBe(1);
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'unavailable' });
    expect((await rows().updateOne(projection, { $set: { 'data.state': 'confirmed' } }).exec()).modifiedCount).toBe(1);
    hasScopedFacts = false;
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'unavailable' });
    hasScopedFacts = true;
    allowsReadPublishedCameras.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'unavailable' });
    await publishRule({ ...seed(), revision: 3 }, 'supersedes-list-rule');
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'available', items: [] });
    await tenants().updateOne({ tenantId }, { $set: { purgeStartedAt: new Date() } }).exec();
    await expect(owner.listPublishedRules(actor, input)).resolves.toEqual({ status: 'unavailable' });
  });

  it('requires the same verified canonical camera for scoped readiness, publication and later binding', async () => {
    const policy = seed();
    const saved = await owner.saveDraft(actor, { policy, expectedRevision: 0, commandId: 'scoped-draft' });
    if (saved.status !== 'saved') throw new Error('fixture draft expected');
    const cameraSelections = [{ ruleId: policy.rules[0].ruleId, registryId: cameraSource.registryId }];
    const selected = { draft: saved.draft, cameraSelections };
    expect(await owner.readiness(actor, selected)).toEqual({ status: 'blocked', code: 'authority_unavailable' });
    await confirmCamera(cameraSource.registryId, actor.siteId);
    await confirmCamera('camera-b', actor.siteId);
    const readiness = await owner.readiness(actor, selected);
    if (readiness.status !== 'ready') throw new Error('fixture readiness expected');
    const request = { ...selected, readinessDigest: readiness.readinessDigest, commandId: 'scoped-publication' };
    const wrongCamera = [{ ...cameraSelections[0], registryId: 'camera-b' }];
    expect(await owner.publish(actor, { ...request, cameraSelections: wrongCamera }))
      .toEqual({ status: 'blocked', code: 'readiness_conflict' });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.source-binding' })).toBe(0);
    areaCurrent = false;
    expect(await owner.publish(actor, request)).toMatchObject({ status: 'blocked', code: 'rule_not_ready', reason: 'area_unavailable' });
    areaCurrent = true;
    const published = await owner.publish(actor, request);
    if (published.status !== 'published') throw new Error('fixture publication expected');
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.source-binding' })).toBe(0);
    const binding = { ...cameraSource, areaId, published: published.published, expectedBindingDigest: null };
    expect(await owner.publishSourceBinding(actor, { ...binding, registryId: 'camera-b' }))
      .toEqual({ status: 'blocked', code: 'authority_unavailable' });
    expect(await owner.publishSourceBinding(actor, binding)).toMatchObject({ status: 'published' });
    expect(await resolveCamera()).toMatchObject({ status: 'resolved' });
    const list = () => owner.listPublishedRules(actor, { tenantId, siteId: actor.siteId, registryIds: [cameraSource.registryId] });
    await expect(list()).resolves.toMatchObject({ status: 'available', items: [{ published: published.published }] });
    await rows().updateOne({ tenantId, policyId: policy.policyId, kind: 'ticketing.v3.source-selection', key: '2' },
      { $set: { data: wrongCamera } }).exec();
    await expect(list()).resolves.toEqual({ status: 'unavailable' });
  });

  it('atomically advances one scoped group revision and refuses stale authority or another binding', async () => {
    const policy = seed();
    await confirmCamera(cameraSource.registryId, actor.siteId);
    const saved = await owner.saveDraft(actor, { policy, expectedRevision: 0, commandId: 'advance-draft' });
    if (saved.status !== 'saved') throw new Error('fixture draft expected');
    const cameraSelections = [{ ruleId: policy.rules[0].ruleId, registryId: cameraSource.registryId }];
    const ready = await owner.readiness(actor, { draft: saved.draft, cameraSelections });
    if (ready.status !== 'ready') throw new Error('fixture readiness expected');
    const publication = await owner.publish(actor, { draft: saved.draft, cameraSelections,
      readinessDigest: ready.readinessDigest, commandId: 'advance-publish' });
    if (publication.status !== 'published') throw new Error('fixture publication expected');
    const sourceBinding = { ...cameraSource, areaId, published: publication.published };
    const initial = await owner.publishSourceBinding(actor, { ...sourceBinding, expectedBindingDigest: null });
    if (initial.status !== 'published') throw new Error('fixture binding expected');
    const request = { ...sourceBinding, expectedBindingDigest: initial.bindingDigest, staffGroupRevision: 3, commandId: 'advance-group' };
    expect(await owner.advanceBoundStaffGroup(actor, { ...request, tenantId: 'foreign' }))
      .toEqual({ status: 'blocked', code: 'scope_denied' });
    expect(await owner.advanceBoundStaffGroup(actor, { ...request, siteId: 'foreign' }))
      .toEqual({ status: 'blocked', code: 'scope_denied' });
    expect(await owner.advanceBoundStaffGroup(actor, { ...request, expectedBindingDigest: 'f'.repeat(64) }))
      .toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    hasScopedFacts = false;
    expect(await owner.advanceBoundStaffGroup(actor, request)).toEqual({ status: 'blocked', code: 'authority_unavailable' });
    hasScopedFacts = true;
    const other = { ...initial.binding, registryId: 'camera-b' };
    await rows().create({ tenantId, policyId: `i4-policy-catalog:${policyHash(tenantId)}`,
      kind: 'ticketing.v3.source-binding', key: 'other-binding', data: other });
    expect(await owner.advanceBoundStaffGroup(actor, request)).toEqual({ status: 'blocked', code: 'selector_conflict' });
    await rows().deleteOne({ tenantId, kind: 'ticketing.v3.source-binding', key: 'other-binding' });
    const result = await owner.advanceBoundStaffGroup(actor, request);
    expect(result).toMatchObject({ status: 'advanced', published: { revision: 3 } });
    expect(await resolveCamera()).toMatchObject({ status: 'resolved', rule: { ...policy.rules[0], staffGroupRevision: 3 } });
    expect(await owner.advanceBoundStaffGroup(actor, request)).toEqual(result);
    expect(await owner.advanceBoundStaffGroup(actor, { ...request, staffGroupRevision: 4 }))
      .toEqual({ status: 'blocked', code: 'command_conflict' });
    expect(await owner.advanceBoundStaffGroup(actor, { ...request, commandId: 'new-command' }))
      .toEqual({ status: 'blocked', code: 'draft_conflict' });
  });

  it('holds camera and current area authority mismatches without binding a source', async () => {
    const published = await publishRule();
    await confirmCamera(cameraSource.registryId, 'foreign-site');
    const command = { ...cameraSource, areaId, published, expectedBindingDigest: null };
    expect(await owner.publishSourceBinding(actor, command)).toEqual({ status: 'blocked', code: 'authority_unavailable' });
    await confirmCamera('camera-b', actor.siteId);
    areaCurrent = false;
    expect(await owner.publishSourceBinding(actor, { ...command, registryId: 'camera-b' }))
      .toEqual({ status: 'blocked', code: 'authority_unavailable' });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.source-binding' })).toBe(0);
  });

  it('holds source binding collisions and stale type, area or publication revisions', async () => {
    const published = await publishRule();
    const policy = { ...seed('policy-b'), rules: [{ ...seed().rules[0], areaId: 'area-b' }] };
    const other = await publishRule(policy, 'other-camera-rule');
    await confirmCamera(cameraSource.registryId, actor.siteId);
    const command = { ...cameraSource, areaId, published, expectedBindingDigest: null };
    const initial = await owner.publishSourceBinding(actor, command);
    if (initial.status !== 'published') throw new Error('fixture binding expected');
    expect(await owner.publishSourceBinding(actor, { ...command, areaId: 'area-b', published: other }))
      .toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    expect(await resolveCamera({ ...admitted, alertTypeRevision: 'c'.repeat(64) }))
      .toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    areaCurrent = false;
    expect(await resolveCamera()).toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    areaCurrent = true;
    await publishRule({ ...seed(), revision: 3 }, 'newer-camera-rule');
    expect(await resolveCamera()).toEqual({ status: 'blocked', code: 'source_binding_conflict' });
    expect(await owner.publishSourceBinding(actor, { ...command, areaId: 'area-b', published: other,
      expectedBindingDigest: initial.bindingDigest })).toMatchObject({ status: 'published' });
    expect(await resolveCamera()).toMatchObject({ status: 'resolved', binding: { areaId: 'area-b' } });
  });

  it('resolves the exact published rule while a newer draft is pending and switches on publication', async () => {
    const initial = await owner.publish(actor, await prepared());
    expect(initial.status).toBe('published');
    if (initial.status !== 'published') throw new Error('fixture publication expected');
    expect(await resolve()).toEqual({ status: 'resolved', published: initial.published, rule: seed().rules[0] });
    const draft = seed();
    const changed = { ...draft.rules[0], staffGroupRevision: 3 };
    const replacement = await prepared({ ...draft, revision: 3, rules: [changed] }, 'replace-selector');
    expect(await resolve()).toEqual({ status: 'resolved', published: initial.published, rule: seed().rules[0] });
    const current = await owner.publish(actor, replacement);
    if (current.status !== 'published') throw new Error('fixture replacement expected');
    expect(await resolve()).toEqual({ status: 'resolved', published: current.published, rule: changed });
  });

  it('holds unavailable and invalid selectors without inferring an unlinked incident', async () => {
    const request = await prepared();
    await owner.publish(actor, request);
    expect(await resolve({ ...source, tenantId: 'foreign-tenant' })).toEqual({ status: 'blocked', code: 'selector_unavailable' });
    expect(await resolve({ ...source, siteId: 'foreign-site' })).toEqual({ status: 'blocked', code: 'selector_unavailable' });
    expect(await resolve({ ...source, alertTypeKey: '*' })).toEqual({ status: 'blocked', code: 'selector_invalid' });
    const disabled = new TicketingGroupRoutingPublicationOwner(connection, store, authority);
    await expect(connection.transaction(session => disabled.resolvePublishedRuleInSession(session, source)))
      .resolves.toEqual({ status: 'blocked', code: 'feature_disabled' });
    const session = await connection.startSession();
    try {
      await expect(owner.resolvePublishedRuleInSession(session, source))
        .resolves.toEqual({ status: 'blocked', code: 'authority_unavailable' });
    } finally { await session.endSession(); }
  });

  it('holds a stale selector pointer or ambiguous published rule under the existing Alerts purge fence', async () => {
    await owner.publish(actor, await prepared());
    const key = policyHash([source.siteId, source.areaId, source.alertTypeKey]);
    await rows().updateOne({ tenantId, kind: 'ticketing.v3.selector', key }, { $set: { 'data.revision': 1 } }).exec();
    expect(await resolve()).toEqual({ status: 'blocked', code: 'selector_conflict' });
    await rows().updateOne({ tenantId, kind: 'ticketing.v3.selector', key }, { $set: { 'data.revision': 2 } }).exec();
    await rows().updateOne({ tenantId, policyId: 'policy-a', kind: 'ticketing.v3.revision', key: '2' },
      { $push: { 'data.rules': { ...seed().rules[0], ruleId: 'also-owns-same-selector' } } }).exec();
    expect(await resolve()).toEqual({ status: 'blocked', code: 'selector_conflict' });
    await tenants().updateOne({ tenantId }, { $set: { purgedAt: new Date() } }).exec();
    await expect(resolve()).rejects.toMatchObject({ status: 410 });
  });

  it('publishes one immutable revision and replays one receipt under concurrent exact commands', async () => {
    const request = await prepared();
    const results = await Promise.all([owner.publish(actor, request), owner.publish(actor, request)]);
    expect(results[0]).toMatchObject({ status: 'published', published: { policyId: 'policy-a', revision: 2 } });
    expect(results[1]).toEqual(results[0]);
    expect(await rows().countDocuments({ tenantId, policyId: 'policy-a', kind: 'ticketing.v3.revision' })).toBe(2);
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.command', key: request.commandId })).toBe(1);
    expect(await new MongoResponsePolicyCatalog(connection).listCandidates(tenantId)).toEqual([]);
    expect(await owner.publish(actor, { ...request, readinessDigest: 'c'.repeat(64) }))
      .toEqual({ status: 'blocked', code: 'command_conflict' });
    permitted = false;
    expect(await owner.publish(actor, request)).toEqual({ status: 'blocked', code: 'scope_denied' });
  }, 20_000);

  it('rechecks scoped owner facts and digest against the exact current persisted draft', async () => {
    const request = await prepared();
    expect(await owner.publish({ ...actor, siteId: 'site-b' }, request)).toEqual({ status: 'blocked', code: 'scope_denied' });
    expect(await owner.publish(actor, { ...request, readinessDigest: 'c'.repeat(64) }))
      .toEqual({ status: 'blocked', code: 'readiness_conflict' });
    workflowCurrent = false;
    expect(await owner.publish(actor, request))
      .toEqual({ status: 'blocked', code: 'rule_not_ready', ruleId: 'rule-a', reason: 'workflow_unavailable' });
    workflowCurrent = true;
    await prepared({ ...seed(), revision: 2 }, 'publish-later');
    expect(await owner.publish(actor, request)).toEqual({ status: 'blocked', code: 'draft_conflict' });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.selector' })).toBe(0);
  });

  it('allows one overlapping publisher and releases old selectors only on its replacement publication', async () => {
    const first = await prepared(seed('policy-a'), 'publish-one');
    const second = await prepared(seed('policy-b'), 'publish-two');
    const results = await Promise.all([owner.publish(actor, first), owner.publish(actor, second)]);
    expect(results.filter(result => result.status === 'published')).toHaveLength(1);
    expect(results.filter(result => result.status === 'blocked')).toEqual([{ status: 'blocked', code: 'readiness_conflict' }]);
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.selector' })).toBe(1);
    const winner = results[0].status === 'published' ? first : second;
    const loser = winner === first ? second : first;
    const old = seed(winner.draft.policyId);
    const replace = await prepared({ ...old, revision: 3, rules: [{ ...old.rules[0], areaId: 'area-b' }] }, 'replace');
    expect(await owner.publish(actor, loser)).toEqual({ status: 'blocked', code: 'readiness_conflict' });
    expect(await owner.publish(actor, replace)).toMatchObject({ status: 'published' });
    expect(await owner.publish(actor, loser)).toMatchObject({ status: 'published' });
  }, 20_000);

  it('fails closed with disabled or unavailable authority and leaves no publication receipt', async () => {
    const disabled = new TicketingGroupRoutingPublicationOwner(connection, store, authority);
    expect(await disabled.publish(actor, null)).toEqual({ status: 'blocked', code: 'feature_disabled' });
    const missing = new TicketingGroupRoutingPublicationOwner(connection, store, undefined, true);
    expect(await missing.saveDraft(actor, { policy: seed(), expectedRevision: 0, commandId: 'missing' }))
      .toEqual({ status: 'blocked', code: 'authority_unavailable' });
    const request = await prepared();
    hasFacts = false;
    expect(await owner.publish(actor, request)).toEqual({ status: 'blocked', code: 'authority_unavailable' });
    permitted = null;
    expect(await owner.publish(actor, request)).toEqual({ status: 'blocked', code: 'authority_unavailable' });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.command', key: request.commandId })).toBe(0);
  });

  it('uses the existing Alerts purge fence to reject publication and prevent new records', async () => {
    const request = await prepared();
    await tenants().updateOne({ tenantId }, { $set: { purgedAt: new Date() } }).exec();
    await expect(owner.publish(actor, request)).rejects.toMatchObject({ status: 410 });
    await expect(owner.saveDraft(actor, { policy: seed('new-policy'), expectedRevision: 0, commandId: 'other' }))
      .rejects.toMatchObject({ status: 410 });
    expect(await rows().countDocuments({ tenantId, kind: 'ticketing.v3.selector' })).toBe(0);
    expect(await rows().countDocuments({ tenantId, policyId: 'new-policy' })).toBe(0);
  });
});
