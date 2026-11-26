let mockPrivateBridge:(command:string,body:unknown)=>Promise<unknown>=async()=>{throw new Error('fixture_bridge_uninitialized');};
jest.mock('../common/internal-tcp-client',()=>({createInternalTcpClient:()=>({send:({cmd}:{cmd:string},body:unknown)=>jest.requireActual('rxjs').from(mockPrivateBridge(cmd,body)),close:()=>undefined})}));
jest.mock('../../../operations-ledger/src/common/internal-tcp-client',()=>({createInternalTcpClient:()=>({send:({cmd}:{cmd:string},body:unknown)=>jest.requireActual('rxjs').from(mockPrivateBridge(cmd,body)),close:()=>undefined})}));
import {randomUUID} from 'node:crypto';
import {eligibleReasons,type ClosedOccurrence,type NotificationDecision} from '../notification-decisions/notification-decisions.contract';
import type {RuntimeConfiguredOutbox} from '../notification-decisions/notification-configured-outbox';
import {isDeepStrictEqual} from 'node:util';
import {policyHash,type PolicyTransaction,type CaseState} from './response-policy.contract';
import type {ResponsePolicyV2EvidenceRequest} from './response-policy-v2-evidence.owner';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync,lstatSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createConnection,type Connection} from 'mongoose';
import {of,from} from 'rxjs';
import {GenericCameraAuthorityController as AlertsCameraController} from './generic-camera-authority.controller';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';
import {GenericProducerTimeAccess} from './response-policy-v2-producer-time-access';
import {GENERIC_HTTP_TIME_CONTRACT,GENERIC_EVENT_ADMISSION_KIND} from './response-policy-v2-generic-admission';
import {CATALOG_EVENT_BINDING_KIND,CatalogEventBindingSchema} from '../notification-decisions/source-owner/catalog-event-binding';
import {isV2GenericOrdered} from './response-policy-v2-generic-capability';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from './response-policy.store';
import {GenericCameraAuthorityController as TopologyCameraController} from '../../../topology/src/domains/topology/generic-camera-authority.controller';
import {GenericCameraScopeCommandService} from '../../../topology/src/services/generic-camera-scope-command.service';
import {GenericCameraAuthorityClient} from '../../../topology/src/services/generic-camera-authority.client';
import {SitesService} from '../../../topology/src/services/sites.service';
import {IamAuthorizationClient} from '../../../topology/src/services/iam-authorization.client';
import {TopologySyncOutboxService} from '../../../topology/src/services/topology-sync-outbox.service';
import {GenericCameraScopeTenantGuardEntity,GenericCameraScopeTenantGuardSchema,GenericCameraScopeHeadEntity,GenericCameraScopeHeadSchema,GenericCameraScopeCommandEntity,GenericCameraScopeCommandSchema} from '../../../topology/src/models/generic-camera-scope.model';
import {CameraEntity as TopologyCamera,CameraSchema as TopologyCameraSchema} from '../../../topology/src/models/camera.model';
import {SiteEntity,SiteSchema} from '../../../topology/src/models/site.model';
import {AgentEntity as TopologyAgent,AgentSchema as TopologyAgentSchema} from '../../../topology/src/models/agent.model';
import {ZoneEntity as TopologyZone,ZoneSchema as TopologyZoneSchema} from '../../../topology/src/models/zone.model';
import {SyncCounterEntity,SyncCounterSchema} from '../../../topology/src/models/sync-counter.model';
import {TopologySyncEventEntity,TopologySyncEventSchema} from '../../../topology/src/models/topology-sync-event.model';
import {GENERIC_CAMERA_AUTHORITY_COMMANDS} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertTriageReceiptEntity,AlertTriageReceiptSchema} from '../models/alert-triage.model';
import {AlertPreferenceEntity,AlertPreferenceSchema,AlertPreferenceReceiptEntity,AlertPreferenceReceiptSchema} from '../models/alert-preference.model';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {CameraEntity,CameraSchema} from '../models/camera.model';
import {AgentEntity,AgentSchema} from '../models/agent.model';
import {ZoneEntity,ZoneSchema} from '../models/zone.model';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../workflow/alerts-outbox.store';
import {AlertsWorkspaceStore} from '../services/alerts-workspace.store';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {NotificationRecipientAuthority} from '../notification-decisions/notification-recipient-authority';
import {NotificationService} from '../notification.service';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {PreparedPolicyOperation} from '../notification-decisions/prepared-policy-operation';
import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {PolicyNotificationTypes} from '../notification-decisions/policy-notification-types';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {ResponsePolicyGenericLedgerFactOwner} from './response-policy-generic-ledger-fact.owner';
import {ResponsePolicyGenericTaskClosureOwner} from './response-policy-generic-task-closure.owner';
import {ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import {AlertsOutboxStore} from '../workflow/alerts-outbox.store';
import {ResponsePolicyStaffOutboxDispatcher} from './response-policy-staff-outbox-dispatcher';
import {AppService} from '../app.service';
import {AlertsMediaOwnerService} from '../services/media-owner.service';
import {AlertMediaUploadGrantService} from '../uploads/alert-media-upload-grant.service';
import {AlertMediaUploadGrantEntity,AlertMediaUploadGrantSchema} from '../uploads/alert-media-upload-grant.model';
import {AlertTypesService} from '../services/alert-types.service';
import {ResponsePolicySourceOwner} from './response-policy-source.owner';
import {MongoResponsePolicyCatalog,MongoResponsePolicyStore} from './response-policy.store';
import {ResponsePolicyOwner} from './response-policy.owner';
import {SOURCE_CONTROL_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from '../notification-decisions/notification-pending-owner';
import {OperationsLedgerDomainService} from '../../../operations-ledger/src/domain/operations-ledger-domain.service';
import {OperationsLedgerService} from '../../../operations-ledger/src/operations-ledger.service';
import {OperationsLedgerCommandController} from '../../../operations-ledger/src/operations-ledger-command.controller';
import {OperationsLedgerEventEntity,OperationsLedgerEventSchema} from '../../../operations-ledger/src/models/operations-ledger-event.model';
import {OperationsLedgerOutboxEventEntity,OperationsLedgerOutboxEventSchema} from '../../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import {OperationsLedgerSettingsEntity,OperationsLedgerSettingsSchema} from '../../../operations-ledger/src/models/operations-ledger-settings.model';
import {OperationsAuditLogEntity,OperationsAuditLogSchema} from '../../../operations-ledger/src/models/operations-audit-log.model';
import {OperationsEscalationEntity,OperationsEscalationSchema} from '../../../operations-ledger/src/models/operations-escalation.model';
import {OperationsObservationEntity,OperationsObservationSchema} from '../../../operations-ledger/src/models/operations-observation.model';
import {OperationsTaskWorkflowEntity,OperationsTaskWorkflowSchema} from '../../../operations-ledger/src/models/operations-task-workflow.model';
import {OperationsAlertTriageTenantFenceEntity,OperationsAlertTriageTenantFenceSchema} from '../../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';
import {OperationsAlertTriageTransitionEntity,OperationsAlertTriageTransitionSchema} from '../../../operations-ledger/src/models/operations-alert-triage-transition.model';
import {GenericLedgerOpeningController,GenericLedgerFactController} from './generic-ledger-opening.controller';
import {AlertsLedgerFactsService} from '../services/alerts-ledger-facts.service';
import {LedgerFactDispatcher} from '../../../operations-ledger/src/services/ledger-fact-dispatcher';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {policy as policyFixture} from './response-policy.test-fixtures';
import {sourceCausalActionId,SOURCE_FACT_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';

// Cloud-only coupled fixture; the private bridge invokes real owner controllers and rejects unknown commands.
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
const suffix=randomUUID().replaceAll('-','');
const alertsName=`veyviz_initial_alerts_${suffix}`,topologyName=`veyviz_initial_topology_${suffix}`,ledgerName=`veyviz_initial_ledger_${suffix}`;
describe('generic Initial effects through real owners',()=>{
  let alerts:Connection,topology:Connection,ledger:Connection;
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    alerts=await createConnection(uri,{dbName:alertsName}).asPromise();topology=await createConnection(uri,{dbName:topologyName}).asPromise();ledger=await createConnection(uri,{dbName:ledgerName}).asPromise();
    await alerts.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await alerts.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await alerts.model(AlertEntity.name,AlertSchema).init();
    await alerts.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await alerts.model(AlertTypeEntity.name,AlertTypeSchema).init();
    await alerts.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await alerts.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await alerts.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await alerts.model(AlertTriageReceiptEntity.name,AlertTriageReceiptSchema).init();
    await alerts.model(AlertPreferenceEntity.name,AlertPreferenceSchema).init();
    await alerts.model(AlertPreferenceReceiptEntity.name,AlertPreferenceReceiptSchema).init();
    await alerts.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await alerts.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    await alerts.model(CameraEntity.name,CameraSchema).init();
    await alerts.model(AgentEntity.name,AgentSchema).init();
    await alerts.model(ZoneEntity.name,ZoneSchema).init();
    await alerts.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
    await alerts.model(AlertMediaUploadGrantEntity.name,AlertMediaUploadGrantSchema).init();
    await topology.model(GenericCameraScopeTenantGuardEntity.name,GenericCameraScopeTenantGuardSchema).init();
    await topology.model(GenericCameraScopeHeadEntity.name,GenericCameraScopeHeadSchema).init();
    await topology.model(GenericCameraScopeCommandEntity.name,GenericCameraScopeCommandSchema).init();
    await topology.model(TopologyCamera.name,TopologyCameraSchema).init();
    await topology.model(SiteEntity.name,SiteSchema).init();
    await topology.model(TopologyAgent.name,TopologyAgentSchema).init();
    await topology.model(TopologyZone.name,TopologyZoneSchema).init();
    await topology.model(SyncCounterEntity.name,SyncCounterSchema).init();
    await topology.model(TopologySyncEventEntity.name,TopologySyncEventSchema).init();
    await ledger.model(OperationsLedgerEventEntity.name,OperationsLedgerEventSchema).init();
    await ledger.model(OperationsLedgerOutboxEventEntity.name,OperationsLedgerOutboxEventSchema).init();
    await ledger.model(OperationsLedgerSettingsEntity.name,OperationsLedgerSettingsSchema).init();
    await ledger.model(OperationsAuditLogEntity.name,OperationsAuditLogSchema).init();
    await ledger.model(OperationsEscalationEntity.name,OperationsEscalationSchema).init();
    await ledger.model(OperationsObservationEntity.name,OperationsObservationSchema).init();
    await ledger.model(OperationsTaskWorkflowEntity.name,OperationsTaskWorkflowSchema).init();
    await ledger.model(OperationsAlertTriageTenantFenceEntity.name,OperationsAlertTriageTenantFenceSchema).init();
    await ledger.model(OperationsAlertTriageTransitionEntity.name,OperationsAlertTriageTransitionSchema).init();
  },60000);
  afterAll(async()=>{
    for(const [connection,name,prefix] of [[alerts,alertsName,'veyviz_initial_alerts_'],[topology,topologyName,'veyviz_initial_topology_'],[ledger,ledgerName,'veyviz_initial_ledger_']] as const)if(connection){
      try{if(connection.name!==name||!name.startsWith(prefix)||!new RegExp(`^${prefix}[a-f0-9]{32}$`).test(name))throw new Error('foreign fixture database');
        await connection.getClient().db(name).dropDatabase();}finally{await connection.close();}}
  },60000);
  beforeEach(async()=>{for(const [connection,name,prefix] of [[alerts,alertsName,'veyviz_initial_alerts_'],[topology,topologyName,'veyviz_initial_topology_'],[ledger,ledgerName,'veyviz_initial_ledger_']] as const){
    if(connection.name!==name||!new RegExp(`^${prefix}[a-f0-9]{32}$`).test(name))throw new Error('foreign fixture database');
    for(const model of Object.values(connection.models))await model.deleteMany({});}});
  it.each([[false,'custom-a','custom-b','unrestricted'],[true,'custom-a','custom-b','unrestricted'],[true,'custom-c','custom-d','unrestricted'],[true,'custom-a','custom-b','within'],[true,'custom-c','custom-d','after_at_least']] as const)('publishes and evaluates two custom points through real owners, then delivers and verifies one task (ordered=%s, %s, %s, timing=%s)',async (ordered,firstType,secondType,timing)=>{
    const envKeys=['INTERNAL_SERVICE_TOKEN','INTERNAL_SERVICE_TOKEN_FILE','LEDGER_FACT_INTERNAL_TOKEN_FILE','IAM_INTERNAL_SERVICE_TOKEN','IAM_SERVICE_TLS_ENABLED',
      'OPERATIONS_LEDGER_SERVICE_TLS_ENABLED','ALERTS_SERVICE_TLS_ENABLED','RESPONSE_POLICY_STAFF_DISPATCH_ENABLED','LEDGER_FACT_RESERVATIONS_ENABLED','GCS_ALERTS_BUCKET'] as const;
    const previous=Object.fromEntries(envKeys.map(key=>[key,process.env[key]])),tokenDir=mkdtempSync(join(tmpdir(),'veyviz-coupled-token-')),tokenPath=join(tokenDir,'token');
    writeFileSync(tokenPath,'fixture-ledger-token',{mode:0o600});process.env.INTERNAL_SERVICE_TOKEN='fixture-internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE=tokenPath;process.env.IAM_INTERNAL_SERVICE_TOKEN='fixture-iam-token';process.env.IAM_SERVICE_TLS_ENABLED='true';
    process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED='true';process.env.ALERTS_SERVICE_TLS_ENABLED='true';process.env.RESPONSE_POLICY_STAFF_DISPATCH_ENABLED='true';process.env.LEDGER_FACT_RESERVATIONS_ENABLED='true';
    process.env.GCS_ALERTS_BUCKET='fixture-alerts-bucket';
    const tenantId='tenant-a',siteId='site-a',agentId='agent-a',registryId='camera-a';let closeOwners:()=>Promise<void>=async()=>undefined,restoreCorrelation:()=>void=()=>undefined;
    try{
      await topology.model(SiteEntity.name).collection.insertOne({tenantId,id:siteId});
      await topology.model(TopologyAgent.name).collection.insertOne({tenantId,id:agentId,siteId});
      await topology.model(TopologyCamera.name).collection.insertOne({tenantId,id:registryId,cameraId:registryId,siteId,agentId,name:'Fixture camera',permitted:true});
      const cameras=topology.model<TopologyCamera>(TopologyCamera.name),sites=topology.model<SiteEntity>(SiteEntity.name),agents=topology.model<TopologyAgent>(TopologyAgent.name),zones=topology.model<TopologyZone>(TopologyZone.name),counters=topology.model<SyncCounterEntity>(SyncCounterEntity.name);
      const topologyOutbox=new TopologySyncOutboxService(topology.model<TopologySyncEventEntity>(TopologySyncEventEntity.name),counters,agents);
      const commandOwner=new GenericCameraScopeCommandService(topology.model<GenericCameraScopeTenantGuardEntity>(GenericCameraScopeTenantGuardEntity.name),topology.model<GenericCameraScopeHeadEntity>(GenericCameraScopeHeadEntity.name),
        topology.model<GenericCameraScopeCommandEntity>(GenericCameraScopeCommandEntity.name),cameras,sites,agents,zones,counters,topologyOutbox);
      const sitesOwner=new SitesService(sites,agents,cameras,zones,topologyOutbox),iam=new IamAuthorizationClient(),remote=new GenericCameraAuthorityClient();
      jest.spyOn(iam,'hasPolicyConfigurePermission').mockResolvedValue(true); // Explicit IAM fixture boundary.
      const topologyController=new TopologyCameraController(commandOwner,sitesOwner,iam,remote);
      const projection=new GenericCameraScopeProjection(alerts),alertsController=new AlertsCameraController(alerts,projection);
      Reflect.set(alertsController,'client',{send:({cmd}:{cmd:string},body:unknown)=>{
        if(cmd!==GENERIC_CAMERA_AUTHORITY_COMMANDS.read)throw new Error('fixture_unknown_topology_command');return from(topologyController.read(body));},close:()=>undefined});
      Reflect.set(remote,'client',{send:({cmd}:{cmd:string},body:unknown)=>{
        if(cmd===GENERIC_CAMERA_AUTHORITY_COMMANDS.block)return from(alertsController.block(body));
        if(cmd===GENERIC_CAMERA_AUTHORITY_COMMANDS.confirm)return from(alertsController.confirm(body));throw new Error('fixture_unknown_alerts_command');},close:()=>undefined});
      await alerts.model(CameraEntity.name).create({tenantId,id:registryId,cameraId:registryId,siteId,agentId,name:'Fixture camera',rtspUrl:'rtsp://fixture.invalid/stream'});
      await alerts.model(AgentEntity.name).create({tenantId,id:agentId,siteId,name:'Fixture agent',lastSeen:Date.now()});
      for(const key of [firstType,secondType,'selected-response'])await alerts.model(AlertTypeEntity.name).create({tenantId,id:`type-${key}`,key,label:key,
        category:'operational',defaultSeverity:'medium',enabled:true,scope:{cameraIds:[registryId]},notifications:{email:['fixture@example.invalid']}});
      const routing=new NotificationRoutingService(alerts.model(NotificationRoutingEntity.name) as never,alerts.model(AlertTypeEntity.name) as never);
      await routing.setSettings(tenantId,{recipients:[{id:'recipient',channel:'email',contact:'fixture@example.invalid',label:'Fixture'}]});
      await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'recipient-user',consent:'opted_in',subscriptions:{groupOpen:false,eventTypes:[]},expectedRevision:1,commandId:'bind'},'operator');
      const session=await alerts.startSession();try{await session.withTransaction(async()=>{await touchActiveAlertsTenant(alerts,session,tenantId);
        await alerts.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
        const drain={version:1,tenantId,prepareId:'prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:Date.now()-1000};
        await alerts.model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,
          throughJournalRevision:0,prepareId:'prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
          {tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'prepare',data:drain}],{session,ordered:true});
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
      await alerts.model(RESPONSE_POLICY_MODEL).collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
      const topologyScope=new ResponsePolicyTopologyScope();
      Reflect.set(topologyScope,'client',{send:({cmd}:{cmd:string},body:any)=>{
        if(cmd===GENERIC_CAMERA_AUTHORITY_COMMANDS.enroll)return from(topologyController.enroll(body));
        if(cmd==='cameras.list')return from(sitesOwner.assertActiveCamera(body.query.cameraRef,body.tenantId).then(camera=>({data:[camera]})));
        throw new Error('fixture_unknown_topology_command');},close:()=>undefined});
      const recipientAuthority=new NotificationRecipientAuthority(routing);Reflect.set(recipientAuthority,'client',{send:()=>of({data:[registryId]}),close:()=>undefined});
      const jobs=alerts.model<DeliveryJobEntity>(DeliveryJobEntity.name),delivery=new DeliveryOutboxService(jobs as never,alerts.model(DeliveryAttemptEntity.name) as never);
      Reflect.set(delivery,'requestDrain',()=>undefined);
      const smtpConfig:Record<string,string>={ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture-user',SMTP_FROM:'fixture@example.invalid'};
      const renderer=new NotificationService({get:(key:string)=>smtpConfig[key]} as never,delivery,routing),operations=new PreparedPolicyOperation(alerts),types=new PolicyNotificationTypes(alerts,topologyScope);
      const send=jest.fn(async()=>({messageId:'fixture-provider'}));Reflect.set(renderer,'mailer',{sendMail:send});
      const producerTime=new GenericProducerTimeOwner(alerts),producerAccess=new GenericProducerTimeAccess(async(_owner,_command,_tenant,body)=>({data:[body.principalType==='user'?'alerts.response_policies.configure':'alerts.ingest.write']}),async(tenant,clientId)=>({data:{tenantId:tenant,clientId,adminStatus:'active'}}));
      const runtime=new NotificationRuntime(alerts,routing,recipientAuthority,delivery,renderer,jobs,true,operations,types,undefined,false,false,false,true,projection,producerTime,ordered);
      const sourceOwner=new ResponsePolicySourceOwner(alerts,topologyScope,undefined,{supportsAlertType:()=>!!runtime.v2GenericPointCapability()});
      const workspace=new AlertsWorkspaceStore(alerts.model(AlertTriageGenerationEntity.name) as never,alerts.model(AlertIncidentEntity.name) as never,alerts.model(AlertTriageReceiptEntity.name) as never,
        alerts.model(AlertPreferenceEntity.name) as never,alerts.model(AlertPreferenceReceiptEntity.name) as never,alerts.model(ALERTS_OUTBOX_MODEL) as never);
      const journal=new AlertsIncidentJournalService(alerts.model(AlertsIncidentJournalEntity.name) as never,alerts.model(AlertsIncidentJournalCursorEntity.name) as never);
      // Controlled object-storage boundary; reservation, verification and consume remain the real Alerts owner.
      const objectStorage={resolveUploadObjectReference:jest.fn(input=>({...input,owner:'alerts',bucketName:'fixture-alerts-bucket'})),
        createLegacyStoredObjectUpload:jest.fn(async(_reference,input)=>({url:'https://fixture.invalid/upload',method:'PUT',headers:{},exp:input.expiresAt})),
        inspectStoredObjectUpload:jest.fn(async()=>({version:'fixture-generation',sizeBytes:3,md5Base64:'kAFQmDzST7DWlj99KOF/cg==',contentType:'image/jpeg',timeCreated:new Date().toISOString()}))};
      const mediaUploads=new AlertMediaUploadGrantService(alerts.model<AlertMediaUploadGrantEntity>(AlertMediaUploadGrantEntity.name),alerts.model<AlertEntity>(AlertEntity.name),objectStorage as never,workspace);
      const mediaOwner=new AlertsMediaOwnerService(mediaUploads);
      const openingOwner=new ResponsePolicyV2GenericLedgerOpening(alerts,workspace,runtime.healthSourceOwner()!,projection,mediaOwner),factOwner=new ResponsePolicyGenericLedgerFactOwner(alerts,workspace,journal,openingOwner),closureOwner=new ResponsePolicyGenericTaskClosureOwner(alerts);
      const admission=new ResponsePolicyRuntimeAdmission(alerts,true,sourceOwner,true,undefined,undefined,()=>false,()=>undefined,()=>runtime.v2GenericPointCapability(),()=>runtime.v2GenericInitialEffectsCapability(),()=>runtime.v2GenericOrderedCapability(),producerTime);
      const alertsOutbox=new AlertsOutboxStore(alerts.model(ALERTS_OUTBOX_MODEL) as never),alertTypes=new AlertTypesService(alerts.model(AlertTypeEntity.name) as never);
      const app=new AppService(alerts.model(AlertEntity.name) as never,alerts.model(CameraEntity.name) as never,alerts.model(ZoneEntity.name) as never,alerts.model(AgentEntity.name) as never,
        alertTypes,{isEnabled:()=>false} as never,renderer,{} as never,alertsOutbox,alerts.model(AlertIncidentEntity.name) as never,journal,undefined,
        alerts.model(AlertTriageGenerationEntity.name) as never,runtime,workspace,mediaUploads);
      const staff=new ResponsePolicyStaffOutboxDispatcher(alertsOutbox,app,alerts,admission,runtime,openingOwner,closureOwner);
      const unsupported=new Proxy({},{get(){throw new Error('fixture_unused_ledger_model');}}) as never;
      const ledgerDomain=new OperationsLedgerDomainService(ledger.model(OperationsLedgerSettingsEntity.name) as never,unsupported,unsupported,
        ledger.model(OperationsLedgerOutboxEventEntity.name) as never,unsupported,ledger.model(OperationsObservationEntity.name) as never,
        unsupported,unsupported,unsupported,unsupported,unsupported,unsupported,unsupported,ledger.model(OperationsLedgerEventEntity.name) as never,
        ledger.model(OperationsEscalationEntity.name) as never,unsupported,unsupported,unsupported,ledger.model(OperationsAuditLogEntity.name) as never,
        unsupported,ledger.model(OperationsTaskWorkflowEntity.name) as never);
      // IAM responses are the explicit fixture boundary; Ledger and Alerts operations below are actual owner handlers.
      Reflect.set(ledgerDomain,'staffAssigneesEligible',jest.fn().mockResolvedValue(true));Reflect.set(ledgerDomain,'escalationRoleActive',jest.fn().mockResolvedValue(true));
      const ledgerService=new OperationsLedgerService(ledgerDomain),ledgerController=new OperationsLedgerCommandController(ledgerService,undefined as never);
      const factAuthority=new AlertsLedgerFactsService(app,journal,workspace),openingController=new GenericLedgerOpeningController(openingOwner,factAuthority),factController=new GenericLedgerFactController(factOwner,factAuthority);
      const factDispatcher=new LedgerFactDispatcher(ledger.model(OperationsLedgerOutboxEventEntity.name) as never,ledger.model(OperationsAlertTriageTransitionEntity.name) as never);
      closeOwners=async()=>{await factDispatcher.onModuleDestroy();mediaUploads.onModuleDestroy();staff.onModuleDestroy();runtime.onModuleDestroy();delivery.onModuleDestroy();recipientAuthority.onModuleDestroy();
        const appClient=Reflect.get(app,'topologyClient');if(appClient&&typeof appClient.close==='function')await appClient.close();alertsController.onModuleDestroy();remote.onModuleDestroy();await sitesOwner.onModuleDestroy();};
      mockPrivateBridge=async(command,raw)=>{
        const payload=raw as {tenantId:string;body?:any;query?:any;internalToken?:string};
        if(command==='cameras.list')return {data:[await sitesOwner.assertActiveCamera(payload.query?.cameraRef,payload.tenantId)]};
        if(command==='sites.list')return {data:await sites.find({tenantId}).lean().exec()};
        if(command==='tenancy.tenant.recording_write_authorize')return {allowed:true,state:'ACTIVE',authorizedUntil:Date.now()+15000};
        if(command===GENERIC_CAMERA_AUTHORITY_COMMANDS.enroll)return topologyController.enroll(raw);
        if(command===GENERIC_CAMERA_AUTHORITY_COMMANDS.read)return topologyController.read(raw);
        if(command==='alerts.ledger.generic-task.opening.resolve.v1')return openingController.resolve(raw);
        if(command==='alerts.ledger.generic-fact.accept.v1')return factController.accept(raw);
        if(command==='operations.ledger.staff-workflow.read.v1')return ledgerController.staffWorkflow(raw);
        if(command==='operations.ledger.staff-task.assign.v2')return ledgerController.staffTaskAssignV2(raw);
        if(command==='operations.ledger.staff-task.assignment.read.v1')return ledgerController.staffTaskAssignmentRead(raw);
        if(command==='operations.ledger.staff-task.current.read.v1')return ledgerController.staffTaskCurrentRead(raw);
        if(command==='iam.staff-enabled.read.v1')return {available:true,items:(payload.body?.ids??[]).map((id:string)=>({id,enabled:true}))};
        if(command==='iam.permissions.resolve')return {data:['iam.bindings.read','operations.rules.write','alerts.response_policies.configure','operations.ledger.read','operations.events.review']};
        if(command==='iam.task-roles.resolve.v1')return {activeRoleIds:['supervisor'],matchedRoleIds:['supervisor']};
        throw new Error(`fixture_unknown_private_command:${command}`);
      };
      const actions=['assign','accept','attend','resolve','verify','reopen'];
      const workflow={revision:'r1',attendanceDueMs:60000,escalationRoleId:'supervisor',transitionRoles:Object.fromEntries(actions.map(action=>[action,['supervisor']])),
        evidenceKinds:Object.fromEntries(actions.map(action=>[action,['snapshotObjectId']]))};
      await ledger.model(OperationsLedgerSettingsEntity.name).create({tenantId,enabled:true,enabledSiteIds:[],rulePacks:[],updatedBy:'fixture',taskPolicy:workflow});
      await ledgerDomain.writeTaskPolicy({tenantId,actorId:'operator',actorRole:'supervisor',commandId:'workflow-create',expectedRevision:null,workflowId:'workflow',name:'Fixture workflow',
        cameraIds:[registryId],allowedCameraIds:[registryId],policy:workflow});
      const provider=Reflect.get(runtime,'providerExecution'),routes=Reflect.get(provider,'recipients');topologyScope.bindNotificationRoutes(routes);
      staff.onModuleInit();runtime.installGenericInitialEffects(staff,openingOwner,factOwner,closureOwner);
      const selections=await Promise.all([firstType,secondType].map(key=>alertTypes.resolveCatalogSelection(tenantId,key,{cameraId:registryId,siteId,agentId,floorId:agentId})));
      if(!selections[0]||!selections[1])throw new Error('fixture_catalog_selection_unavailable');
      const {windowMs:unused,...legacy}=policyFixture();void unused;
      const cameraScope={tenantId,registryId,siteId,cameraId:registryId,agentId};
      const configured=ResponsePolicyV2Schema.parse({...legacy,tenantId,policyId:'custom-policy',revision:1,state:'published',schemaVersion:'responsePolicyV2',clear:'manual',
        effectiveFrom:Date.now()-(ordered?180000:1000),location:{kind:'camera',id:registryId,siteId,revision:`camera-scope:${ruleEpisodeHash(cameraScope)}`},
        selectors:selections.map((selection,index)=>({id:index?'b':'a',kind:'alert_type',sourceId:index?secondType:firstType,sourceRevision:selection!.revision,domainClass:'operational',registryIds:[registryId]})),
        followUp:{workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true},
        notifications:{mode:'alert_type_defaults',responseTypeKey:'selected-response',occasions:['initial']},
        stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:ordered?'sequence':'all',timing:timing==='unrestricted'?{kind:'unrestricted'}:{kind:timing,durationMs:timing==='within'?180000:60000},children:[{kind:'occurrence',selectorId:'a'},{kind:'occurrence',selectorId:'b'}]}}}]});
      const policyOwner=new ResponsePolicyOwner(new MongoResponsePolicyStore(alerts),new MongoResponsePolicyCatalog(alerts),topologyScope,admission,sourceOwner,undefined,undefined,producerTime,projection,producerAccess,()=>isV2GenericOrdered(runtime.v2GenericOrderedCapability(),alerts));
      if(ordered)runtime.installGenericOrdered(policyOwner,producerAccess,projection);
      if(ordered){expect(await admission.currentV2(tenantId,configured,undefined,new Set([registryId]))).toBe(false);const body={registryId,clientId:'mock-service-client',expectedRevision:0,enabled:true,assumptions:{version:GENERIC_HTTP_TIME_CONTRACT,configId:'fixture-contract',configRevision:'r1',unit:'unix_epoch_milliseconds',precisionMs:1,clockErrorMs:10,maxFutureSkewMs:20,maxAdmissionAgeMs:180000}};
        const deniedAccess=new GenericProducerTimeAccess(async()=>({data:[]}),async(tenant,clientId)=>({data:{tenantId:tenant,clientId,adminStatus:'active'}}));
        const deniedOwner=new ResponsePolicyOwner(new MongoResponsePolicyStore(alerts),new MongoResponsePolicyCatalog(alerts),topologyScope,admission,sourceOwner,undefined,undefined,producerTime,projection,deniedAccess);
        const request={tenantId,internalToken:'fixture-internal-token',actorId:'operator',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId],body};
        await expect(deniedOwner.saveProducerTime(request)).rejects.toThrow();expect(await alerts.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId,kind:'i3.generic-producer-time-head'})).toBe(0);
        await expect(policyOwner.saveProducerTime(request)).resolves.toMatchObject({data:{revision:1,enabled:true},orderedRuntimeAvailable:true});}

      await expect(policyOwner.save({tenantId,internalToken:'fixture-internal-token',actorId:'operator',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId],
        policy:configured,expectedRevision:0,commandId:'policy-save'})).resolves.toMatchObject({data:{revision:1}});
      expect(await alerts.model(RESPONSE_POLICY_MODEL).findOne({tenantId,kind:'i3.generic-camera-scope','data.registryId':registryId}).lean().exec()).toMatchObject({data:{state:'confirmed',enabled:true}});
      factDispatcher.onModuleInit();const captured:Array<{id:string;objectKey:string;input:{id:string;cameraId:string;siteId:string;agentId:string;ts:number;type:string;snapshotUpload:{uploadGrantId:string};payload:Record<string,unknown>}}>=[];
      const source=Reflect.get(runtime,'v2Source'),records=alerts.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
      const restarted=ordered?new ResponsePolicyV2SourceEnrollment(alerts,runtime.healthSourceOwner()!,Date.now,Reflect.get(source,'evaluator'),Reflect.get(source,'camera')):undefined;
      let retainedReceipt:{key:string;data:unknown}|undefined,retainedCaseId:string|undefined;
      // Diagnostic wrappers retain the real owner calls and return values; only guard booleans leave the fixture.
      const evaluator=Reflect.get(source,'evaluator'),evidenceOwner=Reflect.get(evaluator,'v2EvidenceOwner');
      const originalReader=Reflect.get(evidenceOwner,'readCurrent'),originalEvent=Reflect.get(evidenceOwner,'currentEvent');
      const observedReads:unknown[]=[],observedEvents:boolean[]=[];
      Reflect.set(evidenceOwner,'readCurrent',async(...args:unknown[])=>{const result=await Reflect.apply(originalReader,evidenceOwner,args);observedReads.push(result);return result;});
      const hasCurrentEvent=typeof originalEvent==='function';
      if(hasCurrentEvent)Reflect.set(evidenceOwner,'currentEvent',async(...args:unknown[])=>{const result=await Reflect.apply(originalEvent,evidenceOwner,args);observedEvents.push(result===true);return result;});
      const originalAfter=evidenceOwner.currentAfterTransitionInSession.bind(evidenceOwner);
      Reflect.set(evidenceOwner,'currentAfterTransitionInSession',async(tx:PolicyTransaction,capability:Readonly<object>,request:ResponsePolicyV2EvidenceRequest,after:CaseState)=>{
        const readStart=observedReads.length,eventStart=observedEvents.length;
        const result=await originalAfter(tx,capability,request,after);
        if(!result){try{const issued=Reflect.get(evidenceOwner,'issued').get(capability),persisted=await tx.get('case',request.caseId),head=await tx.get('head','head'),revision=await tx.get('revision',String(request.policy.revision));
          console.error('C1_OWNER_DIAGNOSTIC',JSON.stringify({persistedMatches:!!persisted&&policyHash(persisted)===policyHash(after),headEnabled:Reflect.get(head??{},'enabled')===true,
            revisionMatches:!!revision&&policyHash(revision)===policyHash(request.policy),leaseCurrent:!!issued&&issued.cut.validUntil>Date.now(),
            readCount:observedReads.length-readStart,latestReadPresent:observedReads.length>readStart&&!!observedReads.at(-1),readsEqual:readStart>0&&observedReads.length>readStart&&isDeepStrictEqual(observedReads[readStart-1],observedReads.at(-1)),
            hasCurrentEvent,eventCalled:observedEvents.length>eventStart,eventPassed:observedEvents.length>eventStart&&observedEvents.at(-1)===true}));
          }catch{console.error('C1_OWNER_DIAGNOSTIC',JSON.stringify({diagnosticReadFailed:true}));}}
        return result;
      });
      const prepareBranches:Array<{source:number;actionable:number;branch:string}>=[];
      const actualDelivery=Reflect.get(Reflect.get(runtime,'decisions'),'delivery'),current=Reflect.get(actualDelivery,'current');
      const originalPrepare=Reflect.get(actualDelivery,'prepareIntent'),originalEnqueue=Reflect.get(actualDelivery,'enqueueIntentInSession');
      const originalConsume=Reflect.get(current,'consumeAdmission'),originalGuardedEnqueue=Reflect.get(delivery,'enqueueI4IntentInSession');
      expect(typeof originalPrepare).toBe('function');expect(typeof originalEnqueue).toBe('function');expect(typeof originalConsume).toBe('function');expect(typeof originalGuardedEnqueue).toBe('function');
      type Correlation={key:string;native:object;entered:boolean;returned:boolean;threw:boolean;consumeEntered:boolean;consumeReturned:boolean;consumeThrew:boolean;guardEntered:boolean;guardReturned:boolean;guardThrew:boolean;inputVersion2:boolean;jobId?:string};
      const preparedEntries=new WeakMap<object,Correlation>(),nativeEntries=new WeakMap<object,Correlation>(),entries:Correlation[]=[];
      const prepareHook=async(request:Parameters<RuntimeConfiguredOutbox['prepareIntent']>[0])=>{
        const selected=eligibleReasons(request.cut,request.decision.recipient,Date.now()),entry={source:selected.filter(reason=>'sourceActionable' in reason).length,
          actionable:selected.filter(reason=>'actionable' in reason).length,branch:'threw'};prepareBranches.push(entry);
        const value=await Reflect.apply(originalPrepare,actualDelivery,[request]);const prepared=Reflect.get(actualDelivery,'configured')?.get(value);
        entry.branch=prepared?(prepared.source?'source':prepared.input?'policy':'unknown'):'base';
        if(prepared?.input&&value&&typeof value==='object'&&prepared.native&&typeof prepared.native==='object'){
          const row:Correlation={key:request.decision.key,native:prepared.native,entered:false,returned:false,threw:false,consumeEntered:false,consumeReturned:false,consumeThrew:false,guardEntered:false,guardReturned:false,guardThrew:false,inputVersion2:false};
          entries.push(row);preparedEntries.set(value,row);nativeEntries.set(prepared.native,row);
        }return value;
      };
      const enqueueHook=async(...args:unknown[])=>{const request=args[0],token=request&&typeof request==='object'?Reflect.get(request,'prepared'):undefined;
        const row=token&&typeof token==='object'?preparedEntries.get(token):undefined,decision=request&&typeof request==='object'?Reflect.get(request,'decision'):undefined;
        const same=!!row&&!!decision&&Reflect.get(decision,'key')===row.key;if(same)row.entered=true;
        try{const result=await Reflect.apply(originalEnqueue,actualDelivery,args);if(same)row.returned=true;return result;}catch(error){if(same)row.threw=true;throw error;}};
      const consumeHook=async(...args:unknown[])=>{const token=args[0],row=token&&typeof token==='object'?nativeEntries.get(token):undefined,same=!!row&&args[2]===row.key;
        if(same)row.consumeEntered=true;try{const result=await Reflect.apply(originalConsume,current,args);if(same)row.consumeReturned=true;return result;}catch(error){if(same)row.consumeThrew=true;throw error;}};
      const guardedHook=async(...args:unknown[])=>{const input=args[0],key=input&&typeof input==='object'?Reflect.get(input,'sourceId'):undefined,matches=entries.filter(item=>item.key===key),row=matches.length===1?matches[0]:undefined;
        if(row){row.guardEntered=true;const payload=input&&typeof input==='object'?Reflect.get(input,'payload'):undefined,decision=payload&&typeof payload==='object'?Reflect.get(payload,'notificationDecision'):undefined;row.inputVersion2=!!decision&&typeof decision==='object'&&Reflect.get(decision,'policyExecutionVersion')===2;}try{const result=await Reflect.apply(originalGuardedEnqueue,delivery,args);if(row){row.guardReturned=true;if(result&&typeof result==='object')row.jobId=String(Reflect.get(result,'_id'));}return result;}catch(error){if(row)row.guardThrew=true;throw error;}};
      Reflect.set(actualDelivery,'prepareIntent',prepareHook);Reflect.set(actualDelivery,'enqueueIntentInSession',enqueueHook);Reflect.set(current,'consumeAdmission',consumeHook);Reflect.set(delivery,'enqueueI4IntentInSession',guardedHook);
      restoreCorrelation=()=>{Reflect.set(actualDelivery,'prepareIntent',originalPrepare);Reflect.set(actualDelivery,'enqueueIntentInSession',originalEnqueue);Reflect.set(current,'consumeAdmission',originalConsume);Reflect.set(delivery,'enqueueI4IntentInSession',originalGuardedEnqueue);};
      expect(Reflect.get(actualDelivery,'prepareIntent')).toBe(prepareHook);expect(Reflect.get(actualDelivery,'enqueueIntentInSession')).toBe(enqueueHook);
      expect(Reflect.get(current,'consumeAdmission')).toBe(consumeHook);expect(Reflect.get(delivery,'enqueueI4IntentInSession')).toBe(guardedHook);
      const runtimeOutcomes:Array<{status:string;reason:string}>=[];
      const safeDiagnostic=(value:unknown)=>typeof value==='string'&&/^(?:notification_[a-z_]+|resolved|held|queued|sending|submitted|delivered|read|retrying|test_only|failed|unknown|suppressed|pending|complete|accepted|returned|executing)$/.test(value)?value:'other';
      for(const [index,type] of [firstType,secondType].entries()){
        const id=`fixture-event-${index}`;
        const grant=await mediaUploads.issue(tenantId,{alertId:id,kind:'snapshot',camera:{id:registryId},contentType:'image/jpeg'});
        if(!grant.objectKey)throw new Error('fixture_upload_owner_reference_unavailable');
        const input={id,cameraId:registryId,siteId,agentId,ts:Date.now()-(ordered?(index===0?120200:100):0),type,snapshotUpload:{uploadGrantId:grant.uploadGrantId},payload:{}};
        const cameraAdmission=await app.preflightAlertIngestCamera(tenantId,input,ruleEpisodeHash(input));
        await app.create(input,tenantId,undefined,'external',undefined,{...cameraAdmission,principalType:'client',principalId:'mock-service-client'});
        expect(await alerts.model(AlertMediaUploadGrantEntity.name).findOne({tenantId,id:grant.uploadGrantId}).lean().exec()).toMatchObject({status:'consumed',alertId:id,cameraId:registryId});
        captured.push({id:input.id,input,objectKey:grant.objectKey});
        const eventId=input.id;
        const causalActionId=sourceCausalActionId(tenantId,registryId,eventId),row=await records.findOne({tenantId,kind:SOURCE_FACT_KIND,'data.fact.causalActionId':causalActionId,'data.fact.edge':'exact_type'}).lean().exec();
        if(!row?.data?.fact?.id)throw new Error('fixture_committed_source_unavailable');const eventsBefore=observedEvents.length;
        if(ordered){const receipt=await records.findOne({tenantId,kind:GENERIC_EVENT_ADMISSION_KIND,key:row?.data?.fact?.id}).lean().exec();expect(receipt?.data?.admission).toMatchObject({assurance:'bounded',configId:'fixture-contract',configRevision:index===0?'r1':'r2'});if(index===0){if(!receipt)throw new Error('fixture_ordered_receipt_unavailable');retainedReceipt={key:receipt.key,data:structuredClone(receipt.data)};}}

        await (ordered&&index===1?restarted!:source).recoverPending(tenantId,ruleEpisodeHash([row.data.fact.id,configured.policyId]));
        expect(observedEvents.length).toBe(eventsBefore+1);expect(observedEvents.at(-1)).toBe(true);
        const runtimeResult=await runtime.process({version:1,tenantId,causalActionId,kind:'source_event',triggerEventId:eventId,registryIds:[registryId]});
        runtimeOutcomes.push({status:safeDiagnostic(Reflect.get(runtimeResult,'status')),reason:safeDiagnostic(Reflect.get(runtimeResult,'reason'))});
        if(index===0){await staff.dispatchDue();await delivery.processDueJobs(new Date());expect(send).not.toHaveBeenCalled();
          expect(await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'})).toBe(0);
          if(ordered){const state=await records.findOne({tenantId,policyId:configured.policyId,kind:'case'}).lean().exec();if(!state)throw new Error('fixture_ordered_case_unavailable');
            retainedCaseId=state.key;expect(state.data.v2.acceptedFacts).toHaveLength(1);expect(state.data.v2.committedStages).toEqual({});
            const assumptions={version:GENERIC_HTTP_TIME_CONTRACT,configId:'fixture-contract',configRevision:'r1',unit:'unix_epoch_milliseconds',precisionMs:1,clockErrorMs:10,maxFutureSkewMs:20,maxAdmissionAgeMs:180000};
            const request={tenantId,internalToken:'fixture-internal-token',actorId:'operator',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId]};
            await expect(policyOwner.saveProducerTime({...request,body:{registryId,clientId:'mock-service-client',expectedRevision:1,enabled:false,assumptions}})).resolves.toMatchObject({data:{revision:2,enabled:false}});
            const disabledId='fixture-event-disabled',grant=await mediaUploads.issue(tenantId,{alertId:disabledId,kind:'snapshot',camera:{id:registryId},contentType:'image/jpeg'});
            const disabledInput={id:disabledId,cameraId:registryId,siteId,agentId,ts:Date.now()-50,type:secondType,snapshotUpload:{uploadGrantId:grant.uploadGrantId},payload:{}};
            const disabledCamera=await app.preflightAlertIngestCamera(tenantId,disabledInput,ruleEpisodeHash(disabledInput));
            await app.create(disabledInput,tenantId,undefined,'external',undefined,{...disabledCamera,principalType:'client',principalId:'mock-service-client'});
            const disabledCausal=sourceCausalActionId(tenantId,registryId,disabledId),disabledFact=await records.findOne({tenantId,kind:SOURCE_FACT_KIND,'data.fact.causalActionId':disabledCausal,'data.fact.edge':'exact_type'}).lean().exec();
            if(!disabledFact?.data?.fact?.id)throw new Error('fixture_disabled_source_unavailable');
            expect((await records.findOne({tenantId,kind:GENERIC_EVENT_ADMISSION_KIND,key:disabledFact.data.fact.id}).lean().exec())?.data?.admission).toMatchObject({assurance:'unverified'});
            await source.recoverPending(tenantId,ruleEpisodeHash([disabledFact.data.fact.id,configured.policyId]));
            expect((await records.findOne({tenantId,policyId:configured.policyId,kind:'case',key:retainedCaseId}).lean().exec())?.data.v2.committedStages).toEqual({});
            expect(await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'})).toBe(0);expect(send).not.toHaveBeenCalled();
            const next={...assumptions,configRevision:'r2'};
            await expect(policyOwner.saveProducerTime({...request,body:{registryId,clientId:'mock-service-client',expectedRevision:2,enabled:true,assumptions:next}})).resolves.toMatchObject({data:{revision:3,enabled:true}});}}


      }
      if(ordered){expect(captured[1].input.ts-captured[0].input.ts).toBeGreaterThan(60000);const state=await records.findOne({tenantId,policyId:configured.policyId,kind:'case',key:retainedCaseId}).lean().exec();
        expect(state?.data.v2.acceptedFacts).toHaveLength(3);if(!retainedReceipt)throw new Error('fixture_ordered_receipt_unavailable');
        expect((await records.findOne({tenantId,kind:GENERIC_EVENT_ADMISSION_KIND,key:retainedReceipt.key}).lean().exec())?.data).toEqual(retainedReceipt.data);}
      if(ordered){const enqueued=entries.filter(row=>row.guardReturned);expect(enqueued).toHaveLength(1);const id=enqueued[0].jobId;if(!id)throw new Error('fixture_policy_job_identity_unavailable');
        const before=await jobs.findById(id).lean().exec();if(!before)throw new Error('fixture_policy_job_identity_unavailable');
        const assumptions={version:GENERIC_HTTP_TIME_CONTRACT,configId:'fixture-contract',configRevision:'r2',unit:'unix_epoch_milliseconds',precisionMs:1,clockErrorMs:10,maxFutureSkewMs:20,maxAdmissionAgeMs:180000};
        await policyOwner.saveProducerTime({tenantId,internalToken:'fixture-internal-token',actorId:'operator',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId],
          body:{registryId,clientId:'mock-service-client',expectedRevision:3,enabled:false,assumptions}});
        const after=await jobs.findById(id).lean().exec();expect(after).toMatchObject({tenantId,sourceId:before.sourceId,i4Reference:before.i4Reference,payload:before.payload});
      }
      const scopeRow=await records.findOne({tenantId,kind:'i3.generic-camera-scope','data.registryId':registryId}).lean().exec();
      if(!scopeRow?.data?.generation)throw new Error('fixture_camera_scope_unavailable');
      const nextBlock={version:1 as const,tenantId,commandId:'fixture-revocation',requestHash:'d'.repeat(64),cohortDigest:'e'.repeat(64),
        members:[{registryId,generation:scopeRow.data.generation+1}]};
      let entered!:()=>void,release!:()=>void;const paused=new Promise<void>(resolve=>{entered=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
      const attempts=alerts.model(DeliveryAttemptEntity.name),originalCreate=attempts.create.bind(attempts);
      const spy=jest.spyOn(attempts,'create').mockImplementationOnce((async(...args:unknown[])=>{
        const result=await Reflect.apply(originalCreate,attempts,args);entered();await resume;return result;
      }) as never);
      let deliveryProcessed:number|undefined,selectedJobId:string|undefined;
      const delivering=delivery.processDueJobs(new Date()).then(result=>{deliveryProcessed=result.processed;return result;});
      let pauseTimer:ReturnType<typeof setTimeout>|undefined;
      try{
        await Promise.race([paused,new Promise<never>((_,reject)=>{pauseTimer=setTimeout(()=>reject(new Error('fixture_attempt_not_reached')),20000);})]);
        const admitted=entries.filter(row=>row.guardReturned);expect(admitted).toHaveLength(1);
        expect(admitted[0]).toMatchObject({entered:true,returned:true,consumeEntered:true,consumeReturned:true,guardEntered:true,guardReturned:true,inputVersion2:true});
        selectedJobId=admitted[0].jobId;if(!selectedJobId)throw new Error('fixture_policy_job_identity_unavailable');
        expect(await jobs.findById(selectedJobId).lean().exec()).toMatchObject({tenantId,payload:{notificationDecision:{policyExecutionVersion:2}}});
        const session=await alerts.startSession();try{
          await expect(session.withTransaction(()=>projection.blockInSession(session,nextBlock))).rejects.toThrow('generic_camera_scope_unavailable');
        }finally{await session.endSession();}
        expect(send).not.toHaveBeenCalled();
      }catch(error){if(error instanceof Error&&error.message==='fixture_attempt_not_reached'){try{
        const jobRows=await jobs.find({tenantId}).select({status:1,i4Execution:1}).limit(21).lean().exec();
        const attemptRows=await attempts.find({tenantId}).select({status:1}).limit(21).lean().exec();
        const decisionRows=await records.find({tenantId,kind:{$in:['i4.intent','i4.decision']}}).select({kind:1,data:1}).limit(21).lean().exec();
        const taskCount=await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'});
        console.error('GENERIC_ATTEMPT_DIAGNOSTIC',JSON.stringify({runtimeOutcomes,deliveryProcessed:deliveryProcessed??null,taskPresent:taskCount>0,
          jobs:jobRows.map(row=>({status:safeDiagnostic(row.status),execution:safeDiagnostic(Reflect.get(row.i4Execution??{},'state'))})),
          attempts:attemptRows.map(row=>safeDiagnostic(row.status)),decisions:decisionRows.map(row=>({kind:row.kind==='i4.intent'?'intent':'decision',
            status:safeDiagnostic(Reflect.get(row.data??{},'status')),reason:safeDiagnostic(Reflect.get(row.data??{},'reason'))})),overflow:jobRows.length>20||attemptRows.length>20||decisionRows.length>20}));
      }catch{console.error('GENERIC_ATTEMPT_DIAGNOSTIC',JSON.stringify({diagnosticReadFailed:true}));}}throw error;
      }finally{if(pauseTimer)clearTimeout(pauseTimer);release();spy.mockRestore();await delivering;}
      expect(send).toHaveBeenCalledTimes(1);
      const selectedPolicyJob=selectedJobId?await jobs.findOne({_id:selectedJobId,tenantId}).lean().exec():null;
      if(!selectedPolicyJob){try{const jobRows=await jobs.find({tenantId}).limit(21).lean().exec(),attemptRows=await attempts.find({tenantId}).limit(21).lean().exec();
        const linked=await Promise.all(jobRows.map(async job=>{const decision=await records.findOne({tenantId,kind:'i4.decision','data.key':job.sourceId}).lean().exec();
          const data=decision?.data as NotificationDecision|undefined;const intent=data?await records.findOne({tenantId,kind:'i4.intent','data.trigger.causalActionId':{$exists:true},'data.decisionKeys':data.key}).lean().exec():null;
          const cut=intent?.data?.cut as ClosedOccurrence|undefined,selected=cut&&data?eligibleReasons(cut,data.recipient,Date.now()):[];
          return {decisionFound:!!data,attemptLinked:attemptRows.some(attempt=>attempt.deliveryJobId===String(job._id)),
            marker:Reflect.get(Reflect.get(job.payload??{},'notificationDecision')??{},'policyExecutionVersion')===2?'v2':'other',
            source:selected.filter(reason=>'sourceActionable' in reason).length,actionable:selected.filter(reason=>'actionable' in reason).length};}));
        console.error('GENERIC_SEND_LINK_DIAGNOSTIC',JSON.stringify({runtimeOutcomes,prepareBranches,linked,correlations:entries.map(row=>({entered:row.entered,returned:row.returned,threw:row.threw,consumeEntered:row.consumeEntered,consumeReturned:row.consumeReturned,consumeThrew:row.consumeThrew,guardEntered:row.guardEntered,guardReturned:row.guardReturned,guardThrew:row.guardThrew,attemptedJobMatched:!!row.jobId&&attemptRows.some(attempt=>attempt.deliveryJobId===row.jobId)})),overflow:jobRows.length>20||attemptRows.length>20}));
      }catch{console.error('GENERIC_SEND_LINK_DIAGNOSTIC',JSON.stringify({diagnosticReadFailed:true}));}}
      expect(selectedPolicyJob).toMatchObject({i4Execution:{state:'returned',outcome:'accepted'}});
      expect(selectedPolicyJob?.payload).toBeUndefined();
      expect(await attempts.countDocuments({tenantId,provider:'smtp'})).toBe(1);
      expect(await attempts.countDocuments({tenantId,provider:'smtp',deliveryJobId:selectedJobId})).toBe(1);
      const marker=selectedPolicyJob?.i4Execution;
      expect(await records.findOne({tenantId,kind:'i4.generic-provider-operation',key:marker?.operationId}).lean().exec()).toMatchObject({
        data:{state:'committed',status:'complete',operation:{inputHash:marker?.inputHash},providerExecution:{phase:'returned',outcome:'accepted',binding:{jobId:selectedJobId}}}});
      let task:any;
      for(let attempt=0;attempt<50;attempt++){
        await staff.dispatchDue();await factDispatcher.dispatchOne();
        task=await ledger.model(OperationsLedgerEventEntity.name).findOne({tenantId,sourceKind:'generic_alert'}).lean().exec();
        if(task?.task?.cycleId)break;await new Promise(resolve=>setTimeout(resolve,20));
      }
      if(!task?.task?.cycleId)throw new Error('fixture_real_staff_assignment_unavailable');
      const openingScope={tenantId,incidentId:task.genericSource.incidentId,sourceActionableId:task.genericSource.sourceActionableId,allowedCameraIds:[registryId]};
      const row=await records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:CATALOG_EVENT_BINDING_KIND,key:openingScope.sourceActionableId}).lean().exec();
      const catalog=CatalogEventBindingSchema.parse(row?.data);
      const routing=await workspace.transaction(tenantId,session=>openingOwner.resolveRoutingSourceInSession(session,openingScope));
      expect(routing.source).toEqual({tenantId,siteId,registryId,principalId:'mock-service-client',
        alertTypeKey:catalog.catalogKey,alertTypeRevision:catalog.catalogSemanticRevision});
      expect(await openingOwner.resolve(openingScope)).toEqual(routing.result);
      expect(await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'})).toBe(1);
      const sameAdmission=await app.preflightAlertIngestCamera(tenantId,captured[1].input,ruleEpisodeHash(captured[1].input));
      await app.create(captured[1].input,tenantId,undefined,'external',undefined,{...sameAdmission,principalType:'client',principalId:'mock-service-client'});
      await staff.dispatchDue();await delivery.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
      expect(await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'})).toBe(1);
      const evidence=task.evidenceRefs?.snapshotObjectId;
      if(typeof evidence!=='string'||!evidence)throw new Error('fixture_committed_generic_evidence_unavailable');
      expect(evidence).toBe(captured.find(item=>item.id===task.genericSource.openingAlertId)?.objectKey);
      for(const action of ['accept','attend','resolve','verify'] as const){
        const result=await ledgerDomain.taskAction({tenantId,eventId:task.id,commandId:`fixture-${action}`,expectedVersion:task.version,action,
          actorId:action==='verify'?'verifier':'staff',actorRole:'supervisor',allowedCameraIds:[registryId],...(['resolve','verify'].includes(action)?{evidenceRefs:{snapshotObjectId:evidence}}:{})});
        if(!result)throw new Error('fixture_staff_transition_unavailable');task=result;
      }
      for(let attempt=0;attempt<50;attempt++){await factDispatcher.dispatchOne();await staff.dispatchDue();
        const closed=await records.findOne({tenantId,policyId:configured.policyId,kind:'case','data.status':'closed'}).lean().exec();if(closed)break;
        await new Promise(resolve=>setTimeout(resolve,20));}
      expect(await records.countDocuments({tenantId,policyId:configured.policyId,kind:'case','data.status':'closed'})).toBe(1);
      const verified=await ledger.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name).findOne({tenantId,eventId:task.id,'envelope.commandId':'fixture-verify'}).lean().exec();
      if(!verified?.idempotencyKey)throw new Error('fixture_verify_fact_unavailable');
      const restartedClosure=new ResponsePolicyGenericTaskClosureOwner(alerts);
      await restartedClosure.process({version:1,tenantId,factId:verified.idempotencyKey});
      expect(await records.countDocuments({tenantId,policyId:configured.policyId,kind:'case','data.status':'closed'})).toBe(1);
      const oldCycle=task.task.cycleId;
      const reopened=await ledgerDomain.taskAction({tenantId,eventId:task.id,commandId:'fixture-reopen',expectedVersion:task.version,action:'reopen',
        actorId:'staff',actorRole:'supervisor',allowedCameraIds:[registryId]});
      const reopenedTask=reopened?.task;
      if(!reopenedTask||typeof reopenedTask!=='object'||!('cycleId' in reopenedTask))throw new Error('fixture_reopen_unavailable');
      const reopenedCycle=reopenedTask.cycleId;
      if(typeof reopenedCycle!=='string'||!reopenedCycle)throw new Error('fixture_reopen_unavailable');
      expect(reopenedCycle).not.toBe(oldCycle);
      expect(await ledgerDomain.readCurrentStaffTask(tenantId,{eventId:task.id,taskCycleId:oldCycle,registryId})).toEqual({available:false});
      expect(await ledgerDomain.readCurrentStaffTask(tenantId,{eventId:task.id,taskCycleId:reopenedCycle,registryId})).toMatchObject({available:true,taskCycleId:reopenedCycle});
      for(let attempt=0;attempt<50;attempt++){
        await factDispatcher.dispatchOne();await staff.dispatchDue();
        const fact=await ledger.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name).findOne({tenantId,eventId:task.id,'envelope.commandId':'fixture-reopen'}).lean().exec();
        if(fact?.ledgerFactDelivery?.state==='accepted')break;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      expect(await ledger.model<OperationsLedgerOutboxEventEntity>(OperationsLedgerOutboxEventEntity.name).findOne({tenantId,eventId:task.id,'envelope.commandId':'fixture-reopen'}).lean().exec()).toMatchObject({ledgerFactDelivery:{state:'accepted'}});
      expect(await ledger.model(OperationsLedgerEventEntity.name).countDocuments({tenantId,sourceKind:'generic_alert'})).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
      const blockSession=await alerts.startSession();try{
        const ack=await blockSession.withTransaction(()=>projection.blockInSession(blockSession,nextBlock));
        expect(ack?.members).toEqual([expect.objectContaining({registryId,state:'blocked'})]);
      }finally{await blockSession.endSession();}
    }finally{
      restoreCorrelation();await closeOwners();
      for(const key of envKeys)if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];
      if(!tokenDir.startsWith(join(tmpdir(),'veyviz-coupled-token-'))||lstatSync(tokenDir).isSymbolicLink()||!lstatSync(tokenPath).isFile()||lstatSync(tokenPath).isSymbolicLink())throw new Error('fixture_token_cleanup_refused');
      unlinkSync(tokenPath);rmdirSync(tokenDir);
    }
  },180000);
});
