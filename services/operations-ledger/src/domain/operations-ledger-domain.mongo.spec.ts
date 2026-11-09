import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { OperationsEscalationEntity, OperationsEscalationSchema } from '../models/operations-escalation.model';
import { OperationsTaskWorkflowEntity, OperationsTaskWorkflowSchema } from '../models/operations-task-workflow.model';
import { OperationsObservationEntity, OperationsObservationSchema } from '../models/operations-observation.model';
import { readAlertsIncidentTaskOpening,readAlertsGenericIncidentTaskOpening } from '../services/incident-task-opening.client';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import {StaffTaskAssignResultSchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
jest.mock('../services/incident-task-opening.client',()=>({readAlertsIncidentTaskOpening:jest.fn(),readAlertsGenericIncidentTaskOpening:jest.fn()}));

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_ledger_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_ledger_[a-f0-9]{32}$/;
const collections = ['operations_audit_logs', 'operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings', 'operations_escalations', 'operations_alert_triage_tenant_fences', 'operations_task_workflows','operations_observations'];
const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
const policy = { revision: 'current', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor',
  transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
  evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };

describe('Ledger decisions and overdue facts — real Mongo', () => {
  let connection: Connection;
  let events: Model<OperationsLedgerEventEntity>;
  let audits: Model<OperationsAuditLogEntity>;
  let outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>;
  let escalations: Model<OperationsEscalationEntity>;
  let domain: OperationsLedgerDomainService;
  let workflows: Model<OperationsTaskWorkflowEntity>;
  let observations: Model<OperationsObservationEntity>;

  beforeAll(async () => {
    if (!uri) throw new Error('ALERTS_INTEGRATION_MONGO_URI required');
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const auditSchema = OperationsAuditLogSchema.clone();
    auditSchema.pre('save', function () {
      if (this.actorId === 'fixture-audit-failure') throw new Error('fixture_audit_failure');
    });
    const tenantFence = connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    await tenantFence.createCollection();
    events = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    audits = connection.model(OperationsAuditLogEntity.name, auditSchema);
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    settings = connection.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    const escalationSchema = OperationsEscalationSchema.clone();
    escalationSchema.pre('save', function () { if (this.target === 'fixture-failed-role') throw new Error('fixture_escalation_failure'); });
    escalations = connection.model(OperationsEscalationEntity.name, escalationSchema);
    workflows = connection.model(OperationsTaskWorkflowEntity.name, OperationsTaskWorkflowSchema);
    observations = connection.model(OperationsObservationEntity.name,OperationsObservationSchema);
    for (const model of [events, audits, outbox, settings, escalations, workflows,observations] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection();
      await model.createIndexes();
    }
    domain = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, observationModel:observations,escalationModel: escalations, workflows, escalationRoleActive: jest.fn().mockResolvedValue(true), staffAssigneesEligible: jest.fn().mockResolvedValue(true) });
  }, 60000);

  beforeEach(async () => {
    Object.assign(domain, { escalationRoleActive: jest.fn().mockResolvedValue(true), staffAssigneesEligible: jest.fn().mockResolvedValue(true) });
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).deleteMany({});
    await Promise.all([events.deleteMany({}), audits.deleteMany({}), outbox.deleteMany({}), settings.deleteMany({}), escalations.deleteMany({}), workflows.deleteMany({}),observations.deleteMany({})]);
    await settings.create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture', taskPolicy: policy });
  });

  afterAll(async () => {
    try {
      if (connection?.db && ownedDatabase.test(connection.name)) {
        const actual = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name);
        if (actual.some(name => !collections.includes(name))) throw new Error('Unexpected collection in fixture; refusing broad cleanup');
        for (const name of actual) await connection.db.dropCollection(name);
      }
    } finally { await connection?.close(); }
  }, 60000);

  async function seed(id: string, task?: Record<string, unknown>) {
    await events.collection.insertOne({ id, idempotencyKey: `seed-${id}`, tenantId: 'tenant', siteId: 'site', areaId: 'area',
      ruleId: 'rule', rulePackId: 'rule-pack', title: 'fixture', plainLanguageIssue: 'fixture', limitation: 'fixture',
      status: 'open', occurredAt: new Date(0), cameraId: 'camera', evidenceHealth: {}, evidenceRefs: { recordingId: 'recording' },
      financialBasisStatus: 'unknown', priority: 'medium', version: 1, incidentLocked: false, ...(task ? { task } : {}) } as any);
  }

  it('atomically binds a proven opening without triage and recovers the original receipt after task progression',async()=>{
    const configured={...policy,revision:'r1'};
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'v2-policy',expectedRevision:null,workflowId:'north',name:'North',cameraIds:['camera'],allowedCameraIds:['camera'],policy:configured});
    await seed('v2-event');
    const opening={version:1 as const,tenantId:'tenant',incidentId:'incident',siteId:'site',registryId:'camera',ruleId:'alerts-rule',episodeId:'episode',openingAlertId:'alert',sourceEventId:'source',openedAt:'2026-01-01T00:00:00.000Z',openingHash:'a'.repeat(64),workspaceGeneration:1};
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const source={version:1,tenantId:'tenant',registryId:'camera',siteId:'site',sourceEventId:'source',acceptedEventId:'accepted-event',envelopeDigest:'b'.repeat(64)};
    await observations.create({id:'obs',tenantId:'tenant',siteId:'site',cameraId:'camera',registryId:'camera',observedAt:new Date(),observationType:'tracking_count',i5AcceptedSource:source});
    const proof={version:1,tenantId:'tenant',registryId:'camera',siteId:'site',ledgerEventId:'v2-event',materializationIdempotencyKey:'seed-v2-event',sourceEventId:'source',acceptedEventId:'accepted-event',observationIds:['obs'],ledgerRuleId:'rule',envelopeDigest:'b'.repeat(64)};
    await events.updateOne({id:'v2-event'},{$set:{registryId:'camera',sourceEventIds:['source'],observationIds:['obs'],i5Materialization:{...proof,digest:ruleEpisodeHash(proof)}}});
    const body={decisionId:'v2-decision',opening:{incidentId:'incident',siteId:'site',registryId:'camera',ruleId:'alerts-rule',episodeId:'episode',openingAlertId:'alert',sourceEventId:'source'},workflowId:'north',revision:'r1',ownerId:'staff'};
    const digest=ruleEpisodeHash({version:2,tenantId:'tenant',body});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest})).toMatchObject({status:'absent'});
    for(const field of ['incidentId','siteId','registryId','ruleId','episodeId','openingAlertId','sourceEventId'] as const){
      await expect(domain.assignStaffTaskV2('tenant',{...body,opening:{...body.opening,[field]:'foreign'}})).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    }
    await events.updateOne({id:'v2-event'},{$set:{'i5Materialization.digest':'c'.repeat(64)}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await events.updateOne({id:'v2-event'},{$set:{'i5Materialization.digest':ruleEpisodeHash(proof)}});
    await observations.updateOne({id:'obs'},{$set:{'i5AcceptedSource.sourceEventId':'foreign'}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await observations.updateOne({id:'obs'},{$set:{'i5AcceptedSource.sourceEventId':'source'}});
    await seed('ambiguous-v2');await events.updateOne({id:'ambiguous-v2'},{$set:{registryId:'camera',sourceEventIds:['source']}});
    await expect(domain.assignStaffTaskV2('tenant',body)).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await events.deleteOne({id:'ambiguous-v2'});
    expect((await events.findOne({id:'v2-event'}).lean())?.task).toBeUndefined();
    expect(await audits.countDocuments({entityId:'v2-event'})).toBe(0);expect(await outbox.countDocuments({eventId:'v2-event'})).toBe(0);
    const assigned=await domain.assignStaffTaskV2('tenant',body);
    expect(assigned).toMatchObject({eventId:'v2-event',state:'assigned'});
    const event=await events.findOne({id:'v2-event'}).lean();expect(event?.i5IncidentBinding).toMatchObject({incidentId:'incident',ledgerEventId:'v2-event',ruleId:'alerts-rule',openingHash:'a'.repeat(64)});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest:'c'.repeat(64)})).toMatchObject({status:'conflict'});
    await events.updateOne({id:'v2-event'},{$set:{'task.state':'accepted'},$inc:{version:1}});
    expect(await domain.readStaffAssignment('tenant',{decisionId:'v2-decision',assignmentVersion:2,digest})).toMatchObject({status:'committed',outcome:assigned});
    expect(await audits.countDocuments({entityId:'v2-event',action:'task.assign'})).toBe(1);expect(await outbox.countDocuments({eventId:'v2-event'})).toBe(1);
  });

  it('preserves the generic source marker on genuine owner-scheduled acceptance and attendance overdue rows',async()=>{
    // The Alerts opening RPC is a fixture double; task and scheduler writes use real Mongo.
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'generic-deadline-policy',expectedRevision:null,
      workflowId:'north',name:'North',cameraIds:['camera'],allowedCameraIds:['camera'],policy:{...policy,revision:'r1',acceptanceDueMs:1000}});
    const opening={sourceKind:'generic_alert' as const,incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'source',sourceEventId:'source',sourceActionableId:'source-action',
      sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const retained={version:1 as const,tenantId:'tenant',workspaceGeneration:1,opening,
      display:{typeKey:'custom-a',typeLabel:'Custom A',category:'operational',severity:'medium',occurredAtMs:1000,receivedAtMs:2000,timeAssurance:'unverified'},
      evidence:{available:true as const,refs:{snapshotObjectId:'tenants/tenant/alerts/source/snapshot.jpg'}}} as const;
    jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue(retained);
    const request={decisionId:'generic-decision',opening,workflowId:'north',revision:'r1',ownerId:'staff'};
    const assigned=StaffTaskAssignResultSchema.parse(await domain.assignStaffTaskV2('tenant',request));
    expect((await events.findOne({tenantId:'tenant',id:assigned.eventId}).lean())?.evidenceRefs).toEqual(retained.evidence.refs);
    jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue({...retained,evidence:{available:true,refs:{snapshotObjectId:'tenants/tenant/alerts/source/changed.jpg'}}});
    expect(await domain.assignStaffTaskV2('tenant',request)).toEqual(assigned);
    await expect(domain.assignStaffTaskV2('tenant',{...request,decisionId:'conflicting-evidence'})).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    expect((await events.findOne({tenantId:'tenant',id:assigned.eventId}).lean())?.evidenceRefs).toEqual(retained.evidence.refs);
    await events.updateOne({tenantId:'tenant',id:assigned.eventId},{$set:{'task.acceptanceDueAt':new Date(0),'task.nextAcceptanceCheckAt':new Date(0),'task.dueAt':new Date(0)}});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({emitted:1});
    const acceptance=await outbox.findOne({tenantId:'tenant',eventId:assigned.eventId,eventType:'operations.ledger.task.acceptance-overdue.v1'}).lean().exec();
    expect(acceptance?.envelope).toMatchObject({sourceKind:'generic_alert',taskCycleId:assigned.taskCycleId,taskPolicyRevision:'r1'});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toMatchObject({available:true,acceptanceDueAt:0,acceptanceOverdueAt:expect.any(Number)});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({emitted:1});
    const attendance=await outbox.findOne({tenantId:'tenant',eventId:assigned.eventId,eventType:'operations.ledger.action.overdue.v1'}).lean().exec();
    expect(attendance?.envelope).toMatchObject({sourceKind:'generic_alert',taskCycleId:assigned.taskCycleId,taskPolicyRevision:'r1'});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toMatchObject({available:true,dueAt:0,overdueAt:expect.any(Number)});
    await events.updateOne({tenantId:'tenant',id:assigned.eventId},{$set:{'task.dueAt':{malformed:true}}});
    expect(await domain.readCurrentStaffTask('tenant',{eventId:assigned.eventId,taskCycleId:assigned.taskCycleId,registryId:'camera'})).toEqual({available:false});
  });

  it('rechecks the exact assignee against the current canonical camera and policy before a human assignment', async () => {
    await seed('assignment-valid'); await events.updateOne({ id: 'assignment-valid' }, { $set: { registryId: 'canonical-camera', cameraId: 'display-camera' } });
    const command = { tenantId: 'tenant', eventId: 'assignment-valid', commandId: 'assign-valid', expectedVersion: 1, action: 'assign' as const,
      actorId: 'supervisor', actorRole: 'supervisor', assigneeId: 'worker', allowedCameraIds: ['canonical-camera'] };
    await domain.taskAction(command);
    expect((domain as any).staffAssigneesEligible).toHaveBeenCalledWith('tenant', ['worker'], 'canonical-camera', expect.objectContaining({ revision: 'current' }));
    expect((await events.findOne({ id: command.eventId }).lean())?.task?.assigneeId).toBe('worker');
    const eligibility = (domain as any).staffAssigneesEligible as jest.Mock; eligibility.mockClear(); eligibility.mockResolvedValue(false);
    const replay = await domain.taskAction(command) as { version: number; task?: { assigneeId?: string } };
    expect(replay).toMatchObject({ version: 2, task: { assigneeId: 'worker' } }); expect(eligibility).not.toHaveBeenCalled();
    expect(await audits.countDocuments({ commandId: command.commandId })).toBe(1); expect(await outbox.countDocuments({ eventId: command.eventId })).toBe(1);
    await expect(domain.taskAction({ ...command, assigneeId: 'different-worker' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await domain.taskAction({ ...command, allowedCameraIds: ['wrong-camera'] })).toBeNull();
    await expect(domain.taskAction({ ...command, actorRole: 'revoked-role' })).rejects.toThrow();
    await seed('assignment-denied');
    await expect(domain.taskAction({ ...command, eventId: 'assignment-denied', commandId: 'assign-denied', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
    expect((await events.findOne({ id: 'assignment-denied' }).lean())?.version).toBe(1);
    expect(await audits.countDocuments({ commandId: 'assign-denied' })).toBe(0); expect(await outbox.countDocuments({ eventId: 'assignment-denied' })).toBe(0);
  });

  it('records an acceptance deadline and reminders once per cycle without inventing an acceptance', async () => {
    const configured = { ...policy, revision: 'r1', acceptanceDueMs: 1000, reminderMs: 1000 };
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'acceptance-policy', expectedRevision: null, workflowId: 'north', name: 'North', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: configured });
    await seed('acceptance-event'); await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { registryId: 'camera', sourceEventIds: ['source'] } });
    const command = { decisionId: 'acceptance-decision', registryId: 'camera', sourceEventId: 'source', workflowId: 'north', revision: 'r1', ownerId: 'primary', backupId: 'backup' };
    const assigned = await domain.assignStaffTask('tenant', command) as { taskCycleId: string };
    expect((await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean())?.task).toMatchObject({ state: 'assigned', assigneeId: 'primary', backupId: 'backup', acceptanceReminderMs: 1000 });
    await expect(domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'early-backup', expectedVersion: 2, action: 'accept', actorId: 'backup', actorRole: 'supervisor', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_REQUIRED');
    await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { 'task.acceptanceDueAt': new Date(0), 'task.nextAcceptanceCheckAt': new Date(0) } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 1 });
    expect((await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean())?.task).toMatchObject({ state: 'assigned', assigneeId: 'primary', cycleId: assigned.taskCycleId });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'acceptance-event' })).toBe(1);
    await events.updateOne({ tenantId: 'tenant', id: 'acceptance-event' }, { $set: { 'task.nextAcceptanceCheckAt': new Date(0) } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 1 });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-reminder.v1', eventId: 'acceptance-event' })).toBe(1);
    await domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'backup-accept', expectedVersion: 4, action: 'accept', actorId: 'backup', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    const accepted = await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean();
    expect(accepted?.task).toMatchObject({ state: 'accepted', assigneeId: 'backup', primaryAssigneeId: 'primary' });
    expect(accepted?.task).not.toHaveProperty('nextAcceptanceCheckAt');
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 0 });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'acceptance-event', commandId: 'new-assignment', expectedVersion: 5, action: 'assign', actorId: 'supervisor', actorRole: 'supervisor', assigneeId: 'new-primary', allowedCameraIds: ['camera'] });
    const reassigned = await events.findOne({ tenantId: 'tenant', id: 'acceptance-event' }).lean();
    expect(reassigned?.task).toMatchObject({ state: 'assigned', assigneeId: 'new-primary', cycleId: 'new-assignment' });
    expect(reassigned?.task).not.toHaveProperty('primaryAssigneeId'); expect(reassigned?.task).not.toHaveProperty('backupId');
    expect(reassigned?.task).not.toHaveProperty('overdueAt');expect(reassigned?.task).not.toHaveProperty('acceptanceOverdueAt');
    await seed('accepted-on-time'); await events.updateOne({ tenantId: 'tenant', id: 'accepted-on-time' }, { $set: { registryId: 'camera', sourceEventIds: ['other-source'] } });
    await domain.assignStaffTask('tenant', { ...command, decisionId: 'on-time', sourceEventId: 'other-source' });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'accepted-on-time', commandId: 'primary-accept', expectedVersion: 2, action: 'accept', actorId: 'primary', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    expect((await events.findOne({ tenantId: 'tenant', id: 'accepted-on-time' }).lean())?.task).not.toHaveProperty('nextAcceptanceCheckAt');
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'accepted-on-time' })).toBe(0);
    await seed('stale-acceptance'); await events.updateOne({ tenantId: 'tenant', id: 'stale-acceptance' }, { $set: { registryId: 'camera', sourceEventIds: ['stale-source'] } });
    await domain.assignStaffTask('tenant', { ...command, decisionId: 'stale-decision', sourceEventId: 'stale-source' });
    await events.updateOne({ tenantId: 'tenant', id: 'stale-acceptance' }, { $set: { 'task.acceptanceDueAt': new Date(0), 'task.nextAcceptanceCheckAt': new Date(0) } });
    await workflows.updateOne({ tenantId: 'tenant', workflowId: 'north' }, { $set: { 'policy.revision': 'r2' } });
    expect(await domain.runAcceptanceDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.task.acceptance-overdue.v1', eventId: 'stale-acceptance' })).toBe(0);
  });

  it('assigns a uniquely correlated staff task once and preserves human transitions', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'create-workflow', expectedRevision: null, workflowId: 'north', name: 'North', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'r1' } });
    await seed('linked'); await events.updateOne({ tenantId: 'tenant', id: 'linked' }, { $set: { cameraId: 'display-camera', registryId: 'camera', sourceEventIds: ['source'] } });
    const command = { decisionId: 'decision', registryId: 'camera', sourceEventId: 'source', workflowId: 'north', revision: 'r1', ownerId: 'staff' };
    (domain as any).staffAssigneesEligible.mockResolvedValueOnce(false);
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'revoked' })).rejects.toThrow('LEDGER_TASK_ASSIGNEE_UNAVAILABLE');
    expect(await outbox.countDocuments({ eventId: 'linked' })).toBe(0);
    const assigned = await domain.assignStaffTask('tenant', command) as { eventId: string; taskCycleId: string; version: number };
    expect(assigned).toMatchObject({ eventId: 'linked', version: 2 });
    const eligibilityCalls = (domain as any).staffAssigneesEligible.mock.calls.length;
    (domain as any).staffAssigneesEligible.mockResolvedValueOnce(false);
    expect(await domain.assignStaffTask('tenant', command)).toEqual(assigned);
    expect((domain as any).staffAssigneesEligible).toHaveBeenCalledTimes(eligibilityCalls);
    (domain as any).staffAssigneesEligible.mockReset().mockResolvedValue(true);
    expect(await domain.assignStaffTask('tenant', { ...command, decisionId: 'linked-existing' })).toEqual(assigned);
    expect(await outbox.countDocuments({ eventId: 'linked', eventType: 'operations.ledger.task.transition.v1' })).toBe(1);
    expect((await outbox.findOne({ eventId: 'linked', eventType: 'operations.ledger.task.transition.v1' }).lean())?.envelope).toMatchObject({ cameraId: 'display-camera', registryId: 'camera', action: 'assign' });
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'linked', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['display-camera'] })).toBeNull();
    expect(await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: 'wrong-scope', expectedVersion: 2, action: 'accept', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['display-camera'] })).toBeNull();
    expect(await domain.getException({ tenantId: 'tenant', exceptionId: 'linked', allowedCameraIds: ['camera'] })).toMatchObject({ cameraId: 'display-camera', registryId: 'camera' });
    await expect(domain.assignStaffTask('tenant', { ...command, ownerId: 'other' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'different-owner', ownerId: 'other' })).rejects.toThrow('LEDGER_TASK_ALREADY_EXISTS');
    for (const [index, action] of (['accept', 'attend', 'resolve', 'verify'] as const).entries()) {
      await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: `human-${action}`, expectedVersion: 2 + index, action,
        actorId: action === 'verify' ? 'verifier' : 'staff', actorRole: 'supervisor', allowedCameraIds: ['camera'],
        ...(['resolve', 'verify'].includes(action) ? { evidenceRefs: { recordingId: 'recording' } } : {}) });
    }
    expect((await events.findOne({ tenantId: 'tenant', id: 'linked' }).lean())?.task?.state).toBe('verified');
    expect((await outbox.findOne({ eventId: 'linked', 'envelope.action': 'verify' }).lean())?.envelope).toMatchObject({ cameraId: 'display-camera', registryId: 'camera', action: 'verify' });
    await domain.taskAction({ tenantId: 'tenant', eventId: 'linked', commandId: 'human-reopen', expectedVersion: 6, action: 'reopen', actorId: 'staff', actorRole: 'supervisor', allowedCameraIds: ['camera'] });
    expect((await events.findOne({ tenantId: 'tenant', id: 'linked' }).lean())?.task).toMatchObject({ state: 'assigned', cycleId: 'human-reopen' });
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'stale-revision', revision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await seed('ambiguous'); await events.updateOne({ tenantId: 'tenant', id: 'ambiguous' }, { $set: { registryId: 'camera', sourceEventIds: ['source'] } });
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'another' })).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await expect(domain.assignStaffTask('tenant', { ...command, decisionId: 'foreign-camera', registryId: 'other' })).rejects.toThrow('LEDGER_STAFF_SOURCE_UNAVAILABLE');
    await expect(domain.assignStaffTask('foreign', { ...command, decisionId: 'foreign' })).rejects.toThrow();
  });

  it('freezes a named workflow per new task and preserves the legacy default', async () => {
    const north = { ...policy, revision: 'north-v1', attendanceDueMs: 2000, escalationRoleId: 'north-role', transitionRoles: Object.fromEntries(actions.map(action => [action, ['north-role']])) };
    const south = { ...policy, revision: 'south-v1', attendanceDueMs: 8000, escalationRoleId: 'south-role', transitionRoles: Object.fromEntries(actions.map(action => [action, ['south-role']])) };
    const write = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', expectedRevision: null, allowedCameraIds: ['camera', 'camera-two'], cameraIds: ['camera'] };
    const a = { ...write, workflowId: 'north', name: 'North', cameraIds: ['camera', 'camera-two'], commandId: 'north-command', policy: north };
    await domain.writeTaskPolicy(a); expect(await domain.writeTaskPolicy(a)).toMatchObject({ policy: north });
    await domain.writeTaskPolicy({ ...write, workflowId: 'south', name: 'South', commandId: 'south-command', policy: south });
    const reference = { workflowId: 'north', revision: 'north-v1', registryIds: ['camera'] };
    expect(await domain.readStaffWorkflow('tenant', reference)).toMatchObject({ revision: 'north-v1', attendanceDueMs: 2000, transitionRoles: { accept: ['north-role'] } });
    await expect(domain.readStaffWorkflow('tenant', { ...reference, revision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.readStaffWorkflow('tenant', { ...reference, registryIds: ['foreign-camera'] })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.readStaffWorkflow('foreign', reference)).rejects.toThrow();
    expect((await domain.readTaskPolicy('tenant')).policy?.revision).toBe('current');
    const choices = await domain.listTaskPolicies({ tenantId: 'tenant', actorId: 'admin', allowedCameraIds: ['camera', 'camera-two'], internalToken: 'fixture-token', limit: 10 });
    expect(choices).toMatchObject({ defaultAvailable: true, nextCursor: null, items: [{ workflowId: 'north', name: 'North' }, { workflowId: 'south', name: 'South' }] });
    const narrowed = await domain.listTaskPolicies({ tenantId: 'tenant', actorId: 'admin', allowedCameraIds: ['camera'], internalToken: 'fixture-token', limit: 10 });
    expect(narrowed.items.map(item => item.workflowId)).toEqual(['south']);
    expect(JSON.stringify(narrowed)).not.toContain('North');
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'])).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    expect(await domain.readTaskPolicy('tenant', 'north', ['camera'], undefined, true)).toEqual({ policy: north });
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'], undefined, true)).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await settings.create({ tenantId: 'foreign', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture', taskPolicy: policy });
    await expect(domain.readTaskPolicy('foreign', 'north', ['camera'])).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await seed('north-event'); await seed('south-event'); await seed('default-event');
    expect(await domain.taskAction({ tenantId: 'tenant', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['other-camera'], action: 'assign', workflowId: 'north', assigneeId: 'worker', expectedVersion: 1, commandId: 'wrong-camera' })).toBeNull();
    expect(await domain.taskAction({ tenantId: 'foreign', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['camera'], action: 'assign', workflowId: 'north', assigneeId: 'worker', expectedVersion: 1, commandId: 'wrong-tenant' })).toBeNull();
    const base = { tenantId: 'tenant', actorId: 'worker', allowedCameraIds: ['camera'], action: 'assign' as const, assigneeId: 'worker', expectedVersion: 1 };
    const n = await domain.taskAction({ ...base, eventId: 'north-event', commandId: 'assign-north', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'north-v1' });
    expect(await domain.taskAction({ ...base, eventId: 'north-event', commandId: 'assign-north', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'north-v1' })).toMatchObject({ version: 2 });
    await seed('stale-event');
    await expect(domain.taskAction({ ...base, eventId: 'stale-event', commandId: 'stale-policy', actorRole: 'north-role', workflowId: 'north', expectedPolicyRevision: 'stale' })).rejects.toThrow('LEDGER_TASK_POLICY_VERSION_CONFLICT');
    const q = await domain.taskAction({ ...base, eventId: 'south-event', commandId: 'assign-south', actorRole: 'south-role', workflowId: 'south' });
    const d = await domain.taskAction({ ...base, eventId: 'default-event', commandId: 'assign-default', actorRole: 'supervisor' });
    expect(n?.task).toMatchObject({ workflowId: 'north', policyRevision: 'north-v1' }); expect(q?.task).toMatchObject({ workflowId: 'south', policyRevision: 'south-v1' }); expect(d?.task).not.toHaveProperty('workflowId');
    expect((await events.findOne({tenantId:'tenant',id:'north-event'}).lean().exec())?.task).not.toHaveProperty('overdueAt');
    expect((await events.findOne({tenantId:'tenant',id:'south-event'}).lean().exec())?.task).not.toHaveProperty('overdueAt');
    const dueAt=(task:unknown)=>{if(!task||typeof task!=='object')throw new Error('Task unavailable');const value=Reflect.get(task,'dueAt');if(!(value instanceof Date))throw new Error('Task deadline unavailable');return value.getTime();};
    const updatedAt=(value:unknown)=>{if(value instanceof Date)return value.getTime();if(typeof value==='string'||typeof value==='number')return new Date(value).getTime();throw new Error('Task update time unavailable');};
    expect(dueAt(n!.task) - updatedAt(n!.lastUpdatedAt)).toBe(2000);
    expect(dueAt(q!.task) - updatedAt(q!.lastUpdatedAt)).toBe(8000);
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'north-event', actorId: 'worker', actorRole: 'north-role', allowedCameraIds: ['camera'] })).toMatchObject({ available: true, policyRevision: 'north-v1' });
    expect(await domain.readTaskPolicy('tenant', 'north', ['camera'], 'north-event')).toEqual({ policy: north });
    await expect(domain.readTaskPolicy('tenant', 'north', ['other-camera'], 'north-event')).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    await expect(domain.taskAction({ ...base, eventId: 'north-event', commandId: 'switch', actorRole: 'north-role', expectedVersion: 2, workflowId: 'south' })).rejects.toThrow('LEDGER_TASK_WORKFLOW_CONFLICT');
    await expect(domain.writeTaskPolicy({ ...a, commandId: 'north-change', expectedRevision: 'north-v1', policy: { ...north, revision: 'north-v2' } })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
    const scope={ tenantId: 'tenant', id: { $in: ['north-event', 'south-event'] } };
    const shape=(rows:unknown[])=>rows.map(row=>{
      const task=row&&typeof row==='object'?Reflect.get(row,'task'):null;
      if(!task||typeof task!=='object')return {taskPresent:false};
      const due=Reflect.get(task,'dueAt'),overdue=Reflect.get(task,'overdueAt'),state=Reflect.get(task,'state');
      return {taskPresent:true,assigned:state==='assigned',accepted:state==='accepted',dueDate:due instanceof Date,
        due:due instanceof Date&&Number.isFinite(due.getTime())&&due.getTime()<=new Date().getTime(),
        overdueOwn:Object.prototype.hasOwnProperty.call(task,'overdueAt'),overdueNull:overdue===null,overdueType:typeof overdue};
    });
    const before=shape(await events.find(scope).sort({id:1}).lean().exec());
    const updated=await events.updateMany(scope, { $set: { 'task.dueAt': new Date(0) } });
    const after=shape(await events.find(scope).sort({id:1}).lean().exec());
    const sweepSettings=await settings.findOne({tenantId:'tenant'}).lean().exec();
    const cursorPresent=!!sweepSettings&&Object.prototype.hasOwnProperty.call(sweepSettings,'taskDueCursor');
    const cursorCount=await settings.countDocuments({tenantId:'tenant',taskDueCursor:{$exists:true}});
    const sweep=await domain.runDueTasks({ tenantId: 'tenant', limit: 10 });
    if(sweep.scanned!==2||sweep.emitted!==2)console.error(JSON.stringify({diagnostic:'ledger_due_fixture',before,after,
      matched:updated.matchedCount,modified:updated.modifiedCount,cursorPresent,cursorCount}));
    expect(sweep).toMatchObject({ scanned: 2, emitted: 2 });
    expect((await escalations.find({ tenantId: 'tenant' }).sort({ target: 1 }).lean().exec()).map(item => item.target)).toEqual(['north-role', 'south-role']);
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'north', allowedCameraIds: ['camera'] })).toMatchObject({ items: [{ event: { id: 'north-event' } }], hasMore: false });
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'south', allowedCameraIds: ['camera'] })).toMatchObject({ items: [] });
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'north-role', workflowId: 'north', allowedCameraIds: ['other-camera'] })).toMatchObject({ items: [] });
    await seed('stale-named', { state: 'assigned', workflowId: 'north', policyRevision: 'superseded', cycleId: 'stale-cycle', dueAt: new Date(0) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 0, reconciliationPending: true });
    expect(await escalations.countDocuments({ eventId: 'stale-named' })).toBe(0);
  });

  it('continues past ten unavailable tasks across restart and revisits rows behind the cursor', async () => {
    const common = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', expectedRevision: null, allowedCameraIds: ['camera'], cameraIds: ['camera'] };
    for (const name of ['blocked', 'ready']) await domain.writeTaskPolicy({ ...common, workflowId: name, name, commandId: `create-${name}`, policy: { ...policy, revision: `${name}-v1`, escalationRoleId: `${name}-role` } });
    for (let i = 0; i < 10; i += 1) await seed(`blocked-${i}`, { state: 'assigned', workflowId: 'blocked', policyRevision: 'blocked-v1', cycleId: `cycle-${i}`, dueAt: new Date(1000) });
    await seed('ready-z', { state: 'assigned', workflowId: 'ready', policyRevision: 'ready-v1', cycleId: 'ready-cycle', dueAt: new Date(1000) });
    const roles = jest.fn().mockImplementation(async (_tenant, role) => role !== 'blocked-role');
    Object.assign(domain, { escalationRoleActive: roles });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 10, emitted: 0, skipReason: 'escalation_role_unavailable' });
    await seed('behind-cursor', { state: 'assigned', workflowId: 'ready', policyRevision: 'ready-v1', cycleId: 'late-cycle', dueAt: new Date(1000) });
    const restarted = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(restarted, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, escalationModel: escalations, workflows, escalationRoleActive: roles });
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await escalations.countDocuments({ eventId: 'ready-z' })).toBe(1);
    roles.mockResolvedValue(true);
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 10, emitted: 10 });
    expect(await escalations.countDocuments({ eventId: 'behind-cursor' })).toBe(1);
    expect(await restarted.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await outbox.countDocuments({ eventType: 'operations.ledger.action.overdue.v1' })).toBe(12);
  });
  it('fences concurrent scheduler replicas and does not advance retained settings after tenant purge', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'make-named', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'named-v1' } });
    await seed('due-once', { state: 'assigned', workflowId: 'named', policyRevision: 'named-v1', cycleId: 'cycle-once', dueAt: new Date(0) });
    const replica = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(replica, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, escalationModel: escalations, workflows, escalationRoleActive: jest.fn().mockResolvedValue(true) });
    const settled = await Promise.allSettled([domain.runDueTasks({ tenantId: 'tenant', limit: 1 }), replica.runDueTasks({ tenantId: 'tenant', limit: 1 })]);
    expect(settled.some(result => result.status === 'fulfilled')).toBe(true);
    expect(await escalations.countDocuments({ eventId: 'due-once' })).toBe(1);
    expect(await outbox.countDocuments({ eventId: 'due-once', eventType: 'operations.ledger.action.overdue.v1' })).toBe(1);
    const before = await settings.findOne({ tenantId: 'tenant' }).lean();
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
    await expect(replica.runDueTasks({ tenantId: 'tenant', limit: 1 })).rejects.toThrow();
    const after = await settings.findOne({ tenantId: 'tenant' }).lean();
    expect(after?.taskDueCursorVersion).toEqual(before?.taskDueCursorVersion);
    expect(after?.taskDueCursor).toEqual(before?.taskDueCursor);
  });
  it('does not advance the cursor when purge occurs after an overdue effect commits', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'make-named', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, revision: 'named-v1' } });
    await seed('purge-race', { state: 'assigned', workflowId: 'named', policyRevision: 'named-v1', cycleId: 'purge-cycle', dueAt: new Date(0) });
    const originalStart = connection.startSession.bind(connection);
    let started = 0;
    const spy = jest.spyOn(connection, 'startSession').mockImplementation(async () => {
      started += 1;
      if (started === 2) await connection.model(OperationsAlertTriageTenantFenceEntity.name).updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date() } });
      return originalStart();
    });
    try {
      await expect(domain.runDueTasks({ tenantId: 'tenant', limit: 1 })).rejects.toThrow('operations_ledger_tenant_purged');
      expect(await escalations.countDocuments({ eventId: 'purge-race' })).toBe(1);
      expect(await outbox.countDocuments({ eventId: 'purge-race', eventType: 'operations.ledger.action.overdue.v1' })).toBe(1);
      const retained = await settings.findOne({ tenantId: 'tenant' }).lean();
      expect(retained?.taskDueCursorVersion).toBeUndefined();
      expect(retained?.taskDueCursor).toBeUndefined();
    } finally { spy.mockRestore(); }
  });
  it('never escalates a named task through the legacy scheduler after a concurrent workflow appears', async () => {
    await domain.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'same-revision', expectedRevision: null, workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'], policy: { ...policy, escalationRoleId: 'named-role' } });
    await seed('named-due', { state: 'assigned', workflowId: 'named', policyRevision: 'current', cycleId: 'named-cycle', dueAt: new Date(0) });
    const exists = jest.spyOn(workflows, 'exists').mockReturnValueOnce({ maxTimeMS: () => ({ exec: async () => null }) } as never);
    try {
      expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 0, emitted: 0 });
      expect(await escalations.countDocuments({ eventId: 'named-due' })).toBe(0);
    } finally { exists.mockRestore(); }
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 10 })).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await escalations.findOne({ eventId: 'named-due' }).lean()).toMatchObject({ target: 'named-role', workflowId: 'named' });
  });
  it('reopens a verified named cycle with its current policy while retaining workflow identity', async () => {
    const first = { ...policy, revision: 'named-v1', transitionRoles: Object.fromEntries(actions.map(action => [action, ['old-role']])) };
    const next = { ...policy, revision: 'named-v2', attendanceDueMs: 9000, transitionRoles: Object.fromEntries(actions.map(action => [action, ['new-role']])) };
    const base = { tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', workflowId: 'named', name: 'Named', cameraIds: ['camera'], allowedCameraIds: ['camera'] };
    await domain.writeTaskPolicy({ ...base, commandId: 'create-named', expectedRevision: null, policy: first });
    await seed('closed-named', { state: 'verified', workflowId: 'named', policyRevision: 'named-v1', assigneeId: 'worker', cycleId: 'old-cycle', overdueAt: new Date(1), acceptanceOverdueAt: new Date(1), retainedNull: null });
    await domain.writeTaskPolicy({ ...base, commandId: 'update-named', expectedRevision: 'named-v1', policy: next });
    await expect(domain.writeTaskPolicy({ ...base, commandId: 'reuse-old-revision', expectedRevision: 'named-v2', policy: first })).rejects.toThrow('LEDGER_TASK_POLICY_VERSION_CONFLICT');
    expect(await domain.taskCapabilities({ tenantId: 'tenant', eventId: 'closed-named', actorId: 'worker', actorRole: 'new-role', allowedCameraIds: ['camera'] })).toMatchObject({ available: true, policyRevision: 'named-v2', workflowId: 'named', actions: [{ action: 'reopen' }] });
    await expect(domain.taskAction({ tenantId: 'tenant', eventId: 'closed-named', commandId: 'old-role-reopen', expectedVersion: 1, action: 'reopen', actorId: 'worker', actorRole: 'old-role', allowedCameraIds: ['camera'] })).rejects.toThrow('LEDGER_TASK_ACTION_FORBIDDEN');
    const reopened = await domain.taskAction({ tenantId: 'tenant', eventId: 'closed-named', commandId: 'new-role-reopen', expectedVersion: 1, action: 'reopen', actorId: 'worker', actorRole: 'new-role', allowedCameraIds: ['camera'] });
    expect(reopened?.task).toMatchObject({ state: 'assigned', workflowId: 'named', policyRevision: 'named-v2', cycleId: 'new-role-reopen' });
    const persistedReopen=(await events.findOne({tenantId:'tenant',id:'closed-named'}).lean().exec())?.task;
    expect(persistedReopen).not.toHaveProperty('overdueAt');expect(persistedReopen).not.toHaveProperty('acceptanceOverdueAt');
    expect(persistedReopen).toMatchObject({retainedNull:null});
    const task:unknown=reopened?.task,updated:unknown=reopened?.lastUpdatedAt;
    if(!task||typeof task!=='object')throw new Error('Reopened task unavailable');
    const deadline:unknown=Reflect.get(task,'dueAt');
    if(!(deadline instanceof Date))throw new Error('Reopened task deadline unavailable');
    if(!(updated instanceof Date)&&typeof updated!=='string'&&typeof updated!=='number')throw new Error('Reopened task update time unavailable');
    const updatedMs=updated instanceof Date?updated.getTime():new Date(updated).getTime();
    expect(deadline.getTime()-updatedMs).toBe(9000);
  });
  it('sweeps absent and legacy-null attendance markers once while retaining completed markers', async () => {
    await seed('legacy-null-default', { state:'assigned', cycleId:'default-null', policyRevision:'current', dueAt:new Date(0), overdueAt:null });
    await seed('marked-default', { state:'assigned', cycleId:'default-marked', policyRevision:'current', dueAt:new Date(0), overdueAt:new Date(1) });
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-default',eventType:'operations.ledger.action.overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'marked-default',eventType:'operations.ledger.action.overdue.v1'})).toBe(0);
    await domain.writeTaskPolicy({tenantId:'tenant',actorId:'admin',actorRole:'supervisor',commandId:'legacy-null-workflow',expectedRevision:null,workflowId:'named',name:'Named',cameraIds:['camera'],allowedCameraIds:['camera'],policy});
    await seed('legacy-null-named', { state:'assigned', workflowId:'named', cycleId:'named-null', policyRevision:'current', dueAt:new Date(0), overdueAt:null });
    await seed('marked-named', { state:'assigned', workflowId:'named', cycleId:'named-marked', policyRevision:'current', dueAt:new Date(0), overdueAt:new Date(1) });
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-named',eventType:'operations.ledger.action.overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'marked-named',eventType:'operations.ledger.action.overdue.v1'})).toBe(0);
  });
  it('records a legacy-null acceptance deadline once without a reminder or human transition', async () => {
    await settings.updateOne({tenantId:'tenant'},{$set:{'taskPolicy.acceptanceDueMs':1000}});
    await seed('legacy-null-acceptance', {state:'assigned',cycleId:'accept-null',policyRevision:'current',assigneeId:'worker',acceptanceDueAt:new Date(0),nextAcceptanceCheckAt:new Date(0),acceptanceOverdueAt:null,acceptanceReminderMs:null});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:1,emitted:1});
    expect(await domain.runAcceptanceDueTasks({tenantId:'tenant',limit:10})).toMatchObject({scanned:0,emitted:0});
    expect((await events.findOne({tenantId:'tenant',id:'legacy-null-acceptance'}).lean().exec())?.task).toMatchObject({state:'assigned',acceptanceOverdueAt:expect.any(Date)});
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-acceptance',eventType:'operations.ledger.task.acceptance-overdue.v1'})).toBe(1);
    expect(await outbox.countDocuments({tenantId:'tenant',eventId:'legacy-null-acceptance',eventType:'operations.ledger.task.acceptance-reminder.v1'})).toBe(0);
  });
  it('keeps legacy reviews available only on unmanaged events and fences new ownership atomically', async () => {
    await seed('managed'); await seed('unmanaged');
    const common = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], status: 'reviewing' as const };
    const result = await domain.reviewEvent({ ...common, eventId: 'managed', commandId: 'v2', expectedVersion: 1 });
    expect(result).toMatchObject({ i5Managed: true, version: 2 });
    expect(await domain.reviewEvent({ ...common, eventId: 'managed' })).toBeNull();
    expect(await domain.reviewEvent({ ...common, eventId: 'unmanaged' })).toMatchObject({ version: 2 });
    expect(await audits.countDocuments({ entityId: 'managed' })).toBe(1);
    expect(await audits.countDocuments({ entityId: 'unmanaged' })).toBe(1);
  });

  it('serializes a legacy review against a versioned ownership claim', async () => {
    await seed('race');
    const base = { tenantId: 'tenant', eventId: 'race', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    const results = await Promise.allSettled([
      domain.reviewEvent({ ...base, status: 'reviewing' }),
      domain.reviewEvent({ ...base, status: 'resolved', commandId: 'claim', expectedVersion: 1 }),
    ]);
    const event = await events.findOne({ id: 'race' }).lean();
    expect(event?.version).toBe(2);
    expect(await audits.countDocuments({ entityId: 'race' })).toBe(1);
    if (event?.i5Managed) {
      expect(event.status).toBe('resolved');
      expect(results[0]).toMatchObject({ status: 'fulfilled', value: null });
    } else {
      expect(event?.status).toBe('reviewing');
      expect(results[1]).toMatchObject({ status: 'rejected' });
    }
  });

  it('blocks all event and audit writes after the existing tenant purge fence is set', async () => {
    await seed('purged');
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).create({ _id: 'tenant', version: 1, purgedAt: new Date() });
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'purged', actorId: 'supervisor', actorRole: 'supervisor',
      allowedCameraIds: ['camera'], status: 'reviewing', commandId: 'after-purge', expectedVersion: 1 })).rejects.toThrow('operations_ledger_tenant_purged');
    expect(await audits.countDocuments({})).toBe(0);
    expect(await events.findOne({ id: 'purged' }).lean()).toMatchObject({ version: 1, status: 'open' });
  });

  it('commits one of two concurrent decisions and replays only its identical command', async () => {
    await seed('decision');
    const base = { tenantId: 'tenant', eventId: 'decision', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], expectedVersion: 1 };
    const commands = [{ ...base, commandId: 'one', status: 'reviewing' as const }, { ...base, commandId: 'two', status: 'resolved' as const }];
    const results = await Promise.allSettled(commands.map(command => domain.reviewEvent(command)));
    const winners = results.map((result, index) => ({ result, index })).filter(item => item.result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const loser = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ status: 409 });
    const winner = commands[winners[0].index];
    const saved = await events.findOne({ tenantId: 'tenant', id: 'decision' }).lean().exec();
    expect(saved).toMatchObject({ status: winner.status, version: 2 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await domain.reviewEvent(winner)).toMatchObject({ status: winner.status, version: 2 });
    await expect(domain.reviewEvent({ ...winner, status: winner.status === 'reviewing' ? 'resolved' : 'reviewing' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await domain.reviewEvent({ ...winner, allowedCameraIds: [] })).toBeNull();
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  }, 30000);

  it('aborts the event update if the audit write fails', async () => {
    await seed('rollback');
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'rollback', status: 'resolved', actorId: 'fixture-audit-failure',
      actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'rollback-command', expectedVersion: 1 })).rejects.toThrow('fixture_audit_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'rollback' }).lean().exec()).toMatchObject({ status: 'open', version: 1 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });

  it('updates a versioned policy once and rejects replacement with open cycles', async () => {
    const next = { ...policy, revision: 'next', attendanceDueMs: 120000 };
    const command = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', commandId: 'policy-command', expectedRevision: 'current', policy: next };
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await audits.countDocuments({ tenantId: 'tenant', commandId: 'policy-command' })).toBe(1);
    await seed('open-task', { state: 'accepted', cycleId: 'cycle', policyRevision: 'next', assigneeId: 'supervisor', dueAt: new Date(0) });
    await expect(domain.writeTaskPolicy({ ...command, commandId: 'next-policy', expectedRevision: 'next', policy: { ...next, revision: 'later' } })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
    expect((await settings.findOne({ tenantId: 'tenant' }).lean().exec())?.taskPolicy?.revision).toBe('next');
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  });

  it('lists only same-tenant role escalations whose event camera is explicitly visible', async () => {
    await seed('visible'); await seed('hidden');
    await events.updateOne({ tenantId: 'tenant', id: 'hidden' }, { $set: { cameraId: 'camera-other' } });
    await events.collection.insertOne({ id: 'foreign', tenantId: 'tenant-b', cameraId: 'camera', version: 1 } as any);
    for (const [tenantId, eventId] of [['tenant', 'visible'], ['tenant', 'hidden'], ['tenant-b', 'foreign']])
      await escalations.create({ id: `queue-${eventId}`, tenantId, siteId: 'site', eventId, channel: 'role', target: 'role-supervisor', status: 'pending', createdAt: new Date() });
    const result = await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: ['camera'] });
    expect(result.items.map(item => item.id)).toEqual(['queue-visible']);
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: [] })).toEqual({ items: [], hasMore: false });
  });

  it('acknowledges a scoped role escalation once and replays the original receipt', async () => {
    await seed('queue-event', { state: 'accepted', cycleId: 'cycle', policyRevision: 'current', assigneeId: 'worker', dueAt: new Date(0) });
    await escalations.create({ id: 'queue-id', tenantId: 'tenant', siteId: 'site', eventId: 'queue-event', channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue', createdAt: new Date() });
    const input = { tenantId: 'tenant', eventId: 'queue-event', escalationId: 'queue-id', roleId: 'role-supervisor', actorId: 'supervisor', commandId: 'ack-one', expectedVersion: 1, allowedCameraIds: ['camera'] };
    expect(await domain.acknowledgeRoleEscalation({ ...input, allowedCameraIds: ['other'] })).toBeNull();
    const result = await domain.acknowledgeRoleEscalation(input);
    expect(result).toEqual({ id: 'queue-id', eventId: 'queue-event', status: 'acknowledged', version: 2 });
    expect(await domain.acknowledgeRoleEscalation(input)).toEqual(result);
    await expect(domain.acknowledgeRoleEscalation({ ...input, commandId: 'ack-two', expectedVersion: 2 })).rejects.toThrow('LEDGER_ROLE_ACK_CONFLICT');
    expect(await audits.countDocuments({ tenantId: 'tenant', action: 'role-escalation.ack' })).toBe(1);
  });

  it('processes current-policy work behind more than a batch of old-policy tasks', async () => {
    for (let i = 0; i < 3; i += 1) await seed(`old-${i}`, { state: 'assigned', cycleId: `old-${i}`, policyRevision: 'old', dueAt: new Date(0) });
    await seed('current', { state: 'accepted', cycleId: 'current-cycle', policyRevision: 'current', dueAt: new Date(1) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 1, emitted: 1, reconciliationPending: true });
    expect(await events.countDocuments({ tenantId: 'tenant', id: /^old-/, version: 1, 'task.overdueAt': { $exists: false } })).toBe(3);
    expect(await events.findOne({ tenantId: 'tenant', id: 'current' }).lean().exec()).toMatchObject({ version: 2, task: { policyRevision: 'current' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant', eventType: 'operations.ledger.action.overdue.v1', direction: 'outbound' })).toBe(1);
    expect(await escalations.find({ tenantId: 'tenant', eventId: 'current' }).lean().exec()).toEqual([expect.objectContaining({ channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue' })]);
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 0, emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await escalations.countDocuments({ tenantId: 'tenant', eventId: 'current' })).toBe(1);
  });

  it('rolls back overdue state and outbox when the role escalation cannot be recorded', async () => {
    await settings.updateOne({ tenantId: 'tenant' }, { $set: { 'taskPolicy.escalationRoleId': 'fixture-failed-role' } });
    await seed('due-failure', { state: 'assigned', cycleId: 'cycle', policyRevision: 'current', dueAt: new Date(0) });
    await expect(domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).rejects.toThrow('fixture_escalation_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'due-failure' }).lean().exec()).toMatchObject({ version: 1, task: { state: 'assigned' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(0);
    expect(await escalations.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });
});
