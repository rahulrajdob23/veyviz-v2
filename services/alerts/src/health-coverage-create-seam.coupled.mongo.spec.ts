import {measurementWorkCanonical} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {milestone as policyMilestone,policy as fixturePolicy} from './response-policy/response-policy.test-fixtures';
import {policyCatalogFenceScope} from './response-policy/response-policy.store';
import {workHeadKey} from './notification-decisions/alerts-work-current-projection';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-decisions/notification-pending-owner';
import {ConfigService} from '@nestjs/config';
import {DeliveryJobEntity,DeliveryJobSchema} from './models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from './models/delivery-attempt.model';
import {DeliveryOutboxService} from './services/delivery-outbox.service';
import {NotificationRecipientAuthority} from './notification-decisions/notification-recipient-authority';
import {NotificationRuntime} from './notification-decisions/notification-runtime';
import {NotificationService} from './notification.service';
import {touchActiveAlertsTenant} from './notification-decisions/alerts-tenant-fence';
import {createHash} from 'node:crypto';
import {NotificationRoutingEntity,NotificationRoutingSchema} from './models/notification-routing.model';
import {NotificationRoutingService} from './services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy/response-policy.store';
import {MongoNotificationDecisionStore} from './notification-decisions/notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions/notification-decisions.service';
import {NotificationActionableAuthority} from './notification-decisions/notification-actionable-authority';
import {MongoNotificationSourceOwner} from './notification-decisions/source-owner/notification-source-owner';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND} from './notification-decisions/source-owner/notification-source-owner.contract';
import {ConfiguredActionIntake} from './notification-decisions/configured-action-intake';
import {ConfiguredActionJoin} from './notification-decisions/configured-action-join';
import { AlertsWorkspaceStore } from './services/alerts-workspace.store';
import { AlertsLedgerFactsService } from './services/alerts-ledger-facts.service';
import { AlertsTriageService } from './services/alerts-triage.service';
// Cloud Build isolated transactional Mongo only; no provider effects or staging database access.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { from, of } from 'rxjs';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertTypeEntity, AlertTypeSchema } from './models/alert-type.model';
import { CameraEntity, CameraSchema } from './models/camera.model';
import { ZoneEntity, ZoneSchema } from './models/zone.model';
import { AgentEntity, AgentSchema } from './models/agent.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';
import { AlertsIncidentJournalEntity, AlertsIncidentJournalSchema, AlertsIncidentJournalCursorEntity, AlertsIncidentJournalCursorSchema } from './models/alerts-incident-journal.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from './models/alerts-incident-change.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from './models/alert-triage.model';
import { LedgerFactDispatcher } from '../../operations-ledger/src/services/ledger-fact-dispatcher';
import { AlertsTriageProjectionService } from '../../operations-ledger/src/alerts-triage-projection.service';
import { OperationsLedgerService } from '../../operations-ledger/src/operations-ledger.service';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from '../../operations-ledger/src/models/operations-alert-triage-transition.model';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore, AlertsWorkflowOutboxSchema } from './workflow/alerts-outbox.store';
import { AlertsIncidentJournalService } from './services/alerts-incident-journal.service';
import { AlertsIncidentChangesService } from './services/alerts-incident-changes.service';
import { AlertTypesService } from './services/alert-types.service';
import { RuleEpisodeOpenSchema, ruleEpisodeEventId, ruleEpisodeHash } from './dto/rule-episode.dto';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('I1 canonical camera episode owner isolation', () => {
  const dbName = `i1_episode_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection, owner: AppService;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const notify = jest.fn().mockResolvedValue(undefined);
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const opening = (registryId = 'registry-a', tenantId = 'tenant-a') => RuleEpisodeOpenSchema.parse({
    tenantId, registryId, ruleId: 'shared-rule', episodeId: `ep-camera-${registryId}`, cameraId: `display-${registryId}`,
    siteId: 'site-a', ruleRevisionId: 'original-revision', ruleHash: 'original-hash', calibrationVersion: 1,
    geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision', geometryHash: 'geometry-hash',
    alertTypeKey: 'i1-fixture', openedAt: new Date(Date.now() - 5000).toISOString(), sourceEventId: `open-${registryId}`,
    measurementBindingIds: ['count'], measuredEvidence: { occupancy: 10 },
  });
  const observation = (input: ReturnType<typeof opening>, registryId: string | undefined = input.registryId) => ({
    tenantId: input.tenantId, ruleId: input.ruleId, episodeId: input.episodeId,
    ...(registryId === undefined ? {} : { registryId }), sourceEventId: `observe-${input.registryId}`,
    occurredAt: new Date(Date.parse(input.openedAt) + 1000).toISOString(), measuredEvidence: { occupancy: 12 },
  });
  const closing = (input: ReturnType<typeof opening>) => ({ tenantId: input.tenantId,
    registryId: input.registryId, ruleId: input.ruleId, episodeId: input.episodeId,
    closedAt: new Date(Date.parse(input.openedAt) + 2000).toISOString(), reason: 'condition_cleared' as const,
    sourceEventId: `close-${input.registryId}` });
  const makeOwner = () => Object.assign(Object.create(AppService.prototype), {
    alertModel: model(AlertEntity.name), incidentModel: model(AlertIncidentEntity.name),
    triageGenerationModel: model(AlertTriageGenerationEntity.name), cameraModel: model(CameraEntity.name),
    zoneModel: model(ZoneEntity.name), agentModel: model(AgentEntity.name),
    alertTypes: new AlertTypesService(model(AlertTypeEntity.name) as never),
    incidentJournal: new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never),
    incidentChanges: new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,
      model(AlertsIncidentChangeCursorEntity.name) as never, model(AlertEntity.name) as never),
    alertsOutbox: new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never),
    topologyClient: { send: (pattern: { cmd: string }, payload: { tenantId: string }) => of({ tenantId: payload.tenantId,
      items: pattern.cmd === 'cameras.registry' ? ['registry-a', 'registry-b'].map(id => ({ id,
        tenantId: payload.tenantId, cameraId: `display-${id}`, agentId: 'floor-a', siteId: 'site-a', name: id, permitted: true })) :
        pattern.cmd === 'sites.list' ? [{ id: 'site-a', tenantId: payload.tenantId, name: 'Site' }] :
          pattern.cmd === 'agents.list' ? [{ id: 'floor-a', tenantId: payload.tenantId, siteId: 'site-a', name: 'Floor' }] : [] }) },
    notifier: { notify }, storage: { isEnabled: () => false }, watchlistEvents: {}, redis: null,
    signedUrlCache: new Map(), logger: { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() },
  }) as AppService;

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('I1 requires transactional Mongo');
    connection.model(DeliveryJobEntity.name,DeliveryJobSchema);
    connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema);
    connection.model(AlertEntity.name, AlertSchema);
    connection.model(AlertTypeEntity.name, AlertTypeSchema);
    connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema);
    connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
    connection.model(CameraEntity.name, CameraSchema);
    connection.model(ZoneEntity.name, ZoneSchema);
    connection.model(AgentEntity.name, AgentSchema);
    connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
    connection.model(AlertsIncidentJournalEntity.name, AlertsIncidentJournalSchema);
    connection.model(AlertsIncidentJournalCursorEntity.name, AlertsIncidentJournalCursorSchema);
    connection.model(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
    connection.model(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
    connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema);
    connection.model(AlertTriageReceiptEntity.name, AlertTriageReceiptSchema);
    connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    connection.model(OperationsAlertTriageTransitionEntity.name, OperationsAlertTriageTransitionSchema);
    connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    await Promise.all(Object.values(connection.models).map(value => value.init()));
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-i1-fixture';
  }, 30000);
  beforeEach(async () => {
    notify.mockClear();
    await Promise.all(Object.values(connection.models).map(value => value.deleteMany({})));
    await connection.collection('alerts_daily').deleteMany({});
    await model(AlertTypeEntity.name).create(['tenant-a', 'tenant-b'].map(tenantId => ({ tenantId,
      key: 'i1-fixture', label: 'I1 fixture', category: 'suspicious', defaultSeverity: 'high', enabled: true })));
    owner = makeOwner();
  });
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (connection) {
      if (connection.name !== dbName || !/^i1_episode_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase(); await connection.close();
    }
  });

  // This proves only the AppService transaction seam with a synthetic capture port.
  it.each(['changed','aba'] as const)('rolls back the whole create when the fenced approval %s before commit',async variant=>{
    const records=model(RESPONSE_POLICY_MODEL),scope={tenantId:'tenant-a',policyId:'health-seam',kind:'approval',key:'head'};
    await records.create({...scope,data:{revision:1,maintenance:'none'}});
    const capture=jest.fn(async(session:any)=>{await records.create([{...scope,kind:'fixture-source',key:'one',data:{captured:true}}],{session});return {status:'captured' as const,trigger:{}};});
    Object.assign(owner,{notificationSourceCapture:{captureInSession:capture,captureUnlinkedInSession:jest.fn(),process:jest.fn(),classifyReplay:jest.fn(),completeLegacyAdmission:jest.fn()}});
    let first=true,calls=0;
    const admit=async(session:any)=>{calls++;const head=await records.findOne(scope).session(session).lean().exec();
      if(first){first=false;await records.updateOne(scope,{$set:{data:{revision:2,maintenance:'suppress'}}});if(variant==='aba')await records.updateOne(scope,{$set:{data:{revision:3,maintenance:'none'}}});}
      if(head?.data?.revision!==1)throw new Error('health_approval_changed');
      await records.updateOne({...scope,'data.revision':1},{$inc:{fence:1}},{session});
    };
    await expect(owner.create({id:`health-${variant}`,cameraId:'registry-a',type:'i1-fixture',ts:Date.now(),payload:{}},'tenant-a',undefined,undefined,admit)).rejects.toThrow();
    expect(calls).toBeGreaterThan(0);expect(await model(AlertEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model(AlertIncidentEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);expect(await records.countDocuments({...scope,kind:'fixture-source'})).toBe(0);
    expect(await model(AlertsIncidentJournalEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);expect(await model(ALERTS_OUTBOX_MODEL).countDocuments({tenantId:'tenant-a'})).toBe(0);
  });
  it('runs the admission in the insert and duplicate transactions without a second SOURCE write',async()=>{
    const records=model(RESPONSE_POLICY_MODEL),scope={tenantId:'tenant-a',policyId:'health-seam',kind:'approval',key:'head'};
    await records.create({...scope,data:{revision:1,maintenance:'none'}});
    const capture=jest.fn(async(session:any)=>{await records.create([{...scope,kind:'fixture-source',key:'one',data:{captured:true}}],{session});return {status:'captured' as const,trigger:{}};});
    Object.assign(owner,{notificationSourceCapture:{captureInSession:capture,captureUnlinkedInSession:jest.fn(),process:jest.fn().mockResolvedValue(undefined),classifyReplay:jest.fn(),completeLegacyAdmission:jest.fn()}});
    const admit=jest.fn(async(session:any,existing?:AlertEntity)=>{expect(session.inTransaction()).toBe(true);
      if(existing)expect(await records.findOne({...scope,kind:'fixture-source',key:'one'}).session(session).lean().exec()).toBeTruthy();
      const result=await records.updateOne({...scope,'data.revision':1},{$inc:{fence:1}},{session});if(result.matchedCount!==1)throw new Error('health_approval_changed');});
    const dto={id:'health-one',cameraId:'registry-a',type:'i1-fixture',ts:Date.now(),payload:{}};
    const first=await owner.create(dto,'tenant-a',undefined,undefined,admit),second=await owner.create(dto,'tenant-a',undefined,undefined,admit);
    expect(first.id).toBe('health-one');expect(second.id).toBe(first.id);expect(admit).toHaveBeenCalledTimes(2);expect(capture).toHaveBeenCalledTimes(1);
    expect(await model(AlertEntity.name).countDocuments({tenantId:'tenant-a',id:'health-one'})).toBe(1);expect(await records.countDocuments({...scope,kind:'fixture-source'})).toBe(1);
  });
});
