// Actual Alerts models/journal allocator/SOURCE owner; observation provider, policy installer and routing contacts are test boundaries.
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection,type ClientSession} from 'mongoose';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema,type AlertTypeDocument} from '../models/alert-type.model';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {NotificationRoutingEntity,NotificationRoutingSchema,type NotificationRoutingDocument} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {policy as policyFixture,T0,externalFact} from '../response-policy/response-policy.test-fixtures';
import type {VerifiedInput} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,SOURCE_FACT_KIND,SourceFactRecordSchema} from './source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {NotificationActionableAuthority} from './notification-actionable-authority';
import {NotificationDecisionsService} from './notification-decisions.service';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {ExternalPolicyFactAdapter} from './external-policy-evidence';
import {ExternalPolicyEvidenceOwner} from './external-policy-evidence-owner';

const uri=(()=>{const value=process.env.ALERTS_INTEGRATION_MONGO_URI;if(!value||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');return value;})();
describe('I3 real retained SOURCE never upgrades unverified breach/coverage-loss evidence',()=>{
  const dbName=`i3_external_${randomUUID().replaceAll('-','')}`,tenantId='tenant-a',registryId='camera-a',eventId='health-event',incidentId='health-incident',sourceTs=T0+540000,receivedAt=T0+570000,now=T0+600000;
  let connection:Connection,source:MongoNotificationSourceOwner,routing:NotificationRoutingService,journal:AlertsIncidentJournalService,adapter:ExternalPolicyFactAdapter;
  const readOwner=jest.fn<Promise<unknown>,[unknown,ClientSession?]>(async()=>null);
  const records=()=>connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
  const alerts=()=>connection.model<AlertEntity>(AlertEntity.name);
  const journals=()=>connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name);
  const policy=()=>({...policyFixture(),tenantId,location:{kind:'named_location' as const,id:'north-gate',siteId:'site',revision:'location-r1'},
    selectors:[{id:'health',kind:'external_alert' as const,sourceId:'camera-health',domainClass:'health' as const,registryIds:[registryId]}],
    stages:[{id:'coverage',severity:'high' as const,requires:[],condition:{kind:'occurrence' as const,selectorId:'health'},routeRefs:[]}],freshnessMs:600000,allowedLatenessMs:600000});
  const transaction=async<T>(work:(session:ClientSession)=>Promise<T>)=>{const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    if(!result)throw new Error('fixture transaction unconfirmed');return result.value;
  }finally{await session.endSession();}};
  async function seed(payload:Record<string,unknown>={}){
    await routing.setSettings(tenantId,{recipients:[]});
    await connection.model(AlertTypeEntity.name).create({tenantId,key:'camera-health',label:'Customer health label',category:'operational',enabled:true,defaultSeverity:'high',notifications:{}});
    await transaction(async session=>{
      await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      const drain={version:1,tenantId,prepareId:'fixture-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:T0-1000};
      await records().create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:'fixture-prepare',data:drain},
        {tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}}],{session,ordered:true});
      await connection.model(AlertIncidentEntity.name).create([{id:incidentId,tenantId,cameraId:registryId,siteId:'site',activeMatchKey:'fixture-health',status:'active',ruleId:'health',type:'camera-health',severity:'high',severityRank:3,firstSeenAt:sourceTs,lastSeenAt:sourceTs,detectionCount:1,alertTags:[],sourceEventIds:[eventId],latestEventId:eventId}],{session,ordered:true});
      const [alert]=await alerts().create([{id:eventId,dedupeKey:eventId,incidentId,tenantId,cameraId:registryId,siteId:'site',ts:sourceTs,receivedAt,type:'camera-health',category:'operational',severity:'high',payload,notifications:{},status:'active'}],{session,ordered:true});
      const appended=await journal.appendInSession({tenantId,cameraId:registryId,sourceEventId:eventId,incidentId,occurredAt:sourceTs,type:'camera-health',severity:'high'},session);
      await alerts().updateOne({_id:alert._id},{$set:{incidentJournalRevision:appended.event.revision}},{session});
      const captured=await source.captureInSession(session,{tenantId,eventId,incidentId,groupOpened:true});if(captured.status!=='captured')throw new Error('actual fixture SOURCE capture held');
    });
    const row=await records().findOne({tenantId,kind:SOURCE_FACT_KIND,'data.fact.edge':'exact_type'}).lean().exec();
    const fact=SourceFactRecordSchema.parse(row?.data);return fact.fact.id;
  }
  beforeAll(async()=>{
    connection=await createConnection(uri,{dbName}).asPromise();const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('owned replica required');
    for(const model of [connection.model(AlertEntity.name,AlertSchema),connection.model(AlertIncidentEntity.name,AlertIncidentSchema),
      connection.model(AlertTypeEntity.name,AlertTypeSchema),connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema),
      connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema),connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema),
      connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema),connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema)])
      await model.createIndexes();
    routing=new NotificationRoutingService(connection.model<NotificationRoutingDocument>(NotificationRoutingEntity.name),connection.model<AlertTypeDocument>(AlertTypeEntity.name));
    journal=new AlertsIncidentJournalService(journals(),connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name));
    const authority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    source=new MongoNotificationSourceOwner(connection,routing,new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority));
    adapter=new ExternalPolicyFactAdapter(connection,source,new ExternalPolicyEvidenceOwner(readOwner),()=>now);
  },30000);
  beforeEach(async()=>{readOwner.mockReset().mockResolvedValue(null);for(const model of Object.values(connection.models))await model.deleteMany({});});
  afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_external_[a-f0-9]{32}$/.test(dbName))throw new Error('Foreign cleanup refused');await connection.dropDatabase();}finally{await connection.close();}}});
  it('retains authentic journal/SOURCE and separate source/receipt timestamps while the provider clock is unknown',async()=>{
    const reference=await seed({status:'offline',lastFrameAt:T0+240000});
    expect(await adapter.inspect(reference,policy())).toEqual({status:'held',reason:'external_owner_proof_unavailable',source:{eventId,incidentId,registryId,typeKey:'camera-health',severity:'high',sourceRevision:1,sourceTs,receivedAt}});
    expect(await journals().countDocuments()).toBe(1);expect(await records().countDocuments({kind:SOURCE_FACT_KIND})).toBe(2);expect(readOwner).toHaveBeenCalledTimes(1);
    expect(await adapter.verifyExternal(reference,policy())).toBeNull();
  });
  it('does not expand a genuine group count/sample or reinterpret breachedAt/emission/receipt time as two member onsets',async()=>{
    const reference=await seed({camerasOffline:{offlineCameras:2,totalCameras:2,group:'floor',breachedAt:new Date(T0+240000).toISOString()}});
    expect(await adapter.inspect(reference,policy())).toMatchObject({status:'held',reason:'group_health_does_not_prove_members',source:{registryId,sourceTs,receivedAt}});expect(readOwner).not.toHaveBeenCalled();
  });
  it.each(['clockVerified','recorderUnreachable','maintenanceCleared'])('caller payload %s is not owner evidence',async claim=>{
    const reference=await seed({[claim]:true,occurredAt:T0+240000,clockErrorMs:0,classification:'security'});expect(await adapter.verifyExternal(reference,policy())).toBeNull();
  });
  it.each(['tenant','camera'])('holds %s scope mismatch without disclosing retained evidence',async changed=>{
    const reference=await seed(),selected=policy();if(changed==='tenant')selected.tenantId='foreign';if(changed==='camera')selected.selectors[0].registryIds=['unrelated'];
    const result=await adapter.inspect(reference,selected);expect(result.status).toBe('held');expect(result).not.toHaveProperty('source');expect(readOwner).not.toHaveBeenCalled();
  });
  it('a policy source label/ref alone cannot classify an existing source event',async()=>{
    const reference=await seed(),selected=policy();selected.selectors[0].sourceId='approved-security-source-that-does-not-exist';
    expect(await adapter.verifyExternal(reference,selected)).toBeNull();expect(readOwner).toHaveBeenCalledTimes(1);
  });
  it.each(['missing','future','before-source'])('holds %s receipt timestamp; never upgrades it into an observed onset',async changed=>{
    const reference=await seed();await alerts().updateOne({id:eventId},changed==='missing'?{$unset:{receivedAt:1}}:{$set:{receivedAt:changed==='future'?now+1:sourceTs-1}});
    expect(await adapter.inspect(reference,policy())).toMatchObject({status:'held',reason:'external_source_time_unavailable'});expect(readOwner).not.toHaveBeenCalled();
  });
  it.each(['journal','source','simulation'])('holds current %s withdrawal/tamper and preserves original source rows',async changed=>{
    const reference=await seed();if(changed==='journal')await journals().deleteOne({sourceEventId:eventId});if(changed==='source')await records().deleteOne({kind:SOURCE_FACT_KIND,key:reference});if(changed==='simulation')await alerts().updateOne({id:eventId},{$set:{testReplay:true}});
    expect(await adapter.verifyExternal(reference,policy())).toBeNull();expect(readOwner).not.toHaveBeenCalled();expect((await alerts().findOne({id:eventId}).lean().exec())?.severity).toBe('high');
  });
  it('repeat and out-of-order inspection cannot create an effect or a manufactured owner capability',async()=>{
    const reference=await seed();const before=await records().countDocuments();for(let n=0;n<3;n++)expect(await adapter.verifyExternal(reference,policy())).toBeNull();expect(await records().countDocuments()).toBe(before);
    const forged:VerifiedInput={fact:externalFact({tenantId,registryId,sourceId:'camera-health',location:policy().location}),authorityRef:'payload-claimed',validUntil:now+60000};
    const store=new MongoResponsePolicyStore(connection);await store.transaction(tenantId,policy().policyId,async tx=>expect(await adapter.assertCurrent(tx,forged)).toBe(false));
  });
});
